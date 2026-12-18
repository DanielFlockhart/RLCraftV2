import type {
  SkillPlan,
  SkillScore,
} from "../../../packages/core/src/skill-plan.js";
import {
  defaultTolerance,
  rate,
} from "../../../packages/core/src/neat-review.js";
import { skillCourse } from "../../../packages/core/src/skill-course.js";

// Previously visited lessons remain eligible after navigating backwards.
// Always reserve every fourth review for the least recently tested skill.
export function retentionTarget(p: SkillPlan, practiceOnly = false) {
  const last = (step: number) => p.retention?.[step]?.round ?? -1;
  const eligible = p.champions
    .filter((c) => p.mixed || c.step !== p.step)
    .sort((a, b) => last(a.step) - last(b.step) || b.step - a.step);
  const weak = eligible.find((c) => p.retention?.[c.step]?.practice);
  if (practiceOnly) return weak;
  const course = skillCourse(p.settings);
  if (
    !p.mixed &&
    course.cumulative &&
    course.exam(p.step) &&
    p.history.at(-1)?.step !== p.step
  )
    return eligible.find((c) => c.step === p.step - 1) ?? eligible[0];
  return weak && p.round % 4 !== 0 ? weak : eligible[0];
}

export function weakExercise(score: SkillScore) {
  const entries = Object.entries(score.exercises ?? {}).filter(
    ([, v]) => v.trials > 0,
  );
  entries.sort((a, b) => rate(a[1]) - rate(b[1]));
  return entries.length ? Number(entries[0][0]) : undefined;
}

// Only paired panels count. Repeat on independent starts before scheduling
// practice, and retain both comparisons in the review history.
export function recordRetention(p: SkillPlan, delta: number) {
  const challenger = p.scores.at(-1)!;
  const reference = p.scores.at(-2)!;
  const step = challenger.testedStep!;
  if (
    reference?.panel !== "reference" ||
    reference.testedStep !== step ||
    !!reference.repeat !== !!challenger.repeat
  )
    throw Error("Mismatched retention comparison");
  const drop =
    delta + 1e-9 < -(p.settings.regressionTolerance ?? defaultTolerance);
  if (drop && !p.repeatCheck) {
    p.repeatCheck = true;
    p.retentionStep = step;
    p.phase = "reference";
    return false;
  }
  const repeat = !!p.repeatCheck;
  const original = repeat
    ? rate(p.scores.at(-3)!) - rate(p.scores.at(-4)!)
    : delta;
  const gaps = Object.entries(challenger.exercises??{}).flatMap(([key,s])=>{
    const baseline=reference.exercises?.[Number(key)];
    return s.trials && baseline?.trials && rate(baseline)-rate(s)>1e-9
      ? [{step:Number(key),loss:rate(baseline)-rate(s)}] : [];
  }).sort((a,b)=>b.loss-a.loss).map(g=>g.step);
  (p.retention ??= {})[step] = {
    round: p.round,
    delta: original,
    repeat: repeat ? delta : undefined,
    practice: drop && repeat,
    exercise: gaps[0]??weakExercise(challenger),
    ...(gaps.length>1 ? {exercises:gaps} : {}),
    reference: reference.runId,
    challenger: challenger.runId,
  };
  p.repeatCheck = undefined;
  return true;
}
