import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:net";
import { Scheduler } from "../apps/control/src/scheduler.js";
import { prepareSimulationFiles } from "../apps/control/src/simulation-runtime.js";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import { networkIds, generalistIds } from "../packages/core/src/phase3.js";
import { choices } from "../packages/core/src/arbitration.js";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import type { Run, RunSpec } from "@mlcraft/core";
import { Store } from "../apps/control/src/store.js";
import {
  registerSimulations,
  type SurvivalAdapter,
} from "../apps/control/src/simulations.js";
import {
  survivalResult,
  type SimulationTag,
} from "../packages/core/src/simulation.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import {
  SurvivalPolicy,
  randomGeneralists,
} from "../packages/agents/src/survival-policy.js";
import { indexHistory } from "../apps/control/src/analytics-index.js";
import { runStage } from "../apps/dashboard/lib/training-progress.js";

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "survival-sim-"));
  const store = new Store(join(root, "control.sqlite"));
  const ids = [randomUUID(), randomUUID()];
  const tags: SimulationTag[] = [];
  const worlds: string[] = [];
  const opts = { bad: false, busy: false };
  for (const id of ids) {
    const spec: RunSpec = {
      stage: "skill",
      component: "pipeline",
      mode: "minecraft",
      skill: { network: "3C.1",generalist:true, step: 0, population: 8 },
      agents: 8,
      episodes: 3,
      ticksPerEpisode: 50,
      tickMs: 100,
      seed: 41,
    };
    const pop = new MotorNeat(spec, root);
    for (let n = 0; n < 3; n++) {
      for (let i = 0; i < 8; i++) {
        pop.assign(i);
        pop.observe(i, i, i === 1);
      }
      pop.endEpisode();
    }
    mkdirSync(join(root, id));
    writeFileSync(
      join(root, id, "checkpoint.json"),
      JSON.stringify(pop.checkpoint()),
    );
    store.saveRun({
      id,
      createdAt: new Date().toISOString(),
      status: "completed",
      spec,
    } as Run);
  }
  const survival: SurvivalAdapter = {
    assertIdle() {
      if (opts.busy) throw Error("Simulation server busy");
    },
    prepare: async () => {
      const id = randomUUID();
      worlds.push(id);
      return id;
    },
    launch: async (seed, generationId, tag) => {
      tags.push(tag);
      const bot = {
        entity: {
          position: new Vec3(0, 70, 0),
          yaw: 0,
          pitch: 0,
          onGround: true,
        },
        health: 20,
        food: 20,
        game: { dimension: "overworld" },
        inventory: { items: () => [] },
        entities: {},
        findBlock: () => null,
        blockAtCursor: () => null,
        blockAt: () => null,
        entityAtCursor: () => null,
      } as unknown as Bot;
      const policy = new SurvivalPolicy(tag.agent, root, () => bot);
      await policy.reset(1);
      assert.equal(policy.inspectModel().trainableParameters, 0);
      const decision = await policy.act({
        survival: tag.agent.random
          ? {
              goal: "EXPLORE",
              skill: "EXPLORE",
              item: "frontier",
              forecast: 0.2,
              ranking: networkIds,
              selector: {
                version: 1,
                catalogue: choices,
                weights: [[0]],
                bias: [0],
                head: [[0], [0], [0], [0]],
                offset: [0, 0, 0, 0],
                samples: 0,
                loss: [],
                hashes: {},
                runs: [],
              },
            }
          : undefined,
        tick: 1,
        inputs: {
          schemaVersion: 1,
          at: 1,
          tick: 1,
          sequence: 1,
          channels: {
            "self.pose": { data: { yaw: 0, pitch: 0 } } as never,
          },
          diagnostics: { droppedEvents: 0, droppedBytes: 0, eventBytes: 0 },
        },
      });
      assert.ok(Number.isFinite(decision.look?.yaw));
      await policy.close();
      const id = randomUUID();
      const r = {
        id,
        status: "completed",
        spec: {
          mode: "minecraft",
          component: "evaluation",
          stage: "survival",
          simulation: tag,
          seed,
        },
        world: { generationId, settings: { seed: String(seed) } },
      } as Run;
      assert.equal(runStage(r), undefined);
      store.saveRun(r);
      mkdirSync(join(root, id));
      const trial = survivalResult(
        tag,
        id,
        generationId,
        opts.bad ? 0 : seed,
        {
          startedAt: 1,
          splits:
            tag.offset === 0
              ? {
                  "enter-nether": 10,
                  "enter-end": 20,
                  "kill-dragon": 30,
                  credits: 40,
                }
              : { "enter-nether": 50 },
        },
        100,
        2,
        55,
      );
      writeFileSync(join(root, id, "survival.json"), JSON.stringify(trial));
      return r;
    },
  };
  let app = Fastify();
  const register = () =>
    registerSimulations(
      app,
      store,
      { hasMinecraftWorkers: () => false } as never,
      root,
      survival,
    );
  let runner = register();
  async function restart() {
    await runner.close();
    await app.close();
    app = Fastify();
    runner = register();
  }
  const post = (path: string, payload?: object) =>
    app.inject({ method: "POST", url: "/simulations" + path, payload });
  const get = (path: string) => app.inject("/simulations" + path);
  const random = { selection: "random", repeats: 2 };
  const start = async (payload: object = random) => {
    const result = await post("", payload);
    assert.equal(result.statusCode, 200, result.body);
    return result.json().id as string;
  };
  async function tick(n = 1) {
    for (let i = 0; i < n; i++) await runner.tick();
  }
  t.after(async () => {
    await runner.close();
    await app.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    start,
    random,
    tick,
    restart,
    ids,
    store,
    post,
    get,
    worlds,
    tags,
    root,
    opts,
    survival,
  };
}
test("saved agents play separate fresh survival worlds on matched seeds without training credit", async (t) => {
  const { ids, start, store, tick, worlds, get, tags, root } = fixture(t);
  assert.equal((await get("/catalog")).json().agents.length, 2);
  const id = await start({ selection: "trained", ids, repeats: 2 });
  await tick(8);
  assert.deepEqual(
    tags.map((a) => a.source),
    [...ids, ...ids],
  );
  assert.equal(new Set(worlds).size, 4);
  const report = store.simulations.details(id);
  assert.equal(report.batch.status, "completed");
  assert.equal(report.summary[0].wins, 1);
  assert.equal(report.summary[0].end, 1);
  assert.equal(report.summary[0].deaths, 4);
  assert.equal(report.summary[0].bestMs, 40);
  assert.deepEqual(
    ...(ids.map((a) =>
      store.simulations.page(id, 0, 2, a).map((v) => v.seed),
    ) as [number[], number[]]),
  );
  assert.equal(
    (await get("/" + id + "/trials?failed=1&agent=" + ids[0])).json().items
      .length,
    1,
  );
  const csv = await get("/" + id + "/export");
  assert.match(csv.body, /dragonMs/);
  assert.equal(csv.body.trim().split("\n").length, 5);
  assert.equal(store.speedrunHistory().recent.length, 0);
  assert.equal(store.dashboardRuns().length, 2);
  const index = indexHistory(root, root, () => {});
  try {
    index.refresh();
    const trials = index.load("trials");
    assert.equal(trials.length, 4);
    assert.ok(trials.every((v) => v.stage === "simulation" && v.plan === id));
  } finally {
    index.close();
  }
});
test("random architecture and weights are fixed across worlds, including after a restart", async (t) => {
  const { start, tick, tags, post, store, restart } = fixture(t);
  const id = await start();
  await tick(3);
  await restart();
  assert.equal(store.simulations.get(id).status, "interrupted");
  await post("/" + id + "/retry");
  await tick();
  assert.equal(store.simulations.get(id).status, "completed");
  assert.equal(tags.length, 2);
  const model = tags[0].agent.random!;
  assert.deepEqual(model, tags[1].agent.random);
  const generalists = randomGeneralists(model);
  assert.deepEqual(
    generalists.map((s) => s.c.skill?.network ?? "3D.1"),
    generalistIds,
  );
  assert.equal(
    new Set(generalists.map((s) => s.c.seed)).size,
    generalistIds.length,
  );
  const evaluate = async (seed: number) => {
    const { policy } = randomGeneralists({ ...model, seed })[0];
    await policy.reset(42);
    const inspection = policy.inspectModel();
    await policy.close();
    return inspection;
  };
  const architecture = await evaluate(model.seed);
  assert.deepEqual(architecture, await evaluate(tags[1].agent.random!.seed));
  assert.notDeepEqual(architecture, await evaluate(model.seed + 1));
});
test("only valid completion evidence wins and retry never duplicates finished worlds", async (t) => {
  const { start, tick, opts, post, store, tags } = fixture(t);
  const id = await start();
  await tick(2);
  opts.bad = true;
  await tick(2);
  assert.equal(store.simulations.get(id).status, "failed");
  opts.bad = false;
  await post("/" + id + "/retry");
  await tick(2);
  assert.equal(store.simulations.details(id).summary[0].count, 2);
  assert.equal(
    survivalResult(
      tags[0],
      "a",
      "b",
      1,
      { startedAt: 1, splits: { credits: 35 } },
      100,
      0,
      3,
    ).success,
    false,
  );
});
test("no scenario, training, world or architecture overrides are accepted", async (t) => {
  const { random, post, start, opts, ids, tick, store } = fixture(t);
  for (const bad of [
    { repeats: 0 },
    { selection: "trained", ids: [] },
    { ids },
    { selection: "trained", ids: [ids[0], ids[0]] },
    { seed: 13 },
    { scenario: "C0" },
    { architecture: {} },
    { world: "flat" },
  ])
    assert.ok((await post("", { ...random, ...bad })).statusCode >= 400);
  opts.busy = true;
  assert.ok((await post("", random)).statusCode >= 400);
  opts.busy = false;
  const id = await start({ selection: "random", repeats: 100000 });
  assert.ok((await post("", random)).statusCode >= 400);
  await post("/" + id + "/pause");
  await tick();
  assert.equal(store.simulations.get(id).status, "paused");
  await post("/" + id + "/resume");
  await post("/" + id + "/cancel");
  assert.equal(store.simulations.get(id).status, "cancelled");
});

