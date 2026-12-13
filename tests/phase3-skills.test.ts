import { publishPhase3Checkpoint } from "../apps/control/src/phase3-checkpoint.js";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import { createSkillTrial } from "../packages/agents/src/backends/skill-trial.js";
import { summarizeCombatArchitectures } from "../apps/dashboard/lib/combat-architectures.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Run, RunSpec, PolicyObservation } from "@mlcraft/core";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import {
  networkIds,
  phase3Networks,
  combatTracks,
  networkPhase,
} from "../packages/core/src/phase3.js";
import { combatSession } from "../packages/core/src/combat.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";
import { agentSetupSchema } from "../apps/control/src/agent-setup.js";
import {
  runStage,
  isTrainer,
} from "../apps/dashboard/lib/training-progress.js";
import { recoverySpec } from "../apps/control/src/recovery.js";
import { trainingPlugins } from "../packages/agents/src/registry.js";

const spec: RunSpec = {
  stage: "skill",
  agents: 3,
  mode: "minecraft",
  component: "pipeline",
  episodes: 18,
  seed: 1,
  tickMs: 100,
  ticksPerEpisode: 40,
  skill: { network: "3E.1", population: 8, step: 0 },
};
test("24 Phase 3 networks have four valid Minecraft steps and correct dashboard routes", () => {
  assert.equal(networkIds.length, 24);
  for (const network of networkIds) {
    assert.equal(phase3Networks[network].length, 5);
    assert.ok(isTrainer(networkPhase(network)));
    const combat = combatTracks[network];
    for (let step = 0; step < 4; step++) {
      const skill = { network, step, population: 32 };
      const run = {
        spec: { ...spec, skill, stage: combat ? "pvp" : "skill" },
      } as Run;
      assert.equal(runStage(run), networkPhase(network));
      if (combat) {
        assert.equal(combatSession(combat[step]).id, combat[step]);
        continue;
      }
      for (const episode of [1, 5, 9, 13]) {
        const fixture = skillFixture(skill, 42, episode, 8);
        assert.deepEqual(fixture, skillFixture(skill, 42, episode + 1, 8));
        const arena = arenaSpecSchema.parse(fixture.arena);
        const setup = agentSetupSchema.parse(fixture.setup);
        validateArenaRun({ ...spec, skill, arena, setup, agents: 64 });
      }
    }
  }
});
test("specialist heads run through the actual policy registry with bounded outputs", async () => {
  for (const network of networkIds) {
    if (combatTracks[network]) continue;
    const skill = { network, step: 1, population: 8 },
      settings = { ...spec, skill };
    const plugin = trainingPlugins.skill;
    const trainer = plugin.createTrainer(settings);
    const policy = plugin.createPolicy("agent_0", settings);
    await policy.reset(0);
    const observation = {
      tick: 0,
      inputs: { channels: { "self.pose": { data: { yaw: 0, pitch: 0 } } } },
      motor: { targetDx: 2, targetDy: 0, targetDz: 1 },
      skill: {
        target: { x: 2, y: 0, z: 1 },
        aligned: false,
        progress: 0,
        visible: true,
        held: false,
        ready: false,
        inRange: true,
        done: false,
        mounted: false,
        submerged: false,
        hungry: false,
        loaded: false,
        fuelled: false,
        step: 1,
        health: 20,
        food: 20,
        oxygen: 20,
      },
    } as unknown as PolicyObservation;
    const action = await policy.act(observation);
    assert.ok(Number.isFinite(action.look?.yaw));
    assert.ok(!(action.controls?.forward && action.controls.back));
    const cp = await trainer.checkpoint();
    assert.equal(cp.network, network);
    assert.equal(cp.evolutionVersion, 3);
    assert.ok(policy.inspectInputs!()!.values.every(Number.isFinite));
    await policy.close();
  }
});
test("specialist populations preserve batches and diversity, transfer independently and evaluate frozen", () => {
  const root = mkdtempSync(join(tmpdir(), "skill-test-"));
  try {
    const n = new MotorNeat(spec, root);
    const advance = (pop: MotorNeat, start: number, end: number) => {
      for (let e = start; e <= end; e++) {
        for (let i = 0; i < 3; i++) {
          pop.assign(i);
          pop.observe(i, e >= 7 ? 999 : i, i === 1);
        }
        pop.endEpisode();
      }
    };
    const save = (pop: MotorNeat, id: string) => {
      mkdirSync(join(root, id));
      writeFileSync(
        join(root, id, "checkpoint.json"),
        JSON.stringify({ ...pop.checkpoint(), seed: spec.seed }),
      );
    };
    advance(n, 1, 4);
    save(n, "partial");
    const resumed = new MotorNeat({ ...spec, motorResume: "partial" }, root);
    advance(n, 5, 9);
    advance(resumed, 5, 9);
    assert.deepEqual(resumed.checkpoint(), {
      ...n.checkpoint(),
      resumeRunId: "partial",
    });
    assert.equal(n.checkpoint().generation, 1);
    assert.ok(n.checkpoint().bestFitness < 999);
    assert.equal(n.checkpoint().resumeState.diversity?.history.length, 1);
    assert.equal(
      summarizeCombatArchitectures({ ...n.checkpoint(), session: "3E.1/1" })
        ?.population,
      8,
    );
    save(n, "trained");
    assert.throws(
      () =>
        new MotorNeat(
          {
            ...spec,
            skill: { ...spec.skill!, network: "3F.1" },
            motorResume: "trained",
            motorTransfer: true,
          },
          root,
        ),
    );
    const next = new MotorNeat(
      {
        ...spec,
        skill: { ...spec.skill!, step: 1 },
        motorResume: "trained",
        motorTransfer: true,
      },
      root,
    );
    assert.equal(next.checkpoint().resumeState.diversity?.archive.length, 0);
    assert.deepEqual(
      next.checkpoint().population.map((g) => g.connections),
      n.checkpoint().population.map((g) => g.connections),
    );
    const recalled=new MotorNeat({...spec,skill:{...spec.skill!,step:1,recall:{runId:"trained",slot:1}},
      motorResume:"trained",motorTransfer:true},root);
    advance(recalled,10,18);
    assert.ok(recalled.checkpoint().population.some(g=>JSON.stringify(g.connections)===JSON.stringify(n.checkpoint().population[1].connections)));
    const challenger=new MotorNeat({...spec,motorSource:"trained",component:"evaluation",skill:{...spec.skill!,candidate:1}},root);
    assert.deepEqual(challenger.checkpoint().champion.connections,n.checkpoint().population[1].connections);
    assert.throws(()=>new MotorNeat({...spec,motorSource:"trained",component:"evaluation",skill:{...spec.skill!,candidate:10}},root));
    const frozen = new MotorNeat(
      { ...spec, motorSource: "trained", component: "evaluation" },
      root,
    );
    const prior = structuredClone(frozen.checkpoint().population);
    advance(frozen, 1, 9);
    assert.deepEqual(frozen.checkpoint().population, prior);
    const recovered = recoverySpec(
      { spec, id: "trained" } as Run,
      n.checkpoint(),
    );
    assert.equal(recovered.skill?.resume, "trained");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("mining a block and receiving the resulting drops are separate outcomes", async () => {
  const fixture = skillFixture(
    { network: "3C.3", population: 8, step: 0 },
    5,
    1,
    8,
  );
  const { origin } = fixture.arena;
  const positions = fixture.targets.map(
    (p) => new Vec3(origin.x + p.x + 1, origin.y + p.y + 1, origin.z + p.z + 1),
  );
  let target = 0,
    inventory = 0;
  const bot = {
    health: 20,
    food: 20,
    entities: {},
    look: async () => {},
    nearestEntity: () => null,
    canSeeBlock: () => true,
    inventory: { items: () => [{ name: "oak_log", count: inventory }] },
    entity: { position: positions[0].offset(0, 0, 2) },
    blockAt: (p: Vec3) => ({
      position: p,
      name: positions.slice(target).some((q) => p.equals(q))
        ? "oak_log"
        : "air",
    }),
    blockAtCursor: () => (target < 2 ? { position: positions[target] } : null),
  } as unknown as Bot;
  const trial = await createSkillTrial(bot, fixture, 0, async (a) => {
    if (a.dig) target++;
  });
  assert.equal(trial.inspect().done, false);
  await trial.apply({ operation: "dig" });
  await trial.apply({ operation: "dig" });
  assert.equal(target, 2);
  assert.equal(trial.inspect().done, false);
  inventory = 2;
  assert.equal(trial.inspect().done, true);
  await trial.close();
});

test("crafting requires an observed output even after a successful action", async () => {
  const fixture = skillFixture(
    { network: "3E.1", population: 8, step: 0 },
    5,
    1,
    8,
  );
  let output = 0,
    calls = 0;
  const bot = {
    health: 20,
    food: 20,
    entities: {},
    look: async () => {},
    nearestEntity: () => null,
    canSeeBlock: () => true,
    inventory: { items: () => [{ name: "oak_planks", count: output }] },
    entity: { position: new Vec3(27008, -60, 27011) },
    blockAt: () => null,
    blockAtCursor: () => null,
    registry: { itemsByName: { oak_planks: { id: 1 } } },
    recipesFor: () => [{}],
    craft: async () => {
      calls++;
    },
  } as unknown as Bot;
  const trial = await createSkillTrial(bot, fixture, 0, async () => {});
  await trial.apply({ operation: "store" });
  assert.equal(calls, 0);
  await trial.apply({ operation: "craft" });
  assert.equal(calls, 1);
  assert.equal(trial.inspect().done, false);
  output = 4;
  assert.equal(trial.inspect().done, true);
  await trial.close();
});

test("NEAT publication retries a transient file lock without deleting or replacing a different checkpoint", async () => {
  const waits: number[] = [];
  const delay = async (ms: number) => {
    waits.push(ms);
  };
  const lock = Object.assign(new Error("locked"), { code: "EPERM" });
  let attempts = 0;
  await publishPhase3Checkpoint(
    "latest.tmp",
    "previous.json",
    async (from, to) => {
      assert.equal(from, "latest.tmp");
      assert.equal(to, "previous.json");
      if (++attempts < 3) throw lock;
    },
    delay,
  );
  assert.deepEqual(waits, [25, 50]);
  waits.length = 0;
  await assert.rejects(
    publishPhase3Checkpoint(
      "a",
      "b",
      async () => {
        throw lock;
      },
      delay,
    ),
    lock,
  );
  assert.equal(waits.length, 6);
  waits.length = 0;
  await assert.rejects(
    publishPhase3Checkpoint(
      "a",
      "b",
      async () => {
        throw new Error("missing");
      },
      delay,
    ),
    /missing/,
  );
  assert.deepEqual(waits, []);
});
