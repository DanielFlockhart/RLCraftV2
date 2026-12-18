import { neatActions, actionIndex, type NeatAction } from "../../core/src/neat-actions.js";
import type { Action, PolicyObservation } from "@mlcraft/core";
import { motorSensors } from "../../core/src/motor-feedback.js";
import {
  playerOperations,
  playerStage,
} from "../../core/src/player-lessons.js";
export const objectiveKinds = [
  "craft",
  "equip",
  "place",
  "retrieve",
  "store",
  "prime",
  "smelt",
  "consume",
  "activate",
  "fill",
  "pour",
  "walk",
  "heal",
  "pickup",
  "focus",
  "milk",
  "shear",
  "feed",
  "lead",
  "launch",
  "mount",
  "dismount",
  "sail",
];
export const playerSensors = [
  ...objectiveKinds.map((k) => "goal_" + k),
  "remaining",
  "inventory_count",
  "remembered",
  "fuel_first",
  "reverse",
  "stop",
  "hazard_ahead",
  "animal_near",
  "boat_speed",
  "face_x",
  "face_y",
  "face_z",
  "close_block",
  "phase",
  ...Array.from({ length: 9 }, (_, i) => "requested_slot_" + i),
];
import { family } from "../../core/src/generalist.js";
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
export const miningSensors = [
  "requested_material",
  "cursor_material",
  "harvest_tier",
  "preferred_tool",
  "hardness",
  "aim_task",
  "extract_task",
  "digging",
  "remaining_quota",
  "visible_drop",
  "remembered_target",
  "lava_nearby",
  "drop_ahead",
  "dig_progress",
  ...Array.from({ length: 9 }, (_, i) =>
    ["tool", "durability", "selected"].map((n) => n + "_" + i),
  ).flat(),
];
export function additionalSensors(id:NetworkId) {
  if(id==="3A.1")return ["legacy_lateral"];
  if(id==="3B.1")return ["arrival_radius","speed_limit","final_waypoint","precision_stop"];
  if(id==="3I.1")return ["clear_left","clear_forward","clear_right"];
  return [];
}
export function additionalFeatures(id:NetworkId,o:PolicyObservation) {
  const s=o.skill!;
  if(id==="3A.1")return [s.motorFeedback?.legacyRight??s.motorFeedback?.inputs[1]??0];
  if(id==="3B.1")return s.travel?.arrival??[0,0,0,0];
  if(id==="3I.1")return s.player?.clearance??[0,0,0];
  return [];
}
export function stageSchema(
  id: NetworkId,
  motorVersion?: number,
  skillVersion?: number,
) {
  const ids = family(id);
  return {
    inputs: [
      ...ids.map((n) => "task_" + n),
      ...(skillVersion === 2 ? playerSensors : []),
      ...(motorVersion === 2 ? motorSensors : []),
      ...(id.startsWith("3C") ? miningSensors : []),
    ],
    outputs: neatActions,
  };
}
export function stageFeatures(
  id: NetworkId,
  o: PolicyObservation,
  motorVersion?: number,
  skillVersion?: number,
) {
  const s = o.skill!;
  return [
    ...family(id).map((n) => Number(n === (s.task ?? id))),
    ...(skillVersion === 2
      ? (s.player?.inputs ?? playerSensors.map(() => 0))
      : []),
    ...(motorVersion === 2
      ? (s.motorFeedback?.inputs ?? motorSensors.map(() => 0))
      : []),
    ...(id.startsWith("3C")
      ? (s.miningInputs ?? miningSensors.map(() => 0))
      : []),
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
    s.player
      ? s.step / 47
      : s.motorFeedback
        ? 0
        : s.step / (s.miningInputs ? 47 : 3),
    s.health / 20,
    s.oxygen / 20,
    s.food / 20,
  ];
}

export function skillSignals(
  id: NetworkId,
  o: PolicyObservation,
  names: readonly string[],
  values: number[],
  extended = true,
): Action {
  const get = (name: NeatAction) =>
    values[names === neatActions ? actionIndex[name] : names.indexOf(name)] ?? 0;
  // Legacy standalone aiming and equipment tasks have no movement controls.
  const mobile = extended || (id !== "3A.2" && id !== "3C.1" && id !== "3I.2");
  const slotValue = (i: number) => get(("slot_" + i) as NeatAction);
  const pose = o.inputs.channels["self.pose"]?.data as {
    yaw: number;
    pitch: number;
  };
  const mining = !!o.skill?.miningInputs;
  const choices: Operation[] = o.skill?.player
    ? playerOperations[playerStage(id)!]
    : mining
      ? ["dig"]
      : (operations[o.skill?.task ?? id] ?? []);
  let selectedSlot: number | undefined;
  const selectSlot = o.skill?.player?.kind === "equip" && id.startsWith("3G");
  if (mining || selectSlot)
    for (let i = 0; i < 9; i++)
      if (
        slotValue(i) >
        (selectedSlot === undefined ? 0.4 : slotValue(selectedSlot))
      )
        selectedSlot = i;
  const operation = choices.reduce<Operation | undefined>(
    (best, op) => (get(op) > (best ? get(best) : 0.15) ? op : best),
    undefined,
  );
  const sneak = mobile && get("sneak") > 0.5;
  return {
    controls: {
      forward: mobile && get("forward") > Math.max(0, get("back")),
      back: mobile && get("back") > Math.max(0, get("forward")),
      left: mobile && get("left") > Math.max(0, get("right")),
      right: mobile && get("right") > Math.max(0, get("left")),
      jump: mobile && get("jump") > 0.2,
      sprint: mobile && !sneak && get("sprint") > 0.4,
      sneak,
    },
    look: {
      yaw: pose.yaw + get("yaw_delta") * 0.38,
      pitch:
        (clamp((pose.pitch + get("pitch_delta") * 0.25) / (Math.PI / 2)) *
          Math.PI) /
        2,
    },
    ...(selectSlot && operation === "equip"
      ? { hotbarSlot: selectedSlot }
      : {}),
    ...(mining
      ? { miningSlot: selectedSlot, cancelDig: get("cancel_dig") > 0.6 }
      : {}),
    operation,
  };
}
