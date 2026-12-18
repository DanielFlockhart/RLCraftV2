import {
  finalists,
  dropped,
  trainingBlock,
} from "../../../packages/core/src/neat-review.js";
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

export function nextPractice(plan: CombatFullRun) {
  const stage = plan.stages[plan.stageIndex];
  return Object.values(plan.retention ?? {})
    .filter(
      (r) =>
        r.practice &&
        (stage.continuous || r.reference.session !== stage.session),
    )
    .sort((a, b) => a.round - b.round)[0];
}

export function priorChampion(plan: CombatFullRun) {
  const stage = plan.stages[plan.stageIndex];
  const library = (plan.champions ?? []).filter(
    (c) => stage.duel || stage.continuous || c.session !== stage.session,
  );
  if (!library.length) return;
  if (stage.duel && plan.curriculum === "catalog")
    return plan.stages[plan.stageIndex - 1]?.champion ?? library.at(-1);
  if (!stage.duel && plan.curriculum === "catalog") {
    const weak = nextPractice(plan);
    if (weak && (plan.reviewCounter ?? 0) % 4 !== 0) return weak.reference;
    // Also revisit drops observed by older controllers, before rehearsal was available.
    const unresolved = plan.stages.find(
      (s) =>
        s.review?.prior &&
        s.review.prior.session !== stage.session &&
        (s.review.regressionDelta ?? 0) < -0.1 &&
        !plan.retention?.[s.review.prior.session],
    );
    if (unresolved) return unresolved.review!.prior;
    // Prefer the least recently tested eligible skill, including never-tested stages.
    return library
      .slice()
      .sort(
        (a, b) =>
          (plan.retention?.[a.session]?.round ?? 0) -
          (plan.retention?.[b.session]?.round ?? 0),
      )[0];
  }
  // Alternate the most recent skill and a full rotation of the library.
  const index = plan.reviewCounter ?? 0;
  return library[
    index % 2 === 0
      ? library.length - 1
      : Math.floor(index / 2) % library.length
  ];
}

// Alternate the previous rated duelist with a rotating earlier mob champion.
// Keep the pre-duel champion as a direct benchmark in every series.
export function leagueOpponents(plan: CombatFullRun): CombatChampion[] {
  const recent =
    plan.stages[plan.stageIndex - 1]?.champion ?? plan.champions?.at(-1);
  if (!recent) return [];
  // One place per encounter, represented by its most recent champion.
  const older = [...new Map((plan.champions ?? [])
    .filter(c=>c.runId!==recent.runId && c.session!==recent.session)
    .map(c=>[c.session,c])).values()];
  const played = plan.league?.results ?? [];
  const previous = played.at(-1);
  const blocks = new Set(played.map((r) => r.challenger)).size;
  if (blocks % 2 === 1 && previous) {
    const { runId, slot, session } = plan.league!.players[previous.challenger];
    if (runId !== recent.runId) return [recent, { runId, slot, session }];
  }
  return older.length
    ? [recent, older[Math.floor(blocks / 2) % older.length]]
    : [recent];
}

// A confirmed mob regression leaves the duel branch available to the
// league, but the next encounter inherits the qualified pre-duel lineage.
export function protectedTransfer(plan:CombatFullRun) {
  const stage=plan.stages[plan.stageIndex], review=stage?.review;
  if(plan.curriculum!=="catalog" || !stage?.duel || !review?.complete ||
     plan.pendingStageIndex!==plan.stageIndex+1 || !review.prior ||
     review.prior.session!==stage.session || !dropped(review.regressionDelta??0) ||
     !dropped(review.repeatDelta??0))return;
  return review.prior.runId;
}

