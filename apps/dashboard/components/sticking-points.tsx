"use client";

import Link from "next/link";
import { useTrainingHistory } from "./use-training-history";
import { trainingStages, stageCode } from "../lib/training-stages";
import s from "./curriculum.module.css";

export function StickingPoints({ online }: { online: boolean }) {
  const { findings, partialDiagnostics } = useTrainingHistory(online);
  return (
    <div className={s.workspace}>
      <section className={s.banner}>
        <div className={s.line}>
          <h3>Sticking points</h3>
          <span className={s.pill}>
            {!online
              ? "Offline"
              : !findings
                ? "Checking history"
                : findings.length + " findings"}
          </span>
        </div>
        <p>
          Review failed exercises, missed qualification gates and slower splits.
          Each recommendation points to a place to investigate. Retraining
          starts only when you choose it.
        </p>
        {online && partialDiagnostics && (
          <p role="status">
            Some history is unavailable. Findings cover the connected sources
            only.
          </p>
        )}
        {online && findings?.length === 0 && (
          <p>
            No recurring failures or missed gates found in the available
            evidence.
          </p>
        )}
      </section>
      <div className={s.grid}>
        {online &&
          findings?.map((item, i) => {
            const stage = trainingStages.find((t) => t.id === item.target);
            return (
              <section className={s.card} key={item.source + "/" + i}>
                <div className={s.line}>
                  <h3>{item.title}</h3>
                  <small>Record {item.source.slice(0, 8)}</small>
                </div>
                <p>
                  {item.evidence.replace(/\b3[A-L]\.\d\b/g, (value) =>
                    stageCode(value),
                  )}
                </p>
                <p>{item.action}</p>
                <Link href={"/?view=training&stage=" + item.target}>
                  Review {stage?.code} · {stage?.name} ↗
                </Link>
              </section>
            );
          })}
      </div>
    </div>
  );
}
