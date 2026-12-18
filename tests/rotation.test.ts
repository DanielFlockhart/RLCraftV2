import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempDisposable,
  mkdir,
  writeFile,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import {
  createRotation,
  type SlotTarget,
} from "../apps/control/src/rotation.js";
import { createSlot } from "../apps/control/src/rotation-slot.js";
import { Store } from "../apps/control/src/store.js";
import type { Scheduler } from "../apps/control/src/scheduler.js";
import type { Run, Metric } from "@mlcraft/core";
import {
  rotationPhases,
  secondaryPhase,
} from "../packages/core/src/training-rotation.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import {
  stageSkillCommit,
  finishCombatCommit,
} from "../apps/control/src/combat-commit.js";
import { recoverySpec } from "../apps/control/src/recovery.js";

test("two servers rotate all phases in order, wait for saves, persist remaining time and switch parallelism", async (t) => {
  const db = new Store(":memory:");
  t.after(() => db.close());
  let now = 0,
    offline = false,
    saving = false;
  const slots = new Map<boolean, SlotTarget>();
  function setup() {
    return createRotation(
      db,
      () => true,
      async (remote, target) => {
        if (remote && offline) throw Error("offline");
        slots.set(remote, target);
        if (target === "release") return { status: "released", saved: {} };
        if (target === "hold")
          return { status: saving ? "saving" : "ready", saved: {} };
        assert.equal(secondaryPhase(target), remote);
        return { status: "training", saved: {} };
      },
      () => now,
    );
  }
  let rotation = setup();
  const tick = async () => {
    now += 5000;
    await rotation.tick();
  };
  await rotation.command("start", { parallel: 2, minutes: 1 });
  await assert.rejects(rotation.command("start", { parallel: 2, minutes: 1 }));
  await tick();
  for (let i = 0; i < 12; i += 2) {
    await tick();
    assert.deepEqual(
      [slots.get(true), slots.get(false)],
      rotationPhases.slice(i, i + 2),
    );
    for (let n = 0; n < 12; n++) await tick();
    saving = true;
    await tick();
    assert.equal(rotation.status().current[0].phase, rotationPhases[i]);
    saving = false;
    await tick();
  }
  assert.equal(rotation.status().round, 2);
  await tick();
  await tick();
  await rotation.command("pause");
  await tick();
  rotation = setup();
  now += 500000;
  assert.equal(rotation.status().state, "paused");
  assert.equal(rotation.status().current[0].remainingMs, 55000);
  await rotation.command("resume");
  await tick();
  await tick();
  await rotation.command("configure", { parallel: 1, minutes: 60 });
  await rotation.command("next");
  offline = true;
  await tick();
  assert.match(rotation.status().error!, /offline/);
  assert.equal(rotation.status().state, "switching");
  offline = false;
  await tick();
  await tick();
  assert.equal(slots.get(true), "3C");
  assert.equal(slots.get(false), "hold");
  assert.equal(rotation.status().current[0].remainingMs, 3600000);
  await rotation.command("stop");
  await tick();
  assert.equal(rotation.status().state, "stopped");
});

