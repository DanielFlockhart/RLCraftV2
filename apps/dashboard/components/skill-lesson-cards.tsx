"use client";
import { useLessonHistory } from "./use-lesson-history";
import type { Run } from "@mlcraft/core";
import type {
  SkillPlan,
  SkillSettings,
} from "../../../packages/core/src/skill-plan";
import { Fragment } from "react";
import {
  travelCode,
  travelModules,
} from "../../../packages/core/src/travel-lessons";
import { examination } from "../../../packages/core/src/generalist";
import { motorTrialPlan } from "../../../packages/core/src/motor";
import {
  lessonRuns,
  lessonTotals,
  reviewEvidence,
} from "../lib/skill-lesson-stats";
import { NeatStageFitnessChart } from "./neat-stage-fitness";
import styles from "./skill-lesson-cards.module.css";

const pct = (v: number) => (v * 100).toFixed(1) + "%";
const panelNames = {
  screen: "Screen",
  confirmA: "Confirmation A",
  confirmB: "Confirmation B",
  reference: "Previous champion",
  regression: "Retention",
};
type Props = {
  steps: string[];
  runs: Run[];
  plan?: SkillPlan;
  online: boolean;
  selected: number;
  choose: (step: number) => void;
  draft: Pick<
    SkillSettings,
    | "lessonGenerations"
    | "population"
    | "agents"
    | "generations"
    | "ticksPerEpisode"
    | "network"
  > & { threshold: number; examThreshold: number };
};
export function SkillLessonCards({
  steps,
  runs,
  plan,
  online,
  selected,
  choose,
  draft,
}: Props) {
  const groups = steps.map((_, n) => lessonRuns(runs, plan, n));
  const manual = steps.map((_, n) =>
    runs.find(
      (r) =>
        r.spec.component === "evaluation" &&
        r.spec.skill?.step === n &&
        !r.spec.skill.planId &&
        !r.spec.skill.mixed,
    ),
  );
  const cache = useLessonHistory(
    [...groups.flat(), ...manual.filter((r): r is Run => !!r)].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    ),
    online,
  );
  return (
    <div className={"stage-grid " + styles.grid}>
      {steps.map((label, n) => {
        const segments = groups[n],
          last = segments.at(-1);
        const isCurrent = plan?.step === n && !plan.mixed;
        const inPlan =
          !!plan &&
          (last
            ? last.spec.skill?.planId === plan.id
            : n >= plan.settings.step);
        const source = inPlan ? plan : undefined;
        const champion = source?.champions.find((c) => c.step === n);
        const { reviews, confirmed, delta } = reviewEvidence(source, n);
        const frozen = champion?.rate ?? confirmed;
        const latestEval = manual[n],
          manualData = latestEval && cache[latestEval.id]?.data;
        const options = source?.settings ?? draft;
        const gate = examination(draft.network, n)
          ? source
            ? (source.settings.examThreshold ?? 0.85) * 100
            : draft.examThreshold
          : source
            ? source.threshold * 100
            : draft.threshold;
        const rounds = motorTrialPlan(
          1,
          options.agents,
          options.population,
        ).episodesPerEvolution;
        const stats = lessonTotals(
          segments.flatMap((r) => cache[r.id]?.data ?? []),
        );
        const pending = segments.some((r) => !cache[r.id]);
        const failed = segments.some((r) => cache[r.id]?.error);
        const active =
          !!source &&
          isCurrent &&
          (source.status === "running" || source.status === "paused");
        const status = champion
          ? "Qualified"
          : source && isCurrent
            ? source.status === "running"
              ? source.phase === "train"
                ? "Training"
                : "Reviewing"
              : source.status
            : (last?.status ?? "Untrained");
        const prefix = label.match(/^([ABCDEFTML]\d+) /);
        const id = prefix?.[1] ?? String(n + 1).padStart(2, "0");
        const title = label.slice(prefix?.[0].length ?? 0);
        const limit = options.lessonGenerations?.[n] ?? options.generations;
        const standalone = last && !source;
        const showTotals = last && !pending && !failed;
        return (
          <Fragment key={n}>
            {draft.network === "3B.1" && n % 8 === 0 && (
              <h3 style={{ gridColumn: "1 / -1" }}>{travelModules[n / 8]}</h3>
            )}
            <article
              className={"stage-card combat-full-run-card " + styles.card}
              data-active={active}
              data-selected={selected === n}
            >
              <h4>
                <button
                  type="button"
                  aria-pressed={selected === n}
                  onClick={() => choose(n)}
                >
                  <span className="stage-number">{id}</span>
                  <span>{title}</span>
                  <span className={styles.status} data-qualified={!!champion}>
                    {status}
                  </span>
                </button>
              </h4>
              <div className="combat-stage-stats">
                <small>
                  {standalone
                    ? stats.points.length
                    : showTotals
                      ? stats.points.length + " / " + limit
                      : "Up to " + limit}{" "}
                  generations
                </small>
                {Number.isFinite(rounds) && (
                  <small>
                    {standalone
                      ? stats.batches
                      : (showTotals ? stats.batches + " / " : "") +
                        rounds * limit}{" "}
                    trial episodes
                  </small>
                )}
                <small>
                  {last?.spec.ticksPerEpisode ?? options.ticksPerEpisode} steps
                  per trial
                </small>
                {!standalone && (
                  <small>
                    {Math.round(gate)}%{" "}
                    {examination(draft.network, n) ? "exam" : "promotion"} gate
                  </small>
                )}
              </div>
              {stats.training.trials > 0 && (
                <div className={"combat-stage-stats " + styles.rates}>
                  <small>
                    <strong>
                      {pct(stats.training.wins / stats.training.trials)}
                    </strong>{" "}
                    training success ({stats.training.wins}/
                    {stats.training.trials})
                  </small>
                  {stats.heldOut.trials > 0 && (
                    <small>
                      <strong>
                        {pct(stats.heldOut.wins / stats.heldOut.trials)}
                      </strong>{" "}
                      held out ({stats.heldOut.wins}/{stats.heldOut.trials})
                    </small>
                  )}
                </div>
              )}
              {frozen !== undefined && (
                <small>
                  <strong>{pct(frozen)}</strong> frozen evaluation success
                </small>
              )}
              {manualData && manualData.heldOut.trials > 0 && (
                <small>
                  {pct(manualData.heldOut.wins / manualData.heldOut.trials)}{" "}
                  manual frozen evaluation
                </small>
              )}
              {reviews.length > 0 && (
                <details className={styles.review}>
                  <summary>
                    Review {reviews.length} ·{" "}
                    {champion
                      ? "confirmed"
                      : active && source?.phase !== "train"
                        ? "in progress"
                        : "below gate"}
                  </summary>
                  {reviews.map((scores, i) => (
                    <div key={scores[0]?.runId ?? i}>
                      {reviews.length > 1 && <small>Review {i + 1}</small>}
                      {scores.map((s) => (
                        <small key={s.runId}>
                          <a href={"/?view=training&run=" + s.runId}>
                            {panelNames[s.panel]}
                            {draft.network === "3B.1" &&
                            s.testedStep !== undefined
                              ? " " + travelCode(s.testedStep)
                              : ""}
                          </a>{" "}
                          · slot {s.slot} · {s.wins}/{s.trials} (
                          {pct(s.wins / s.trials)})
                          {s.modules?.map((m, index) => (
                            <span key={index} style={{ display: "block" }}>
                              {travelModules[index]} {pct(m.wins / m.trials)}
                            </span>
                          ))}
                        </small>
                      ))}
                    </div>
                  ))}
                  {delta !== undefined && (
                    <small>
                      Retention change {(100 * delta).toFixed(1)} pp
                    </small>
                  )}
                </details>
              )}
              {failed && (
                <small role="status">
                  Could not load all training results.
                </small>
              )}
              {last && (
                <NeatStageFitnessChart
                  label="Average fitness"
                  points={stats.points}
                  loading={pending}
                  complete={
                    !!champion || (!active && last.status === "completed")
                  }
                  showBestFit
                />
              )}
            </article>
          </Fragment>
        );
      })}
    </div>
  );
}
