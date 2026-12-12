import type { PolicyObservation } from "@mlcraft/core";

export const combatMotionInputs = [
  "opponent_relative_velocity_forward",
  "opponent_relative_velocity_right",
  "opponent_relative_velocity_up",
  "opponent_yaw_velocity",
  "opponent_pitch_velocity",
  "opponent_yaw_acceleration",
  "opponent_pitch_acceleration",
] as const;

type Sample = {
  id?: number;
  tick: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  rates?: { yaw: number; pitch: number; dt: number };
  features: number[];
};

const unit = (x: number) =>
  Number.isFinite(x) ? Math.max(-1, Math.min(1, x)) : 0;
const delta = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** One tracker per agent and trial. Keep raw derivatives until normalization. */
export class CombatMotion {
  private last?: Sample;

  sample(observation: PolicyObservation) {
    const target = observation.combat;
    const pose = observation.inputs.channels["self.pose"]?.data as
      | {
          yaw?: number;
          pitch?: number;
          velocity?: { x: number; y: number; z: number };
        }
      | undefined;
    const tick = target?.physicsTick ?? observation.tick;
    if (
      !target?.targets ||
      !target.targetSight?.visible ||
      ![target.targetDx, target.targetDy, target.targetDz, tick].every(
        Number.isFinite,
      ) ||
      Math.hypot(target.targetDx, target.targetDz) < 1e-5
    ) {
      this.last = undefined;
      return Array<number>(combatMotionInputs.length).fill(0);
    }
    const {
      targetId: id,
      targetDx: x,
      targetDy: y,
      targetDz: z,
      targetSight,
    } = target;
    const prev = this.last;
    const dt = prev ? tick - prev.tick : 0;
    if (prev && prev.id === id && dt === 0) return prev.features;
    const yaw = Math.atan2(-x, -z);
    const pitch =
      targetSight.elevation ?? (pose?.pitch ?? 0) + targetSight.pitchError;
    // First sight: fall back to reported velocities in blocks per physics tick.
    const v = pose?.velocity;
    let vx = (target.targetVx ?? 0) - (v?.x ?? 0);
    let vy = (target.targetVy ?? 0) - (v?.y ?? 0);
    let vz = (target.targetVz ?? 0) - (v?.z ?? 0);
    let rates: Sample["rates"];
    let yawAccel = 0,
      pitchAccel = 0;
    if (prev && prev.id === id && dt > 0 && dt <= 10) {
      // Difference the world-space offsets first so camera motion cancels out.
      vx = (x - prev.x) / dt;
      vy = (y - prev.y) / dt;
      vz = (z - prev.z) / dt;
      rates = {
        yaw: delta(yaw - prev.yaw) / dt,
        pitch: (pitch - prev.pitch) / dt,
        dt,
      };
      if (prev.rates) {
        // Consecutive differences are centred on each interval's midpoint.
        const elapsed = (prev.rates.dt + dt) / 2;
        yawAccel = (rates.yaw - prev.rates.yaw) / elapsed;
        pitchAccel = (rates.pitch - prev.rates.pitch) / elapsed;
      }
    }
    const sin = Math.sin(pose?.yaw ?? 0),
      cos = Math.cos(pose?.yaw ?? 0);
    const features = [
      unit(-vx * sin - vz * cos),
      unit(vx * cos - vz * sin),
      unit(vy),
      unit((rates?.yaw ?? 0) / 0.2),
      unit((rates?.pitch ?? 0) / 0.2),
      unit(yawAccel / 0.1),
      unit(pitchAccel / 0.1),
    ];
    this.last = { id, tick, x, y, z, yaw, pitch, rates, features };
    return features;
  }
}
