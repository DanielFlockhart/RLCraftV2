import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import type { ChildProcess } from "node:child_process";
import type { Run } from "@mlcraft/core";
import { cloudSettings, composeArgs } from "../scripts/lib/cloud.js";
import { allowedControlOrigin } from "../apps/dashboard/lib/request-origin.js";
const dir = await mkdtemp(join(tmpdir(), "mlcraft-cloud-"));
process.env.DATA_DIR = dir;
const { Store } = await import("../apps/control/src/store.js");
const { Scheduler } = await import("../apps/control/src/scheduler.js");
const { recoverySpec, recoverRuns, waitForMinecraft } =
  await import("../apps/control/src/recovery.js");

const source = (id = "11111111-1111-4111-8111-111111111111"): Run => ({
  id,
  status: "interrupted",
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  episode: 3,
  progress: 0.3,
  recovery: { status: "pending", wasPaused: true },
  spec: {
    stage: "motor",
    motor: "M0",
    mode: "minecraft",
    component: "pipeline",
    agents: 2,
    episodes: 10,
    ticksPerEpisode: 10,
    tickMs: 100,
    seed: 42,
  },
});
const checkpoint = { kind: "neat-rl", resumeState: { version: 1 }, episode: 3 };

test("cloud profile has independent persistent paths and explicit CUDA selection", async () => {
  const root = join(dir, "profile");
  await mkdir(join(root, "deploy"), { recursive: true });
  await writeFile(
    join(root, "deploy/cloud.env"),
    "CLOUD_MODE=render\nCLOUD_STATE_DIR=./state\nCLOUD_DASHBOARD_PORT=3100\n",
  );
  const settings = cloudSettings(root, {});
  assert.equal(settings.mode, "render");
  assert.equal(settings.stateDir, join(root, "deploy/state"));
  assert.equal(settings.env.CONTROL_BUILD_TARGET, "control-render");
  assert.equal(settings.dashboardPort, 3100);
  assert.ok(composeArgs(settings).includes(settings.envFile));
  assert.throws(
    () => cloudSettings(root, { CLOUD_MODE: "gpu" }),
    /TORCH_INDEX_URL/,
  );
  assert.throws(
    () => cloudSettings(root, { CLOUD_BACKUP_DIR: "./state/backups" }),
    /outside/,
  );
  assert.throws(() => cloudSettings(root, { CLOUD_MC_PORT: "0" }), /Invalid/);
  const gpu = cloudSettings(root, {
    CLOUD_MODE: "gpu",
    TORCH_INDEX_URL: "https://download.pytorch.org/whl/cu130",
  });
  assert.ok(composeArgs(gpu).some((arg) => arg.endsWith("compose.gpu.yml")));
});

test("HTTPS gateway origin permits commands while blocking foreign and malformed origins", () => {
  const origin = "https://training.example.ts.net";
  assert.equal(allowedControlOrigin(origin, "127.0.0.1:3000", origin), true);
  assert.equal(
    allowedControlOrigin("https://attacker.test", "127.0.0.1:3000", origin),
    false,
  );
  assert.equal(
    allowedControlOrigin("http://127.0.0.1:3000", "127.0.0.1:3000", origin),
    true,
  );
  assert.equal(
    allowedControlOrigin(origin + "/extra", "training.example.ts.net", origin),
    false,
  );
  assert.equal(
    allowedControlOrigin(null, "training.example.ts.net", origin),
    false,
  );
  assert.equal(
    allowedControlOrigin("http://localhost:3000", "localhost:3000"),
    true,
  );
});

test("recovery restores stage-specific population lineage and preserves pause state", () => {
  const run = source();
  const motor = recoverySpec(run, checkpoint);
  assert.equal(motor.motorResume, run.id);
  assert.equal(motor.motorTransfer, false);
  assert.equal(motor.startPaused, true);
  assert.equal(motor.episodes, 10);
  const combat = recoverySpec(
    {
      ...run,
      spec: { ...run.spec, stage: "pvp", combat: "C0", combatSource: "old" },
    },
    checkpoint,
  );
  assert.equal(combat.combatResume, run.id);
  assert.equal(combat.combatSource, undefined);
  const interaction = recoverySpec(
    { ...run, spec: { ...run.spec, stage: "interaction", interaction: "M0" } },
    checkpoint,
  );
  assert.equal(interaction.interactionResume, run.id);
  assert.throws(
    () => recoverySpec(run, { ...checkpoint, episode: 10 }),
    /unfinished/,
  );
  assert.throws(
    () => recoverySpec(run, { ...checkpoint, resumeState: undefined }),
    /population/,
  );
  assert.throws(
    () =>
      recoverySpec(
        { ...run, spec: { ...run.spec, stage: "movement" } },
        checkpoint,
      ),
    /no automatic/,
  );
});

