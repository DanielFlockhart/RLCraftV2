"use client";
import { newCourse } from "../../../packages/core/src/skill-course";
import { TrainingCard } from "./training-controls";
import { useLessonHistory } from "./use-lesson-history";
import type { Run } from "@mlcraft/core";
import type {
  SkillPlan,
  SkillSettings,
} from "../../../packages/core/src/skill-plan";
import { motorGoals } from "../../../packages/core/src/motor-lessons";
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
  runs,
  plan,
  online,
  selected,
  choose,
  draft,
}: Props) {
  const course = newCourse(draft.network);
  const { steps, modules, size } = course;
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
  const motor = draft.network === "3A.1";
  const cards = steps.map((label, n) => {
    const segments = groups[n],
      last = segments.at(-1);
    const isCurrent = plan?.step === n && !plan.mixed;
    const inPlan =
      !!plan &&
      (last ? last.spec.skill?.planId === plan.id : n >= plan.settings.step);
    const source = inPlan ? plan : undefined;
    const champion = source?.champions.find((c) => c.step === n);
    const { reviews, evidence: confirmed, delta } = reviewEvidence(source, n);
    const frozen = champion?.rate ?? confirmed?.rate;
    const latestEval = manual[n],
      manualData = latestEval && cache[latestEval.id]?.data;
    const options = source?.settings ?? draft;
    const gate =
      course.gate(
        n,
        source ? source.threshold : draft.threshold / 100,
        source ? source.settings.examThreshold : draft.examThreshold / 100,
      ) * 100;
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
    const prefix = label.match(/^([A-Z]\d+) /);
    const id = prefix?.[1] ?? String(n + 1).padStart(2, "0");
    const title = label.slice(prefix?.[0].length ?? 0);
    const limit = options.lessonGenerations?.[n] ?? options.generations;
    const standalone = last && !source;
    const showTotals = last && !pending && !failed;
    return (
      <TrainingCard
        key={n}
        code={id}
        title={title}
        active={active}
        selected={selected === n}
        choose={() => choose(n)}
        qualified={!!champion}
        status={status}
      >
        {motor && <p>{motorGoals[n]}</p>}
        {source && (
          <small>
            {reviews.length} reviews · {gate.toFixed(0)}% required
          </small>
        )}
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
            {last?.spec.ticksPerEpisode ?? options.ticksPerEpisode} steps per
            trial
          </small>
          {!standalone && (
            <small>
              {Math.round(gate)}% {course.exam(n) ? "exam" : "promotion"} gate
            </small>
          )}
        </div>
        {stats.training.trials > 0 && (
          <div className={"combat-stage-stats " + styles.rates}>
            <small>
              <strong>
                {pct(stats.training.wins / stats.training.trials)}
              </strong>{" "}
              training success ({stats.training.wins}/{stats.training.trials})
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
            {pct(manualData.heldOut.wins / manualData.heldOut.trials)} manual
            frozen evaluation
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
                      {s.testedStep !== undefined
                        ? " · " + steps[s.testedStep]
                        : ""}
                    </a>{" "}
                    · slot {s.slot} · {s.wins}/{s.trials} (
                    {pct(s.wins / s.trials)})
                    {s.modules?.map(
                      (m, index) =>
                        m.trials > 0 && (
                          <span key={index} style={{ display: "block" }}>
                            {modules[index]} {pct(m.wins / m.trials)}
                          </span>
                        ),
                    )}
                  </small>
                ))}
              </div>
            ))}
            {confirmed !== undefined && (
              <small>
                95% Wilson interval {confirmed.interval.map(pct).join("–")} ·
                panel gap {(100 * confirmed.spread).toFixed(1)} pp. Trials share
                layouts.
              </small>
            )}
            {delta !== undefined && (
              <small>Retention change {(100 * delta).toFixed(1)} pp</small>
            )}
          </details>
        )}
        {failed && (
          <small role="status">Could not load all training results.</small>
        )}
        {last && (
          <NeatStageFitnessChart
            label="Average fitness"
            points={stats.points}
            loading={pending}
            complete={!!champion || (!active && last.status === "completed")}
            showBestFit
          />
        )}
      </TrainingCard>
    );
  });
  if (!modules.length)
    return <div className={"stage-grid " + styles.grid}>{cards}</div>;
  return (
    <div className={styles.modules}>
      {modules.map((name, i) => {
        const qualified =
          plan?.champions.filter((c) => Math.floor(c.step / size) === i) ?? [];
        const exam = qualified.find((c) => course.exam(c.step));
        return (
          <details
            key={name}
            open={
              Math.floor(selected / size) === i ||
              Math.floor((plan?.step ?? -1) / size) === i
            }
          >
            <summary>
              {name} · {qualified.length}/{size} qualified{" "}
              {exam && " · Exam " + pct(exam.rate)}
            </summary>
            <div className={"stage-grid " + styles.grid}>
              {cards.slice(i * size, i * size + size)}
            </div>
          </details>
        );
      })}
    </div>
  );
}