test("simulation and combat queues stay isolated across recovery", async (t) => {
  const { store, get, start, tick, tags, ids } = fixture(t);
  const training = {
    ...store.getRun(ids[0])!,
    spec: {
      ...store.getRun(ids[0])!.spec,
      stage: "pvp" as const,
      combat: "C8" as const,
    },
    status: "queued" as const,
  };
  store.saveRun(training);
  assert.equal((await get("/catalog")).json().dedicatedServer, true);
  const batch = await start();
  await tick();
  const child = store.getRun(store.simulations.get(batch).child!)!;
  assert.equal(tags.length, 1);
  store.saveRun({ ...child, status: "queued" });
  assert.deepEqual(
    store.queued().map((r) => r.id),
    [training.id],
  );
  assert.deepEqual(
    store.queued("simulation").map((r) => r.id),
    [child.id],
  );
  store.recover();
  assert.equal(store.getRun(child.id)?.status, "interrupted");
  assert.equal(store.recoveryRuns().length, 0);
  assert.deepEqual(store.queued("simulation"), []);
  assert.equal(store.getRun(training.id)?.status, "queued");
});

test("cancelling startup aborts only the simulation and releases the server", async (t) => {
  const { start, post, tick, store, survival, tags, ids } = fixture(t);
  const training = { ...store.getRun(ids[0])!, status: "running" as const };
  store.saveRun(training);
  let releases = 0;
  let notifyStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    notifyStarted = resolve;
  });
  survival.prepare = (_seed, signal) =>
    new Promise((_, reject) => {
      notifyStarted();
      signal.addEventListener("abort", () => reject(signal.reason), {
        once: true,
      });
    });
  survival.release = async () => {
    releases++;
  };
  const id = await start();
  const run = tick();
  await started;
  assert.equal((await post("/" + id + "/cancel")).statusCode, 200);
  await run;
  assert.equal(store.simulations.get(id).status, "cancelled");
  assert.equal(releases, 1);
  assert.equal(tags.length, 0);
  assert.equal(store.getRun(training.id)?.status, "running");
});

