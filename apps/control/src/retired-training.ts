import type { RunSpec } from "@mlcraft/core";
import { skillGeneralistIds } from "../../../packages/core/src/phase3.js";
/** Kept separate from skill-stage motor features and interaction-world setup. */
export const retiredStage = (stage: unknown) =>
  stage === "motor" || stage === "interaction";
// A queued or paused run can outlive the controller version that created it.
export function retiredTraining(spec?: RunSpec) {
  if (!spec) return false;
  if (spec.skill)
    return (
      spec.stage !== "skill" ||
      !spec.skill.generalist ||
      !skillGeneralistIds.includes(spec.skill.network)
    );
  return retiredStage(spec.stage);
}
export const retiredMessage =
  "This training mode has been retired. Use the phase generalist or the 3D PvP trainer.";
