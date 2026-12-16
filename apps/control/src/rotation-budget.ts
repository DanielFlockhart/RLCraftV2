import type { CombatFullRun } from "@mlcraft/core";
import { skillCourse } from "../../../packages/core/src/skill-course.js";
import type { SkillPlan } from "../../../packages/core/src/skill-plan.js";
import type {
  RotationPhase,
  RotationTurn,
} from "../../../packages/core/src/training-rotation.js";
import { retentionTarget } from "./skill-retention.js";
import { skillTask } from "./skill-plan.js";
import { nextPractice } from "./combat-review.js";

export type Progress = {
  planId: string;
  completed: number;
  total: number;
  maintenance: boolean;
  weak: boolean;
  correction?: string;
};

function stalled(plan: SkillPlan) {
  return (
    !plan.mixed &&
    !plan.champions.some((c) => c.step === plan.step) &&
    plan.history.length >= 2 &&
    plan.history.slice(-2).every((h) => h.step === plan.step)
  );
}

// Some reviews (e.g. mining) lack per-exercise evidence. In that case put
// the failed lesson in the corrective practice slot. Retention still takes
// priority, and neither a frozen panel nor a resumed worker is rescheduled.
export function rotationSkillTask(plan: SkillPlan) {
  return skillTask(
    plan.phase === "train" && plan.revision === undefined && stalled(plan)
      ? { ...plan, revision: plan.step }
      : plan,
  );
}

// Send only the facts needed by the primary controller, never the plan history.
export function rotationProgress(plan: SkillPlan | CombatFullRun): Progress {
  const planId = plan.id;
  if ("settings" in plan) {
    const course = skillCourse(plan.settings);
    const weak = retentionTarget(plan, true);
    const qualified = plan.champions.some((c) => c.step === plan.step);
    const target = weak
      ? (plan.retention?.[weak.step]?.exercise ?? weak.step)
      : (plan.revision ?? plan.step);
    return {
      planId,
      completed: plan.champions.length,
      total: course.steps.length,
      maintenance: !!plan.mixed || (plan.step === course.final && qualified),
      weak: !!weak,
      correction: stalled(plan) ? course.steps[target] : undefined,
    };
  }
  const stage = plan.stages[plan.stageIndex];
  const weak = stage && nextPractice(plan);
  const total = plan.stages.filter((s) => !s.continuous).length;
  return {
    planId,
    completed: Math.min(plan.stageIndex, total),
    total,
    maintenance: !!stage?.continuous || plan.stageIndex >= total,
    weak: !!weak,
    correction:
      (stage?.failedReviews ?? 0) >= 2 &&
      !stage?.champion &&
      !stage?.review?.passed
        ? (weak?.reference.session ?? stage.session)
        : undefined,
  };
}

type Pace = {
  planId: string;
  initial: number;
  completed: number;
  remaining: number;
  activeMs: number;
};
export type Paces = Partial<Record<RotationPhase, Pace>>;

// One prior lesson at the base duration keeps early projections finite even
// when a phase has yet to qualify. Only compare phases with real worker time.
function multiplier(paces: Paces, current: Pace, baseMs: number) {
  const project = (p: Pace) =>
    (p.remaining * (p.activeMs + baseMs)) / (p.completed - p.initial + 1);
  const measured = (p: Pace) => p.remaining > 0 && p.activeMs >= baseMs / 2;
  if (!measured(current)) return 1;
  const times = Object.values(paces)
    .filter(measured)
    .map(project)
    .sort((a, b) => a - b);
  if (times.length < 3) return 1;
  const median =
    (times[Math.floor((times.length - 1) / 2)] +
      times[Math.floor(times.length / 2)]) /
    2;
  const ratio = project(current) / median;
  return ratio >= 2 ? 2 : ratio >= 1.25 ? 1.5 : 1;
}

export function updateBudget(
  turn: RotationTurn,
  paces: Paces,
  progress: Progress,
  elapsedMs: number,
) {
  const { planId, completed, total, maintenance, correction } = progress;
  const prior = paces[turn.phase];
  const pace =
    prior?.planId === planId && completed >= prior.completed
      ? prior
      : { planId, initial: completed, completed, remaining: 0, activeMs: 0 };
  pace.completed = completed;
  pace.remaining = maintenance ? 0 : Math.max(0, total - completed);
  paces[turn.phase] = pace;

  const base = turn.baseMinutes;
  if (base !== undefined && !turn.allocation) {
    const factor = multiplier(paces, pace, base * 60000);
    const minutes = Math.min(
      1440,
      Math.round(base * (correction ? 2 : factor)),
    );
    turn.allocation = correction
      ? { kind: "corrective", minutes, target: correction }
      : { kind: factor > 1 ? "behind" : "normal", minutes };
    turn.remainingMs += (minutes - base) * 60000;
  }
  if (
    base !== undefined &&
    maintenance &&
    turn.allocation?.kind !== "maintenance"
  ) {
    const minutes = Math.min(base, progress.weak ? 30 : 15);
    turn.allocation = { kind: "maintenance", minutes };
    turn.remainingMs = Math.min(turn.remainingMs, minutes * 60000);
  } else if (base !== undefined && turn.allocation?.kind === "corrective") {
    // An extension is reserved for this problem. Drop any unused bonus on promotion.
    if (correction) turn.allocation.target = correction;
    else {
      const bonus = turn.allocation.minutes - base;
      turn.remainingMs = Math.max(0, turn.remainingMs - bonus * 60000);
      turn.allocation = { kind: "normal", minutes: base };
    }
  }
  if (!maintenance) pace.activeMs += elapsedMs;
}
