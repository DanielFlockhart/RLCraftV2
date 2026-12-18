import type { CombatFullRun } from "@mlcraft/core";
import { skillCourse } from "../../../packages/core/src/skill-course.js";
import type {
  SkillPlan,
  SkillScore,
} from "../../../packages/core/src/skill-plan.js";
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
  step?: number;
  review?: string;
  streak?: number;
  gain?: number;
  exam?: number;
  retryAt?: number;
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

// Compare like panels. Prefer two completed confirmation panels,
// but a high score followed by a retention failure is not a qualification.
function reviewGain(plan: SkillPlan) {
  const [before, after] = plan.history.slice(-2);
  if (!after || before.step !== plan.step || after.step !== plan.step) return;
  const score = (scores: SkillScore[]) => {
    const confirm = scores.filter(
      (s) => s.panel === "confirmA" || s.panel === "confirmB",
    );
    const screen = scores.filter((s) => s.panel === "screen" && s.trials > 0);
    return {
      confirm:
        confirm.length === 2
          ? confirm.reduce((sum, s) => sum + s.wins, 0) /
            confirm.reduce((sum, s) => sum + s.trials, 0)
          : undefined,
      screen: screen.length
        ? Math.max(...screen.map((s) => s.wins / s.trials))
        : undefined,
    };
  };
  const a = score(before.scores),
    b = score(after.scores);
  if (a.confirm !== undefined && b.confirm !== undefined)
    return b.confirm - a.confirm;
  if (a.screen !== undefined && b.screen !== undefined)
    return b.screen - a.screen;
}

// Send only the facts needed by the primary controller, never the plan history.
export function rotationProgress(
  plan: SkillPlan | CombatFullRun,
  heldGain?: number,
): Progress {
  const planId = plan.id;
  if ("settings" in plan) {
    const course = skillCourse(plan.settings);
    const weak = retentionTarget(plan, true);
    const qualified = plan.champions.some((c) => c.step === plan.step);
    const target = weak
      ? (plan.retention?.[weak.step]?.exercise ?? weak.step)
      : (plan.revision ?? plan.step);
    let streak = 0;
    for (const h of plan.history.slice(-3).reverse()) {
      if (
        !plan.champions.some((c) => c.step === h.step && c.runId === h.source)
      )
        break;
      streak++;
    }
    const next = plan.step + Number(qualified);
    const exam = [next, next + 1].find(
      (i) => i <= course.final && course.exam(i),
    );
    return {
      planId,
      step: plan.step,
      review: [plan.step, plan.history.length, plan.champions.length].join("/"),
      streak,
      gain: reviewGain(plan) ?? heldGain,
      exam,
      retryAt: plan.retryAt,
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
  let streak = 0;
  if (!stage?.failedReviews) {
    for (const s of plan.stages.slice(0, plan.stageIndex).slice(-3).reverse()) {
      if (!s.champion && !s.review?.passed && !(s.duel && s.review?.complete))
        break;
      streak++;
    }
  }
  return {
    planId,
    step: plan.stageIndex,
    review: plan.stageIndex + "/" + (stage?.failedReviews ?? 0),
    streak,
    gain: heldGain,
    retryAt: plan.retryAt,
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
type Allocation = NonNullable<RotationTurn["allocation"]>;

function allocate(base: number, progress: Progress, pace: Pace): Allocation {
  const scaled = (factor: number) =>
    Math.max(1, Math.min(1440, Math.round(base * factor)));
  if (progress.maintenance)
    return {
      kind: "maintenance",
      minutes: Math.min(base, progress.weak ? 30 : 15),
      reason: progress.weak ? "Retention practice" : "Course complete",
    };
  const gain = progress.gain ?? 0;
  if (gain >= 0.05 - 1e-9)
    return {
      kind: "improving",
      minutes: scaled(gain >= 0.1 - 1e-9 ? 2 : 1.5),
      reason: "Success up " + Math.round(gain * 100) + " points",
      target: progress.correction,
    };
  if (progress.correction)
    return {
      kind: "corrective",
      minutes: scaled(0.5),
      target: progress.correction,
      reason: "Two unsuccessful reviews without a clear gain",
    };
  const streak = progress.streak ?? 0;
  if (streak >= 2 && !progress.weak) {
    const passes = pace.completed - pace.initial;
    const fast =
      passes >= 2 && pace.activeMs > 0 && passes * 3600000 >= pace.activeMs;
    return {
      kind: "productive",
      minutes: scaled(fast || streak >= 3 ? 3 : 2),
      reason: streak + " consecutive qualifications",
    };
  }
  return {
    kind: "normal",
    minutes: base,
    reason: progress.weak
      ? "Rehearsing an earlier lesson"
      : "Collecting progress data",
  };
}

export function updateBudget(
  turn: RotationTurn,
  paces: Paces,
  progress: Progress,
  elapsedMs: number,
) {
  const { planId, completed, total, maintenance } = progress;
  const prior = paces[turn.phase];
  const pace =
    prior?.planId === planId && completed >= prior.completed
      ? prior
      : { planId, initial: completed, completed, remaining: 0, activeMs: 0 };
  pace.completed = completed;
  pace.remaining = maintenance ? 0 : Math.max(0, total - completed);
  paces[turn.phase] = pace;
  if (!maintenance) pace.activeMs += elapsedMs;
  const base = turn.baseMinutes;
  if (base === undefined) return;
  const old = turn.allocation;
  const review = progress.review ?? String(completed);
  // Recalculate only after a review or promotion. Never grant another full
  // budget on a poll, after restarting, or while a panel is in progress.
  if (
    old &&
    (old.kind === "maintenance" ||
      (!maintenance && (turn.review === undefined || turn.review === review)))
  )
    return;
  turn.review = review;
  const allocation = allocate(base, progress, pace);
  const spent = (old?.minutes ?? base) * 60000 - turn.remainingMs;
  if (
    !maintenance &&
    !progress.correction &&
    progress.exam !== undefined &&
    (turn.exam === undefined || turn.exam === progress.exam)
  ) {
    turn.exam = progress.exam;
    // One exam per turn. Even a productive phase gets at most three bases.
    const minutes = Math.min(1440, base * 2);
    if (minutes > allocation.minutes) {
      allocation.minutes = minutes;
      allocation.kind = "exam";
      allocation.reason = "Approaching the module exam";
    }
  }
  turn.allocation = allocation;
  turn.remainingMs = maintenance
    ? Math.min(turn.remainingMs, allocation.minutes * 60000)
    : Math.max(0, allocation.minutes * 60000 - spent);
}
