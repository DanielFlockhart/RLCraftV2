import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const loadRecipes: typeof import("prismarine-recipe").default = createRequire(
  import.meta.url,
)("prismarine-recipe");
import minecraftData from "minecraft-data";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import {
  networkIds,
  type NetworkId,
  type SkillSession,
} from "../packages/core/src/phase3.js";
import {
  lessons,
  validLesson,
  examination,
} from "../packages/core/src/generalist.js";
import {
  playerStage,
  playerLength,
  playerNames,
  playerExercise,
} from "../packages/core/src/player-lessons.js";
import { buildPlayerFixture } from "../packages/core/src/player-fixtures.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import { arenaSpawn } from "../packages/core/src/arenas.js";
import { playerTrial } from "../packages/agents/src/backends/player-trial.js";
import {
  skillSignals,
  stageSchema,
  playerSensors,
} from "../packages/agents/src/skill-policy.js";
import {
  createSkillPlan,
  nextSkillLesson,
  finishPanel,
  finishTraining,
  skillTask,
} from "../apps/control/src/skill-plan.js";
import { agentSetupSchema } from "../apps/control/src/agent-setup.js";
import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";

const ids = networkIds.filter(playerStage);
const main = ids.filter((id) => id.endsWith(".1"));
const session = (
  network: NetworkId,
  step: number,
  generalist = true,
): SkillSession => ({
  network,
  step,
  generalist,
  skillVersion: 2,
  population: 8,
});
const data = minecraftData("1.18.1");
const { Recipe } = loadRecipes("1.18.1");
test("384 ordered lessons and eight phase generalists with complete, bounded reviews", () => {
  assert.equal(main.length, 8);
  assert.equal(ids.length, 12);
  for (const network of main) {
    const names = lessons(network);
    assert.equal(new Set(names).size, 48);
    assert.equal(
      names.filter((_, step) => examination(network, step)).length,
      6,
    );
    const s = session(network, 0);
    const length = playerLength,
      base = 0;
    assert.deepEqual(
      playerNames(s).slice(0, -1),
      names.slice(base, base + length - 1),
    );
    assert.match(playerNames(s).at(-1)!, /Comprehensive examination/);
    assert(!validLesson({ ...s, step: length }));
    const io = stageSchema(network, undefined, 2);
    assert.deepEqual(
      io,
      stageSchema((network.slice(0, 2) + ".1") as NetworkId, undefined, 2),
    );
    for (let step = 0; step < length; step++) {
      const track = { ...s, step };
      assert(validLesson(track));
      const sampled = new Set(
        Array.from({ length: 42 }, (_, i) => playerExercise(track, i, 42)),
      );
      assert.equal(
        sampled.size,
        step === length - 1 ? (length / 8) * 7 : step % 8 === 7 ? 7 : 1,
      );
      for (const n of sampled)
        assert(n >= base && n < base + length && n % 8 !== 7);
      const f = skillFixture(track, 42, 1, 2);
      assert.equal(playerStage(f.player!.branch), playerStage(network));
      assert.deepEqual(f, skillFixture(track, 42, 4, 2));
    }
  }
});
test("exercise definitions differ in goals or playable setup across identical seeds", () => {
  for (const network of main) {
    const seen = new Map<string, number>();
    for (let i = 0; i < 48; i++) {
      if (i % 8 === 7) continue;
      const key = JSON.stringify(
        [1, 22, 87, 425].map((seed) => {
          const f = buildPlayerFixture(session(network, i), i, seed, "held");
          return [f.arena.blueprint, f.setup, f.yaw, f.player!.objectives];
        }),
      );
      assert(
        !seen.has(key),
        network + " duplicate " + i + " and " + seen.get(key),
      );
      seen.set(key, i);
    }
  }
});
test("100 seeded trials per exercise cover disjoint training, held and frozen layouts", () => {
  for (const network of main)
    for (let step = 0; step < 48; step++) {
      if (step % 8 === 7) continue;
      const skill = session(network, step);
      const layouts = new Map<string, string>(),
        seeds = new Set();
      for (let seed = 0; seed < 100; seed++) {
        const f = skillFixture(
          skill,
          seed,
          seed % 3 === 1 ? 9 : 1,
          2,
          seed % 3 === 2,
        );
        const { partition, objectives, lesson } = f.player!;
        assert.equal(lesson, step);
        assert(objectives.length > 0);
        const arena = arenaSpecSchema.parse(f.arena);
        const setup = agentSetupSchema.parse(f.setup);
        validateArenaRun({
          arena,
          setup,
          mode: "minecraft",
          stage: "skill",
          component: "pipeline",
          skill,
          agents: 64,
          episodes: 1,
          tickMs: 100,
          ticksPerEpisode: 600,
          seed,
        });
        const key = JSON.stringify([arena.blueprint, setup, objectives]);
        assert.equal(layouts.get(key) ?? partition, partition);
        layouts.set(key, partition);
        seeds.add(f.player!.seed);
        const inventory = new Map(
          setup.items.map((t) => [
            data.itemsByName[t.item.slice(10)].id,
            t.count,
          ]),
        );
        for (const g of objectives) {
          assert(
            g.at.x >= 0 &&
              g.at.x < 18 &&
              g.at.y >= 0 &&
              g.at.y < 8 &&
              g.at.z >= 0 &&
              g.at.z < 18,
          );
          if (g.item)
            assert(
              data.itemsByName[g.item] || data.blocksByName[g.item],
              g.item,
            );
          if (g.kind === "craft") {
            const recipe = Recipe.find(data.itemsByName[g.item].id, null).find(
              (r) =>
                (g.table || !r.requiresTable) &&
                g.count % r.result.count === 0 &&
                r.delta.every(
                  (d) =>
                    (inventory.get(d.id) ?? 0) +
                      (d.count * g.count) / r.result.count >=
                    0,
                ),
            );
            assert(
              recipe,
              "insufficient ingredients for " +
                step +
                " " +
                g.item +
                " seed " +
                seed,
            );
            for (const d of recipe.delta)
              inventory.set(
                d.id,
                (inventory.get(d.id) ?? 0) +
                  (d.count * g.count) / recipe.result.count,
              );
          }
          if (g.kind === "place") {
            const id = data.itemsByName[g.item].id;
            assert((inventory.get(id) ?? 0) >= 1);
            inventory.set(id, inventory.get(id)! - 1);
          }
        }
      }
      assert.equal(seeds.size, 100);
      assert.equal(new Set(layouts.values()).size, 3);
    }
});
const settings = {
  agents: 2,
  generations: 1,
  seed: 42,
  ticksPerEpisode: 500,
  tickMs: 100,
};
test("full runs examine every exercise, retain earlier exams and optionally enter mixed practice", () => {
  for (const continueMixed of [true, false])
    for (const network of main) {
      const s = session(network, 0);
      const p = createSkillPlan(
        "test",
        { ...s, ...settings, continueMixed },
        0.8,
      );
      const length = playerLength;
      for (let step = 0; step < length; step++) {
        assert.equal(p.step, step);
        finishTraining(p, "candidate" + step, [0], []);
        const prior = new Set<number>();
        while (p.phase !== "train" && p.status === "running" && !p.mixed) {
          const t = skillTask(p);
          if (t.panel === "regression") prior.add(t.step);
          const n =
            t.step === length - 1
              ? (length / 8) * 7
              : network === "3G.1" && t.step === 0 ? 9 : t.step % 8 === 7
                ? 7
                : t.panel === "screen"
                  ? 4
                  : 8;
          assert.equal(t.generations, n);
          finishPanel(p, {
            panel: t.panel!,
            runId: "panel",
            slot: 0,
            trials: n * 2,
            wins: n * 2,
            modules: Array.from({ length: length / 8 }, () => ({
              wins: 14,
              trials: 14,
            })),
          });
        }
        assert.equal(p.step, step);
        if (step < length - 1 || continueMixed) nextSkillLesson(p);
        if (step % 8 === 7)
          for (let k = 7; k < step; k += 8) assert(prior.has(k));
      }
      assert.equal(p.champions.length, length);
      if (!continueMixed) {
        assert.equal(p.status, "running");
        assert.equal(p.step, length - 1);
        assert.ok(!p.mixed);
        continue;
      }
      assert(p.mixed);
      const pools = [new Set(), new Set()];
      for (let k = 0; k < 126; k++) {
        const f = skillFixture(
          { ...s, step: 47, mixed: true },
          0,
          1 + k * 4,
          2,
        );
        pools[Number(f.player!.partition === "held")].add(f.player!.lesson);
      }
      assert.deepEqual(
        pools.map((a) => a.size),
        [42, 42],
      );
    }
});
test("version 1 keeps historical step meanings and final module minimum blocks uneven reviews", () => {
  const s = session("3G.1", 47);
  const p = createSkillPlan("test", { ...s, ...settings }, 0.8);
  finishTraining(p, "candidate", [1], []);
  for (const panel of ["screen", "confirmA", "confirmB"] as const)
    finishPanel(p, {
      panel,
      runId: "p",
      slot: 1,
      trials: 84,
      wins: 80,
      modules: Array.from({ length: 6 }, (_, i) => ({
        trials: 14,
        wins: i ? 14 : 10,
      })),
    });
  assert.equal(p.status, "running");
  assert.equal(p.champions.length, 0);
  assert.equal(skillTask(p).generations, 1);
  const legacy = { ...s, skillVersion: 1 as const, step: 7 };
  assert.equal(skillFixture(legacy, 42, 1, 2).session.network, "3G.2");
  assert(!validLesson({ ...legacy, step: 8 }));
  assert.equal(lessons("3G.1", 1).length, 8);
});
test("versioned generalist populations resume and reject incompatible transfers", () => {
  const root = mkdtempSync(join(tmpdir(), "player-skills-"));
  try {
    for (const network of main) {
      const spec = {
        ...settings,
        stage: "skill" as const,
        component: "pipeline" as const,
        mode: "minecraft" as const,
        agents: 8,
        episodes: 6,
        skill: session(network, 0),
      };
      const pop = new MotorNeat(spec, root);
      const save = (id: string) => {
        mkdirSync(join(root, id));
        writeFileSync(
          join(root, id, "checkpoint.json"),
          JSON.stringify({ ...pop.checkpoint(), seed: 42 }),
        );
      };
      const advance = (n: MotorNeat) => {
        for (let i = 0; i < 8; i++) {
          n.assign(i);
          n.observe(i, i / 8, i === 6);
        }
        n.endEpisode();
      };
      advance(pop);
      save(network + "-partial");
      const resume = new MotorNeat(
        { ...spec, motorResume: network + "-partial" },
        root,
      );
      for (let i = 0; i < 2; i++) {
        advance(pop);
        advance(resume);
      }
      assert.deepEqual(
        pop.checkpoint().population,
        resume.checkpoint().population,
      );
      save(network);
      for (const target of ids.filter(
        (n) => playerStage(n) === playerStage(network),
      )) {
        assert.throws(
          () =>
            new MotorNeat(
              {
                ...spec,
                motorResume: network,
                motorTransfer: true,
                skill: {
                  ...session(target, 0, false),
                  foundationRunId: network,
                },
              },
              root,
            ),
        );
      }
      assert.throws(
        () =>
          new MotorNeat(
            {
              ...spec,
              motorResume: network,
              motorTransfer: true,
              skill: { ...spec.skill, skillVersion: 1 },
            },
            root,
          ),
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("existing inventory, unrelated progress and wrong operations earn no credit across the courses", async () => {
  for (const network of main)
    for (let step = 0; step < 48; step++) {
      if (step % 8 === 7) continue;
      const f = skillFixture(session(network, step), 42, 1, 2);
      const spawn = arenaSpawn(f.arena, 0),
        position = new Vec3(spawn.x, spawn.y, spawn.z);
      const items = f.player!.objectives.flatMap((g) =>
        [
          g.item,
          g.output ?? "dirt",
          "white_wool",
          "milk_bucket",
          "water_bucket",
          "bucket",
        ].map((name) => ({ name, count: 4 })),
      );
      const bot = {
        look: async () => {},
        _client: { write: () => {}, on: () => {}, removeListener: () => {} },
        entity: { position, yaw: 0, pitch: 0, onGround: true },
        health: f.setup.health,
        food: f.setup.food,
        inventory: { slots: [], items: () => items },
        nearestEntity: () => null,
        blockAt: () => null,
        blockAtCursor: () => null,
      } as unknown as Bot;
      const trial = await playerTrial(bot, f, 0, async () => {});
      await trial.apply({ operation: "dig" });
      const s = trial.inspect();
      assert(!s.done, network + " " + step);
      assert.equal(s.progress, 0);
      assert.equal(s.player?.inputs.length, playerSensors.length);
      assert(s.player?.inputs.every(Number.isFinite));
      await trial.close();
    }
});
test("table crafting skips sneak-use with a held item and retries when standing", async () => {
  const f = skillFixture(session("3E.1", 8), 42, 1, 2);
  const goal = f.player!.objectives[0];
  assert.equal(goal.table, true);
  let crafts = 0;
  let table: { name: string; position: Vec3 } | undefined;
  const bot = {
    registry: data,
    look: async () => {},
    entity: { position: new Vec3(0, 0, 0), yaw: 0, pitch: 0 },
    health: 20,
    food: 20,
    heldItem: { name: "oak_planks" },
    inventory: {
      slots: [],
      items: () => [{ name: goal.item, count: crafts * goal.count }],
    },
    blockAt: (position: Vec3) => (table ??= { name: "crafting_table", position }),
    blockAtCursor: () => table,
    canSeeBlock: () => true,
    recipesFor: () => [{}],
    craft: async () => {
      crafts++;
    },
  } as unknown as Bot;
  const trial = await playerTrial(bot, f, 0, async () => {});
  await trial.apply({ operation: "craft", controls: { sneak: true } });
  assert.equal(crafts, 0);
  assert.equal(trial.inspect().done, false);
  await trial.apply({ operation: "craft", controls: { sneak: false } });
  assert.equal(crafts, 1);
  assert.equal(trial.inspect().done, true);
  await trial.close();
});
test("equipment training uses the selected slot and rejects a distractor", async () => {
  const f = skillFixture(session("3G.1", 5), 8, 1, 1);
  const slots = Array(45).fill(null);
  for (const t of f.setup.items)
    slots[t.slot + 36] = {
      slot: t.slot + 36,
      name: t.item.slice(10),
      count: t.count,
    };
  const bot = {
    look: async () => {},
    entity: { position: new Vec3(0, 0, 0), yaw: 0, pitch: 0 },
    health: 20,
    food: 20,
    inventory: { slots, items: () => slots.filter(Boolean) },
    heldItem: slots[0],
    setQuickBarSlot(i: number) {
      this.heldItem = slots[i + 36];
    },
    nearestEntity: () => null,
    blockAt: () => null,
    blockAtCursor: () => null,
  };
  const trial = await playerTrial(bot as unknown as Bot, f, 0, async () => {});
  const names = stageSchema("3G.1", undefined, 2).outputs;
  for (const i of [0, f.setup.items.at(-1)!.slot]) {
    const action = skillSignals(
      "3G.1",
      {
        skill: trial.inspect(),
        inputs: { channels: { "self.pose": { data: { yaw: 0, pitch: 0 } } } },
      } as unknown as import("@mlcraft/core").PolicyObservation,
      names,
      names.map((n) => Number(n === "equip" || n === "slot_" + i)),
    );
    assert.equal(action.hotbarSlot, i);
    await trial.apply(action);
    assert.equal(trial.inspect().done, i !== 0);
  }
  await trial.close();
});
test("unseen drops stay private, initial inventory cannot pass, and actual pickup is required", async () => {
  const f = skillFixture(session("3J.1", 0), 42, 1, 2);
  const spawn = arenaSpawn(f.arena, 0),
    position = new Vec3(spawn.x, spawn.y, spawn.z);
  let count = 2;
  const bot = {
    look: async () => {},
    entity: { position, yaw: 0, pitch: 0 },
    health: 20,
    food: 20,
    inventory: { slots: [], items: () => [{ name: f.item, count }] },
    nearestEntity: () => null,
    blockAt: () => null,
    blockAtCursor: () => null,
  } as unknown as Bot;
  const trial = await playerTrial(bot, f, 0, async () => {});
  const first = trial.inspect();
  assert(!first.done && !first.visible);
  assert.deepEqual(first.target, position.offset(0, 1.62, 0));
  assert.equal(first.player!.inputs.length, playerSensors.length);
  count++;
  assert(trial.inspect().done);
  await trial.close();
});