export function duelTarget(
  start: number,
  base: number,
  limit: number,
  length: number,
) {
  const completed = Math.floor((base - start) / length);
  return Math.min(
    limit,
    start +
      (completed < 3
        ? trainingBlock(0)
        : completed + trainingBlock(completed)) *
        length,
  );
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
    { wins: number; trials: number; scenarioSeed: number; draws?: number }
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
      row.scenarioSeed !==
        run.spec.seed +
          (run.spec.combatOpponent ? Math.ceil(row.episode / 2) : row.episode) *
            37 ||
      row.panel !== run.spec.combatPanel ||
      row.scenario !== run.spec.combat
    )
      throw new Error("Invalid frozen panel trial");
    if (run.spec.combatOpponent) {
      const match = row.league;
      if (
        !match ||
        match.seat !== (row.episode - 1) % 2 ||
        ![match.wins, match.draws, match.losses].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ) ||
        match.wins + match.losses !== row.wins ||
        match.draws !== row.draws ||
        row.wins + match.draws !== row.trials / 2 ||
        rows.has(row.episode)
      )
        throw new Error("Invalid league result");
      rows.set(row.episode, {
        wins: match.wins,
        draws: match.draws,
        trials: row.trials / 2,
        scenarioSeed: row.scenarioSeed,
      });
    } else rows.set(row.episode, row);
  }
  if (rows.size !== run.spec.episodes)
    throw new Error("Incomplete frozen panel");
  const scores = [...rows.values()];
  return {
    runId: run.id,
    panel: run.spec.combatPanel!,
    ...(run.spec.combatOpponent
      ? { draws: scores.reduce((sum, r) => sum + r.draws!, 0) }
      : {}),
    slot: run.spec.combatCandidate,
    wins: scores.reduce((v, r) => v + r.wins, 0),
    trials: scores.reduce((v, r) => v + r.trials, 0),
    layouts: new Set(scores.map((r) => r.scenarioSeed % 16)).size,
  };
}

export function beginReview(
  plan: CombatFullRun,
  source: string,
  slots?: number[],
) {
  const stage = plan.stages[plan.stageIndex];
  stage.review = {
    source,
    round: (plan.reviewCounter ?? 0) + 1,
    prior: priorChampion(plan),
    candidates: finalists(slots),
    scores: [],
  };
  stage.evaluationRunId = undefined;
  stage.evaluationWinRate = undefined;
  if (stage.duel && plan.curriculum === "catalog") {
    stage.review.opponents = leagueOpponents(plan);
  }
}

export function recordMatch(
  plan: CombatFullRun,
  challenger: CombatChampion,
  opponent: CombatChampion,
  score: CombatPanelScore,
) {
  const league = (plan.league ??= { players: {}, results: [] });
  if (league.results.some((r) => r.runId === score.runId)) return;
  const key = (c: CombatChampion) => c.runId + "/" + (c.slot ?? "leader");
  const player = (c: CombatChampion) =>
    (league.players[key(c)] ??= {
      ...c,
      rating: 1500,
      wins: 0,
      draws: 0,
      losses: 0,
    });
  const a = player(challenger),
    b = player(opponent);
  const { wins, trials, draws = 0 } = score,
    losses = trials - wins - draws;
  const expected = 1 / (1 + 10 ** ((b.rating - a.rating) / 400));
  const change = Math.round(32 * ((wins + draws / 2) / trials - expected));
  a.rating += change;
  b.rating -= change;
  a.wins += wins;
  a.losses += losses;
  a.draws += draws;
  b.wins += losses;
  b.losses += wins;
  b.draws += draws;
  league.results.push({
    runId: score.runId,
    session: challenger.session,
    challenger: key(challenger),
    opponent: key(opponent),
    wins,
    losses,
    draws,
    change,
  });
}

export function reviewTask(plan: CombatFullRun) {
  const stage = plan.stages[plan.stageIndex];
  const review = stage.review!;
  const task = nextPanel(
    review,
    stage.session,
    stage.minWinRate,
    plan.curriculum === "catalog",
  );
  if (!task) {
    if (review.prior && review.regressionDelta !== undefined) {
      plan.retention ??= {};
      plan.retention[review.prior.session] = {
        round: review.round,
        reference: review.prior,
        delta: review.regressionDelta,
        repeat: review.repeatDelta,
        practice: dropped(review.repeatDelta ?? 0),
      };
    }
    for (const [i, opponent] of (review.opponents ?? []).entries()) {
      const score = review.scores.find(
        (s) => s.panel === (i === 0 ? "league" : "historical"),
      )!;
      recordMatch(
        plan,
        { session: stage.session, runId: review.source },
        opponent,
        score,
      );
    }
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
  const seed =
    (stage.seed +
      review.round * 7919 +
      (task.panel.startsWith("repeat") ? 4 * 37 : 0)) %
    2_000_000_000;
  return { ...task, seed };
}
