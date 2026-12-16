import { test } from "node:test";
import assert from "node:assert/strict";
import type { CombatFullRun } from "@mlcraft/core";
import {
  createRotation,
  type SlotTarget,
} from "../apps/control/src/rotation.js";
import {
  rotationProgress,
  rotationSkillTask,
  updateBudget,
  type Paces,
  type Progress,
} from "../apps/control/src/rotation-budget.js";
import { createSkillPlan, skillTask } from "../apps/control/src/skill-plan.js";
import { Store } from "../apps/control/src/store.js";
import type { RotationTurn } from "../packages/core/src/training-rotation.js";

const minute = 60_000;
const normal: Progress = {
  planId: "a",
  completed: 0,
  total: 48,
  weak: false,
  maintenance: false,
};
const fresh = (phase: RotationTurn["phase"] = "3A"): RotationTurn => ({
  phase,
  baseMinutes: 120,
  remainingMs: 120 * minute,
  status: "waiting",
});

test("observed time and remaining qualifications determine the next visit with a cold start and a cap", () => {
  const paces: Paces = {};
  for (const phase of ["3A", "3B", "3C"] as const) {
    const turn = fresh(phase);
    updateBudget(turn, paces, { ...normal, planId: phase }, 120 * minute);
    assert.equal(turn.allocation?.kind, "normal");
    updateBudget(
      turn,
      paces,
      { ...normal, planId: phase, completed: phase === "3A" ? 1 : 2 },
      0,
    );
    assert.equal(turn.remainingMs, 120 * minute);
  }
  const behind = fresh();
  updateBudget(
    behind,
    paces,
    { ...normal, planId: "3A", completed: 1 },
    120 * minute,
  );
  assert.deepEqual(behind.allocation, { kind: "behind", minutes: 180 });
  const late = fresh();
  updateBudget(late, paces, { ...normal, planId: "3A", completed: 1 }, 0);
  assert.equal(late.remainingMs, 240 * minute);
  const replacement = fresh();
  updateBudget(replacement, paces, { ...normal, planId: "new" }, 0);
  assert.equal(replacement.allocation?.kind, "normal");
  assert.equal(paces["3A"]?.activeMs, 0);
});

test("two failed reviews reserve extra time for the trainer's weak exercise, released on qualification", () => {
  const p = createSkillPlan(
    "a",
    {
      network: "3A.1",
      step: 1,
      population: 256,
      agents: 32,
      seed: 42,
      tickMs: 100,
      ticksPerEpisode: 300,
      generations: 12,
    },
    0.8,
  );
  const failed = { step: 1, source: "f", scores: [] };
  p.champions = [{ step: 0, runId: "old", slot: 0, rate: 1 }];
  p.retention = {
    0: {
      round: 1,
      delta: -0.4,
      practice: true,
      reference: "r",
      challenger: "c",
      exercise: 0,
    },
  };
  p.history = [failed];
  assert.equal(rotationProgress(p).correction, undefined);
  p.history.push({ ...failed, source: "f2" });
  const progress = rotationProgress(p);
  assert.match(progress.correction!, /Remain stationary/);
  assert.equal(skillTask(p).rehearsal?.[0], 0);
  assert.equal(skillTask(p).revising, true);
  const turn = fresh(),
    paces: Paces = {};
  updateBudget(turn, paces, progress, 0);
  assert.equal(turn.allocation?.kind, "corrective");
  assert.equal(turn.remainingMs, 240 * minute);
  turn.remainingMs -= 150 * minute;
  p.champions.push({ step: 1, runId: "ok", slot: 0, rate: 1 });
  updateBudget(turn, paces, rotationProgress(p), 0);
  assert.equal(turn.remainingMs, 0);
  p.mixed = true;
  const maintenance = fresh();
  updateBudget(maintenance, paces, rotationProgress(p), 0);
  assert.equal(maintenance.remainingMs, 30 * minute);
  p.retention = undefined;
  const short = fresh();
  updateBudget(short, paces, rotationProgress(p), 0);
  assert.equal(short.remainingMs, 15 * minute);
});

