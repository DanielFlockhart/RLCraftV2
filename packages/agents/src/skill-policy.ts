import type { Action, PolicyObservation } from "@mlcraft/core";
import type { NetworkId, Operation } from "../../core/src/phase3.js";

import { networkOperations as operations } from "../../core/src/phase3.js";
export const skillSensors = [
  "yaw_error",
  "pitch_error",
  "aligned",
  "visible",
  "in_range",
  "held",
  "progress",
  "ready",
  "mounted",
  "submerged",
  "hungry",
  "loaded",
  "fuelled",
  "failed",
  "step",
  "health",
  "oxygen",
  "food",
];
export function skillControls(id: NetworkId) {
  const camera = ["yaw_delta", "pitch_delta"];
  const movement = [
    "forward",
    "back",
    "left",
    "right",
    "jump",
    "sprint",
    "sneak",
  ];
  return [
    ...(id === "3A.2" || id === "3C.1" || id === "3I.2" ? [] : movement),
    ...camera,
    ...(operations[id] ?? []),
  ];
}
const clamp = (n: number) => Math.max(-1, Math.min(1, n));
export function skillFeatures(o: PolicyObservation) {
  const s = o.skill!,
    t = o.motor!;
  const pose = o.inputs.channels["self.pose"]?.data as {
    yaw: number;
    pitch: number;
  };
  const angle = Math.atan2(-t.targetDx, -t.targetDz) - pose.yaw;
  const pitch =
    Math.atan2(t.targetDy - 1.62, Math.hypot(t.targetDx, t.targetDz)) -
    pose.pitch;
  return [
    Math.atan2(Math.sin(angle), Math.cos(angle)) / Math.PI,
    clamp(pitch / Math.PI),
    +s.aligned,
    +s.visible,
    +s.inRange,
    +s.held,
    s.progress,
    +s.ready,
    +s.mounted,
    +s.submerged,
    +s.hungry,
    +s.loaded,
    +s.fuelled,
    Number(!!s.error),
    s.step / 3,
    s.health / 20,
    s.oxygen / 20,
    s.food / 20,
  ];
}

export function skillSignals(
  id: NetworkId,
  o: PolicyObservation,
  names: string[],
  values: number[],
): Action {
  const get = (name: string) => values[names.indexOf(name)] ?? 0;
  const pose = o.inputs.channels["self.pose"]?.data as {
    yaw: number;
    pitch: number;
  };
  const choices = operations[id] ?? [];
  const operation = choices.reduce<Operation | undefined>(
    (best, op) => (get(op) > (best ? get(best) : 0.15) ? op : best),
    undefined,
  );
  const sneak = get("sneak") > 0.5;
  return {
    controls: {
      forward: get("forward") > Math.max(0, get("back")),
      back: get("back") > Math.max(0, get("forward")),
      left: get("left") > Math.max(0, get("right")),
      right: get("right") > Math.max(0, get("left")),
      jump: get("jump") > 0.2,
      sprint: !sneak && get("sprint") > 0.4,
      sneak,
    },
    look: {
      yaw: pose.yaw + get("yaw_delta") * 0.38,
      pitch:
        (clamp((pose.pitch + get("pitch_delta") * 0.25) / (Math.PI / 2)) *
          Math.PI) /
        2,
    },
    operation,
  };
}
