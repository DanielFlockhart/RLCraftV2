import type { CombatRecord } from "../../../packages/core/src/combat-lineage";
import type { NetworkId } from "../../../packages/core/src/phase3";
import { active } from "./training-progress";

export type CombatHistory = {
  records: CombatRecord[];
  saved?: Set<string>;
  supported: boolean;
  retrying?: string;
};

export function combatTrainingState(
  history: CombatHistory,
  network?: NetworkId,
  step?: number,
) {
  const rows = history.records.filter(
    (r) =>
      r.skill?.network === network &&
      (step === undefined || r.skill?.step === step),
  );
  const current = rows.find((r) => active(r.status));
  const trained = rows.find((r) => r.localGenerations > 0);
  const saved = rows.find(
    (r) => r.localGenerations > 0 && history.saved?.has(r.id),
  );
  const partial = rows.find((r) => r.localEpisodes > 0);
  const record = current ?? saved ?? trained ?? partial ?? rows[0];
  const label = current
    ? current.status === "running"
      ? "Training"
      : current.status
    : !network && history.retrying
      ? "Retrying " + history.retrying
      : trained
        ? "Trained"
        : partial
          ? "Partial"
          : "Untrained";
  const trainedSteps = new Set(
    rows.filter((r) => r.localGenerations > 0).map((r) => r.skill?.step),
  ).size;
  return { record, label, trained: !!trained, saved, trainedSteps, current };
}