test("a stalled lesson without exercise scores gets a targeted practice slot only in rotation", () => {
  const p = createSkillPlan(
    "c",
    {
      network: "3C.1",
      step: 2,
      population: 256,
      agents: 32,
      seed: 42,
      tickMs: 100,
      ticksPerEpisode: 400,
      generations: 12,
    },
    0.8,
  );
  p.history = ["first", "second"].map((source) => ({
    source,
    step: 2,
    scores: [],
  }));
  assert.equal(rotationSkillTask(p).revising, true);
  assert.deepEqual(rotationSkillTask(p).rehearsal, [2]);
  assert.equal(skillTask(p).revising, false);
  p.phase = "screen";
  assert.deepEqual(rotationSkillTask(p), skillTask(p));
});

test("combat distinguishes stalled reviews, duels and continuous maintenance", () => {
  const p = {
    id: "d",
    stageIndex: 0,
    stages: [
      { session: "C0", minWinRate: 0.7, failedReviews: 2 },
      { session: "C0", duel: true },
      { session: "C0", continuous: true },
    ],
  } as CombatFullRun;
  const progress = rotationProgress(p);
  assert.equal(progress.total, 2);
  assert.equal(progress.correction, "C0");
  p.stageIndex = 1;
  const turn = fresh("3D");
  const paces: Paces = {};
  updateBudget(turn, paces, rotationProgress(p), 0);
  assert.equal(turn.allocation?.kind, "normal");
  p.stageIndex = 2;
  updateBudget(turn, paces, rotationProgress(p), 0);
  assert.equal(turn.remainingMs, 15 * minute);
  turn.remainingMs -= minute;
  updateBudget(turn, paces, rotationProgress(p), 0);
  assert.equal(turn.remainingMs, 14 * minute);
});

test("fast server moves on after its own save, keeps the slow timer and restores both cursors", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  let now = 0,
    saving = false;
  const remoteTargets: SlotTarget[] = [];
  const setup = () =>
    createRotation(
      store,
      () => true,
      async (remote, target) => {
        if (remote) remoteTargets.push(target);
        if (target === "hold")
          return { status: saving && remote ? "saving" : "ready", saved: {} };
        return {
          status: "training",
          saved: {},
          progress: {
            ...normal,
            planId: target,
            maintenance: target === "3A",
            correction: target === "3B" ? "Walk" : undefined,
          },
        };
      },
      () => now,
    );
  let rotation = setup();
  const tick = async () => {
    now += 5000;
    await rotation.tick();
  };
  await rotation.command("start", { minutes: 120, parallel: 2 });
  await tick();
  await tick();
  for (let i = 0; i < 180; i++) await tick();
  assert.equal(rotation.status().current[0].remainingMs, 0);
  saving = true;
  await tick();
  assert.equal(remoteTargets.at(-1), "hold");
  saving = false;
  await tick();
  assert.deepEqual(
    rotation.status().current.map((i) => i.phase),
    ["3C", "3B"],
  );
  assert.deepEqual(rotation.status().next, ["3E", "3D"]);
  assert.equal(rotation.status().current[1].remainingMs, 225 * minute - 10000);
  await rotation.command("pause");
  await tick();
  rotation = setup();
  await rotation.command("resume");
  await tick();
  await tick();
  assert.equal(remoteTargets.at(-1), "3C");
  assert.equal(rotation.status().current[1].remainingMs, 225 * minute - 10000);
  await rotation.command("configure", { minutes: 120, parallel: 1 });
  await rotation.command("next");
  await tick();
  assert.deepEqual(
    rotation.status().current.map((i) => i.phase),
    ["3D"],
  );
  assert.deepEqual(rotation.status().next, ["3E"]);
});

test("upgrade preserves a legacy turn and enables adaptive allocation at the next switch", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  store.saveRotation("schedule", {
    state: "running",
    settings: { minutes: 120, parallel: 1 },
    paired: false,
    round: 3,
    current: [{ phase: "3G", remainingMs: 45000, status: "training" }],
    saved: {},
    next: ["3H"],
  });
  const rotation = createRotation(
    store,
    () => false,
    async (_, target) => ({
      status: target === "hold" ? "ready" : "training",
      saved: {},
      progress: { ...normal, maintenance: true },
    }),
  );
  await rotation.tick();
  assert.equal(rotation.status().current[0].remainingMs, 45000);
  await rotation.command("next");
  await rotation.tick();
  await rotation.tick();
  assert.equal(rotation.status().round, 3);
  assert.equal(rotation.status().current[0].phase, "3H");
  assert.equal(rotation.status().current[0].remainingMs, 15 * minute);
});
