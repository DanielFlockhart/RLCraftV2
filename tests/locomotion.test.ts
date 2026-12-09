import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { Observation, Run, RunSpec } from "@mlcraft/core";
import {
  locomotionSessions,
  locomotionScenario,
  locomotionTargets,
  locomotionReached,
  locomotionReward,
  newLocomotionTrace,
  LOCOMOTION_WORLD,
  type LocomotionFullRun,
} from "../packages/core/src/locomotion.js";
import {
  arenaCellOrigin,
  arenaSpawn,
  arenaBlockCount,
  ARENA_BLOCK_BUDGET,
} from "../packages/core/src/arenas.js";
import { motorTrialPlan } from "../packages/core/src/motor.js";
import { arenaSpecSchema } from "../apps/control/src/arenas.js";
import {
  locomotionSpec,
  registerLocomotion,
} from "../apps/control/src/locomotion.js";
import { Store } from "../apps/control/src/store.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { runSchema } from "../apps/control/src/app.js";
import { viewerHudRuns } from "../apps/control/src/viewer-hud.js";

const settings = { agents: 8, seed: 42, tickMs: 100, episodes: 6 };
test("held-out generalisation covers all nine travel and exploration courses in three generations", () => {
  const courses = new Set(Array.from({ length: 9 }, (_, i) => locomotionScenario("L9", 42, i + 1, 8).course));
  assert.deepEqual([...courses], locomotionSessions.slice(0, 9).map((s) => s.id));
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
async function evolve(spec: RunSpec, root?: string) {
  const population = new MotorNeat(spec, root);
  for (
    let episode = 1;
    episode <= motorTrialPlan(1, spec.agents).episodesPerEvolution;
    episode++
  ) {
    for (let i = 0; i < spec.agents; i++) {
      population.assign(i);
      population.observe(i, i + 1, true);
    }
    population.endEpisode();
  }
  return population;
}
test("Phase 3A populations transfer to locomotion; locomotion resume retains full state and evaluation never evolves", async () => {
  const dir = await mkdtemp(join(tmpdir(), "locomotion-population-"));
  try {
    const id = randomUUID();
    await mkdir(join(dir, id));
    const source = await evolve({
      ...settings,
      stage: "motor",
      motor: "M7",
      mode: "minecraft",
      component: "pipeline",
      ticksPerEpisode: 180,
    });
    await writeFile(
      join(dir, id, "checkpoint.json"),
      JSON.stringify({ ...source.checkpoint(), seed: settings.seed }),
    );
    const transfer = new MotorNeat(
      locomotionSpec({ ...settings, session: "L0" }, { id, generation: 1 }),
      dir,
    );
    assert.equal(transfer.checkpoint().session, "L0");
    assert.equal(transfer.checkpoint().episode, 3);
    assert.deepEqual(
      transfer.checkpoint().population.map((g) => g.connections),
      source.checkpoint().population.map((g) => g.connections),
    );
    const secondId = randomUUID();
    await mkdir(join(dir, secondId));
    await writeFile(
      join(dir, secondId, "checkpoint.json"),
      JSON.stringify({ ...transfer.checkpoint(), seed: settings.seed }),
    );
    const resume = new MotorNeat(
      {
        ...locomotionSpec({ ...settings, session: "L0" }),
        motorResume: secondId,
      },
      dir,
    );
    assert.deepEqual(
      resume.checkpoint().resumeState,
      transfer.checkpoint().resumeState,
    );
    const evaluation = new MotorNeat(
      locomotionSpec({ ...settings, session: "L9" }, { id, generation: 1 }),
      dir,
    );
    const before = evaluation.checkpoint();
    for (let n = 0; n < 6; n++) {
      evaluation.assign(0);
      evaluation.observe(0, 100, true);
      evaluation.endEpisode();
    }
    assert.equal(evaluation.checkpoint().generation, before.generation);
    assert.deepEqual(evaluation.checkpoint().population, before.population);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "locomotion-api-"));
  const store = new Store(":memory:");
  const app = Fastify();
  app.setErrorHandler((error, _request, reply) =>
    reply.code(400).send({ error: (error as Error).message }),
  );
  const created: Run[] = [];
  let workers = false;
  const scheduler = {
    hasMinecraftWorkers: () => workers,
    action: (id: string, action: string) => {
      const run = store.getRun(id)!;
      run.status =
        action === "cancel"
          ? "cancelled"
          : action === "pause"
            ? "paused"
            : "running";
      store.saveRun(run);
      return run;
    },
  };
  registerLocomotion(app, {
    store,
    scheduler: scheduler as never,
    server: { state: { status: "running", arenaReady: true } } as never,
    worlds: {
      catalog: async () => ({
        active: { profileId: "test" },
        profiles: [{ id: "test", name: LOCOMOTION_WORLD }],
      }),
    } as never,
    maxAgents: 8,
    artifactDir: dir,
    parse: runSchema.parse,
    enqueue: async (spec) => {
      const now = new Date().toISOString();
      const run: Run = {
        id: randomUUID(),
        spec,
        status: "running",
        createdAt: now,
        updatedAt: now,
        episode: 0,
        progress: 0,
      };
      created.push(run);
      store.saveRun(run);
      return run;
    },
  });
  await app.ready();
  const post = (url: string, payload: Record<string, unknown> = {}) =>
    app.inject({ method: "POST", url, payload });
  const until = async (predicate: () => boolean) => {
    const deadline = Date.now() + 8000;
    while (!predicate()) {
      if (Date.now() > deadline) throw new Error("Curriculum did not advance");
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  async function complete(
    run: Run,
    success: boolean,
    status: Run["status"] = "completed",
  ) {
    const population = await evolve(run.spec, dir);
    await mkdir(join(dir, run.id), { recursive: true });
    await writeFile(
      join(dir, run.id, "checkpoint.json"),
      JSON.stringify({ ...population.checkpoint(), seed: run.spec.seed }),
    );
    await writeFile(
      join(dir, run.id, "locomotion-trials.jsonl"),
      JSON.stringify({ heldOut: true, trials: 8, successes: success ? 8 : 0 }) +
        "\n",
    );
    run.status = status;
    run.episode = 3;
    store.saveRun(run);
  }
  return {
    app,
    store,
    dir,
    created,
    post,
    until,
    complete,
    workers: (value: boolean) => {
      workers = value;
    },
    close: async () => {
      await app.close();
      store.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
test("Full Runs validate the complete ordered curriculum and reject concurrent Minecraft workers", async () => {
  const f = await fixture();
  try {
    const stages = locomotionSessions.map((s) => ({
      session: s.id,
      generations: 1,
    }));
    assert.equal(
      (await f.post("/phase3b/full-runs", { stages: stages.slice(1) }))
        .statusCode,
      400,
    );
    assert.equal(
      (await f.post("/phase3b/full-runs", { stages: stages.toReversed() }))
        .statusCode,
      400,
    );
    f.workers(true);
    const blocked = await f.post("/phase3b/full-runs", { stages });
    assert.match(blocked.body, /active Minecraft training/);
    f.workers(false);
    const response = await f.post("/phase3b/full-runs", { stages });
    assert.equal(response.statusCode, 201);
    await f.until(() => f.created.length === 1);
    assert.equal(f.created[0].spec.locomotion, "L0");
    assert.notEqual(
      (await f.post("/phase3b/full-runs", { stages })).statusCode,
      201,
    );
  } finally {
    await f.close();
  }
});
test("Full Runs pause on low held-out success, retry checkpoints, and transfer a passing stage", async () => {
  const f = await fixture();
  try {
    const response = await f.post("/phase3b/full-runs", {
      stages: locomotionSessions.map((s) => ({
        session: s.id,
        generations: 1,
      })),
      maxAttempts: 1,
    });
    const id = response.json().id;
    await f.until(() => f.created.length === 1);
    await f.complete(f.created[0], false);
    await f.until(() => f.store.locomotionFullRun(id)?.status === "paused");
    assert.match(f.store.locomotionFullRun(id)!.error!, /held-out success/);
    await f.post(`/phase3b/full-runs/${id}/resume`);
    await f.until(() => f.created.length === 2);
    assert.equal(f.created[1].spec.motorResume, f.created[0].id);
    assert.equal(f.created[1].spec.motorTransfer, false);
    await f.complete(f.created[1], true);
    await f.until(() => f.created.length === 3);
    assert.equal(f.created[2].spec.locomotion, "L1");
    assert.equal(f.created[2].spec.motorResume, f.created[1].id);
    assert.equal(f.created[2].spec.motorTransfer, true);
  } finally {
    await f.close();
  }
});
test("continuous training rolls forward and interrupted Full Runs require explicit checkpoint recovery", async () => {
  const f = await fixture();
  try {
    const response = await f.post("/phase3b/sessions", {
      session: "L10",
      generations: 1,
    });
    assert.equal(response.statusCode, 201);
    const id = response.json().id;
    await f.until(() => f.created.length === 1);
    await f.complete(f.created[0], true);
    await f.until(() => f.created.length === 2);
    assert.equal(f.created[1].spec.locomotion, "L10");
    await f.complete(f.created[1], false, "interrupted");
    await f.until(() => f.store.locomotionFullRun(id)?.status === "paused");
    await f.post(`/phase3b/full-runs/${id}/resume`);
    await f.until(() => f.created.length === 3);
    assert.equal(f.created[2].spec.motorResume, f.created[1].id);
    await f.post(`/phase3b/full-runs/${id}/cancel`);
    assert.equal(f.store.getRun(f.created[2].id)?.status, "cancelled");
  } finally {
    await f.close();
  }
});
