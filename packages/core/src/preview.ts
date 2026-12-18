import type { RunSpec } from "./index.js";
import type { SkillRequest } from "./interaction.js";

export type PreviewRequest = Omit<SkillRequest, "skill"> & {
  skill:
    | "MINE"
    | "TRAVEL"
    | "EXPLORE"
    | "INSPECT"
    | "PLACE"
    | "CRAFT"
    | "OPEN"
    | "RETRIEVE"
    | "STORE"
    | "SMELT";
  station?: string;
  needs?: Record<string, number>;
  dimension?: string;
  until?: number;
};
export function previewAllowed(spec: RunSpec) {
  return (
    spec.preview === true &&
    spec.backend === "mineflayer" &&
    spec.mode === "minecraft" &&
    spec.stage === "movement" &&
    spec.component === "environment" &&
    !spec.skill &&
    !spec.interaction &&
    !spec.simulation
  );
}
