import type {
  CombatChampion,
  CombatFullRun,
  CombatPanelScore,
  Run,
} from "@mlcraft/core";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { combatTrialPlan } from "../../../packages/core/src/combat.js";
import {
  duelProgress,
  nextPanel,
  reviewRate,
  type DuelBatch,
} from "../../../packages/core/src/combat-review.js";

export function remember(plan: CombatFullRun, candidate: CombatChampion) {
  const library = (plan.champions ??= []);
  if (
    !library.some(
      (c) => c.runId === candidate.runId && c.slot === candidate.slot,
    )
  )
    library.push(candidate);
}

export function priorChampion(plan: CombatFullRun) {
  const stage = plan.stages[plan.stageIndex];
  const library = (plan.champions ?? []).filter(
    (c) => stage.duel || stage.continuous || c.session !== stage.session,
  );
  if (!library.length) return;
  // Alternate the most recent skill and a full rotation of the library.
  const index = plan.reviewCounter ?? 0;
  return library[
    index % 2 === 0
      ? library.length - 1
      : Math.floor(index / 2) % library.length
  ];
}

export function duelTarget(
  start: number,
  base: number,
  limit: number,
  length: number,
) {
  const completed = Math.floor((base - start) / length);
  return Math.min(limit, start + (completed < 3 ? 3 : completed + 2) * length);
}

export async function assessDuels(root: string, plan: CombatFullRun, run: Run) {
  const stage = plan.stages[plan.stageIndex];
  const { episodesPerEvolution: length, population } = combatTrialPlan(
    1,
    stage.agents,
    stage.population,
  );
  const start = stage.startEpisode ?? 0;
  const generations = (run.spec.episodes - start) / length;
  if (generations < 3 || stage.duelProgress?.generations === generations)
    return;
  const rows: DuelBatch[] = [];
  for (const id of stage.runIds.slice(stage.runStartIndex ?? 0)) {
    try {
      const text = await readFile(
        resolve(root, id, "combat-trials.jsonl"),
        "utf8",
      );
      for (const line of text.split("\n").filter(Boolean))
        rows.push(JSON.parse(line));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  stage.duelProgress = duelProgress(
    rows,
    run.spec.episodes / length,
    population,
    generations,
  );
}

export async function panelScore(
  root: string,
  run: Run,
): Promise<CombatPanelScore> {
  const text = await readFile(
    resolve(root, run.id, "combat-trials.jsonl"),
    "utf8",
  );
  const rows = new Map<
    number,
    { wins: number; trials: number; scenarioSeed: number }
  >();
  for (const line of text.split("\n").filter(Boolean)) {
    const row = JSON.parse(line);
    if (
      !Number.isInteger(row.episode) ||
      row.episode < 1 ||
      row.episode > run.spec.episodes ||
      !Number.isInteger(row.wins) ||
      row.wins < 0 ||
      row.wins > row.trials ||
      row.trials !== run.spec.agents ||
      row.scenarioSeed !== run.spec.seed + row.episode * 37 ||
      row.panel !== run.spec.combatPanel ||
      row.scenario !== run.spec.combat
    )
      throw new Error("Invalid frozen panel trial");
    rows.set(row.episode, row);
  }
  if (rows.size !== run.spec.episodes)
    throw new Error("Incomplete frozen panel");
  const scores = [...rows.values()];
  return {
    runId: run.id,
    panel: run.spec.combatPanel!,
    slot: run.spec.combatCandidate,
    wins: scores.reduce((v, r) => v + r.wins, 0),
    trials: scores.reduce((v, r) => v + r.trials, 0),
    layouts: new Set(scores.map((r) => r.scenarioSeed % 16)).size,
  };
}

export function beginReview(
  plan: CombatFullRun,
  source: string,
  finalists?: number[],
) {
  const stage = plan.stages[plan.stageIndex];
  stage.review = {
    source,
    round: (plan.reviewCounter ?? 0) + 1,
    prior: priorChampion(plan),
    candidates: finalists?.length ? finalists : [0],
    scores: [],
  };
  stage.evaluationRunId = undefined;
  stage.evaluationWinRate = undefined;
}

export function reviewTask(plan: CombatFullRun) {
  const stage = plan.stages[plan.stageIndex];
  const review = stage.review!;
  const task = nextPanel(review, stage.session, stage.minWinRate);
  if (!task) {
    if (stage.minWinRate !== undefined)
      stage.evaluationWinRate = reviewRate(review);
    plan.reviewCounter = review.round;
    if (review.passed) {
      stage.champion = {
        runId: review.source,
        slot: review.selected,
        session: stage.session,
      };
      remember(plan, stage.champion);
    }
    return;
  }
  // Give all screen candidates the same starts. Both reference and challenger
  // see the identical regression panel. Never reuse a failed confirmation round.
  const seed = (stage.seed + review.round * 7919) % 2_000_000_000;
  return { ...task, seed };
}
