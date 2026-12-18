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

test("rewards sustained passes, tracks the rate and scales to the configured cap", () => {
  const paces: Paces = {};
  const turn = fresh();
  updateBudget(turn, paces, normal, 0);
  assert.equal(turn.allocation?.minutes, 120);
  turn.remainingMs -= 90 * minute;
  updateBudget(
    turn,
    paces,
    { ...normal, completed: 2, streak: 2 },
    90 * minute,
  );
  assert.equal(turn.allocation?.minutes, 360);
  assert.equal(turn.remainingMs, 270 * minute);
  updateBudget(turn, paces, { ...normal, completed: 2, streak: 2 }, 0);
  assert.equal(turn.remainingMs, 270 * minute);
  const replacement = fresh();
  updateBudget(
    replacement,
    paces,
    { ...normal, planId: "other", streak: 2 },
    0,
  );
  assert.equal(paces["3A"]?.activeMs, 0);
  assert.equal(replacement.allocation?.minutes, 240);
  const long = { ...fresh(), baseMinutes: 900, remainingMs: 900 * minute };
  updateBudget(long, {}, { ...normal, streak: 3 }, 0);
  assert.equal(long.allocation?.minutes, 1440);
});

test("improving reviews beat correction and maintenance takes priority", () => {
  const plan = createSkillPlan(
    "g",
    {
      network: "3G.1",
      step: 0,
      agents: 32,
      population: 256,
      seed: 42,
      tickMs: 100,
      ticksPerEpisode: 600,
      generations: 12,
    },
    0.8,
  );
  for (const wins of [40, 47, 60, 60]) {
    plan.history.push({
      step: 0,
      source: String(plan.history.length),
      scores: [{ slot: 0, runId: "r", panel: "screen", wins, trials: 100 }],
    });
    const turn = fresh("3G");
    updateBudget(turn, {}, rotationProgress(plan), 0);
    assert.equal(
      turn.allocation?.minutes,
      [120, 180, 240, 60][plan.history.length - 1],
    );
  }
  plan.mixed = true;
  const turn = fresh("3G");
  updateBudget(turn, {}, rotationProgress(plan, 0.4), 0);
  assert.equal(turn.allocation?.minutes, 15);
});

test("a module exam extends a turn only to a bounded total, with no timer refill", () => {
  const plan = createSkillPlan(
    "e",
    {
      network: "3E.1",
      step: 6,
      agents: 32,
      population: 256,
      seed: 42,
      tickMs: 100,
      ticksPerEpisode: 300,
      generations: 12,
    },
    0.8,
  );
  const turn = fresh("3E");
  updateBudget(turn, {}, rotationProgress(plan), 0);
  assert.equal(turn.allocation?.kind, "exam");
  turn.remainingMs = 30 * minute;
  plan.step++;
  updateBudget(turn, {}, rotationProgress(plan), 0);
  assert.equal(turn.remainingMs, 30 * minute);
  plan.step++;
  updateBudget(turn, {}, rotationProgress(plan), 0);
  assert.equal(turn.remainingMs, 0);
});

