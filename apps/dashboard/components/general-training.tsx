"use client";
import { stageCode } from "../lib/training-stages";
import { RetentionPanel, BatchControl } from "./neat-review-controls";
import { skillRetention } from "../lib/retention";
import { useState, type ReactNode } from "react";
import type { Run } from "@mlcraft/core";
import {
  newCourse,
  skillCourse,
  skillAgentLimit,
  currentCourse,
  defaultGate,
  defaultExamGate,
  defaultTolerance,
  skillTicks,
} from "../../../packages/core/src/skill-course";
import { active } from "../lib/training-progress";
import { TrainingTabs } from "./combat-tabs";
import {
  TrainingPanel,
  PlanProgress,
  PlanHistory,
  TrainingFields,
  PlanControls,
  EvaluationTrials,
  inRange,
  validSettings,
} from "./training-controls";
import { Performance } from "./skill-performance";
import { SkillLessonCards } from "./skill-lesson-cards";
import type { TrackProps } from "./skill-training";
import styles from "./skill-training.module.css";

const path = "phase3/skills";
function panel(title: string, content: ReactNode) {
  return <TrainingPanel title={title}>{content}</TrainingPanel>;
}
function lessonName(skill: NonNullable<Run["spec"]["skill"]>) {
  return skill.mixed
    ? "Mixed practice"
    : (skillCourse(skill).steps[skill.step] ?? "Unknown lesson");
}

