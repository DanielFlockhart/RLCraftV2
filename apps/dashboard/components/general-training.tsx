"use client";
import { useState, useEffect, type ReactNode, type ComponentType } from "react";
import type { Run, Metric } from "@mlcraft/core";
import { networkIds, networkPhase } from "../../../packages/core/src/phase3";
import {
  travelCode,
  travelModules,
} from "../../../packages/core/src/travel-lessons";
import { motorTrialPlan } from "../../../packages/core/src/motor";
import { lessons } from "../../../packages/core/src/generalist";
import type { SkillPlan } from "../../../packages/core/src/skill-plan";
import { performanceRuns, lessonTotals } from "../lib/skill-lesson-stats";
import { NeatStageFitnessChart } from "./neat-stage-fitness";
import { useLessonHistory } from "./use-lesson-history";
import { SkillLessonCards } from "./skill-lesson-cards";
import { TrainingTabs } from "./combat-tabs";
import { CombatArchitectures } from "./combat-architecture";
import { SkillTraining, type SavedSkill } from "./skill-training";
import { active } from "../lib/training-progress";
import { NeatTrainingCharts, neatChartSeries } from "./neat-training-charts";
import styles from "./skill-training.module.css";
type Base = {
  online: boolean;
  runs: Run[];
  maxAgents: number;
  act: (path: string, body?: unknown) => Promise<unknown>;
};
type Props = Base & {
  stage: string;
  name: string;
  metrics: Metric[];
  legacy?: ComponentType<Base>;
};
const path = "phase3/skills";
async function read<T>(url: string, signal: AbortSignal): Promise<T> {
  const response = await fetch("/api/control/" + url, {
    cache: "no-store",
    signal,
  });
  if (!response.ok) throw Error("Unavailable");
  return response.json();
}
function Performance({
  run,
  runs,
  online,
}: {
  run?: Run;
  runs: Run[];
  online: boolean;
}) {
  const segments = performanceRuns(runs, run);
  const cache = useLessonHistory(segments, online, true);
  const { points } = lessonTotals(
    segments.flatMap((r) => cache[r.id]?.data ?? []),
  );
  const fitness = segments.length > 0 && (
    <>
      <NeatStageFitnessChart
        label="Average fitness"
        showBestFit
        height={300}
        points={points}
        loading={online && segments.some((r) => !cache[r.id])}
        complete={segments.every((r) => !active(r.status))}
      />
      {run?.spec.component === "evaluation" && (
        <p>
          Average fitness comes from the training population used for this
          frozen evaluation.
        </p>
      )}
      {segments.some((r) => cache[r.id]?.error) && (
        <p role="status">Could not load all fitness history.</p>
      )}
    </>
  );
  const [rows, setRows] = useState<Metric[]>([]);
  useEffect(() => {
    if (!run) return;
    const abort = new AbortController();
    read<{ metrics: Metric[] }>("runs/" + run.id, abort.signal)
      .then((data) => {
        if (!abort.signal.aborted)
          setRows(data.metrics.filter((m) => m.interaction));
      })
      .catch(() => {
        if (!abort.signal.aborted) setRows([]);
      });
    return () => abort.abort();
  }, [run?.id, run?.episode, run?.status]);
  if (!rows.length)
    return (
      <>
        {fitness}
        <p>No recorded trials available.</p>
      </>
    );
  const curve = (key: "generationBestFitness" | "species") =>
    neatChartSeries(
      rows.filter(
        (m, i) =>
          m.neat?.generation &&
          m.neat.generation !== rows[i - 1]?.neat?.generation,
      ),
      "Generation",
      (m) => m.neat!.generation,
      (m) => m.neat?.[key],
    );
  const travelRows = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const stat = row.interaction?.travel;
    if (!stat) continue;
    const key =
      travelCode(stat.lesson) +
      (row.interaction!.heldOut ? " held out" : " training");
    const sums = travelRows.get(key) ?? {};
    for (const [name, value] of Object.entries({
      ...stat,
      trials: row.interaction!.trials,
      successes: row.interaction!.successes,
      duration: row.interaction!.meanDurationMs * row.interaction!.trials,
    }))
      sums[name] = (sums[name] ?? 0) + value;
    travelRows.set(key, sums);
  }
  const breakdown = new Map<string, Record<string, number>>();
  for (const row of rows) {
    const stat = row.interaction?.mining;
    if (!stat) continue;
    const key =
      stat.material +
      " / " +
      stat.environment +
      (row.interaction!.heldOut ? " (held out)" : "");
    const sums = breakdown.get(key) ?? {};
    for (const [n, v] of Object.entries(stat))
      if (typeof v === "number") sums[n] = (sums[n] ?? 0) + v;
    breakdown.set(key, sums);
  }
  const ratio = (a: number, b: number, k = 1) =>
    b ? ((k * a) / b).toFixed(1) : "-";
  return (
    <>
      {fitness}
      <NeatTrainingCharts
        outcome={{
          name: "success",
          description: "Verified successes by trial",
          series: neatChartSeries(
            rows,
            "Trial",
            (m) => m.episode,
            (m) => m.interaction!.successRate * 100,
          ),
        }}
        reward={neatChartSeries(
          rows,
          "Trial",
          (m) => m.episode,
          (m) => m.interaction!.meanReward,
        )}
        fitness={curve("generationBestFitness")}
        species={curve("species")}
      />
      <p>
        {rows.length} batches including{" "}
        {rows.filter((m) => m.interaction?.heldOut).length} held out. Showing up
        to 1,000 recent metrics.
      </p>
      {!!travelRows.size && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <caption>Movement outcomes by exercise</caption>
            <thead>
              <tr>
                {[
                  "Exercise",
                  "Success %",
                  "Waypoints %",
                  "Mean seconds",
                  "Efficiency %",
                  "Collisions",
                  "Stuck steps",
                  "Recoveries",
                  "Mean recovery steps",
                  "Landings / jumps",
                  "Falls",
                  "Crossings / attempts",
                  "Mean air left",
                  "Mean cells",
                  "Damage",
                  "Deaths",
                  "Failures",
                ].map((label) => (
                  <th key={label}>{label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...travelRows].map(([key, s]) => (
                <tr key={key}>
                  <th>{key}</th>
                  {[
                    ratio(s.successes, s.trials, 100),
                    ratio(s.waypoints, s.targets, 100),
                    ratio(s.duration, s.trials * 1000),
                    ratio(s.efficiency, s.successes, 100),
                    s.collisions,
                    s.stuckTicks,
                    s.recoveries,
                    ratio(s.recoveryTicks, s.recoveries),
                    s.landings + " / " + s.jumps,
                    s.falls,
                    s.waterCrossings + " / " + s.waterTrials,
                    ratio(s.oxygen, s.trials),
                    ratio(s.cells, s.trials),
                    s.damage,
                    s.deaths,
                    Object.entries(s)
                      .filter(([n]) => /^[A-Z_]+$/.test(n))
                      .map(([n, v]) => n + " " + v)
                      .join(", ") || "-",
                  ].map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!!breakdown.size && (
        <div style={{ overflowX: "auto" }}>
          <table>
            <thead>
              <tr>
                {[
                  "Material / environment",
                  "Success %",
                  "Acquire ticks",
                  "Aim %",
                  "Correct tool %",
                  "Blocks/min",
                  "Drops/min",
                  "Collected %",
                  "Wrong targets",
                  "Wear",
                  "Damage",
                  "Deaths",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...breakdown].map(([label, s]) => (
                <tr key={label}>
                  <td>{label}</td>
                  {[
                    ratio(s.successes, s.trials, 100),
                    ratio(s.acquisitionTicks, s.acquired),
                    ratio(s.alignedTicks, s.ticks, 100),
                    ratio(s.correct, s.attempts, 100),
                    ratio(s.blocks, s.duration, 60000),
                    ratio(s.collected, s.duration, 60000),
                    ratio(s.recovered, s.quota, 100),
                    s.wrongBlocks,
                    s.wear,
                    s.damage,
                    s.deaths,
                  ].map((v, i) => (
                    <td key={i}>{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
export function GeneralTraining(props: Props) {
  const { stage, name, runs, online, act, maxAgents, legacy: Legacy } = props;
  const network = networkIds.find((id) => networkPhase(id) === stage)!;
  const steps = lessons(network);
  const [records, setRecords] = useState<SavedSkill[]>([]);
  const [plans, setPlans] = useState<SkillPlan[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refresh, reload] = useState(0);
  const [step, choose] = useState(0);
  const [source, setSource] = useState("");
  const [view, setView] = useState("");
  const [mixed, setMixed] = useState(false);
  const [showLegacy, setShowLegacy] = useState(false);
  const [settings, update] = useState({
    population: 256,
    agents: Math.min(32, maxAgents),
    generations: 12,
    seed: 42,
    ticksPerEpisode: stage === "phase3c" || stage === "phase3g" ? 400 : 300,
    tickMs: 100,
    threshold: 80,
    examThreshold: 85,
    regressionTolerance: 10,
  });
  const travel = network === "3B.1";
  const [overrides, setOverrides] = useState<Record<number, number>>({});
  const limits = steps.map((_, i) => overrides[i] ?? settings.generations);
  const [trials, setTrials] = useState(travel ? 42 : 8);
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const [records, plans] = await Promise.all([
          read<SavedSkill[]>(path + "/history/" + network, controller.signal),
          read<SkillPlan[]>(path + "/full-runs", controller.signal),
        ]);
        if (!controller.signal.aborted) {
          setPlans(plans);
          setRecords(records);
          setReady(true);
        }
      } catch {
        if (!controller.signal.aborted) setReady(false);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [network, online, refresh]);
  const generals = records.filter((r) => r.skill.generalist);
  const saved = generals.filter((r) => r.saved && !active(r.status));
  const prior = saved.find((r) => r.id === source);
  const owner = plans.find((p) => ["running", "paused"].includes(p.status));
  const plan = plans.find(
    (p) => p.settings.generalist && p.settings.network === network,
  );
  const recent = runs.filter(
    (r) =>
      r.spec.skill?.generalist &&
      r.spec.skill.network === network &&
      !r.spec.simulation &&
      !r.spec.curriculum,
  );
  const all = [
    ...recent,
    ...generals
      .filter((g) => !recent.some((r) => r.id === g.id))
      .map((g) => g.run),
  ];
  const current = recent.find((r) => active(r.status));
  const selected = all.find((r) => r.id === view) ?? all[0];
  const occupied = runs.some(
    (r) => r.spec.mode === "minecraft" && active(r.status),
  );
  const title = (n: number, version?: number) =>
    travel && version !== 2 ? "Legacy L" + n : (steps[n] ?? "Unknown lesson");
  const values = [
    ["population", "Population", 8, 512],
    [
      "agents",
      "Agents per batch",
      1,
      Math.min(128, maxAgents, settings.population),
    ],
    ["generations", "Generations per lesson", 1, 10000],
    ["ticksPerEpisode", "Decisions per trial", 1, 2000],
    ["tickMs", "Decision interval (ms)", 50, 1000],
    ["seed", "Seed", 0, 2147483647],
    ["threshold", "Promotion (%)", 1, 100],
    ["examThreshold", "Examination (%)", 1, 100],
    ["regressionTolerance", "Allowed decline (pp)", 0, 100],
  ] as const;
  const valid = values.every(
    ([key, , min, max]) =>
      Number.isInteger(settings[key]) &&
      settings[key] >= min &&
      settings[key] <= max,
  );
  const blocked =
    busy ||
    !online ||
    !ready ||
    !!owner ||
    occupied ||
    !valid ||
    (travel &&
      limits.some((n) => !Number.isInteger(n) || n < 1 || n > 10000)) ||
    (!!source && !prior);
  async function perform(route: string, body: unknown = {}) {
    setBusy(true);
    try {
      await act(route, body);
    } finally {
      setBusy(false);
      reload((v) => v + 1);
    }
  }
  function start(mode: "run" | "single" | "evaluate") {
    const { threshold, examThreshold, regressionTolerance, ...base } = settings;
    void perform(path + (mode === "run" ? "/full-runs" : ""), {
      ...base,
      ...(travel && mode === "single" ? { generations: limits[step] } : {}),
      network,
      generalist: true,
      step,
      sourceRunId: prior?.id,
      ...(mode === "run"
        ? {
            ...(travel ? { lessonGenerations: limits } : {}),
            threshold: threshold / 100,
            examThreshold: examThreshold / 100,
            regressionTolerance: regressionTolerance / 100,
            continueMixed: mixed,
          }
        : mode === "evaluate"
          ? { evaluate: true, generations: trials }
          : {}),
    });
  }
  function select(id: string) {
    setSource(id);
    const r = saved.find((g) => g.id === id);
    if (r) {
      choose(travel && r.skill.travelVersion !== 2 ? 0 : r.skill.step);
      update({
        ...settings,
        agents: r.agents,
        population: r.skill.population,
        seed: r.seed,
        tickMs: r.tickMs,
        ticksPerEpisode: r.ticksPerEpisode,
      });
    }
  }
  const selector = (
    <label>
      Starting population
      <select value={source} onChange={(e) => select(e.target.value)}>
        <option value="">New generalist</option>
        {saved.map((r) => (
          <option key={r.id} value={r.id}>
            {title(r.skill.step, r.skill.travelVersion)} / generation{" "}
            {r.generation} / {r.id.slice(0, 8)}
          </option>
        ))}
      </select>
    </label>
  );
  const picker = (
    <label>
      Lesson
      <select value={step} onChange={(e) => choose(+e.target.value)}>
        {travel
          ? travelModules.map((name, m) => (
              <optgroup key={name} label={name}>
                {steps.slice(m * 8, m * 8 + 8).map((label, i) => (
                  <option key={label} value={m * 8 + i}>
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
  const panel = (title: string, content: ReactNode) => (
    <section className={"panel " + styles.panel}>
      <h3>{title}</h3>
      {content}
    </section>
  );
  const budget = owner === plan && plan ? plan.settings : settings;
  const full = panel(
    name + " generalist",
    <>
      <p>
        {steps.length} lessons / {budget.population} genomes / {budget.agents}{" "}
        agents per batch / {budget.generations} default generations per lesson
      </p>
      {!ready && (
        <p role="status">Waiting for the updated training controller.</p>
      )}
      {owner && owner !== plan && (
        <p>Another training plan is active on {owner.settings.network}.</p>
      )}
      {occupied && !current && <p>Minecraft is reserved by another session.</p>}
      {plan && (
        <>
          <strong>
            {plan.status} /{" "}
            {plan.mixed
              ? "Mixed practice"
              : title(plan.step, plan.settings.travelVersion)}{" "}
            / {plan.phase} / {plan.champions.length} of{" "}
            {(travel && plan.settings.travelVersion !== 2 ? 11 : steps.length) -
              plan.settings.step}{" "}
            lessons qualified
          </strong>
          <progress
            style={{ width: "100%" }}
            value={plan.champions.length}
            max={
              (travel && plan.settings.travelVersion !== 2
                ? 11
                : steps.length) - plan.settings.step
            }
          />
          {plan.error && <p role="alert">{plan.error}</p>}
          {owner === plan && (
            <div className={styles.actions}>
              {[plan.status === "paused" ? "resume" : "pause", "cancel"].map(
                (a) => (
                  <button
                    key={a}
                    className="secondary"
                    disabled={busy || !online}
                    onClick={() =>
                      perform(path + "/full-runs/" + plan.id + "/" + a)
                    }
                  >
                    {a === "resume"
                      ? "Resume"
                      : a === "pause"
                        ? "Pause"
                        : "Cancel"}{" "}
                    Full Run
                  </button>
                ),
              )}
            </div>
          )}
        </>
      )}
      {current && (
        <footer>
          <a href={"/?view=training&run=" + current.id}>
            {current.status} / current run episode {current.episode} of{" "}
            {current.spec.episodes}
          </a>
          {!current.spec.skill?.planId &&
            [current.status === "paused" ? "resume" : "pause", "cancel"].map(
              (a) => (
                <button
                  key={a}
                  onClick={() => perform("runs/" + current.id + "/" + a)}
                >
                  {a}
                </button>
              ),
            )}
        </footer>
      )}
      <div className={styles.options}>
        {selector}
        {picker}
      </div>
      {travel && (
        <>
          <label>
            Generation limit for {steps[step]}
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
            Reset all lesson limits
          </button>
          <p>
            Up to{" "}
            {(
              limits.slice(step).reduce((a, b) => a + b, 0) *
              motorTrialPlan(
                1,
                Math.max(1, settings.agents),
                settings.population,
              ).episodesPerEvolution
            ).toLocaleString()}{" "}
            training batches before reviews and mixed practice. Final
            qualification requires at least 75% in every module.
          </p>
          {prior && prior.skill.travelVersion !== 2 && (
            <p>
              Training transfers this legacy population into the selected new
              lesson. Previous qualifications stay in legacy history.
            </p>
          )}
        </>
      )}
      <div className={styles.actions}>
        <button
          className="primary"
          disabled={blocked || (mixed && step !== 0)}
          onClick={() => start("run")}
        >
          Start Full Run
        </button>
        <button
          className="secondary"
          disabled={blocked}
          onClick={() => start("single")}
        >
          {prior
            ? travel && prior.skill.travelVersion !== 2
              ? "Transfer to"
              : "Continue"
            : "Train"}{" "}
          selected lesson
        </button>
      </div>
      {mixed && step !== 0 && (
        <p>Start at the first lesson or turn off mixed practice in Settings.</p>
      )}
      <p>
        Full Run starts at the selected lesson. Qualification uses two
        independent confirmation panels and a retention check on the previous
        lesson.
      </p>
      <SkillLessonCards
        steps={steps}
        runs={
          travel ? all.filter((r) => r.spec.skill?.travelVersion === 2) : all
        }
        plan={travel && plan?.settings.travelVersion !== 2 ? undefined : plan}
        online={online}
        selected={step}
        choose={choose}
        draft={{
          ...settings,
          network,
          lessonGenerations: travel ? limits : undefined,
        }}
      />
      {Legacy && (
        <details
          open={showLegacy}
          onToggle={(e) => setShowLegacy(e.currentTarget.open)}
        >
          <summary>Legacy sessions and controls</summary>
          {showLegacy && <Legacy {...props} />}
        </details>
      )}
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
            {title(r.spec.skill!.step, r.spec.skill!.travelVersion)} /{" "}
            {r.spec.component} / {r.id.slice(0, 8)}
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
          {title(c.step, plan.settings.travelVersion)} /{" "}
          {(100 * c.rate).toFixed(1)}% confirmed / slot {c.slot}
          {c.regressionDelta !== undefined &&
            " / retention change " +
              (100 * c.regressionDelta).toFixed(1) +
              " pp"}
        </p>
      ))}
      {plan?.history.map((r, i) => (
        <details key={i}>
          <summary>
            {title(r.step, plan.settings.travelVersion)} / review {i + 1}
          </summary>
          {r.scores.map((s) => (
            <p key={s.runId}>
              <a href={"/?view=training&run=" + s.runId}>
                {s.panel} / slot {s.slot} / {s.wins} of {s.trials}
              </a>
            </p>
          ))}
        </details>
      ))}
    </>,
  );
  const checkpoints = panel(
    "Generalist checkpoints",
    <>
      {selector}
      {picker}
      <button
        disabled={blocked || !prior}
        className="primary"
        onClick={() => start("single")}
      >
        Continue population
      </button>
      {saved.length === 0 && <p>No saved populations yet.</p>}
      {saved.map((r) => (
        <footer key={r.id}>
          <a href={"/?view=training&run=" + r.id}>{r.id.slice(0, 8)}</a>
          {title(r.skill.step, r.skill.travelVersion)} / generation{" "}
          {r.generation} / {r.skill.population} genomes
          <button className="secondary" onClick={() => select(r.id)}>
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
  return (
    <TrainingTabs
      label={name}
      panels={{
        "full-run": full,
        performance,
        architectures: (
          <CombatArchitectures
            runs={all}
            online={online}
            currentRunId={current?.id}
          />
        ),
        checkpoints,
        evaluation: panel(
          "Frozen evaluation",
          <>
            {selector}
            {picker}
            <label>
              Trials
              <input
                type="number"
                min="1"
                max={travel ? 42 : 40}
                value={trials}
                onChange={(e) => setTrials(+e.target.value)}
              />
            </label>
            <button
              className="primary"
              disabled={
                blocked ||
                !prior?.generation ||
                !Number.isInteger(trials) ||
                trials < 1 ||
                trials > (travel ? 42 : 40)
              }
              onClick={() => start("evaluate")}
            >
              Evaluate frozen champion
            </button>
            {plan?.scores.map((s) => (
              <p key={s.runId}>
                {s.panel} / slot {s.slot} / {s.wins} of {s.trials}
              </p>
            ))}
            {recent
              .filter((r) => r.spec.component === "evaluation")
              .slice(0, 10)
              .map((r) => (
                <a key={r.id} href={"/?view=training&run=" + r.id}>
                  {title(r.spec.skill!.step, r.spec.skill!.travelVersion)} /{" "}
                  {r.status} / {r.id.slice(0, 8)}
                </a>
              ))}
          </>,
        ),
        specialists: (
          <SkillTraining {...props} saved={records} available={ready} />
        ),
        settings: panel(
          "Training settings",
          <>
            <div className={styles.options}>
              {values.map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input
                    type="number"
                    min={min}
                    max={max}
                    value={settings[key]}
                    disabled={
                      !!prior && ["seed", "agents", "population"].includes(key)
                    }
                    onChange={(e) =>
                      update({ ...settings, [key]: +e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <div>
              <label style={{ display: "flex" }}>
                <input
                  style={{ width: "auto" }}
                  type="checkbox"
                  checked={mixed}
                  onChange={(e) => setMixed(e.target.checked)}
                />
                Continue mixed practice after qualification
              </label>
            </div>
            {!valid && (
              <p role="alert">
                Check the ranges and batch size before training.
              </p>
            )}
            <p>
              Two scored scenarios and one held-out scenario per generation.
              Settings apply to the next launch.
            </p>
          </>,
        ),
      }}
    />
  );
}