test("two flat reviews shorten the next turn and target the weak exercise", () => {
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
  assert.equal(turn.remainingMs, 60 * minute);
  turn.remainingMs -= 30 * minute;
  p.champions.push({ step: 1, runId: "ok", slot: 0, rate: 1 });
  updateBudget(turn, paces, rotationProgress(p), 0);
  assert.equal(turn.remainingMs, 90 * minute);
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
  assert.equal(rotation.status().current[1].remainingMs, 45 * minute - 10000);
  await rotation.command("pause");
  await tick();
  rotation = setup();
  await rotation.command("resume");
  await tick();
  await tick();
  assert.equal(remoteTargets.at(-1), "3C");
  assert.equal(rotation.status().current[1].remainingMs, 45 * minute - 10000);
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

test("repeated worker failures suspend one phase after a verified handoff and survive restart", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  let at = 100,
    saving = false,
    blocked = false;
  const setup = () =>
    createRotation(
      store,
      () => true,
      async (remote, target) => {
        if (target === "hold") {
          if (remote && blocked) throw Error("checkpoint mismatch");
          return { status: remote && saving ? "saving" : "ready", saved: {} };
        }
        if (target === "3A")
          return {
            status: "preparing",
            saved: {},
            progress: { ...normal, retryAt: at },
            error: "Craft timed out. Retrying in 30 seconds.",
          };
        return {
          status: "training",
          saved: {},
          progress: { ...normal, planId: target },
        };
      },
    );
  let rotation = setup();
  await rotation.command("start", { minutes: 120, parallel: 2 });
  await rotation.tick();
  await rotation.tick();
  await rotation.tick();
  assert.equal(rotation.status().suspended?.["3A"], undefined);
  at++;
  await rotation.tick();
  assert.match(rotation.status().suspended?.["3A"]?.reason ?? "", /Craft/);
  blocked = true;
  await rotation.tick();
  assert.match(rotation.status().error ?? "", /checkpoint mismatch/);
  assert.equal(rotation.status().current[0].phase, "3A");
  blocked = false;
  saving = true;
  await rotation.tick();
  assert.equal(rotation.status().current[0].phase, "3A");
  saving = false;
  await rotation.tick();
  rotation = setup();
  assert.deepEqual(
    rotation.status().current.map((i) => i.phase),
    ["3C", "3B"],
  );
  for (let i = 0; i < 6; i++) {
    await rotation.command("next");
    await rotation.tick();
    assert(!rotation.status().current.some((t) => t.phase === "3A"));
  }
  await rotation.command("retry", undefined, "3A");
  assert.equal(rotation.status().suspended?.["3A"], undefined);
  assert(rotation.status().next.includes("3A"));
});

test("held-out trends group complete generations across resumed batches and exclude evaluation", (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const add = (
    id: string,
    episode: number,
    successes: number,
    heldOut = true,
  ) => {
    store.metric({
      kind: "interaction-trial",
      runId: id,
      episode,
      at: episode,
      interaction: { trials: 2, successes, heldOut },
    } as import("@mlcraft/core").Metric);
  };
  for (const id of ["a", "b", "eval"]) {
    store.saveRun({
      id,
      status: "completed",
      spec: {
        component: id === "eval" ? "evaluation" : "pipeline",
        agents: 2,
        skill: { step: 0, planId: "g" },
      },
    } as import("@mlcraft/core").Run);
  }
  for (let i = 0; i < 6; i++) {
    add("a", 6 * i + 1, 2, false);
    add("a", 6 * i + 5, i >= 3 ? 2 : 1);
    add("b", 6 * i + 6, i >= 3 ? 2 : 1);
    add("eval", 6 * i + 6, 0);
  }
  add("b", 41, 0);
  assert.equal(store.heldOutGain("g", 0, false, 2, 4), 0.5);
  assert.equal(store.heldOutGain("g", 1, false, 2, 4), undefined);
});

test("no eligible phases parks both servers and a retry restores only its own server", async (t) => {
  const store = new Store(":memory:");
  t.after(() => store.close());
  const phases = (await import("../packages/core/src/training-rotation.js"))
    .rotationPhases;
  const suspended = Object.fromEntries(
    phases.slice(2).map((phase) => [phase, { at: 1, reason: "offline" }]),
  );
  store.saveRotation("schedule", {
    state: "running",
    round: 4,
    paired: true,
    suspended,
    settings: { minutes: 120, parallel: 2 },
    current: [fresh("3A"), fresh("3B")],
    next: [],
    saved: {},
  });
  let at = 1;
  let saving = true;
  const rotation = createRotation(
    store,
    () => true,
    async (remote, target) => {
      if (target === "hold")
        return { status: remote && saving ? "saving" : "ready", saved: {} };
      return {
        status: "preparing",
        saved: {},
        error: "setup failed",
        progress: { ...normal, step: 2, retryAt: at },
      };
    },
  );
  await rotation.tick();
  at++;
  await rotation.tick();
  await rotation.tick();
  assert.deepEqual(
    rotation.status().current.map((t) => t.phase),
    ["3A"],
  );
  saving = false;
  await rotation.tick();
  assert.equal(rotation.status().state, "paused");
  assert.deepEqual(rotation.status().next, []);
  await assert.rejects(rotation.command("resume"));
  await rotation.command("retry", undefined, "3E");
  await rotation.command("resume");
  await rotation.tick();
  assert.deepEqual(
    rotation.status().current.map((t) => t.phase),
    ["3E"],
  );
  await rotation.command("retry", undefined, "3B");
  assert.deepEqual(
    rotation.status().current.map((t) => t.phase),
    ["3E", "3B"],
  );
});

test("legacy allocations keep their remaining time while the next visit uses new measurements", () => {
  const old: RotationTurn = {
    ...fresh(),
    allocation: { kind: "corrective", minutes: 240, target: "Walk" },
    remainingMs: 31415,
  };
  updateBudget(old, {}, { ...normal, review: "1", correction: "Walk" }, 5000);
  assert.equal(old.remainingMs, 31415);
  const replacement = fresh();
  updateBudget(
    replacement,
    {},
    { ...normal, review: "1", correction: "Walk" },
    0,
  );
  assert.equal(replacement.remainingMs, 60 * minute);
});

test("combat improvement takes priority over two failed reviews without counting a stage as passed", () => {
  const plan = {
    id: "d",
    stageIndex: 0,
    stages: [{ session: "C2", minWinRate: 0.7, failedReviews: 2 }],
  } as CombatFullRun;
  const turn = fresh("3D");
  const progress = rotationProgress(plan, 0.08);
  updateBudget(turn, {}, progress, 0);
  assert.equal(progress.completed, 0);
  assert.equal(turn.allocation?.kind, "improving");
  assert.equal(turn.remainingMs, 180 * minute);
  plan.stages[0].failedReviews = 3;
  turn.remainingMs -= 20 * minute;
  updateBudget(turn, {}, rotationProgress(plan, 0), 0);
  assert.equal(turn.remainingMs, 40 * minute);
});