test("restart recovery is durable, idempotent, links curricula and records missing checkpoints", async () => {
  const path = join(dir, "recovery");
  await mkdir(path);
  const store = new Store(join(path, "state.sqlite"));
  try {
    const run = source();
    run.spec.motorFullRunId = "plan";
    run.spec.motorFullRunStage = 0;
    store.saveRun(run);
    store.saveMotorFullRun({
      id: "plan",
      status: "running",
      stageIndex: 0,
      createdAt: run.createdAt,
      updatedAt: run.updatedAt,
      stages: [
        {
          session: "M0",
          agents: 2,
          episodes: 10,
          ticksPerEpisode: 10,
          tickMs: 100,
          seed: 42,
          backend: "mineflayer",
          minSuccessRate: 0,
          maxAttempts: 1,
          runIds: [run.id],
        },
      ],
    });
    const missing = source("22222222-2222-4222-8222-222222222222");
    store.saveRun(missing);
    await mkdir(join(path, run.id));
    await writeFile(
      join(path, run.id, "checkpoint.json"),
      JSON.stringify(checkpoint),
    );
    let admissions = 0;
    const deps = {
      store,
      artifactDir: path,
      stopped: () => false,
      enqueue: async (spec: Run["spec"]) => {
        admissions++;
        const next = {
          ...run,
          id: "replacement",
          status: "queued" as const,
          recovery: undefined,
          spec,
        };
        store.saveRun(next);
        return next;
      },
    };
    await recoverRuns(deps);
    assert.equal(
      store.getRun(run.id)?.recovery?.replacementRunId,
      "replacement",
    );
    assert.deepEqual(store.motorFullRun("plan")?.stages[0].runIds, [
      run.id,
      "replacement",
    ]);
    assert.equal(store.getRun(missing.id)?.recovery?.status, "blocked");
    await recoverRuns(deps);
    assert.equal(admissions, 1);
    store.saveRun({ ...run, recovery: { status: "pending", wasPaused: true } });
    await recoverRuns(deps);
    assert.equal(admissions, 1);
    assert.equal(store.getRun(run.id)?.recovery?.status, "resumed");
  } finally {
    store.close();
  }
});

test("queued Minecraft workers wait for readiness and shutdown preserves recovery intent", async () => {
  const store = new Store(join(dir, "queue.sqlite"));
  let ready = false,
    launches = 0;
  const executor = {
    launch: () => {
      launches++;
      const child = new EventEmitter() as ChildProcess;
      Object.assign(child, {
        connected: true,
        send: () => {
          setImmediate(() => child.emit("close", 0));
          return true;
        },
        kill: () => true,
      });
      return child;
    },
  };
  const scheduler = new Scheduler(
    store,
    () => {},
    executor,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    () => ready,
  );
  try {
    const run = scheduler.enqueue(source().spec);
    assert.equal(run.status, "queued");
    assert.equal(launches, 0);
    ready = true;
    scheduler.pump();
    assert.equal(store.getRun(run.id)?.status, "running");
    assert.equal(launches, 1);
    await scheduler.close(true);
    assert.equal(store.getRun(run.id)?.status, "interrupted");
    assert.equal(store.getRun(run.id)?.recovery?.status, "pending");
  } finally {
    store.close();
  }
});

test("recovery rolls back a queued admission if its curriculum changes during validation", async () => {
  const path = join(dir, "rollback");
  await mkdir(path);
  const store = new Store(join(path, "state.sqlite"));
  const run = source();
  run.spec.motorFullRunId = "plan";
  run.spec.motorFullRunStage = 0;
  const plan = {
    id: "plan",
    status: "running" as const,
    stageIndex: 0,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    stages: [
      {
        session: "M0" as const,
        agents: 2,
        episodes: 10,
        ticksPerEpisode: 10,
        tickMs: 100,
        seed: 42,
        backend: "mineflayer" as const,
        minSuccessRate: 0,
        maxAttempts: 1,
        runIds: [run.id],
      },
    ],
  };
  try {
    store.saveRun(run);
    store.saveMotorFullRun(plan);
    await mkdir(join(path, run.id));
    await writeFile(
      join(path, run.id, "checkpoint.json"),
      JSON.stringify(checkpoint),
    );
    await recoverRuns({
      store,
      artifactDir: path,
      stopped: () => false,
      enqueue: async (spec) => {
        store.saveMotorFullRun({ ...plan, status: "cancelled" });
        const next = {
          ...run,
          id: "rolled-back",
          spec,
          status: "queued" as const,
          recovery: undefined,
        };
        store.saveRun(next);
        return next;
      },
    });
    assert.equal(store.getRun("rolled-back")?.status, "cancelled");
    assert.equal(store.getRun(run.id)?.recovery?.status, "blocked");
    assert.equal(store.continuationOf(run.id), undefined);
  } finally {
    store.close();
  }
});

test("Minecraft readiness respects failure, timeout and shutdown", async () => {
  const signal = new AbortController();
  await waitForMinecraft({ state: { status: "running" } }, signal.signal);
  await assert.rejects(
    waitForMinecraft(
      { state: { status: "failed", error: "bad java" } },
      signal.signal,
    ),
    /bad java/,
  );
  await assert.rejects(
    waitForMinecraft({ state: { status: "starting" } }, signal.signal, 1),
    /timed out/,
  );
  signal.abort();
  await assert.rejects(
    waitForMinecraft({ state: { status: "starting" } }, signal.signal),
    /abort/i,
  );
});

test("the control API stays reachable during Minecraft startup and shutdown aborts readiness", async () => {
  const { config } = await import("../apps/control/src/config.js");
  const { token } = await import("../apps/control/src/config.js");
  const { createApp } = await import("../apps/control/src/app.js");
  const before = config.MC_AUTOSTART;
  config.MC_AUTOSTART = true;
  const runtime = createApp(new Store(join(dir, "startup.sqlite")));
  runtime.server.start = () => {
    runtime.server.state = { status: "starting" };
    return runtime.server.state;
  };
  runtime.server.stop = async () => {
    runtime.server.state = { status: "stopped" };
    return runtime.server.state;
  };
  try {
    await runtime.app.ready();
    assert.equal(
      (await runtime.app.inject({ url: "/health" })).statusCode,
      200,
    );
    const response = await runtime.app.inject({
      url: "/runtime",
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.json().booting, true);
    assert.equal(
      (await runtime.app.inject({ url: "/runtime" })).statusCode,
      401,
    );
  } finally {
    await runtime.app.close();
    config.MC_AUTOSTART = before;
  }
});

after(async () => {
  await rm(dir, { recursive: true, force: true });
});
