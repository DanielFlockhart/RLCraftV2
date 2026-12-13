import assert from "node:assert/strict";
import test from "node:test";
import type { GoalModelJob, Metric, Run } from "@mlcraft/core";
import {
  goalProgress,
  runStage,
  segmentationProgress,
  sessionName,
  skillProgress,
  stepScore,
  type Plan,
} from "../apps/dashboard/lib/training-progress.js";

const combat = {
  id: "active",
  status: "running",
  episode: 99,
  spec: {
    stage: "pvp",
    combat: "C5",
    combatDuel: true,
    episodes: 100,
    combatFullRunId: "plan",
  },
} as Run;

const plan: Plan = {
  id: "plan",
  status: "running",
  stageIndex: 1,
  updatedAt: "2026-01-01",
  stages: [{ session: "C4", lastWinRate: 0.7 }, { session: "C5" }],
};

test("route preview, locomotion, motor and combat runs to the corresponding trainer", () => {
  const motor = { spec: { stage: "motor", motor: "M7" } } as Run;
  assert.equal(runStage(motor), "phase3a");
  motor.spec.locomotion = "L1";
  assert.equal(runStage(motor), "phase3b");
  assert.equal(sessionName(motor), "L1");
  motor.spec.preview = true;
  assert.equal(runStage(motor), "phase0");
  assert.equal(runStage(combat), "phase3d");
  assert.equal(sessionName(combat), "C5 duel");
  assert.equal(runStage({ spec: { stage: "interaction" } } as Run), "phase3c");
  assert.equal(runStage({ spec: { stage: "movement" } } as Run), undefined);
});

test("weight recent outcomes by trial count and separate performance from run and plan progress", () => {
  const metrics = [
    { runId: "active", combat: { trials: 8, wins: 2 } },
    { runId: "active", combat: { trials: 2, wins: 2 } },
    { runId: "another", combat: { trials: 100, wins: 100 } },
    { runId: "active", reward: 12 },
  ] as Metric[];
  assert.deepEqual(skillProgress(combat, plan, metrics), {
    status: "running",
    detail: "C5 duel · 1 / 2 steps",
    metric: { label: "Recent win rate", rate: 0.4 },
  });
  assert.equal(
    skillProgress(combat, undefined, []).metric?.label,
    "Trial progress",
  );
  assert.equal(skillProgress(combat, undefined, []).metric?.rate, 0.99);
});

test("combat retries use the shared progress detail and keep the last score", () => {
  const progress = skillProgress(undefined, { ...plan, retryRequested: true }, []);
  assert.equal(progress.detail, "Retrying C5");
  assert.equal(progress.metric?.rate, 0.7);
});

test("a zero evaluation score takes priority over training wins, and unmeasured steps have no score", () => {
  assert.deepEqual(
    stepScore({ session: "C4", lastWinRate: 0.9, evaluationWinRate: 0 }),
    { label: "evaluation win rate", rate: 0 },
  );
  assert.equal(stepScore({ session: "M1" }), undefined);
});

test("retain saved scores and step counts outside the recent run window", () => {
  assert.deepEqual(skillProgress(undefined, plan, []).metric, {
    label: "C4 win rate",
    rate: 0.7,
  });
  const cancelled: Plan = {
    ...plan,
    status: "cancelled",
    stages: [{ session: "A0" }, { session: "A1" }],
  };
  assert.deepEqual(skillProgress(undefined, cancelled, []), {
    status: "cancelled",
    detail: "Step A1",
    metric: { label: "Full run steps", rate: 0.5, value: "1 / 2" },
  });
  assert.equal(skillProgress(undefined, undefined, []).metric, undefined);
});

test("zero scores are real results, and imports are distinct from trained models", () => {
  const goal = {
    status: "completed",
    parameters: { epochs: 10 },
    metrics: [{ epoch: 7, validation_top1: 0.8 }],
    evaluation: {
      epochs_completed: 7,
      splits: { test: { top1: 0 } },
    },
  } as unknown as GoalModelJob;
  assert.deepEqual(goalProgress(goal).metric, {
    label: "Top-1 test accuracy",
    rate: 0,
  });
  assert.equal(
    goalProgress({ ...goal, evaluation: undefined }).metric?.rate,
    0.8,
  );
  const job = {
    kind: "dataset",
    status: "completed",
    createdAt: 1,
    id: "data",
  } as const;
  assert.equal(segmentationProgress(job, 0.8).metric, undefined);
  assert.equal(
    segmentationProgress({ ...job, kind: "model" }, 0).metric?.rate,
    0,
  );
});
