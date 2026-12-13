import type {
  CombatChampion,
  CombatPanel,
  CombatPanelScore,
  CombatReview,
  CombatSession,
} from "./index.js";
import { combatArena } from "./combat.js";

// Row 17 is excluded from selection and population validation. The four
// partitions below also have disjoint (spawn X, primary mob X) combinations.
export function panelArena(
  session: CombatSession,
  seed: number,
  panel: CombatPanel,
) {
  const arena = combatArena(session, seed);
  const { spawn, entities } = arena.blueprint;
  const lane =
    panel === "screen"
      ? 0
      : panel === "confirmA"
        ? 1
        : panel === "confirmB"
          ? 2
          : 3;
  spawn.z = 17;
  spawn.x = 1 + (seed % 16);
  // Independent lateral offsets and depth, with clearance for the second mob
  // and C11 cover. The episode stride of 37 visits eight different columns.
  const mob = entities[0].position;
  mob.x = 2 + ((lane + spawn.x) % 4) + 4 * (Math.floor(seed / 16) % 3);
  mob.z = 2 + (Math.floor(seed / 48) % 4);
  return arena;
}

type Task = {
  panel: CombatPanel;
  candidate: CombatChampion;
  episodes: number;
  opponent?: CombatChampion;
};
export function nextPanel(
  review: CombatReview,
  session: CombatSession,
  gate?: number,
  retest = false,
): Task | undefined {
  const scores = review.scores;
  const current = (slot?: number) => ({ runId: review.source, session, slot });
  const find = (panel: CombatPanel) => scores.find((s) => s.panel === panel);
  if (gate !== undefined) {
    const screens = scores.filter((s) => s.panel === "screen");
    for (const slot of review.candidates)
      if (!screens.some((s) => s.slot === slot))
        return { panel: "screen", candidate: current(slot), episodes: 4 };
    const best = screens.reduce((a, b) => (rate(a) >= rate(b) ? a : b));
    review.selected = best.slot;
    if (rate(best) >= gate) {
      for (const panel of ["confirmA", "confirmB"] as const)
        if (!find(panel))
          return { panel, candidate: current(review.selected), episodes: 8 };
      const a = find("confirmA")!,
        b = find("confirmB")!;
      review.spread = Math.abs(rate(a) - rate(b));
      review.interval = wilson(a.wins + b.wins, a.trials + b.trials);
      review.passed = (a.wins + b.wins) / (a.trials + b.trials) >= gate;
    } else review.passed = false;
  }
  // Paired regression on the same layouts. No prior-stage scores enter fitness.
  if (review.prior) {
    if (!find("reference"))
      return { panel: "reference", candidate: review.prior, episodes: 4 };
    if (!find("regression"))
      return {
        panel: "regression",
        candidate: {
          ...current(review.selected),
          session: review.prior.session,
        },
        episodes: 4,
      };
    review.regressionDelta =
      rate(find("regression")!) - rate(find("reference")!);
    if (retest && review.regressionDelta < -0.1 - Number.EPSILON) {
      if (!find("repeatReference"))
        return {
          panel: "repeatReference",
          candidate: review.prior,
          episodes: 4,
        };
      if (!find("repeatRegression"))
        return {
          panel: "repeatRegression",
          candidate: {
            ...current(review.selected),
            session: review.prior.session,
          },
          episodes: 4,
        };
      review.repeatDelta =
        rate(find("repeatRegression")!) - rate(find("repeatReference")!);
    }
  }
  for (const [i, opponent] of (review.opponents ?? []).entries()) {
    const panel = i === 0 ? "league" : "historical";
    if (!find(panel))
      return { panel, opponent, candidate: current(), episodes: 4 };
  }
  review.complete = true;
}

const rate = (s: CombatPanelScore) => s.wins / s.trials;
export function reviewRate(review: CombatReview) {
  const confirmations = review.scores.filter((s) =>
    s.panel.startsWith("confirm"),
  );
  if (confirmations.length === 2)
    return (
      confirmations.reduce((v, s) => v + s.wins, 0) /
      confirmations.reduce((v, s) => v + s.trials, 0)
    );
  return Math.max(
    0,
    ...review.scores.filter((s) => s.panel === "screen").map(rate),
  );
}

// Descriptive interval only. Agents in a batch share a layout.
export function wilson(wins: number, trials: number): [number, number] {
  const z = 1.96,
    p = wins / trials,
    denom = 1 + (z * z) / trials;
  const centre = (p + (z * z) / (2 * trials)) / denom;
  const half =
    (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * trials)) / trials)) / denom;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

export type DuelBatch = {
  generation: number;
  batch: number;
  scenarioIndex: number;
  trials: number;
  wins: number;
  zeroDamageTimeouts: number;
  damagingTrials?: number;
};
export function duelProgress(
  rows: DuelBatch[],
  generation: number,
  population: number,
  generations: number,
) {
  // Only the two training scenarios can influence the amount of training.
  const sums = new Map<
    number,
    { trials: number; wins: number; zero: number }
  >();
  const batches = new Map<string, DuelBatch>();
  for (const r of rows)
    if (
      r.generation > generation - 3 &&
      r.generation <= generation &&
      r.scenarioIndex <= 2
    )
      batches.set([r.generation, r.batch, r.scenarioIndex].join("/"), r);
  for (const r of batches.values()) {
    const sum = sums.get(r.generation) ?? { trials: 0, wins: 0, zero: 0 };
    sum.trials += r.trials;
    sum.wins += r.wins;
    sum.zero +=
      r.damagingTrials === undefined
        ? r.zeroDamageTimeouts
        : r.trials - r.damagingTrials;
    sums.set(r.generation, sum);
  }
  const window = [generation - 2, generation - 1, generation].map((g) =>
    sums.get(g),
  );
  if (
    generations < 3 ||
    window.some(
      (s) => !s || s.trials !== population * 2 || !Number.isFinite(s.zero),
    )
  )
    return;
  const [base, mid, last] = window.map((s) => ({
    contact: 1 - s!.zero / s!.trials,
    decisive: (2 * s!.wins) / s!.trials,
  }));
  const improving =
    (mid.contact + last.contact) / 2 >= base.contact + 0.02 ||
    (mid.decisive + last.decisive) / 2 >= base.decisive + 0.005;
  return { generations, ...last, improving, stopped: !improving };
}