test("simulation preparation makes room for the agent and spectator on loopback", async (t) => {
  const { root } = fixture(t);
  const source = join(root, "server");
  const dir = join(root, "simulation");
  for (const name of ["plugins", "cache", "libraries", "versions"])
    mkdirSync(join(source, name), { recursive: true });
  writeFileSync(join(source, "eula.txt"), "eula=true\n");
  writeFileSync(join(source, "server.jar"), "");
  writeFileSync(join(source, "plugins/RLCraftViewerGuard.jar"), "");
  mkdirSync(dir);
  writeFileSync(join(dir, "server.properties"), "max-players=1\n");
  await prepareSimulationFiles(source, dir, 0);
  const properties = readFileSync(join(dir, "server.properties"), "utf8");
  assert.match(properties, /^server-ip=127\.0\.0\.1$/m);
  assert.match(properties, /^max-players=2$/m);
});

test("simulation preparation rejects training paths and occupied ports", async (t) => {
  const { root } = fixture(t);
  const source = join(root, "server");
  mkdirSync(source);
  writeFileSync(join(source, "eula.txt"), "eula=true\n");
  await assert.rejects(
    prepareSimulationFiles(source, source, 25565),
    /separate/,
  );
  await assert.rejects(
    prepareSimulationFiles(source, join(source, "simulation"), 25566),
    /separate/,
  );
  const listener = createServer();
  await new Promise<void>((done, reject) =>
    listener.on("error", reject).listen(0, "127.0.0.1", done),
  );
  try {
    const port = (listener.address() as { port: number }).port;
    await assert.rejects(
      prepareSimulationFiles(source, join(root, "simulation"), port),
      /SIMULATION_MC_PORT/,
    );
    assert.ok(listener.listening);
  } finally {
    listener.close();
  }
});

test("each scheduler can only control its own queued runs", async (t) => {
  const { store, start, tick, ids } = fixture(t);
  const id = await start();
  await tick();
  const sim = store.getRun(store.simulations.get(id).child!)!;
  const training = store.getRun(ids[0])!;
  store.saveRun({ ...training, status: "queued" });
  store.saveRun({ ...sim, status: "queued" });
  const scheduler = new Scheduler(store, () => {});
  const dedicated = new Scheduler(
    store,
    () => {},
    undefined,
    undefined,
    undefined,
    undefined,
    () => false,
    "simulation",
  );
  assert.throws(() => scheduler.action(sim.id, "cancel"), /not found/);
  assert.throws(() => dedicated.action(training.id, "cancel"), /not found/);
  assert.throws(
    () => scheduler.enqueue(sim.spec, sim.world),
    /wrong scheduler/,
  );
  assert.throws(
    () => dedicated.enqueue(training.spec, training.world),
    /wrong scheduler/,
  );
  dedicated.action(sim.id, "cancel");
  assert.equal(store.getRun(training.id)?.status, "queued");
  assert.equal(store.getRun(sim.id)?.status, "cancelled");
});
