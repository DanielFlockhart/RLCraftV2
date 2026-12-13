import { EventEmitter } from "node:events";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import { miningTrial } from "../packages/agents/src/backends/mining-trial.js";
import { arenaCellOrigin, arenaSpawn } from "../packages/core/src/arenas.js";

import { test } from "node:test";
import assert from "node:assert/strict";
import { networkIds, combatTracks } from "../packages/core/src/phase3.js";
import {
  lessons,
  anchor,
  materials,
  harvesting,
} from "../packages/core/src/generalist.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import { agentSetupSchema } from "../apps/control/src/agent-setup.js";
import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import {
  createSkillPlan,
  finishTraining,
  finishPanel,
  skillTask,
} from "../apps/control/src/skill-plan.js";
import minecraftData from "minecraft-data";
const settings = {
  network: "3C.1" as const,
  generalist: true,
  agents: 2,
  population: 8,
  generations: 1,
  ticksPerEpisode: 400,
  tickMs: 100,
  seed: 42,
  step: 0,
};
test("all stage generalists have stable I/O, reproducible batches and valid arenas", () => {
  const ids = networkIds.filter((n) => anchor(n) === n && !combatTracks[n]);
  assert.equal(ids.length, 11);
  assert.equal(lessons("3C.1").length, 48);
  const seen = new Set<string>();
  for (const network of ids) {
    let schema: string | undefined;
    for (let step = 0; step < lessons(network).length; step++) {
      const skill = { network, generalist: true, step, population: 64 };
      const spec = {
        stage: "skill" as const,
        mode: "minecraft" as const,
        component: "pipeline" as const,
        episodes: 6,
        agents: 32,
        tickMs: 100,
        seed: 42,
        ticksPerEpisode: 300,
        skill,
      };
      const cp = new MotorNeat({
        ...spec,
        agents: 2,
        skill: { ...skill, population: 8 },
      }).checkpoint();
      const io = JSON.stringify([cp.inputs, cp.outputs]);
      schema ??= io;
      assert.equal(io, schema);
      for (let i = 0; i < 20; i++) {
        const f = skillFixture(skill, 42, 2 * i + 1, 32);
        assert.deepEqual(f, skillFixture(skill, 42, 2 * i + 2, 32));
        if (network === "3C.1") seen.add(f.item);
        const arena = arenaSpecSchema.parse(f.arena),
          setup = agentSetupSchema.parse(f.setup);
        validateArenaRun({ ...spec, arena, setup });
      }
    }
  }
  assert.ok(seen.size >= 50, "material count " + seen.size);
  const data = minecraftData("1.18.1");
  for (const material of materials) {
    const { tool, output } = harvesting(material);
    assert.ok(data.blocksByName[material], material);
    assert.ok(data.itemsByName[output], output);
    if (tool !== "hand") assert.ok(data.itemsByName[tool], tool);
  }
});
test("one generalist completes all 48 reviews and enters mixed training", () => {
  const p = createSkillPlan("p", { ...settings, continueMixed: true }, 0.8);
  for (let i = 0; i < 48; i++) {
    assert.equal(p.step, i);
    finishTraining(p, "run" + i, [0], [0]);
    while (p.phase !== "train") {
      const t = skillTask(p);
      assert.ok(t.panel);
      finishPanel(p, {
        panel: t.panel,
        runId: "panel",
        slot: 0,
        trials: 2 * t.generations,
        wins: 2 * t.generations,
      });
    }
  }
  assert.ok(p.mixed);
  assert.equal(p.champions.length, 48);
  assert.equal(skillTask(p).generations, 3);
});

