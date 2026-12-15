import { confirmation, rate } from "../../../packages/core/src/neat-review";
import type { Run } from "@mlcraft/core";
import type {
  SkillScore,
  SkillPlan,
} from "../../../packages/core/src/skill-plan";

type Trial = {
  episode: number;
  trials: number;
  successes?: number;
  wins?: number;
  heldOut: boolean;
};
type Evolution = { generation: number; generationMeanFitness: number };
type Count = { wins: number; trials: number };
export type LessonStats = {
  training: Count;
  heldOut: Count;
  batches: number;
  fitness: Evolution[];
};

function rows<T>(file: string): T[] {
  return file.split("\n").flatMap((line) => {
    if (!line) return [];
    try {
      const row = JSON.parse(line);
      return row && typeof row === "object" ? [row as T] : [];
    } catch {
      return [];
    } // An active worker may still be appending the last row.
  });
}
function empty(): LessonStats {
  return {
    training: { wins: 0, trials: 0 },
    heldOut: { wins: 0, trials: 0 },
    batches: 0,
    fitness: [],
  };
}
export function readLessonStats(trials: string, evolution: string) {
  const result = empty();
  const unique = new Map(rows<Trial>(trials).map((row) => [row.episode, row]));
  for (const row of unique.values()) {
    const wins = row.successes;
    if (
      !Number.isInteger(row.episode) ||
      !Number.isInteger(row.trials) ||
      row.trials <= 0 ||
      wins === undefined ||
      !Number.isInteger(wins) ||
      wins < 0 ||
      wins > row.trials
    )
      continue;
    const pool = row.heldOut ? result.heldOut : result.training;
    pool.wins += wins;
    pool.trials += row.trials;
    result.batches++;
  }
  result.fitness = rows<Evolution>(evolution)
    .filter(
      (row) =>
        Number.isInteger(row.generation) &&
        Number.isFinite(row.generationMeanFitness),
    )
    .map(({ generation, generationMeanFitness }) => ({
      generation,
      generationMeanFitness,
    }));
  return result;
}
export function lessonTotals(segments: LessonStats[]) {
  const result = empty();
  const generations = new Map<number, number>();
  for (const segment of segments) {
    for (const group of ["training", "heldOut"] as const) {
      result[group].wins += segment[group].wins;
      result[group].trials += segment[group].trials;
    }
    result.batches += segment.batches;
    for (const row of segment.fitness)
      generations.set(row.generation, row.generationMeanFitness);
  }
  // Inherited generations belong to previous lessons. Number points locally.
  const points = [...generations]
    .sort(([a], [b]) => a - b)
    .map(([, fitness], i) => ({ stageGeneration: i + 1, fitness }));
  return { ...result, points };
}
export function reviewEvidence(plan: SkillPlan | undefined, step: number) {
  const reviews =
    plan?.history.filter((row) => row.step === step).map((row) => row.scores) ??
    [];
  // A finished plan also retains its last review in scores.
  if (
    plan?.step === step &&
    plan.scores.length &&
    !reviews.some((scores) => scores[0]?.runId === plan.scores[0].runId)
  )
    reviews.push(plan.scores);
  const last = reviews.at(-1) ?? [];
  const panel = (name: SkillScore["panel"]) =>
    last.find((s) => s.panel === name);
  const a = panel("confirmA"),
    b = panel("confirmB"),
    ref = panel("reference"),
    reg = panel("regression");
  const evidence = a && b ? confirmation(a, b) : undefined;
  return {
    reviews,
    evidence,
    confirmed: evidence?.rate,
    delta: ref && reg ? rate(reg) - rate(ref) : undefined,
  };
}

// Keep distinct Full Runs and standalone attempts separate, even on the same lesson.
export function lessonRuns(
  runs: Run[],
  plan: SkillPlan | undefined,
  step: number,
) {
  const attempts = runs
    .filter(
      (r) =>
        r.spec.skill &&
        r.spec.skill.generalist &&
        !r.spec.skill.mixed &&
        r.spec.skill.step === step &&
        r.spec.component === "pipeline",
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const selected = attempts.filter(
    (r) => plan && r.spec.skill!.planId === plan.id,
  );
  const latest = attempts.at(-1);
  if (!latest) return [];
  if (
    plan &&
    (step >= plan.settings.step || step === plan.step || selected.length > 0) &&
    (plan.status === "running" ||
      plan.status === "paused" ||
      latest.spec.skill?.planId === plan.id)
  )
    return selected;
  return performanceRuns(attempts, latest);
}

// Frozen panels have trial scores but no new generations. Show the population
// that supplied the evaluated genome, keeping mixed practice separate.
export function performanceRuns(runs: Run[], selected?: Run): Run[] {
  const source =
    selected?.spec.component === "evaluation"
      ? runs.find((r) => r.id === selected.spec.skill?.source)
      : selected;
  const skill = source?.spec.skill;
  if (!source || !skill || source.spec.component !== "pipeline") return [];
  const sameLesson = runs.filter((r) => {
    const other = r.spec.skill;
    return (
      r.spec.component === "pipeline" &&
      other?.network === skill.network &&
      (other.skillVersion ?? 1) === (skill.skillVersion ?? 1) &&
      (other.motorVersion ?? 1) === (skill.motorVersion ?? 1) &&
      (other.travelVersion ?? 1) === (skill.travelVersion ?? 1) &&
      !!other.generalist === !!skill.generalist &&
      !!other.mixed === !!skill.mixed &&
      other.step === skill.step
    );
  });
  if (skill.planId)
    return sameLesson
      .filter((r) => r.spec.skill?.planId === skill.planId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const chain = [source];
  const byId = new Map(sameLesson.map((r) => [r.id, r]));
  while (chain[0].spec.skill?.resume && !chain[0].spec.skill.transfer) {
    const prior = byId.get(chain[0].spec.skill.resume);
    if (!prior || chain.includes(prior)) break;
    chain.unshift(prior);
  }
  return chain;
}
