import type { SkillFeedback, SkillFixture } from "./phase3.js";
import { skillSample } from "./skill-sampling.js";

export function scoredExercise(
  f: SkillFixture,
  seed: number,
  episode: number,
  agents: number,
) {
  const s = f.session;
  const sample = skillSample(s, seed, episode, agents, false);
  if (sample.held) return;
  const exercise =
    f.mining?.variant ??
    f.travel?.lesson ??
    f.motorTask?.lesson ??
    f.player?.lesson ??
    s.step;
  return { exercise, current: !!s.mixed || sample.step === s.step };
}

export function miningCost(before: SkillFeedback, after: SkillFeedback) {
  if (!after.miningInputs) return 0;
  const changes =
    Number(after.miningStats?.switches ?? 0) -
    Number(before.miningStats?.switches ?? 0);
  return (
    Math.max(0, before.health - after.health) * 0.25 +
    (after.miningInputs[5] ? 0 : Math.max(0, changes) * 0.01)
  );
}

// Each event can pay once per objective. In particular, losing a target and
// reacquiring it repeatedly never increases the available reward.
export class SkillCredit {
  private paid = new Set<string>();
  private best = 0;
  private lastProgress = 0;
  stalledAt?: number;
  constructor(private fixture: SkillFixture) {}
  observe(before: SkillFeedback, after: SkillFeedback, tick: number) {
    let bonus = 0;
    const event = (name: string, condition: boolean, value: number) => {
      const key = (after.player?.objective ?? 0) + "/" + name;
      if (condition && !this.paid.has(key)) {
        this.paid.add(key);
        this.lastProgress = tick;
        bonus += value;
      }
    };
    const search =
      this.fixture.mining?.search ||
      ["pickup", "focus", "lead", "milk", "shear", "feed"].includes(
        after.player?.kind ?? "",
      );
    if (search) {
      event("seen", after.visible, 0.25);
      event(
        "reacquired",
        after.player?.diagnostics?.reacquired !== undefined ||
          Number(after.miningStats?.reacquiredAt ?? -1) >= 0,
        0.15,
      );
    }
    if (after.player) {
      event("aligned", after.aligned && after.inRange && !before.aligned, 0.1);
      event("held", after.held && !before.held, 0.1);
      event(
        "table",
        after.player.kind === "craft" && after.visible && after.inRange,
        0.1,
      );
      event(
        "opening",
        after.submerged &&
          (after.player.clearance?.[1] ?? 0) === 1 &&
          (before.player?.clearance?.[1] ?? 1) < 1,
        0.1,
      );
    }
    if (after.progress > this.best) {
      this.best = after.progress;
      this.lastProgress = tick;
    }
    // Observe the counterfactual first. Late successes remain eligible.
    if (tick - this.lastProgress >= 100) this.stalledAt ??= tick;
    return bonus;
  }
}
