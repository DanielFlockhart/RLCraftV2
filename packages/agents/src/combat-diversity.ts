import type { CombatBehavior } from "@mlcraft/core";

export function combatBehaviorNiche(trials: readonly CombatBehavior[]) {
  if (trials.length < 2 || !trials.some((trial) => trial.engaged)) return undefined;
  const mean = (key: "approach" | "inReach" | "lateral" | "disengage") =>
    trials.reduce((sum, trial) => sum + trial[key], 0) / trials.length;
  const bin = (value: number, low: number, high: number) => value < low ? 0 : value < high ? 1 : 2;
  return [
    bin(mean("approach"), 0.45, 0.8),
    bin(mean("inReach"), 0.15, 0.5),
    bin(mean("lateral"), 0.04, 0.16),
    bin(mean("disengage"), 0.02, 0.08),
  ].join(":");
}
