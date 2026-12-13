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

export const combatTrackingInputs = [
  "opponent_predicted_right",
  "opponent_predicted_up",
  "tracking_yaw_error",
  "tracking_pitch_error",
  "target_visible_duration",
  "target_missing_duration",
  "previous_yaw_correction",
  "previous_pitch_correction",
] as const;

type Sample = {
  cameraYaw: number;
  cameraPitch: number;
  firstVisible: number;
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
  private missingSince?: number;
  private lastTick?: number;
  tracking: readonly number[] = Array(combatTrackingInputs.length).fill(0);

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
      !Number.isFinite(tick) ||
      (this.lastTick !== undefined &&
        (tick < this.lastTick || tick - this.lastTick > 10))
    ) {
      this.last = undefined;
      this.missingSince = undefined;
    }
    this.lastTick = Number.isFinite(tick) ? tick : undefined;
    if (
      !target?.targets ||
      !target.targetSight?.visible ||
      ![target.targetDx, target.targetDy, target.targetDz, tick].every(
        Number.isFinite,
      ) ||
      Math.hypot(target.targetDx, target.targetDz) < 1e-5
    ) {
      if (this.last) this.missingSince ??= tick;
      this.last = undefined;
      const missing =
        this.missingSince === undefined
          ? 0
          : unit((tick - this.missingSince + 1) / 60);
      this.tracking = [0, 0, 0, 0, 0, missing, 0, 0];
      return Array<number>(combatMotionInputs.length).fill(0);
    }
    const {
      targetId: id,
      targetDx: x,
      targetDy: y,
      targetDz: z,
      targetSight,
    } = target;
    this.missingSince = undefined;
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
    // Predict one normal decision (two physics ticks) ahead in camera-relative
    // coordinates. Use unsaturated relative velocity and visible measurements only.
    const ahead = 2;
    const cameraYaw = pose?.yaw ?? 0;
    const cameraPitch = pose?.pitch ?? 0;
    const continuous =
      prev && prev.id === id && dt > 0 && dt <= 10 ? prev : undefined;
    const firstVisible = continuous?.firstVisible ?? tick;
    this.tracking = [
      unit(((x + ahead * vx) * cos - (z + ahead * vz) * sin) / 20),
      unit((y + ahead * vy) / 8),
      unit(delta(targetSight.yawError) / 0.25),
      unit(targetSight.pitchError / 0.12),
      unit((tick - firstVisible + 1) / 60),
      0,
      continuous ? unit(delta(cameraYaw - continuous.cameraYaw) / 0.25) : 0,
      continuous ? unit((cameraPitch - continuous.cameraPitch) / 0.12) : 0,
    ];
    this.last = {
      id,
      tick,
      x,
      y,
      z,
      yaw,
      pitch,
      rates,
      features,
      cameraYaw,
      cameraPitch,
      firstVisible,
    };
    return features;
  }
}
