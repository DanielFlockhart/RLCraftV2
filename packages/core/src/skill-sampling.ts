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
    const index = practiceIndex(trial, frozen, {
      period: 10,
      priority: 9,
      revision: s.revisionStart,
      rotate: [3, 6],
      seed,
      count: s.rehearsal.length,
    });
    if (index !== undefined) step = s.rehearsal[index];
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
