type Score = { wins: number; trials: number };
export const rate = (s: Score) => s.wins / s.trials;
export function bestScreen<T extends Score>(scores: T[]) {
  return scores.reduce((a, b) => (rate(b) > rate(a) ? b : a));
}
export function confirmation(a: Score, b: Score) {
  const wins = a.wins + b.wins,
    trials = a.trials + b.trials;
  return {
    rate: wins / trials,
    spread: Math.abs(rate(a) - rate(b)),
    interval: wilson(wins, trials),
  };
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

export type ReviewPanel =
  "screen" | "confirmA" | "confirmB" | "reference" | "regression";
export type PanelResult = Score & { panel: string; slot?: number };
export const screenTrials = 4;
export const confirmationTrials = 8;
export const defaultTolerance = 0.1;
export const dropped = (delta: number) =>
  delta < -defaultTolerance - Number.EPSILON;
export const reviewTrials = (
  panel: ReviewPanel,
  comparisonTrials = confirmationTrials,
) =>
  panel === "screen"
    ? screenTrials
    : panel === "confirmA" || panel === "confirmB"
      ? confirmationTrials
      : comparisonTrials;

export function finalists(slots?: number[]) {
  return slots?.length ? [...new Set(slots)] : [0];
}

type Decision = {
  next?: ReviewPanel;
  slot?: number;
  selected?: number;
  passed?: boolean;
  evidence?: ReturnType<typeof confirmation>;
  delta?: number;
};

// Replay persisted scores instead of advancing an in-memory cursor. A restarted
// review always requests the same missing panel, even between the two confirmations.
export function reviewDecision<T extends PanelResult>(
  candidates: number[],
  scores: T[],
  policy: {
    gate?: number;
    prior: boolean;
    tolerance?: number;
    auditAfterFailure?: boolean;
    modulesPass?: (a: T, b: T) => boolean;
  },
): Decision {
  const result: Decision = {};
  if (policy.gate !== undefined) {
    const screens = scores.filter((s) => s.panel === "screen");
    const missing = candidates.find(
      (slot) => !screens.some((s) => s.slot === slot),
    );
    if (missing !== undefined) return { next: "screen", slot: missing };
    const best = bestScreen(screens);
    result.selected = best.slot;
    if (rate(best) >= policy.gate) {
      const a = scores.find((s) => s.panel === "confirmA");
      const b = scores.find((s) => s.panel === "confirmB");
      if (!a || !b)
        return {
          ...result,
          next: a ? "confirmB" : "confirmA",
          slot: best.slot,
        };
      result.evidence = confirmation(a, b);
      result.passed =
        result.evidence.rate >= policy.gate &&
        (policy.modulesPass?.(a, b) ?? true);
    } else result.passed = false;
    if (!result.passed && !policy.auditAfterFailure) return result;
  }
  if (policy.prior) {
    // A cumulative examination can contain several paired comparisons.
    const reference = scores.findLastIndex((s) => s.panel === "reference");
    if (reference < 0) return { ...result, next: "reference" };
    const challenger = scores
      .slice(reference + 1)
      .find((s) => s.panel === "regression");
    if (!challenger)
      return { ...result, next: "regression", slot: result.selected };
    result.delta = rate(challenger) - rate(scores[reference]);
    if (
      policy.tolerance !== undefined &&
      result.delta + 1e-9 < -policy.tolerance
    )
      result.passed = false;
  }
  return result;
}

export function improving(rates: number[], minimum = 0.02) {
  const [base, a, b] = rates.slice(-3);
  return (a + b) / 2 >= base + minimum;
}
export function trainingBlock(completed: number) {
  return completed === 0 ? 3 : 2;
}
