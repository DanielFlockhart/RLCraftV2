import {
  combatTrainingState,
  type CombatHistory,
} from "../lib/combat-training-state";
import styles from "./combat-lineage.module.css";

const short = (id: string) => id.slice(0, 8);

export function CombatLineage({
  history,
  inspect,
}: {
  history: CombatHistory;
  inspect: (id: string) => void;
}) {
  const base = combatTrainingState(history);
  const saved = base.saved;
  const record = base.record;
  return (
    <div className={styles.checkpoint}>
      <span className={styles.state} data-trained={base.trained}>
        {base.label}
      </span>
      {record && (
        <small>
          {record.session} · Generation {record.generation}
          {saved?.id === record.id
            ? " · Saved"
            : saved
              ? " (last saved " +
                saved.session +
                " generation " +
                saved.generation +
                ")"
              : base.trained && history.saved
                ? " · No checkpoint"
                : ""}
        </small>
      )}
      {record && (
        <button type="button" onClick={() => inspect(record.id)}>
          Inspect {short(record.id)}
        </button>
      )}
    </div>
  );
}
