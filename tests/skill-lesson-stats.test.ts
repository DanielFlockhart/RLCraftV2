import { test } from "node:test";
import assert from "node:assert/strict";
import type { Run } from "@mlcraft/core";
import type { SkillScore } from "../packages/core/src/skill-plan.js";
import { createSkillPlan } from "../apps/control/src/skill-plan.js";
import {
  lessonRuns,
  lessonTotals,
  performanceRuns,
  readLessonStats,
  reviewEvidence,
} from "../apps/dashboard/lib/skill-lesson-stats.js";

function plan() {
  return createSkillPlan(
    "current",
    {
      network: "3C.1",
      generalist: true,
      step: 0,
      agents: 32,
      population: 256,
      generations: 12,
      ticksPerEpisode: 400,
      tickMs: 100,
      seed: 42,
    },
    0.8,
  );
}

test("lesson cards separate held-out trials, weight partial batches and use local generation numbers", () => {
  const lines = (rows: object[]) =>
    rows.map((r) => JSON.stringify(r)).join("\n");
  const first = readLessonStats(
    lines([
      { episode: 73, trials: 32, successes: 16, heldOut: false },
      { episode: 74, trials: 8, successes: 8, heldOut: false },
      { episode: 75, trials: 32, successes: 11, heldOut: true },
      { episode: 75, trials: 32, successes: 11, heldOut: true },
    ]) + '\n{"episode":',
    lines([{ generation: 4, generationMeanFitness: 0 }]),
  );
  const second = readLessonStats(
    "",
    lines([
      { generation: 4, generationMeanFitness: 0 },
      { generation: 5, generationMeanFitness: -1.25 },
    ]),
  );
  const summary = lessonTotals([first, second]);
  assert.deepEqual(summary.training, { wins: 24, trials: 40 });
  assert.deepEqual(summary.heldOut, { wins: 11, trials: 32 });
  assert.equal(summary.batches, 3);
  assert.deepEqual(summary.points, [
    { stageGeneration: 1, fitness: 0 },
    { stageGeneration: 2, fitness: -1.25 },
  ]);
});

test("reviews require both frozen panels, exclude screens and retain the previous-lesson comparison", () => {
  const p = plan();
  const score = (panel: SkillScore["panel"], wins: number): SkillScore => ({
    panel,
    runId: panel,
    wins,
    trials: 10,
    slot: 1,
  });
  p.scores = [score("screen", 10), score("confirmA", 7)];
  assert.equal(reviewEvidence(p, 0).confirmed, undefined);
  p.scores.push(
    score("confirmB", 9),
    score("reference", 10),
    score("regression", 8),
  );
  p.history.push({ step: 0, source: "candidate", scores: p.scores });
  const summary = reviewEvidence(p, 0);
  assert.equal(summary.confirmed, 0.8);
  assert.equal(summary.reviews.length, 1);
  assert.equal(Math.round(summary.delta! * 100), -20);
  assert.equal(reviewEvidence(p, 1).reviews.length, 0);
});

test("cards isolate the current Full Run from other plans, mixed practice, evaluations and branches", () => {
  const run = (id: string, skill: object = {}, component = "pipeline") =>
    ({
      id,
      createdAt: id,
      spec: {
        component,
        skill: { step: 0, generalist: true, planId: "current", ...skill },
      },
    }) as Run;
  const runs = [
    run("a", { planId: "past" }),
    run("b"),
    run("c", { mixed: true }),
    run("d", { step: 1, planId: "past" }),
    run("e", { generalist: false }),
    run("f", {}, "evaluation"),
    run("g"),
  ];
  assert.deepEqual(
    lessonRuns(runs, plan(), 0).map((r) => r.id),
    ["b", "g"],
  );
  assert.deepEqual(lessonRuns(runs, plan(), 1), []);
  const manual = [
    run("h", { planId: undefined }),
    run("i", { planId: undefined, resume: "h" }),
  ];
  assert.deepEqual(lessonRuns([...runs, ...manual], undefined, 0), manual);
});

test("performance follows the selected lesson and its frozen source across all generalist stages", () => {
  for (const letter of "ABCEFGHIJKL") {
    const run = (id: string, skill: object = {}, component = "pipeline") =>
      ({
        id,
        createdAt: id,
        spec: {
          component,
          skill: {
            network: "3" + letter + ".1",
            generalist: true,
            step: 1,
            planId: "one",
            ...skill,
          },
        },
      }) as Run;
    const a = run("a"),
      b = run("b"),
      mixed = run("mixed", { mixed: true });
    const frozen = run("evaluation", { source: "b" }, "evaluation");
    const all = [
      b,
      frozen,
      run("other", { planId: "two" }),
      a,
      mixed,
      run("previous", { step: 0 }),
      run("branch", { generalist: false }),
    ];
    assert.deepEqual(performanceRuns(all, b), [a, b]);
    assert.deepEqual(performanceRuns(all, frozen), [a, b]);
    assert.deepEqual(performanceRuns(all, mixed), [mixed]);
    assert.deepEqual(performanceRuns([frozen], frozen), []);
    const first = run("first", { planId: undefined });
    const next = run("next", { planId: undefined, resume: "first" });
    const transfer = run("transfer", {
      planId: undefined,
      resume: "next",
      transfer: true,
    });
    assert.deepEqual(performanceRuns([first, next, transfer], next), [
      first,
      next,
    ]);
    assert.deepEqual(performanceRuns([first, next, transfer], transfer), [
      transfer,
    ]);
  }
});

test("average fitness never substitutes a best score or reward for a missing mean", () => {
  const stats = readLessonStats(
    "",
    [
      { generation: 1, generationBestFitness: 7, meanReward: 2 },
      { generation: 2, generationMeanFitness: null },
      { generation: 3, generationMeanFitness: 0 },
      { generation: 4, generationMeanFitness: -2.5 },
    ]
      .map((row) => JSON.stringify(row))
      .join("\n"),
  );
  assert.deepEqual(
    stats.fitness.map((row) => row.generationMeanFitness),
    [0, -2.5],
  );
});