test("mixed training covers every lesson independently of held-out scenarios", () => {
  const session = { ...settings, step: 47, mixed: true };
  const sets = [new Set(), new Set()];
  for (let i = 0; i < 144; i++) {
    const f = skillFixture(session, 42, 1 + i * 4, 2);
    sets[Number(i % 3 === 2)].add(f.mining!.lesson);
  }
  assert.deepEqual(
    sets.map((s) => s.size),
    [48, 48],
  );
  const branch = skillFixture(
    {
      ...settings,
      generalist: false,
      network: "3C.3",
      foundationRunId: "parent",
    },
    42,
    1,
    2,
  );
  assert.equal(branch.mining!.lesson, 32);
  assert.equal(branch.quantity, 2);
});

test("local search hides unseen coordinates and extraction needs verified breaks and pickup", async () => {
  const fixture = skillFixture({ ...settings, step: 33 }, 42, 1, 2);
  const origin = arenaCellOrigin(fixture.arena, 0);
  const spawn = arenaSpawn(fixture.arena, 0);
  const client = new EventEmitter();
  const entity = {
    position: new Vec3(spawn.x, spawn.y, spawn.z),
    pitch: 0,
    yaw: 0,
  };
  let count = 0,
    confirmed = false;
  const blocks = fixture.targets.map((t) => ({
    name: "stone",
    position: new Vec3(
      origin.x + t.x + 1,
      origin.y + t.y + 1,
      origin.z + t.z + 1,
    ),
  }));
  let cursor = blocks[0];
  const bot = {
    _client: client,
    entity,
    health: 20,
    food: 20,
    quickBarSlot: 0,
    heldItem: { name: "iron_pickaxe" },
    inventory: { slots: [], items: () => [{ name: "cobblestone", count }] },
    nearestEntity: () => null,
    blockAt: () => ({ name: "stone" }),
    canSeeBlock: () => false,
    blockAtCursor: () => cursor,
    canDigBlock: () => true,
    digTime: () => 200,
    look: async () => {},
  } as unknown as Bot;
  const hunt = await miningTrial(
    bot,
    skillFixture({ ...settings, step: 12 }, 42, 1, 2),
    0,
    async () => {},
  );
  const observation = hunt.inspect();
  assert.equal(observation.visible, false);
  assert.deepEqual(observation.target, entity.position.offset(0, 1.62, 0));
  await hunt.close();
  const trial = await miningTrial(bot, fixture, 0, async (action) => {
    if (action.dig && confirmed)
      client.emit("block_change", { location: cursor.position, type: 0 });
  });
  const dig = async () => {
    await trial.apply({ operation: "dig" });
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  await dig();
  assert.equal(trial.inspect().progress, 0);
  confirmed = true;
  await dig();
  cursor = blocks[1];
  await dig();
  assert.equal(trial.inspect().done, false);
  count = fixture.quantity;
  assert.equal(trial.inspect().done, true);
  await trial.close();
  assert.equal(client.listenerCount("block_change"), 0);
});

test("examinations and prior lesson retention both gate promotion", () => {
  const exam = createSkillPlan("exam", { ...settings, step: 15 }, 0.8);
  finishTraining(exam, "candidate", [0], []);
  finishPanel(exam, {
    slot: 0,
    panel: "screen",
    runId: "s",
    wins: 8,
    trials: 8,
  });
  for (const panel of ["confirmA", "confirmB"] as const)
    finishPanel(exam, { slot: 0, panel, runId: panel, wins: 13, trials: 16 });
  assert.equal(exam.status, "unqualified");
  assert.equal(exam.champions.length, 0);
  const retention = createSkillPlan("retention", settings, 0.8);
  for (let step = 0; step < 2; step++) {
    finishTraining(retention, "candidate" + step, [0], []);
    while (retention.phase !== "train" && retention.status === "running") {
      const task = skillTask(retention);
      const trials = task.agents * task.generations;
      finishPanel(retention, {
        slot: 0,
        panel: task.panel!,
        runId: "panel",
        trials,
        wins: trials - (task.panel === "regression" ? 2 : 0),
      });
    }
  }
  assert.equal(retention.status, "unqualified");
  assert.equal(retention.champions.length, 1);
});