test("parking a partial population, switching phases and resuming reproduces uninterrupted learning", async (t) => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "rotation-"));
  const store = new Store(":memory:");
  t.after(() => store.close());
  const artifacts = join(tmp.path, "runs");
  const scheduler = {
    hasMinecraftWorkers: () => false,
    park: (id: string) =>
      store.saveRun({ ...store.getRun(id)!, status: "paused" }),
    action: (id: string) =>
      store.saveRun({ ...store.getRun(id)!, status: "cancelled" }),
  } as unknown as Scheduler;
  const setup = () =>
    createSlot({
      store,
      scheduler,
      artifacts,
      data: tmp.path,
      maxAgents: 32,
      drain: async () => {},
      booting: () => false,
      accepts: () => true,
    });
  let slot = setup();
  await slot.sync("hold");
  await slot.sync("3A");
  const plan = store.skillPlans()[0];
  const id = randomUUID();
  plan.current = id;
  store.saveSkillPlan(plan);
  const spec = {
    stage: "skill",
    mode: "minecraft",
    component: "pipeline",
    agents: 32,
    episodes: 24,
    seed: 42,
    ticksPerEpisode: 300,
    tickMs: 100,
    skill: { ...plan.settings, planId: plan.id, segment: 0 },
  } as Run["spec"];
  const learner = new MotorNeat(spec, artifacts);
  const step = (model: MotorNeat) => {
    for (let i = 0; i < 32; i++) {
      model.assign(i);
      model.observe(i, i, true);
    }
    model.endEpisode();
  };
  step(learner);
  const dir = join(artifacts, id);
  await mkdir(dir, { recursive: true });
  const cp = { ...learner.checkpoint(), runId: id, seed: 42 };
  await finishCombatCommit(
    dir,
    await stageSkillCommit(
      dir,
      cp,
      {
        runId: id,
        at: 1,
        episode: 1,
        kind: "interaction-trial",
        interaction: { trials: 32 },
      } as Metric,
      '{"episode":1}\n',
      '{"episode":1}\n',
    ),
  );
  store.saveRun({ id, spec, episode: 1, status: "running" } as Run);
  for (let j = 0; j < 3; j++) await slot.sync("hold");
  assert.equal(store.skillPlans()[0].status, "paused");
  assert.equal(store.getRun(id)?.status, "cancelled");
  await slot.sync("3E");
  await slot.sync("hold");
  slot = setup();
  const path = join(dir, "checkpoint.json");
  const bytes = await readFile(path);
  await writeFile(path, "{}");
  await assert.rejects(slot.sync("3A"), /verified/);
  await writeFile(path, bytes);
  await slot.sync("3A");
  await slot.sync("3A");
  assert.equal(store.skillPlans().length, 2);
  assert.equal(
    store.skillPlans().find((p) => p.id === plan.id)?.status,
    "running",
  );
  const resumed = recoverySpec(store.getRun(id)!, cp);
  const copy = new MotorNeat(
    { ...resumed, motorResume: resumed.skill?.resume },
    artifacts,
  );
  for (let i = 1; i < 24; i++) {
    step(copy);
    step(learner);
  }
  assert.deepEqual(
    copy.checkpoint().population,
    learner.checkpoint().population,
  );
  assert.deepEqual(
    copy.checkpoint().resumeState,
    learner.checkpoint().resumeState,
  );
});

test("combat can rotate after a failed launch with no committed episode, but a damaged journal still blocks the switch", async (t) => {
  await using tmp = await mkdtempDisposable(
    join(tmpdir(), "rotation-failure-"),
  );
  const store = new Store(":memory:");
  t.after(() => store.close());
  const artifacts = join(tmp.path, "runs");
  const slot = createSlot({
    store,
    artifacts,
    data: tmp.path,
    maxAgents: 32,
    scheduler: { hasMinecraftWorkers: () => false } as unknown as Scheduler,
    drain: async () => {},
    booting: () => false,
    accepts: () => true,
  });
  await slot.sync("hold");
  await slot.sync("3D");
  const plan = store.combatFullRuns()[0];
  const id = randomUUID();
  plan.stages[0].runIds.push(id);
  store.saveCombatFullRun(plan);
  store.saveRun({
    id,
    status: "failed",
    episode: 0,
    spec: {
      mode: "minecraft",
      stage: "pvp",
      component: "pipeline",
      combatFullRunId: plan.id,
    },
  } as Run);
  assert.equal((await slot.sync("hold")).status, "ready");
  await slot.sync("3D");
  const dir = join(artifacts, id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "combat-commit.json"), "{}");
  await assert.rejects(slot.sync("hold"), /identity mismatch/);
});
