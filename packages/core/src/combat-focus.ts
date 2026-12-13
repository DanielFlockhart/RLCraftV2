import type { Observation } from "./index.js";

// Only compare targets that the policy is allowed to see. The current
// target gets a margin so minor changes in distance do not cause thrashing.
export function visibleFocus(observation: Observation, previous?: number) {
  const combat = observation.combat;
  if (!combat) return;
  let best: number | undefined;
  let bestCost = Infinity;
  for (const t of combat.targets) {
    if (combat.cues && !t.sight?.visible) continue;
    const distance = Math.hypot(
      t.position.x - observation.position.x,
      t.position.y - observation.position.y,
      t.position.z - observation.position.z,
    );
    const cost =
      distance -
      (t.id === previous ? 1.25 : 0) -
      (t.recentlyHurt ? 0.5 : 0) -
      (t.creeperIgnited ? 2 : 0);
    if (cost < bestCost || (cost === bestCost && t.id < best!)) {
      best = t.id;
      bestCost = cost;
    }
  }
  return best;
}

export class TargetDecisions {
  switches = 0;
  replacements = 0;
  secondHitDelay?: number;
  private firstKill?: number;
  private previous?: number;
  choose(observation: Observation) {
    const id = visibleFocus(observation, this.previous);
    if (
      id !== undefined &&
      this.previous !== undefined &&
      id !== this.previous
    ) {
      if (
        observation.combat?.targets.some(
          (t) =>
            t.id === this.previous &&
            (!observation.combat?.cues || t.sight?.visible),
        )
      )
        this.switches++;
      else this.replacements++;
    }
    this.previous = id;
    return id;
  }
  record(step: number, kills: number, damage: number) {
    if (this.firstKill !== undefined && step > this.firstKill && damage > 0)
      this.secondHitDelay ??= step - this.firstKill;
    if (kills > 0) this.firstKill ??= step;
  }
}