export function SkillTrack(props: TrackProps) {
  const { network, name, runs, online, perform, plans, records, busy, ready } =
    props;
  const motor = props.stage === "phase3a";
  const travel = props.stage === "phase3b";
  const maxAgents = Math.min(props.maxAgents, skillAgentLimit(network));
  const course = newCourse(network);
  const { steps, modules, size, evaluationLimit } = course;
  const [step, choose] = useState(0);
  const [source, setSource] = useState("");
  const [view, setView] = useState("");
  const [planId, setPlanId] = useState("");
  const [settings, update] = useState({
    population: 256,
    agents: Math.min(32, maxAgents),
    generations: 12,
    seed: 42,
    ticksPerEpisode: skillTicks(network),
    tickMs: 100,
    threshold: 100 * defaultGate,
    examThreshold: 100 * defaultExamGate,
    regressionTolerance: 100 * defaultTolerance,
  });
  const [overrides, setOverrides] = useState<Record<number, number>>({});
  const limits = steps.map((_, i) => overrides[i] ?? settings.generations);
  const [trialOverride, setTrials] = useState<number>();
  const trials = trialOverride ?? (evaluationLimit === 42 ? 42 : 8);
  const choices = records.filter((r) => r.saved && !active(r.status));
  const prior = choices.find((r) => r.id === source);
  const transfer =
    !!prior &&
    (prior.skill.step !== step ||
      !!prior.skill.mixed ||
      !currentCourse(prior.skill));
  const trained = !!prior && prior.generation > 0;
  function select(id: string) {
    const row = choices.find((r) => r.id === id);
    setSource(id);
    if (!row) return;
    choose(currentCourse(row.skill) ? row.skill.step : 0);
    update({
      ...settings,
      agents: row.agents,
      population: row.skill.population,
      seed: row.seed,
      tickMs: row.tickMs,
      ticksPerEpisode: row.ticksPerEpisode,
    });
  }
  function pick(i: number) {
    if (i !== step && prior?.skill) {
      if (i === prior.skill.step)
        update({
          ...settings,
          ticksPerEpisode: prior.ticksPerEpisode,
          tickMs: prior.tickMs,
        });
    }
    choose(i);
  }
  const history = plans.filter((p) => p.settings.network === network);
  const owner =
    plans.find((p) => p.status === "running") ??
    history.find((p) => p.status === "paused") ??
    plans.find((p) => p.status === "paused");
  const plan =
    history.find((p) => p === owner) ??
    history.find((p) => p.id === planId) ??
    history[0];
  const planned = plan && skillCourse(plan.settings);
  const total = planned?.steps.length ?? 0;
  const recent = runs.filter(
    (r) =>
      r.spec.skill?.network === network &&
      r.spec.skill.generalist &&
      !r.spec.simulation &&
      !r.spec.curriculum,
  );
  const ids = new Set(recent.map((r) => r.id));
  const all = [
    ...recent,
    ...records
      .filter((r) => r.skill.network === network && !ids.has(r.id))
      .map((r) => r.run),
  ];
  const current = all.find((r) => active(r.status));
  const latest = current ?? all[0];
  const selected = all.find((r) => r.id === view) ?? latest;
  const occupied = runs.some(
    (r) => r.spec.mode === "minecraft" && active(r.status),
  );
  const values = [
    ["generations", "Initial generations per lesson", 1, 10000],
    ["threshold", "Promotion (%)", 1, 100],
    ...(modules.length
      ? [["examThreshold", "Examination (%)", 1, 100] as const]
      : []),
    ["regressionTolerance", "Allowed decline (pp)", 0, 100],
  ] as const;
  const valid =
    validSettings(settings, maxAgents) &&
    values.every(([key, , min, max]) => inRange(settings[key], min, max)) &&
    limits.every((n) => inRange(n, 1, 10000));
  const blocked =
    busy ||
    !online ||
    !ready ||
    !!owner ||
    occupied ||
    !valid ||
    (!!source && !prior);
  const cannotTrain = blocked || (transfer && !trained);
  function start(mode: "run" | "evaluate", allSkills = false) {
    const { threshold, examThreshold, regressionTolerance, ...base } = settings;
    if (mode === "run") setPlanId("");
    void perform(path + (mode === "run" ? "/full-runs" : ""), {
      ...base,
      network,
      generalist: true,
      step: allSkills ? course.final : step,
      sourceRunId: prior?.id,
      ...(mode === "run"
        ? {
            lessonGenerations: limits,
            threshold: threshold / 100,
            examThreshold: examThreshold / 100,
            regressionTolerance: regressionTolerance / 100,
          }
        : {
            evaluate: true,
            generations: allSkills ? course.examTrials(course.final) : trials,
          }),
    });
  }
  const selector = (
    <label>
      Starting population
      <select value={source} onChange={(e) => select(e.target.value)}>
        <option value="">New generalist</option>
        {choices.map((r) => (
          <option
            key={r.id}
            disabled={!travel && !currentCourse(r.skill)}
            value={r.id}
          >
            {lessonName(r.skill)} / generation {r.generation} /{" "}
            {r.id.slice(0, 8)} / {r.status}
          </option>
        ))}
      </select>
    </label>
  );
  const picker = (
    <label>
      Lesson
      <select value={step} onChange={(e) => pick(+e.target.value)}>
        {modules.length
          ? modules.map((name, m) => (
              <optgroup key={name} label={name}>
                {steps.slice(m * size, (m + 1) * size).map((label, i) => (
                  <option key={label} value={m * size + i}>
                    {label}
                  </option>
                ))}
              </optgroup>
            ))
          : steps.map((label, i) => (
              <option value={i} key={label}>
                {label}
              </option>
            ))}
      </select>
    </label>
  );
  const fields = (
    <div className={styles.options}>
      {selector}
      {picker}
    </div>
  );
  const latestMetric = props.metrics.findLast(
    (m) => m.runId === latest?.id && (m.interaction || m.combat),
  );
  const result = latestMetric?.interaction ?? latestMetric?.combat;
  const budget = owner === plan && plan ? plan.settings : settings;
  const full = panel(
    name + " Full Run",
    <>
      <p>
        {steps.length} lessons · {budget.population} genomes · {budget.agents}{" "}
        agents per batch · {budget.generations} initial generations per lesson
      </p>
      {!ready && <p role="status">Waiting for the training controller.</p>}
      {owner && owner !== plan && (
        <p role="status">
          Another Full Run is active on {stageCode(owner.settings.network.slice(0, 2))}.
        </p>
      )}
      {occupied && !current && (
        <p role="status">Minecraft is reserved by another session.</p>
      )}
      {history.length > 1 && (
        <PlanHistory
          plans={history}
          value={plan?.id}
          select={setPlanId}
          disabled={!!plan && plan === owner}
          describe={(p) => skillCourse(p.settings).steps[p.step]}
        />
      )}
      {plan && planned && (
        <>
          <strong>
            {plan.status} /{" "}
            {plan.mixed ? "Mixed practice" : planned.steps[plan.step]} /{" "}
            {plan.phase} / {plan.champions.length} of {total} lessons qualified
          </strong>
          <PlanProgress
            label="Qualified lessons"
            value={plan.champions.length}
            total={total}
          />
          {!plan.mixed && (
            <p>
              {plan.trained} generations ·{" "}
              {Math.round(
                100 *
                  planned.gate(
                    plan.step,
                    plan.threshold,
                    plan.settings.examThreshold,
                  ),
              )}
              % gate
            </p>
          )}
          {plan.error && <p role="alert">{plan.error}</p>}
          {plan.status === "unqualified" && !owner && (
            <button
              disabled={busy || !online || !ready || occupied}
              onClick={() =>
                perform(path + "/full-runs/" + plan.id + "/resume")
              }
            >
              Continue from checkpoint
            </button>
          )}
          {owner === plan && plan.controlsVersion === 2 && (
            <BatchControl
              key={plan.id}
              current={plan.settings.agents}
              pending={plan.pendingAgents}
              disabled={busy || !online}
              limit={Math.min(maxAgents, plan.settings.population)}
              apply={(agents) =>
                perform(path + "/full-runs/" + plan.id + "/resize-batches", {
                  agents,
                })
              }
            />
          )}
          {owner === plan && (plan.controlsVersion === 2 || !plan.mixed) && (
            <div className={styles.actions}>
              {plan.controlsVersion === 2 && (
                <button
                  className="secondary"
                  disabled={
                    busy ||
                    !online ||
                    plan.status !== "running" ||
                    plan.nextRequested ||
                    plan.previousRequested ||
                    (!plan.mixed && plan.step === 0)
                  }
                  onClick={() =>
                    perform(path + "/full-runs/" + plan.id + "/previous-lesson")
                  }
                >
                  Previous lesson
                </button>
              )}
              {!plan.mixed && (
                <button
                  disabled={
                    busy ||
                    !online ||
                    plan.status !== "running" ||
                    plan.previousRequested ||
                    plan.nextRequested
                  }
                  onClick={() =>
                    perform(path + "/full-runs/" + plan.id + "/next-lesson")
                  }
                >
                  {plan.step === planned.final
                    ? "Start mixed practice"
                    : "Next lesson"}
                </button>
              )}
              <small role="status">
                {plan.nextRequested || plan.previousRequested
                  ? "Switching after the current training or evaluation block."
                  : "Switching transfers the population. Skipped lessons stay unqualified."}
              </small>
            </div>
          )}
          <RetentionPanel
            rows={skillRetention(plan, planned.steps)}
            tolerance={plan.settings.regressionTolerance ?? defaultTolerance}
            legacy={plan.controlsVersion !== 2}
          />
          {owner === plan && (
            <PlanControls
              status={plan.status}
              disabled={busy || !online}
              act={(action) =>
                perform(path + "/full-runs/" + plan.id + "/" + action)
              }
            />
          )}
        </>
      )}
      {latest && (
        <footer>
          <a href={"/?view=training&run=" + latest.id}>
            {latest.id.slice(0, 8)} · {lessonName(latest.spec.skill!)} ·{" "}
            {latest.status} · {latest.episode} / {latest.spec.episodes} trials
          </a>
          {result && (
            <span>
              {result.heldOut ? "Held out" : "Latest batch"} ·{" "}
              {"successes" in result ? result.successes : result.wins} /{" "}
              {result.trials} successes
            </span>
          )}
          {current && !current.spec.skill?.planId && (
            <>
              {["running", "paused"].includes(current.status) && (
                <button
                  className="secondary"
                  disabled={!online || busy}
                  onClick={() =>
                    perform(
                      "runs/" +
                        current.id +
                        (current.status === "paused" ? "/resume" : "/pause"),
                    )
                  }
                >
                  {current.status === "paused" ? "Resume" : "Pause"}
                </button>
              )}
              <button
                className="secondary"
                disabled={!online || busy}
                onClick={() => perform("runs/" + current.id + "/cancel")}
              >
                Cancel session
              </button>
            </>
          )}
        </footer>
      )}
      {fields}
      <div className={styles.actions}>
        <label>
          Initial generations for {steps[step]}
          <input
            type="number"
            min={1}
            max={10000}
            value={limits[step]}
            onChange={(e) =>
              setOverrides({ ...overrides, [step]: +e.target.value })
            }
          />
        </label>
        <button className="secondary" onClick={() => setOverrides({})}>
          Reset initial generations
        </button>
      </div>
      <p>
        Training stays on the selected lesson until you choose Next lesson.
        After the initial generations, each additional generation gets a new
        review. On the last lesson you can switch to continuous mixed practice.
        {course.moduleGate &&
          " Final qualification requires " +
            Math.round(
              100 *
                course.gate(
                  course.final,
                  settings.threshold / 100,
                  settings.examThreshold / 100,
                ),
            ) +
            "% overall and at least " +
            100 * course.moduleGate +
            "% in every module."}
      </p>
      {travel && prior?.skill && !currentCourse(prior.skill) && (
        <p>
          Training transfers this legacy population into the new course.
          Previous qualifications stay in legacy history.
        </p>
      )}
      <div className={styles.actions}>
        <button
          className="primary"
          disabled={cannotTrain}
          onClick={() => start("run")}
        >
          {transfer
            ? "Transfer and train"
            : prior
              ? "Continue selected lesson"
              : "Start Full Run"}
        </button>
      </div>
      {!valid && (
        <p role="alert">Check initial generations and training settings.</p>
      )}
      {transfer && !trained && (
        <p>A transfer requires a completed generation on the source lesson.</p>
      )}
      <p>
        Full Run starts at the selected lesson. Up to three candidates share a
        screening panel. The leader faces two independent confirmations and a
        retention check against a saved champion. Earlier lessons rotate through
        reviews.
      </p>
      {plan?.revision !== undefined && (
        <p>Revision priority · {steps[plan.revision]}</p>
      )}
      {motor && current && (
        <details open>
          <summary>Live controls</summary>
          {props.agents
            ?.filter((a) => a.runId === current.id)
            .map((a) => (
              <p key={a.username}>
                {a.username} · {a.motorControls?.join(" + ") || "idle"}
              </p>
            ))}
        </details>
      )}
      <SkillLessonCards
        runs={all.filter(
          (r) =>
            currentCourse(r.spec.skill!) &&
            (!planId || !plan || r.spec.skill!.planId === plan.id),
        )}
        plan={plan && currentCourse(plan.settings) ? plan : undefined}
        online={online}
        selected={step}
        choose={pick}
        draft={{ ...settings, network, lessonGenerations: limits }}
      />
    </>,
  );

  const performance = panel(
    "Performance",
    <>
      <select
        aria-label="Run history"
        value={selected?.id ?? ""}
        onChange={(e) => setView(e.target.value)}
      >
        {all.map((r) => (
          <option key={r.id} value={r.id}>
            {lessonName(r.spec.skill!)} / {r.spec.component} /{" "}
            {r.id.slice(0, 8)}
          </option>
        ))}
      </select>
      <Performance
        key={selected?.id}
        run={selected}
        runs={all}
        online={online}
      />
      {plan?.champions.map((c) => (
        <p key={c.step}>
          <a href={"/?view=training&run=" + c.runId}>
            {planned?.steps[c.step]}
          </a>{" "}
          / {(100 * c.rate).toFixed(1)}% confirmed / slot {c.slot}
          {c.regressionDelta !== undefined &&
            " / retention change " +
              (100 * c.regressionDelta).toFixed(1) +
              " pp"}
        </p>
      ))}
      {plan?.history.map((r, i) => (
        <details key={i}>
          <summary>
            {planned?.steps[r.step]} / review {i + 1}
          </summary>
          {r.scores.map((s) => (
            <p key={s.runId}>
              <a href={"/?view=training&run=" + s.runId}>
                {s.testedStep !== undefined &&
                  planned?.steps[s.testedStep] + " · "}
                {s.repeat && "Repeat "}
                {s.panel} / slot {s.slot} / {s.wins} of {s.trials}
              </a>
            </p>
          ))}
        </details>
      ))}
    </>,
  );
  const checkpoints = panel(
    "Saved models",
    <>
      {fields}
      <button
        disabled={cannotTrain || !prior}
        className="primary"
        onClick={() => start("run")}
      >
        Continue population
      </button>
      {!choices.length && <p>No saved populations yet.</p>}
      {choices.map((r) => (
        <footer key={r.id}>
          <a href={"/?view=training&run=" + r.id}>{r.id.slice(0, 8)}</a>
          {lessonName(r.skill)} / generation {r.generation} /{" "}
          {r.skill.population} genomes
          <button
            disabled={!travel && !currentCourse(r.skill)}
            className="secondary"
            onClick={() => select(r.id)}
          >
            Select
          </button>
          <button
            disabled={busy || !!owner || !online}
            onClick={() => {
              if (
                window.confirm(
                  "Remove this saved population? Any agents using it will lose access. Run history will remain.",
                )
              ) {
                if (source === r.id) setSource("");
                void perform(path + "/clear", {
                  id: r.id,
                  confirm: "CLEAR CHECKPOINT",
                });
              }
            }}
          >
            Clear checkpoint
          </button>
        </footer>
      ))}
    </>,
  );
  const evaluation = panel(
    "Frozen evaluation",
    <>
      {fields}
      <EvaluationTrials
        value={trials}
        max={evaluationLimit}
        change={setTrials}
      />
      <button
        className="primary"
        disabled={blocked || !trained || !inRange(trials, 1, evaluationLimit)}
        onClick={() => start("evaluate")}
      >
        Evaluate frozen champion
      </button>
      {course.cumulative && (
        <button
          className="secondary"
          disabled={blocked || !trained}
          onClick={() => start("evaluate", true)}
        >
          Evaluate all skills ({course.examTrials(course.final)} trials)
        </button>
      )}
      {!trained && <p>Choose a trained generalist checkpoint to evaluate.</p>}
      {plan?.scores.map((s) => (
        <p key={s.runId}>
          <a href={"/?view=training&run=" + s.runId}>
            {s.testedStep !== undefined && planned?.steps[s.testedStep] + " · "}
            {s.panel} / slot {s.slot} / {s.wins} of {s.trials}
          </a>
        </p>
      ))}
      {recent
        .filter((r) => r.spec.component === "evaluation")
        .slice(0, 10)
        .map((r) => (
          <a key={r.id} href={"/?view=training&run=" + r.id}>
            {lessonName(r.spec.skill!)} / {r.status} / {r.id.slice(0, 8)}
          </a>
        ))}
    </>,
  );
  const setup = panel(
    "Training settings",
    <>
      <TrainingFields
        values={settings}
        maxAgents={maxAgents}
        lockPopulation={!!prior}
        lockTiming={!!prior && !transfer}
        change={(key, value) => update({ ...settings, [key]: value })}
      >
        {values.map(([key, label, min, max]) => (
          <label key={key}>
            {label}
            <input
              type="number"
              min={min}
              max={max}
              value={settings[key]}
              onChange={(e) => update({ ...settings, [key]: +e.target.value })}
            />
          </label>
        ))}
      </TrainingFields>
      {!valid && (
        <p role="alert">
          Check initial generations and training settings before training.
        </p>
      )}
      <p>
        Settings apply to the next launch. Continuing a lesson keeps the
        checkpoint’s population, seed, batch size and timing.
      </p>
    </>,
  );
  return (
    <TrainingTabs
      label={name}
      runs={all}
      online={online}
      currentRunId={current?.id}
      panels={{
        "full-run": full,
        performance,
        checkpoints,
        evaluation,
        settings: setup,
      }}
    />
  );
}
