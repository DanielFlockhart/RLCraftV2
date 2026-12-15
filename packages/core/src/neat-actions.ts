import { skillOperations } from "./phase3.ts";

// The order is part of the checkpoint format. Keep the original combat prefix.
export const neatActions = Object.freeze([
  "forward", "back", "left", "right", "jump", "sprint",
  "yaw_delta", "pitch_delta", "sneak",
  "attack", "block", "use", "hotbar_next", "hotbar_previous",
  "consume_main", "consume_offhand",
  ...skillOperations,
  "slot_0", "slot_1", "slot_2", "slot_3", "slot_4",
  "slot_5", "slot_6", "slot_7", "slot_8", "cancel_dig",
] as const);

export type NeatAction = (typeof neatActions)[number];
export const actionIndex = Object.freeze(
  Object.fromEntries(neatActions.map((name, index) => [name, index])) as Record<NeatAction, number>,
);
