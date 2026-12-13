import { skillOperations } from "../../core/src/phase3.js";
import type { Transition } from "@mlcraft/core";

export type MotorBehavior = {
  progress: number;
  lateral: number;
  jump: number;
  sprintOrDig: number;
  engaged: boolean;
  skill?: number[];
};

export function motorBehaviorNiche(trials: readonly MotorBehavior[]) {
  if (trials.length < 2 || !trials.some((trial) => trial.engaged))
    return undefined;
  const band = (
    key: "progress" | "lateral" | "jump" | "sprintOrDig",
    low: number,
    high: number,
  ) => {
    const mean =
      trials.reduce((sum, trial) => sum + trial[key], 0) / trials.length;
    return mean < low ? 0 : mean < high ? 1 : 2;
  };
  if (trials.every((t) => t.skill)) {
    const values = trials[0].skill!.map(
      (v, i) => (v + trials[1].skill![i]) / 2,
    );
    return [
      "skill",
      band("progress", 0.45, 0.8),
      ...values.map((v) => (v <= 0 ? 0 : v < 0.5 ? 1 : 2)),
    ].join(":");
  }
  return [
    band("progress", 0.45, 0.8),
    band("lateral", 0.04, 0.16),
    band("jump", 0.1, 0.5),
    band("sprintOrDig", 0.1, 0.5),
  ].join(":");
}

function targetDistance(
  target: NonNullable<Transition["observation"]["motor"]>,
) {
  return Math.hypot(target.targetDx, target.targetDy, target.targetDz);
}

export class MotorTrialBehavior {
  private steps = 0;
  private startDistance?: number;
  private progress = 0;
  private lateral = 0;
  private jump = 0;
  private sprintOrDig = 0;
  private won = false;
  private skill?: number[];
  private previousOperation?: Transition["action"]["operation"];

  observe(transition: Transition) {
    const { observation, nextObservation, action } = transition;
    if (observation.interaction) {
      this.progress += transition.interactionAimProgress ?? 0;
    } else if (observation.motor && nextObservation.motor) {
      const distance = targetDistance(observation.motor);
      this.startDistance ??= Math.max(1, distance);
      this.progress +=
        (distance - targetDistance(nextObservation.motor)) / this.startDistance;
    }
    const feedback = nextObservation.skill;
    if (feedback && observation.skill) {
      // Distinguish alignment, operation timing and survival even on stationary tasks.
      const features = [
        +feedback.aligned,
        +feedback.inRange,
        feedback.progress,
        Number(
          !!action.operation &&
            (observation.skill.ready || observation.skill.aligned),
        ),
        Number(!!feedback.error),
        Number(feedback.health < observation.skill.health),
        +feedback.mounted,
        +feedback.submerged,
        Number(feedback.food > observation.skill.food),
        Number(feedback.health > observation.skill.health),
        Number(
          !!action.operation && action.operation !== this.previousOperation,
        ),
        ...skillOperations.map((op) => Number(action.operation === op)),
      ];
      this.previousOperation = action.operation;
      this.skill = features.map((v, i) => v + (this.skill?.[i] ?? 0));
    }
    this.steps++;
    this.lateral += Number(!!(action.controls?.left || action.controls?.right));
    this.jump += Number(!!action.controls?.jump);
    this.sprintOrDig += Number(
      !!(observation.skill
        ? action.operation
        : observation.interaction
          ? action.dig
          : action.controls?.sprint),
    );
    this.won ||= transition.won === true;
  }

  summarize(): MotorBehavior {
    return {
      progress: this.won ? 1 : Math.max(0, Math.min(1, this.progress)),
      ...(this.skill
        ? { skill: this.skill.map((value) => value / this.steps) }
        : {}),
      lateral: this.lateral / this.steps,
      jump: this.jump / this.steps,
      sprintOrDig: this.sprintOrDig / this.steps,
      engaged:
        this.won ||
        this.progress >= 0.1 ||
        !!this.skill?.some((v, i) => i < 4 && v > 0),
    };
  }
}
