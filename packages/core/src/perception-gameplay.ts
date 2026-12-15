import type { AgentComposition, CurriculumRun, Episode } from "./curriculum.js";
import { curriculumVersion } from "./curriculum.js";

import { perceptionScenarios } from "./perception-programme.js";

export function matchedControllers(
  baseline: AgentComposition,
  candidate: AgentComposition,
) {
  if (
    baseline.sources.perception ||
    !candidate.sources.perception ||
    !candidate.hashes.perception ||
    !baseline.arbitration?.model ||
    !baseline.hashes.selector ||
    JSON.stringify(baseline.arbitration) !==
      JSON.stringify(candidate.arbitration)
  )
    return false;
  return [
    ...new Set([
      ...Object.keys(baseline.hashes),
      ...Object.keys(candidate.hashes),
    ]),
  ].every(
    (k) => k === "perception" || baseline.hashes[k] === candidate.hashes[k],
  );
}

export function matchedSeeds(a: Episode[], b: Episode[]) {
  const keys = (rows: Episode[]) =>
    rows
      .map((e) => [e.lesson, e.episode, e.seed, e.replaySeed].join("/"))
      .sort();
  return (
    a.length > 0 &&
    a.length === b.length &&
    [...a, ...b].every(
      (e) =>
        e.heldOut && Number.isInteger(e.seed) && Number.isInteger(e.replaySeed),
    ) &&
    JSON.stringify(keys(a)) === JSON.stringify(keys(b))
  );
}

export function gameplayReports(runs: CurriculumRun[]) {
  const byModel = new Map<
    string,
    Map<
      string,
      {
        lesson: string;
        trials: number;
        gain: number;
        baselineFailures?: Record<string, number>;
        candidateFailures?: Record<string, number>;
        baselineSuccess?: number;
        candidateSuccess?: number;
        baselineSurvival?: number;
        candidateSurvival?: number;
        survival: number;
        latency: number;
        passed: boolean;
      }
    >
  >();
  for (const r of [...runs].sort((a, b) => a.updated - b.updated)) {
    if (
      r.mode !== "Comparison" ||
      r.status !== "completed" ||
      r.trials < 40 ||
      r.difficulty !== 4 ||
      r.threshold < 85 ||
      r.survival < 90 ||
      r.regression > 5 ||
      r.version !== curriculumVersion ||
      r.compositions.length !== 2 ||
      r.fineTuneSelector
    )
      continue;
    const [base, candidate] = r.compositions;
    if (!matchedControllers(base, candidate)) continue;
    const id = candidate.sources.perception;
    const group = [id, candidate.hashes.perception, base.id, candidate.id].join(
      "/",
    );
    const rows = byModel.get(group) ?? new Map();
    for (const lesson of perceptionScenarios) {
      if (!r.matchedSeeds?.includes(lesson)) continue;
      const result = (comp: string) =>
        r.results.find((e) => e.lesson === lesson && e.composition === comp);
      const a = result(base.id),
        b = result(candidate.id);
      if (!a || !b || a.trials !== b.trials || a.trials !== r.trials * r.agents)
        continue;
      rows.set(lesson, {
        lesson,
        trials: b.trials,
        gain: b.success - a.success,
        baselineFailures: a.failures,
        candidateFailures: b.failures,
        baselineSuccess: a.success,
        candidateSuccess: b.success,
        baselineSurvival: a.survival,
        candidateSurvival: b.survival,
        survival: b.survival - a.survival,
        latency: b.meanMs - a.meanMs,
        passed: b.passed && b.survival >= a.survival && b.success >= a.success,
      });
    }
    if (rows.size) byModel.set(group, rows);
  }
  return [...byModel.entries()].map(([group, items]) => {
    const rows = [...items.values()];
    const gain = rows.reduce((sum, x) => sum + x.gain, 0) / rows.length;
    return {
      group,
      model: group.split("/")[0],
      rows,
      gain,
      passed:
        rows.length === perceptionScenarios.length &&
        gain > 0 &&
        rows.every((r) => r.passed),
    };
  });
}
