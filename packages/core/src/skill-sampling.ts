import { MOTOR_TRIALS_PER_EVOLUTION, motorTrialPlan } from "./motor.ts";
import type { SkillSession } from "./phase3.ts";

// Interleave modules in a cumulative review so even short samples cover different skills.
export function moduleExercise(
  step: number,
  ordinal: number,
  seed: number,
  size: number,
  count: number,
  mixed = false,
) {
  const n = (seed + ordinal) >>> 0;
  if (mixed || step === count * size - 1) {
    const i = n % (count * (size - 1));
    return (i % count) * size + Math.floor(i / count);
  }
  return (step + 1) % size === 0 ? step - size + 1 + (n % (size - 1)) : step;
}

export const miningExercise = (step: number, ordinal: number, seed: number) =>
  moduleExercise(step, ordinal, seed, 16, 3);

// Index scored layouts, never individual agents. Frozen evaluations and the
// held-out scenario must not be replaced by a practice layout.
export function practiceIndex(
  trial: ReturnType<typeof motorTrialPlan>,
  frozen: boolean,
  schedule: {
    period: number;
    priority: number;
    start?: number;
    revision?: number;
    rotate?: number[];
    seed?: number;
    count?: number;
  },
) {
  const scored = MOTOR_TRIALS_PER_EVOLUTION - 1;
  if (
    frozen ||
    trial.scenario >= scored ||
    trial.evolution < (schedule.start ?? 0)
  )
    return;
  const n = trial.evolution * scored + trial.scenario;
  const slot = n % schedule.period;
  if (n === schedule.revision || slot === schedule.priority) return 0;
  const { rotate, seed, count } = schedule;
  if (!rotate || seed === undefined || !count) return;
  const i = rotate.indexOf(slot);
  if (i !== -1)
    return (seed + rotate.length * Math.floor(n / schedule.period) + i) % count;
}

// Reuse an already scheduled rehearsal slot when possible. Each generation
// keeps at least one scored layout for its current lesson.
export function correctiveLayout(generation: number) {
  const first = generation * (MOTOR_TRIALS_PER_EVOLUTION - 1);
  return first + ([3, 9].includes((first + 1) % 10) ? 1 : 0);
}

// All batches of a scenario get identical starts. Rehearsal only affects scored training.
export function skillSample(
  s: SkillSession,
  seed: number,
  episode: number,
  agents: number,
  frozen: boolean,
) {
  const trial = motorTrialPlan(episode, agents, s.population);
  const held = !frozen && trial.scenario === MOTOR_TRIALS_PER_EVOLUTION - 1;
  const ordinal = frozen
    ? episode - 1
    : held
      ? trial.evolution
      : (MOTOR_TRIALS_PER_EVOLUTION - 1) * trial.evolution + trial.scenario;
  let step = s.step;
  if (s.generalist && !s.mixed && s.rehearsal?.length) {
    // Both scored scenarios see the same population. Contrast hold/go and
    // hidden/visible aim without ever substituting a validation layout.
    const pair =
      (s.network === "3A.1" && s.motorVersion === 2 && s.step === 1) ||
      (s.network === "3C.1" && s.step === 10);
    const index = practiceIndex(trial, frozen, {
      period: 10,
      priority: 9,
      revision: s.revisionStart,
      rotate: [3, 6],
      seed,
      count: s.rehearsal.length,
    });
    if (index !== undefined) step = s.rehearsal[index];
    // Rotate confirmed losses alongside the current lesson. Contrast
    // precision arrival with two-waypoint travel even before a second drop.
    if (s.neatRevision === 2 && !pair && !held && !frozen) {
      const repairs = (s.repairs ?? []).filter(n => n !== s.step && s.rehearsal!.includes(n));
      if (s.network === "3B.1" && s.travelVersion === 2 && s.step === 8 &&
          s.rehearsal.includes(6) && !repairs.includes(6)) repairs.push(6);
      if (repairs.length) {
        const repair = repairs[trial.evolution % repairs.length];
        step = trial.scenario === trial.evolution % 2 ? s.step : repair;
      }
    }
    if (pair && !held && !frozen && s.rehearsal.includes(s.step - 1)) {
      const other = s.rehearsal[0];
      // Leave a periodic slot for an unrelated confirmed regression.
      const previous =
        other !== s.step && other !== s.step - 1 && trial.evolution % 4 === 3
          ? other
          : s.step - 1;
      step = trial.scenario === trial.evolution % 2 ? s.step : previous;
    }
  }
  const key = (lesson: number) =>
    (seed ^
      Math.imul(ordinal + 1, 0x9e3779b9) ^
      Math.imul(lesson + 1, 0x85ebca6b) ^
      (frozen ? 0x51ed270b : held ? 0x3419bad3 : 0)) >>>
    0;
  return {
    trial,
    step,
    ordinal,
    key,
    held,
    partition: frozen
      ? ("frozen" as const)
      : held
        ? ("held" as const)
        : ("train" as const),
  };
}
