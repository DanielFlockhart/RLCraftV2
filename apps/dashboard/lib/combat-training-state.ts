import type { CombatRecord } from "../../../packages/core/src/combat-lineage";
import { active } from "./training-progress";

export type CombatHistory = {
  records: CombatRecord[];
  saved?: Set<string>;
  supported: boolean;
  retrying?: string;
};

export function combatTrainingState(history: CombatHistory) {
  const rows = history.records;
  const current = rows.find((r) => active(r.status));
  const trained = rows.find((r) => r.generation > 0);
  const saved = rows.find((r) => r.generation > 0 && history.saved?.has(r.id));
  const partial = rows.find((r) => r.episode > 0);
  const record = current ?? saved ?? trained ?? partial ?? rows[0];
  const label = current
    ? current.status === "running"
      ? "Training"
      : current.status
    : history.retrying
      ? "Retrying " + history.retrying
      : trained
        ? "Trained"
        : partial
          ? "Partial"
          : "Untrained";
  return { record, label, trained: !!trained, saved, current };
}
