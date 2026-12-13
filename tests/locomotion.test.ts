import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Observation, Run, RunSpec } from "@mlcraft/core";
import {
  locomotionSessions,
  locomotionScenario,
  locomotionTargets,
  locomotionReached,
  locomotionReward,
  newLocomotionTrace,
  LOCOMOTION_WORLD,
  type LocomotionSession,
} from "../packages/core/src/locomotion.js";
import {
  arenaCellOrigin,
  arenaSpawn,
  arenaBlockCount,
  ARENA_BLOCK_BUDGET,
} from "../packages/core/src/arenas.js";
import { motorTrialPlan } from "../packages/core/src/motor.js";
import { arenaSpecSchema } from "../apps/control/src/arenas.js";
import { DEFAULT_AGENT_SETUP, DEFAULT_TRAINING_RULES } from "@mlcraft/core";
import { motorInputConfig } from "../apps/control/src/motor-inputs.js";
import { runSchema } from "../apps/control/src/app.js";
import { viewerHudRuns } from "../apps/control/src/viewer-hud.js";

const settings = { agents: 8, seed: 42, tickMs: 100, episodes: 6 };
test("held-out generalisation covers all nine travel and exploration courses in three generations", () => {
  const courses = new Set(
    Array.from(
      { length: 9 },
      (_, i) => locomotionScenario("L9", 42, i + 1, 8).course,
    ),
  );
  assert.deepEqual(
    [...courses],
    locomotionSessions.slice(0, 9).map((s) => s.id),
  );
});
function observation(x: number, y = 0, z = 0): Observation {
  return {
    position: { x, y, z },
    health: 20,
    food: 20,
    inventory: {},
    tick: 1,
  };
}
test("all locomotion layouts have supported spawns and reachable, unobstructed waypoint surfaces", () => {
  for (const session of locomotionSessions)
    for (let seed = 0; seed < 30; seed++)
      for (const episode of [1, 2, 3, 4, 6]) {
        const course = locomotionScenario(session.id, seed, episode, 8);
        const arena = arenaSpecSchema.parse(course.arena);
        assert.ok(arenaBlockCount(arena, 96) <= ARENA_BLOCK_BUDGET);
        const finalBlock = (x: number, y: number, z: number) =>
          arena.blueprint.regions.reduce(
            (block, r) =>
              r.from.x <= x &&
              r.to.x >= x &&
              r.from.y <= y &&
              r.to.y >= y &&
              r.from.z <= z &&
              r.to.z >= z
                ? r.block
                : block,
            "minecraft:air",
          );
        for (const point of [arena.blueprint.spawn, ...course.points]) {
          assert.equal(finalBlock(point.x, point.y, point.z), "minecraft:air");
          assert.equal(
            finalBlock(point.x, point.y + 1, point.z),
            "minecraft:air",
          );
          assert.equal(
            finalBlock(point.x, point.y - 1, point.z),
            "minecraft:stone",
          );
        }
        const origin = arenaCellOrigin(arena, 5);
        const targets = locomotionTargets(arena, course.points, 5);
        assert.equal(targets[0].x, origin.x + course.points[0].x + 1.5);
        assert.notDeepEqual(targets[0], arenaSpawn(arena, 5));
      }
});
test("layouts vary across generations and hold-out scenarios but not genome batches", () => {
  assert.deepEqual(
    locomotionScenario("L8", 42, 1, 2),
    locomotionScenario("L8", 42, 4, 2),
  );
  assert.notDeepEqual(
    locomotionScenario("L8", 42, 1, 8),
    locomotionScenario("L8", 42, 4, 8),
  );
  assert.notDeepEqual(
    locomotionScenario("L8", 42, 1, 8),
    locomotionScenario("L8", 42, 3, 8),
  );
  assert.equal(locomotionScenario("L9", 42, 1, 8).heldOut, true);
  assert.equal(locomotionScenario("L0", 42, 1, 8).heldOut, false);
  assert.equal(locomotionScenario("L0", 42, 3, 8).heldOut, true);
});
test("arrival requires the target elevation and a living agent; exploration cannot repeatedly reward a visited region", () => {
  assert.equal(locomotionReached(observation(0), { x: 0, y: 3, z: 0 }), false);
  assert.equal(
    locomotionReached({ ...observation(0), health: 0 }, { x: 0, y: 0, z: 0 }),
    false,
  );
  assert.equal(locomotionReached(observation(0), { x: 0, y: 0, z: 0 }), true);
  const trace = newLocomotionTrace();
  const first = locomotionReward(
    observation(0),
    observation(0),
    { x: 20, y: 0, z: 0 },
    trace,
    true,
  );
  const second = locomotionReward(
    observation(0),
    observation(0),
    { x: 20, y: 0, z: 0 },
    trace,
    true,
  );
  assert.equal(trace.visited.size, 1);
  assert.ok(first > second);
});
test("locomotion schemas preserve phase identity and reject incompatible runtime fields", () => {
  const spec = runSchema.parse(locomotionSpec({ ...settings, session: "L4" }));
  assert.equal(spec.stage, "motor");
  assert.equal(spec.locomotion, "L4");
  assert.equal(spec.rules?.fallDamage, true);
  assert.equal(spec.rules?.drowningDamage, true);
  assert.equal(
    runSchema.safeParse({ ...spec, stage: "interaction" }).success,
    false,
  );
  assert.equal(
    runSchema.safeParse({ ...spec, locomotionFullRunId: randomUUID() }).success,
    false,
  );
  assert.equal(
    locomotionSpec(
      { ...settings, session: "L9" },
      { id: randomUUID(), generation: 8 },
    ).component,
    "evaluation",
  );
});
test("spectator HUD uses observed locomotion waypoints without applying primitive arena targeting", () => {
  const spec = locomotionSpec({ ...settings, session: "L4" });
  const id = randomUUID();
  const now = new Date().toISOString();
  const run: Run = {
    id,
    spec,
    status: "running",
    episode: 1,
    progress: 0,
    createdAt: now,
    updatedAt: now,
  };
  const hud = viewerHudRuns([run], Date.now(), () => [
    {
      id: `${id}:0`,
      runId: id,
      username: "test",
      status: "active",
      health: 20,
      ticks: 1,
      reward: 0,
      motorSpawn: { x: 1, y: 2, z: 3 },
      motorTarget: { x: 4, y: 5, z: 6 },
    },
  ]);
  assert.equal(hud[0].motor, "L4");
  assert.deepEqual(hud[0].motorMarkers[0].target, { x: 4, y: 5, z: 6 });
});
// Archived run fixture for read compatibility only.
function locomotionSpec(
  input: {
    session: LocomotionSession;
    agents: number;
    episodes: number;
    seed: number;
    tickMs: number;
    ticksPerEpisode?: number;
  },
  source?: { id: string; generation: number },
  plan?: { id: string; stage: number },
): RunSpec {
  const evaluation = input.session === "L9";
  return {
    stage: "motor",
    motor: "M7",
    locomotion: input.session,
    mode: "minecraft",
    backend: "mineflayer",
    component: evaluation ? "evaluation" : "pipeline",
    agents: input.agents,
    seed: input.seed,
    tickMs: input.tickMs,
    episodes:
      input.episodes +
      (source && !evaluation
        ? source.generation *
          motorTrialPlan(1, input.agents).episodesPerEvolution
        : 0),
    ticksPerEpisode:
      input.ticksPerEpisode ??
      locomotionSessions.find((s) => s.id === input.session)!.ticks,
    continuous: input.session === "L10",
    ...(source
      ? evaluation
        ? { motorSource: source.id }
        : { motorResume: source.id, motorTransfer: true }
      : {}),
    ...(plan
      ? { locomotionFullRunId: plan.id, locomotionFullRunStage: plan.stage }
      : {}),
    arena: locomotionScenario(input.session, input.seed, 1, input.agents).arena,
    setup: {
      ...structuredClone(DEFAULT_AGENT_SETUP),
      items: [],
      clearInventory: true,
      resetVitals: true,
      applyEachEpisode: true,
    },
    inputs: motorInputConfig(),
    rules: {
      ...structuredClone(DEFAULT_TRAINING_RULES),
      noHungerLoss: true,
      pvp: false,
      fallDamage: true,
      drowningDamage: true,
      difficulty: "peaceful",
      world: {
        doMobSpawning: false,
        doDaylightCycle: false,
        doWeatherCycle: false,
        mobGriefing: false,
        doFireTick: false,
      },
    },
  };
}
