import { networkIds, phase3Networks } from "../../../packages/core/src/phase3";
import {
  combatTrainingState,
  type CombatHistory,
} from "../lib/combat-training-state";
import styles from "./combat-lineage.module.css";

const branches = networkIds.filter((id) => id.startsWith("3D."));
const short = (id: string) => id.slice(0, 8);

export function CombatLineage({
  history,
  inspect,
}: {
  history: CombatHistory;
  inspect?: (id: string) => void;
}) {
  const base = combatTrainingState(history);
  const saved = base.saved;
  const record = base.record;
  return (
    <div className={styles.tree} data-expanded={!!inspect}>
      <div className={styles.root}>
        <strong>General PvP</strong>
        <span className={styles.state} data-trained={base.trained}>
          {base.label}
        </span>
        {record && (
          <small>
            {record.session} · Generation {record.generation}
            {saved?.id === record.id
              ? " · Saved"
              : saved
                ? " (last saved " + saved.session + " generation " + saved.generation + ")"
                : base.trained && history.saved
                ? " · No checkpoint"
                : ""}
          </small>
        )}
        {inspect && record && (
          <button type="button" onClick={() => inspect(record.id)}>
            Inspect {short(record.id)}
          </button>
        )}
      </div>
      <div className={styles.caption}>
        Fine-tunes from saved PvP populations
      </div>
      <ul>
        {branches.map((id) => {
          const state = combatTrainingState(history, id);
          const [name, ...steps] = phase3Networks[id];
          const heading = (
            <>
              <b>{id}</b>
              <strong>{name}</strong>
              <span className={styles.state} data-trained={state.trained}>
                {state.label}
                {state.trained ? " · " + state.trainedSteps + "/4" : ""}
              </span>
            </>
          );
          return (
            <li key={id}>
              {inspect ? (
                <details>
                  <summary>{heading}</summary>
                  <ol>
                    {steps.map((step, i) => {
                      const status = combatTrainingState(history, id, i);
                      const r = status.record;
                      return (
                        <li key={step}>
                          <strong>
                            {i + 1}. {step}
                          </strong>
                          <span
                            className={styles.state}
                            data-trained={status.trained}
                          >
                            {status.label}
                          </span>
                          {r && (
                            <small>
                              Base {short(r.skill!.foundationRunId!)} ·
                              Generation {r.skill!.foundationGeneration}
                              {" · "}
                              {r.localGenerations} {r.localGenerations === 1 ? "generation" : "generations"} on this step
                              {history.saved?.has(r.id) ? " · Saved" : ""}
                            </small>
                          )}
                          {r && (
                            <button type="button" onClick={() => inspect(r.id)}>
                              Inspect {short(r.id)}
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ol>
                </details>
              ) : (
                <div className={styles.row}>{heading}</div>
              )}
            </li>
          );
        })}
      </ul>
      {inspect && (
        <p>
          Each branch starts with a copy of the general PvP population. A step
          counts as trained after one full generation on that step. Evaluations
          and inherited generations are excluded. Counts show training coverage
          across runs. Check evaluation results for performance.
        </p>
      )}
    </div>
  );
}
