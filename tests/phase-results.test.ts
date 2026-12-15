import { test } from "node:test";
import type { GoalModelJob } from "@mlcraft/core";
import {
  progressionChecks,
  progressionQualified,
} from "../apps/dashboard/lib/observation-progress.js";

test("1G must match all 2A metrics on the same test and unseen splits", () => {
  const report = {
    top1: 0.93,
    raw_top1: 0.8,
    raw_invalid_rate: 0.1,
    blocked_accuracy: 1,
  };
  const job = (stageId: string) =>
    ({
      id: stageId,
      stageId,
      status: "completed",
      datasetId: "data",
      evaluation: { splits: { test: { ...report }, ood_test: { ...report } } },
    }) as unknown as GoalModelJob;
  const state = job("phase1b"),
    base = job("phase1a");
  assert.equal(progressionQualified(state, [base]), true);
  state.evaluation!.splits.ood_test.raw_invalid_rate = 0.11;
  assert.equal(progressionChecks(state, base)[1].rows[2].pass, false);
  assert.equal(progressionQualified(state, [base]), false);
  state.evaluation!.splits.ood_test.raw_invalid_rate = 0;
  assert.equal(progressionQualified(state, [base]), true);
  assert.equal(
    progressionQualified(state, [{ ...base, datasetId: "other" }]),
    false,
  );
});
import assert from "node:assert/strict";
import {
  batchProgress,
  collectionEstimate,
  configuration,
  metricSupport,
  pairedProgress,
  queueResults,
  validationMetrics,
} from "../apps/dashboard/lib/phase-results.js";
import type { SegmentationJob } from "../apps/dashboard/lib/training-progress.js";

test("the current queue counts each qualified phase once and excludes pilot and synthetic jobs", () => {
  const steps = ["pilot", "synthetic", "fusion-a", "fusion-b", "temporal"].map(
    (key, i) => ({
      key,
      label: key,
      jobId: key,
      stage: ["2e", "2f", "2d", "2d", "2g"][i],
      status: "completed" as const,
    }),
  );
  const jobs = steps.map((s) => ({
    id: s.key,
    kind: "model",
    status: "completed",
    stage: s.stage,
    datasetId: s.key === "pilot" ? "other" : "main",
    validated: true,
    qualification: { passed: s.key !== "temporal" },
  })) as SegmentationJob[];
  const summary = queueResults(
    {
      steps,
      id: "q",
      status: "completed",
      createdAt: 1,
      updatedAt: 2,
      message: "",
      datasetId: "main",
      epochs: 5,
    },
    jobs,
  );
  assert.equal(summary.phases, 3);
  assert.equal(summary.qualified, 1);
  assert.equal(summary.results.size, 3);
  assert.equal(summary.results.get("temporal"), "Validated · below target");
});

test("collection estimate uses elapsed time only after a world has been saved", () => {
  const c = {
    startedAt: 1000,
    updatedAt: 61000,
    sources: ["world"],
    frames: 50,
    target: 6500,
    status: "collecting" as const,
  };
  assert.deepEqual(collectionEstimate(c), { rate: 50, remaining: "3 h" });
  assert.equal(collectionEstimate({ ...c, sources: [] }), undefined);
  assert.equal(collectionEstimate({ ...c, status: "paused" }), undefined);
  assert.equal(collectionEstimate({ ...c, frames: 6500 }), undefined);
});

const job: SegmentationJob = {
  id: "model",
  kind: "model",
  stage: "2b",
  createdAt: 0,
  status: "running",
  logs: [
    JSON.stringify({
      epoch: 1,
      validation: {
        loss: 0.4,
        examples: 20,
        iou: { terrain: 0.75, wood: 0.25, mob: null },
      },
    }),
    JSON.stringify({
      event: "perception_progress",
      phase: "train",
      current_epoch: 2,
      rows: 20,
      total: 100,
      seconds: 11,
    }),
    "unstructured message",
  ],
};
test("live row progress and previous validation remain distinct", () => {
  assert.deepEqual(batchProgress(job), {
    phase: "train",
    epoch: 2,
    rows: 20,
    total: 100,
    seconds: 11,
  });
  assert.deepEqual(validationMetrics(job), {
    loss: 0.4,
    examples: 20,
    mean_iou_present: 0.5,
  });
  assert.equal(
    batchProgress({
      ...job,
      logs: [...job.logs!, JSON.stringify({ event: "loading" })],
    }),
    undefined,
  );
});
test("recorded benchmarks preserve the completed fusion epoch and validation", () => {
  const current = {
    ...job,
    stage: "2d",
    epoch: 5,
    logs: [
      ...job.logs!,
      JSON.stringify({
        event: "paired_progress",
        phase: "training",
        network: "1G",
        current_epoch: 2,
        epochs: 5,
        rows: 25600,
        total: 75000,
      }),
    ],
  };
  assert.match(
    pairedProgress(current)!,
    /1G .* training .* Epoch 2 \/ 5 .* 25,600 \/ 75,000 rows/,
  );
  assert.equal(batchProgress(current), undefined);
  assert.equal(validationMetrics(current)?.loss, 0.4);
  assert.equal(pairedProgress({ ...current, status: "completed" }), undefined);
});

test("transfer and window labels identify the comparison being trained", () => {
  assert.match(
    configuration({ ...job, stage: "2g", window: 32, width: 128 })!,
    /32 frames .*128 hidden/,
  );
  assert.match(
    configuration({ ...job, stage: "2d", parents: ["x"], freeze: true })!,
    /Frozen/,
  );
  assert.match(
    configuration({ ...job, stage: "2d", parents: ["x"] })!,
    /Joint/,
  );
  assert.match(
    configuration({ ...job, stage: "2d", parents: [] })!,
    /From scratch/,
  );
});
test("zero support is visible along with measured class counts", () => {
  const evidence = {
    ...job,
    qualification: {
      passed: false,
      metrics: { player: null },
      thresholds: { player: 0.95 },
      support: { player_0: 120, player_1: 0, full_histories: 0 },
    },
  };
  assert.match(metricSupport(evidence, "player")!, /0 present .*120 absent/);
  assert.equal(
    metricSupport(evidence, "gain_over_persistence"),
    "0 full histories",
  );
});
