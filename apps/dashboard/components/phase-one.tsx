"use client";

import Link from "next/link";
import type { CollectionJob } from "../../../packages/runtime/src/collection";
import { useEffect, useState } from "react";
import type { DatasetSnapshot, GoalModelJob, Run } from "@mlcraft/core";
import { ArrowUpRight, Database, Download, Plus } from "lucide-react";
import {
  observationProgress,
  progressionChecks,
  qualifiedInputs,
} from "../lib/observation-progress";
import type { TrialProgress } from "../../../packages/runtime/src/phase-evaluations";
import type { gameplayReports } from "../../../packages/core/src/perception-gameplay";
import { trainingStages, curriculumCode } from "../lib/training-stages";
import {
  active,
  evaluationProgress,
  type SegmentationJob as Job,
} from "../lib/training-progress";
import { Status } from "./training-indicators";
import {
  batchProgress,
  collectionEstimate,
  configuration,
  metricSupport,
  pairedProgress,
  queueResults,
  validationMetrics,
  windows,
} from "../lib/phase-results";
import css from "./phase-one.module.css";

import {
  perceptionScenarios,
  type Programme,
} from "../../../packages/core/src/perception-programme";
type Snapshot = {
  evaluations: TrialProgress[];
  gameplay: ReturnType<typeof gameplayReports>;
  paired: {
    id: string;
    model: string;
    parameters: Record<string, number>;
    reports: {
      network: string;
      split: string;
      rows: number;
      actionable_rows: number;
      raw_top1: number | null;
      blocked_accuracy: number | null;
    }[];
  }[];
  queue?: Programme;
  queueEnabled: boolean;
  perception: Job[];
  goals: GoalModelJob[];
  segmentation: Job[];
  runs: Run[];
  inventory: boolean;
  collectionEnabled: boolean;
  collections: CollectionJob[];
  recordings: { world: string }[];
};
const targets = [
  ["rgb", "First-person RGB", 100000],
  ["mask", "Semantic masks", 25000],
  ["geometry", "Spatial grids", 250000],
  ["entities", "Entity observations", 250000],
  ["inventory", "Inventories", 500000],
  ["sequences", "Sequences", 100000],
  ["multimodal", "Combined frames", 250000],
] as const;
const number = (value: number) => value.toLocaleString("en-GB");
const splits = ["train", "validation", "test"];
const total = (job: Job, key: string) =>
  splits.reduce((sum, s) => sum + (job.counts?.[s]?.[key] ?? 0), 0);
const stages = trainingStages.filter((s) => s.phase === 1);
const destination = (id: string) => "/?view=training&stage=" + id;
const pct = (value: number) => (100 * value).toFixed(2) + "%";
const api = "/api/control/";
async function read(path: string, signal: AbortSignal) {
  const res = await fetch(api + path, { cache: "no-store", signal });
  if (!res.ok) throw Error("Could not load " + path);
  return res.json();
}
function Comparison({ job }: { job: Job }) {
  const report = job.benchmark;
  if (!report) return null;
  const { model, baseline, metric, reference, missing, iou, pixels } = report;
  return (
    <>
      <p>
        {metric} · {model.toPrecision(4)} vs {baseline.toPrecision(4)} (
        {reference}) · {model < baseline ? "Beat baseline" : "Baseline missed"}
      </p>
      {missing && (
        <details>
          <summary>Missing inputs · reconstruction error</summary>
          <div className={css.metrics}>
            <span>
              All available <b>{model.toPrecision(4)}</b>
            </span>
            {Object.entries(missing).map(([key, value]) => (
              <span key={key}>
                Without {key === "rgb" ? "RGB" : key}{" "}
                <b>{value.toPrecision(4)}</b>
              </span>
            ))}
          </div>
        </details>
      )}
      {iou && (
        <details>
          <summary>Semantic classes · intersection over union</summary>
          <div className={css.metrics}>
            {Object.entries(iou).map(([key, value]) => (
              <span key={key}>
                {key}{" "}
                <b>
                  {value == null || pixels?.[key] === 0
                    ? "No examples"
                    : pct(value)}
                </b>
                {pixels && (
                  <small className={css.support}>
                    {number(pixels[key] ?? 0)} labelled pixels
                  </small>
                )}
              </span>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
function CollectionEstimate({ job }: { job: CollectionJob }) {
  const estimate = collectionEstimate(job);
  if (!estimate) return null;
  return (
    <p>
      About {estimate.remaining} left at {number(estimate.rate)} frames/min on
      average. This includes pauses and world setup. Training time is separate.
    </p>
  );
}
function TrainingRows({ job }: { job: Job }) {
  const paired = pairedProgress(job);
  if (paired) return <p>{paired}</p>;
  const current = batchProgress(job);
  if (!current) return null;
  return (
    <div className={css.batch}>
      <div className={css.head}>
        <b>
          {current.epoch > 0 ? "Epoch " + current.epoch + " · " : ""}
          {current.phase}
        </b>
        <span>
          {number(current.rows)} / {number(current.total)} examples
        </span>
      </div>
      <progress
        aria-label={"Examples in " + current.phase}
        max={current.total}
        value={current.rows}
      />
    </div>
  );
}

function ProgressionResults({
  goal,
  baseline,
  previous = false,
}: {
  previous?: boolean;
  goal: GoalModelJob;
  baseline?: GoalModelJob;
}) {
  const latest = goal.metrics?.at(-1);
  const evaluating = evaluationProgress(goal);
  const checks = progressionChecks(goal, baseline);
  const scored = checks.flatMap((c) => c.rows).filter((r) => r.pass != null);
  return (
    <div>
      <b>1G · {previous ? "Previous checkpoint" : "Progression"}</b>
      <p>
        {evaluating ?? (goal.status === "running" ? goal.phase : goal.status)} ·{" "}
        {goal.id.slice(0, 8)}
      </p>
      {goal.parentId && (
        <p>
          {goal.trainingMode === "continue" ? "Continuing" : "Fine-tuning"} from{" "}
          {goal.parentId.slice(0, 8)}
        </p>
      )}
      {latest && (
        <p>
          Epoch {latest.epoch} / {goal.parameters.epochs} · Validation top-1{" "}
          {latest.validation_top1 == null ? "—" : pct(latest.validation_top1)}
        </p>
      )}
      {goal.error && <p role="alert">{goal.error}</p>}
      <p>
        1G must match or beat 2A on both splits of dataset{" "}
        {goal.datasetId.slice(0, 8)}. Lower is better for invalid choices.
      </p>
      {scored.length > 0 && (
        <p>
          {scored.filter((r) => r.pass).length} /{" "}
          {checks.flatMap((c) => c.rows).length} checks passed
        </p>
      )}
      {checks.map(({ split, rows }) => (
        <table className={css.histories} key={split}>
          <thead>
            <tr>
              <th scope="col">
                {split === "test" ? "Test" : "Unseen scenarios"}
              </th>
              <th scope="col">2A</th>
              <th scope="col">1G</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <th scope="row">{r.label}</th>
                <td>{r.base == null ? "—" : pct(r.base)}</td>
                <td data-empty={r.pass === false}>
                  {r.value == null
                    ? "—"
                    : r.pass === false &&
                        r.base != null &&
                        pct(r.value) === pct(r.base)
                      ? (r.value * 100).toFixed(4) + "%"
                      : pct(r.value)}
                  {r.pass === false ? " ✗" : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </div>
  );
}
function Histories({ job }: { job: Job }) {
  const counts = job.counts;
  if (!counts || !splits.some((s) => counts[s]?.history_3 != null)) return null;
  return (
    <div>
      <h3>Full temporal histories</h3>
      <p>
        Each count is a target with that many earlier frames from the same agent
        and episode. Shorter sequences use padding.
      </p>
      <table className={css.histories}>
        <thead>
          <tr>
            <th scope="col">Frames</th>
            {splits.map((s) => (
              <th scope="col" key={s}>
                {s}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {windows.map((w) => (
            <tr key={w}>
              <th scope="row">{w}</th>
              {splits.map((s) => {
                const n = counts[s]?.["history_" + w] ?? 0;
                return (
                  <td key={s} data-empty={!n}>
                    {number(n)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {windows.some((w) =>
        splits.some((s) => !counts[s]?.["history_" + w]),
      ) && <p>Zero means the full window cannot be evaluated on that split.</p>}
    </div>
  );
}
function Measures({ job }: { job: Job }) {
  const metrics = job.qualification?.metrics ?? validationMetrics(job);
  if (!metrics) return null;
  if (job.qualification)
    return (
      <div className={css.metrics}>
        {Object.entries(job.qualification.thresholds).map(([key, min]) => {
          const value = metrics[key];
          const support = metricSupport(job, key);
          const cutoff = job.qualification?.decision_thresholds?.[key];
          const reason =
            key === "gameplay_improvement"
              ? "Needs matched gameplay trials"
              : key === "mean_iou"
                ? "Needs all mask classes"
                : key === "inventory_qualification"
                  ? "See synthetic inventory test"
                  : "Insufficient test examples";
          return (
            <span
              key={key}
              data-pass={
                value == null
                  ? undefined
                  : key === "gameplay_improvement"
                    ? job.qualification?.passed
                    : value >= min
              }
            >
              {key.endsWith("_pixels")
                ? key.replace("_pixels", " presence")
                : key === "nearby_hazard"
                  ? "Hazard recall"
                  : key === "safe_cells"
                    ? "Safe observation accuracy"
                    : key.replaceAll("_", " ")}{" "}
              <b>{value == null ? reason : pct(value)}</b>
              {value != null && (
                <>
                  {" "}
                  · target {key === "gameplay_improvement" ? "> " : ""}
                  {pct(min)}
                </>
              )}
              {support && <small className={css.support}>{support}</small>}
              {cutoff != null && (
                <small className={css.support}>
                  Validation cutoff {cutoff.toFixed(2)}
                </small>
              )}
            </span>
          );
        })}
      </div>
    );
  return (
    <div className={css.metrics}>
      {Object.entries(metrics)
        .filter(
          ([key, v]) =>
            v != null &&
            !["examples", "slots", "recipes", "baseline", "mse"].includes(key),
        )
        .map(([key, v]) => (
          <span key={key}>
            {key.replaceAll("_", " ")}{" "}
            <b>
              {key === "loss" || key.endsWith("mae") ? v!.toFixed(4) : pct(v!)}
            </b>
          </span>
        ))}
    </div>
  );
}
export function PhaseOne({
  online,
  datasets,
  query,
}: {
  online: boolean;
  datasets?: DatasetSnapshot;
  query: string;
}) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [problem, setProblem] = useState("");
  const [actionError, setActionError] = useState("");
  const [working, setWorking] = useState(false);
  const [revision, setRevision] = useState(0);
  const [compare, setCompare] = useState(false);
  const [epochs, setEpochs] = useState(5);
  const [source, setSource] = useState("");
  const [edit, setEdit] = useState(false);
  const [size, setSize] = useState(500000);
  const [plan, setPlan] = useState({
    worlds: 100,
    scenes: 50,
    frames: 50,
    seed: 42,
    width: 128,
  });
  const [setup, setSetup] = useState(false);
  const [seed, setSeed] = useState(42);
  useEffect(() => {
    if (!online) return;
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const [p, g, s, r, a] = await Promise.all(
          [
            "perception",
            "goal-models",
            "segmentation",
            "perception/recordings",
            "snapshot",
          ].map((k) => read(k, c.signal)),
        );
        if (c.signal.aborted) return;
        setSnapshot({
          perception: p.jobs,
          paired: p.paired ?? [],
          gameplay: p.gameplay ?? [],
          evaluations: p.evaluations ?? [],
          inventory: p.inventory,
          queue: p.queue,
          queueEnabled: p.queueEnabled,
          collectionEnabled: p.collectionEnabled,
          collections: p.collections ?? [],
          goals: g.jobs,
          segmentation: s.jobs,
          runs: a.runs,
          recordings: r,
        });
        setProblem("");
      } catch (e) {
        if (!c.signal.aborted) setProblem(String(e));
      }
      if (!c.signal.aborted) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [online, revision]);
  async function submit(path: string, body: unknown) {
    setActionError("");
    setWorking(true);
    try {
      const res = await fetch(api + "perception/" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok)
        throw Error((await res.json()).error ?? "Could not start job");
      setRevision((r) => r + 1);
      setEdit(false);
      setSetup(false);
    } catch (e) {
      setActionError(String(e));
    } finally {
      setWorking(false);
    }
  }
  const jobs = snapshot?.perception ?? [];
  const busy =
    !online || working || !!problem || jobs.some((j) => active(j.status));
  const collection = jobs.filter((j) => j.kind === "dataset");
  const best = (key: string) =>
    Math.max(
      0,
      ...(snapshot?.collections ?? []).map((c) =>
        key === "mask" ? c.masks : key === "sequences" ? 0 : c.frames,
      ),
      ...collection
        .filter((j) => j.status === "completed" || active(j.status))
        .map((j) => total(j, key)),
    );
  const selected = collection.filter((j) =>
    [
      j.id,
      j.generator === "inventory"
        ? "Synthetic inventories 1E"
        : "Recorded observations",
      j.status,
      j.profile,
      j.schemaVersion ? "v" + j.schemaVersion : "",
      j.rgbWidth ? j.rgbWidth + "x" + (j.rgbWidth * 3) / 4 : "",
    ]
      .join(" ")
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  const collections = snapshot?.collections ?? [];
  const collecting = collections.some((j) =>
    ["starting", "collecting", "pausing"].includes(j.status),
  );
  const worlds = Math.max(
    new Set(snapshot?.recordings.map((r) => r.world)).size,
    ...collections.map((c) => c.sources.length),
  );
  const queue = snapshot?.queue;
  const results = queue && queueResults(queue, jobs);
  const queueActive =
    queue && ["running", "waiting", "paused"].includes(queue.status);
  const candidates = [
    ...collections.map((j) => ({
      value: "collectionId-" + j.id,
      label: "Scene collection · " + j.id.slice(0, 8) + " · " + j.status,
    })),
    ...collection
      .filter((j) => j.status === "completed" && j.generator !== "inventory")
      .map((j) => ({
        value: "datasetId-" + j.id,
        label: "Observation dataset · " + j.id.slice(0, 8),
      })),
  ];
  const selectedSource =
    candidates.find((c) => c.value === source)?.value ?? candidates[0]?.value;
  const pairs = (snapshot?.paired ?? []).filter((j) =>
    ("1g recorded progression " + j.id + " " + j.model).includes(
      query.trim().toLowerCase(),
    ),
  );
  const goal = snapshot?.goals.find((j) => j.stageId === "phase1b");
  const parent =
    goal?.parentId &&
    snapshot?.goals.find(
      (j) =>
        j.id === goal.parentId &&
        j.datasetId === goal.datasetId &&
        j.status === "completed" &&
        j.stageId === "phase1b",
    );
  const baseline = snapshot?.goals.find(
    (j) =>
      (j.stageId ?? "phase1a") === "phase1a" &&
      j.status === "completed" &&
      j.datasetId === goal?.datasetId,
  );
  const progressRows = snapshot
    ? stages.map((stage) => ({
        stage,
        progress: observationProgress(
          stage.id,
          { ...snapshot, datasets: datasets?.jobs },
          snapshot.runs,
        ),
      }))
    : [];
  const evaluations = snapshot?.evaluations ?? [];
  const current = evaluations.filter(
    (e) => !["interrupted", "failed"].includes(e.status),
  );
  const stopped = evaluations.filter((e) => !current.includes(e));
  const liveTrial = current.find((e) => e.status === "running");
  const running = jobs.filter((j) => j.kind === "model" && active(j.status));
  return (
    <section
      className={"panel " + css.panel}
      id="phase-one"
      aria-label="Phase 1 progress"
    >
      <div className={css.head}>
        <div>
          <small>PHASE 1</small>
          <h2>Vision, perception & state</h2>
        </div>
        <div className={css.actions}>
          <button
            className="primary"
            onClick={() => setSetup(!setup)}
            aria-expanded={setup}
          >
            Generate scenes
          </button>
          <Link
            className="secondary"
            href={destination("phase2d") + "#observations"}
          >
            Collect observations <ArrowUpRight size={14} />
          </Link>
          <button
            className="secondary"
            onClick={() => setEdit((v) => !v)}
            aria-expanded={edit}
          >
            <Plus size={15} /> Inventory dataset
          </button>
        </div>
      </div>
      {(!online || problem || actionError) && (
        <p role="alert">
          {actionError ||
            problem ||
            "Controller offline. Showing last known progress."}
        </p>
      )}
      {setup && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit("collection", plan);
          }}
        >
          {(
            [
              ["worlds", "Worlds", 3, 500],
              ["scenes", "Scenes per world", 1, 200],
              ["frames", "Frames per scene", 4, 500],
              ["seed", "First seed", 0, 2000000000],
            ] as const
          ).map(([key, label, min, max]) => (
            <label key={key}>
              {label}
              <input
                type="number"
                min={min}
                max={max}
                required
                value={plan[key]}
                onChange={(e) =>
                  setPlan({ ...plan, [key]: Number(e.target.value) })
                }
              />
            </label>
          ))}
          <label>
            RGB capture
            <select
              value={plan.width}
              onChange={(e) =>
                setPlan({ ...plan, width: Number(e.target.value) })
              }
            >
              {[64, 128, 256].map((w) => (
                <option value={w} key={w}>
                  {w} × {w * 0.75}
                </option>
              ))}
            </select>
          </label>
          <button
            className="primary"
            disabled={
              working || !online || collecting || !snapshot?.collectionEnabled
            }
          >
            Start collection
          </button>
          <p>
            {number(plan.worlds * plan.scenes * plan.frames)} frames · 25 scene
            families · dedicated Minecraft server and Fabric client. Each
            completed scene is saved.{" "}
            {!snapshot?.collectionEnabled &&
              "The updated controller enables these controls after restart."}
          </p>
        </form>
      )}
      {collections.map((j) => (
        <div key={j.id} className={css.record} style={{ padding: "15px" }}>
          <div className={css.head}>
            <b>Scene collection · {j.id.slice(0, 8)}</b>
            <b>
              {j.status} · {((j.frames / j.target) * 100).toFixed(1)}%
            </b>
          </div>
          <progress
            aria-label="Collected observations"
            value={j.frames}
            max={j.target}
          />
          <p>{j.message}</p>
          <CollectionEstimate job={j} />
          <div className={css.metrics}>
            <span>
              Frames{" "}
              <b>
                {number(j.frames)} / {number(j.target)}
              </b>
            </span>
            <span>
              Aligned masks <b>{number(j.masks)}</b>
            </span>
            <span>
              Worlds saved{" "}
              <b>
                {j.sources.length} / {j.worlds}
              </b>
            </span>
            <span>
              Scene families <b>{Object.keys(j.families).length} / 25</b>
            </span>
            {snapshot?.collectionEnabled &&
              ["starting", "collecting"].includes(j.status) && (
                <button
                  className="secondary"
                  disabled={working}
                  onClick={() =>
                    void submit("collection/" + j.id + "/pause", {})
                  }
                >
                  Pause after scene
                </button>
              )}
            {snapshot?.collectionEnabled &&
              ["interrupted", "failed", "paused"].includes(j.status) && (
                <button
                  className="secondary"
                  disabled={working || collecting}
                  onClick={() =>
                    void submit("collection/" + j.id + "/resume", {})
                  }
                >
                  Resume collection
                </button>
              )}
            {snapshot?.collectionEnabled && j.status === "completed" && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() =>
                  void submit("datasets", {
                    runs: j.sources,
                    profile: "instrumented",
                    limit: j.target,
                  })
                }
              >
                Prepare dataset
              </button>
            )}
          </div>
        </div>
      ))}
      {edit && (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault();
            void submit("inventory", { size, seed });
          }}
        >
          <label>
            Examples
            <input
              type="number"
              required
              min={100}
              max={2000000}
              value={size}
              onChange={(e) => setSize(Number(e.target.value))}
            />
          </label>
          <label>
            Seed
            <input
              type="number"
              required
              min={0}
              max={2147483647}
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
            />
          </label>
          <button className="primary" disabled={busy || !snapshot?.inventory}>
            Generate inventories
          </button>
          <p>
            Uses the Minecraft 1.18.1 registry and recipes. Each version has its
            own 80 / 10 / 10 split.
            {!snapshot?.inventory &&
              " Reload the controller after active jobs finish to enable generation from this page."}
          </p>
        </form>
      )}
      <div className={css.queue}>
        <div className={css.head}>
          <h3>Automated training</h3>
          {queue && (
            <span>
              {queue.steps.filter((s) => s.status === "completed").length} /{" "}
              {queue.steps.length} jobs complete · {queue.status}
            </span>
          )}
        </div>
        {queue && (
          <>
            <p>{queue.message}</p>
            {results && (
              <p>
                Current queue · {results.qualified} / {results.phases} phases
                qualified on{" "}
                {queue.datasetId
                  ? "dataset " + queue.datasetId.slice(0, 8)
                  : "the planned recording dataset"}
                . 1G runs separately. The totals below also include pilot
                checkpoints.
              </p>
            )}
            {queue.status === "waiting" &&
              queue.collectionId &&
              !queue.datasetId && (
                <p>Training begins once the collection is complete.</p>
              )}
            <progress
              aria-label="Completed queue jobs"
              max={queue.steps.length}
              value={queue.steps.filter((s) => s.status === "completed").length}
            />
            <details>
              <summary>Training order and checkpoints</summary>
              {queue.steps.map((step) => (
                <div key={step.key} className={css.step}>
                  <span>{step.label}</span>
                  <span>
                    {[
                      step.message ?? step.jobId?.slice(0, 8),
                      results?.results.get(step.key) ?? step.status,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
              ))}
            </details>
            {snapshot?.queueEnabled && (
              <div className={css.actions}>
                {["running", "waiting"].includes(queue.status) && (
                  <button
                    className="secondary"
                    disabled={!online || working}
                    onClick={() => void submit("queue/pause", {})}
                  >
                    Pause training
                  </button>
                )}
                {["failed", "paused"].includes(queue.status) && (
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void submit("queue/resume", {})}
                  >
                    Resume training
                  </button>
                )}
              </div>
            )}
          </>
        )}
        {!queueActive && (
          <form
            className={css.form}
            onSubmit={(e) => {
              e.preventDefault();
              if (!selectedSource) return;
              const index = selectedSource.indexOf("-");
              void submit("queue", {
                [selectedSource.slice(0, index)]: selectedSource.slice(
                  index + 1,
                ),
                compare,
                epochs,
              });
            }}
          >
            <label>
              Training source
              <select
                value={selectedSource ?? ""}
                onChange={(e) => setSource(e.target.value)}
              >
                {!selectedSource && (
                  <option value="">Collect observations first</option>
                )}
                {candidates.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Epochs per model
              <input
                type="number"
                min="1"
                max="1000"
                value={epochs}
                onChange={(e) => setEpochs(Number(e.target.value))}
                required
              />
            </label>
            <label>
              Training plan
              <select
                value={compare ? "compare" : "standard"}
                onChange={(e) => setCompare(e.target.value === "compare")}
              >
                <option value="standard">Standard · all encoders</option>
                <option value="compare">
                  Compare widths, transfer and history
                </option>
              </select>
            </label>
            <button
              className="primary"
              type="submit"
              disabled={
                !selectedSource || !snapshot?.queueEnabled || working || !online
              }
            >
              Train all
            </button>
            <p>
              {compare
                ? "Compares fresh, frozen and jointly trained fusion at four widths, plus four temporal windows per width."
                : "Trains the observation encoders, then fusion and temporal perception. 1G uses the progression dataset."}
            </p>
          </form>
        )}
        {snapshot && !snapshot.queueEnabled && (
          <p>
            Live tracking is available. Reload the control service after active
            jobs finish to enable queue controls.
          </p>
        )}
      </div>
      {snapshot ? (
        <div className={css.columns}>
          <div>
            <h3>Collection targets</h3>
            <p>
              Largest collection or dataset per channel, including saved scenes.
              Sequence counts update after import.
            </p>
            {[
              ...targets.map(([key, label, target]) => ({
                key,
                label,
                target,
                value: best(key),
              })),
              {
                key: "worlds",
                label: "Recorded worlds",
                target: 100,
                value: worlds,
              },
            ].map(({ key, label, target, value }) => (
              <div key={key} className={css.metric}>
                <div>
                  <span>{label}</span>
                  <span>
                    {number(value)} / {number(target)}
                  </span>
                </div>
                <progress aria-label={label} value={value} max={target} />
              </div>
            ))}
          </div>
          <div>
            <h3>Training progress across all datasets</h3>
            <p>
              {qualifiedInputs(snapshot).size} / {stages.length} qualified on
              their listed datasets. Pilot results cover only the worlds shown.
              Validated means the model beat its baseline.
            </p>
            {progressRows.map(({ stage, progress }) => {
              return (
                <Link
                  className={css.stage}
                  key={stage.id}
                  href={destination(stage.id)}
                >
                  <b>{stage.code}</b>
                  <span>
                    {stage.name}
                    <small>{progress.detail}</small>
                  </span>
                  <Status progress={progress} />
                </Link>
              );
            })}
          </div>
        </div>
      ) : (
        <p>Checking observation coverage…</p>
      )}
      {!!(goal || running.length) && (
        <div className={css.runs}>
          {running.map((j) => (
            <div key={j.id}>
              <b>
                {stages.find((s) => s.id === "phase" + j.stage)?.code} · Latest
                validation
              </b>
              <p>
                {j.epoch ?? 0} / {j.epochs ?? "—"} epochs · {j.id.slice(0, 8)}
              </p>
              <TrainingRows job={j} />
              <Measures job={j} />
            </div>
          ))}
          {goal && <ProgressionResults goal={goal} baseline={baseline} />}
          {parent && (
            <ProgressionResults goal={parent} baseline={baseline} previous />
          )}
        </div>
      )}
      <details className={css.record}>
        <summary>
          <strong>Gameplay qualification</strong>
          <span>
            {liveTrial?.lesson
              ? curriculumCode(liveTrial.lesson) +
                " · " +
                liveTrial.message +
                " · trial " +
                (liveTrial.trial ?? 0) +
                " / 40"
              : snapshot?.gameplay.length
                ? snapshot.gameplay.length + " comparison groups"
                : (current[0]?.message ??
                  (stopped.length
                    ? "Evaluation stopped"
                    : "Waiting for matched trials"))}
          </span>
        </summary>
        <div className={css.body}>
          {current.map((e) => (
            <div key={e.id}>
              <div className={css.step}>
                <strong>
                  {e.model
                    ? "1H · " + e.model.slice(0, 8)
                    : "Queue · " + e.queue?.slice(0, 8)}
                </strong>
                <span>
                  {e.lesson && curriculumCode(e.lesson) + " · "}
                  {e.message}
                  {e.trial != null && " · trial " + e.trial + " / 40"}
                </span>
              </div>
              {e.outcomes?.map((row) => (
                <div className={css.step} key={String(row.candidate)}>
                  <b>
                    {row.candidate ? "With 1H" : "Baseline"} · {row.completed}{" "}
                    completed
                  </b>
                  <span>
                    {row.wins} successful · {row.survived} survived
                  </span>
                </div>
              ))}
            </div>
          ))}
          {!!stopped.length && (
            <details>
              <summary>Stopped attempts ({stopped.length})</summary>
              {stopped.map((e) => (
                <p key={e.id}>
                  {e.id.slice(0, 8)} · {e.message}
                </p>
              ))}
            </details>
          )}
          <p>
            Use Comparison mode with a baseline agent first, then the same
            selector, memory, goal and skill checkpoints with fusion or temporal
            perception enabled. Run each lesson at difficulty 4 with at least 40
            trials per agent.
          </p>
          <div className={css.actions}>
            {perceptionScenarios.map((id) => (
              <Link
                className="secondary"
                key={id}
                href={destination("phase" + id.slice(0, 2).toLowerCase())}
              >
                {curriculumCode(id)} <ArrowUpRight size={13} />
              </Link>
            ))}
          </div>
          <p>
            Each lesson must pass with matched seeds, at least 85% success and
            90% survival. Success and survival must hold steady or improve on
            every lesson, and average success must increase.
          </p>
          {snapshot?.gameplay.map((g) => (
            <div key={g.group}>
              <b>
                {g.model.slice(0, 8)} · {g.rows.length} /{" "}
                {perceptionScenarios.length} lessons ·{" "}
                {g.passed
                  ? "Passed"
                  : g.rows.length === perceptionScenarios.length ||
                      g.rows.some((row) => !row.passed)
                    ? "Targets missed"
                    : "Pending"}
              </b>
              {g.rows.map((row) => (
                <div className={css.step} key={row.lesson}>
                  <span>
                    {curriculumCode(row.lesson)} · {row.trials} trials per agent
                    · {row.passed ? "Passed" : "Targets missed"}
                  </span>
                  <span>
                    {row.candidateSuccess != null &&
                      row.baselineSuccess != null && (
                        <>
                          <b>Baseline → With perception</b>
                          <br />
                          Success {row.baselineSuccess.toFixed(1)}% →{" "}
                          {row.candidateSuccess.toFixed(1)}%<br />
                          Survival {row.baselineSurvival?.toFixed(1)}% →{" "}
                          {row.candidateSurvival?.toFixed(1)}%<br />
                        </>
                      )}
                    Success {row.gain.toFixed(1)} pp · Survival{" "}
                    {row.survival.toFixed(1)} pp · Time {row.latency.toFixed(0)}{" "}
                    ms
                    {[
                      ...new Set([
                        ...Object.keys(row.baselineFailures ?? {}),
                        ...Object.keys(row.candidateFailures ?? {}),
                      ]),
                    ].map((cause) => (
                      <small key={cause}>
                        <br />
                        Failures · {cause} ·{" "}
                        {row.baselineFailures?.[cause] ?? 0} →{" "}
                        {row.candidateFailures?.[cause] ?? 0}
                      </small>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </details>
      <h3>Phase 1 datasets · {selected.length + pairs.length}</h3>
      {pairs.map((j) => (
        <details key={j.id} className={css.record}>
          <summary>
            <Database size={15} />
            <strong>Recorded progression · 1G</strong>
            <span>
              {j.id.slice(0, 8)} ·{" "}
              {number(
                ["trainSize", "validationSize", "testSize", "oodSize"].reduce(
                  (sum, k) => sum + j.parameters[k],
                  0,
                ),
              )}{" "}
              examples
            </span>
          </summary>
          <div className={css.body}>
            <p>
              Frozen fusion model {j.model.slice(0, 8)} · Each sampled objective
              is paired with the inventory, vitals and features of one recorded
              frame.
            </p>
            <div className={css.metrics}>
              {["train", "validation", "test", "ood"].map((k) => (
                <span key={k}>
                  {k === "ood" ? "Out of distribution" : k}{" "}
                  <b>{number(j.parameters[k + "Size"])}</b>
                </span>
              ))}
            </div>
            {j.reports.length > 0 && (
              <>
                <p>
                  {j.parameters.oodSize < 100
                    ? "Pilot comparison · small held-out sample. "
                    : ""}
                  Top-1 uses predictions before the validity filter. Blocked
                  accuracy includes the decision to abstain.
                </p>
                {j.reports.map((r) => (
                  <div key={r.network + r.split} className={css.step}>
                    <b>
                      {r.network === "state"
                        ? "1G with perception"
                        : "2A baseline"}{" "}
                      · {r.split === "test" ? "Test" : "Out of distribution"}
                    </b>
                    <span>
                      {r.actionable_rows} actionable · Raw top-1{" "}
                      {r.raw_top1 == null ? "—" : pct(r.raw_top1)} · Blocked
                      accuracy{" "}
                      {r.blocked_accuracy == null
                        ? "—"
                        : pct(r.blocked_accuracy)}
                    </span>
                  </div>
                ))}
              </>
            )}
            <Link className="secondary" href={destination("phase1b")}>
              Open 1G training <ArrowUpRight size={13} />
            </Link>
          </div>
        </details>
      ))}
      {!selected.length && !pairs.length && (
        <p>
          {collection.length
            ? "No matching datasets."
            : "Generated inventories and recorded observation datasets will appear here."}
        </p>
      )}
      {selected.map((job) => {
        const inv = job.generator === "inventory";
        const path = api + "perception/" + job.id + "/artifacts/";
        const trained = jobs.filter(
          (j) => j.kind === "model" && j.datasetId === job.id,
        );
        return (
          <details className={css.record} key={job.id}>
            <summary>
              <Database size={15} />
              <strong>
                {inv ? "Synthetic inventories" : "Recorded observations"}
              </strong>
              <span>
                {job.id.slice(0, 8)} · {job.profile ?? "Preparing"}
                {job.schemaVersion && <> · v{job.schemaVersion}</>}
                {job.worlds ? <> · {job.worlds} worlds</> : null}
                {job.rgbWidth && total(job, "rgb") > 0 ? (
                  <>
                    {" "}
                    · {job.rgbWidth} × {(job.rgbWidth * 3) / 4} RGB
                  </>
                ) : null}
              </span>
              <span>
                {number(job.completed ?? total(job, "frames"))}
                {job.size ? " / " + number(job.size) : ""}{" "}
                {inv ? "examples" : "frames"}
              </span>
              <b>{job.status}</b>
            </summary>
            <div className={css.body}>
              <p>
                {job.id} · {new Date(job.createdAt).toLocaleString()}{" "}
                {inv && " · Seed " + job.seed}
                {!inv && job.duplicates != null && (
                  <> · {number(job.duplicates)} duplicates excluded</>
                )}
              </p>
              {active(job.status) && job.size && (
                <progress
                  aria-label="Generated examples"
                  max={job.size}
                  value={job.completed ?? 0}
                />
              )}
              <div className={css.split}>
                {splits.map((s) => (
                  <div key={s}>
                    <small>{s}</small>
                    <strong>{number(job.counts?.[s]?.frames ?? 0)}</strong>
                    {inv ? (
                      <p>
                        {job.coverage?.[s] ?? 0} / {job.items ?? "—"} item types
                      </p>
                    ) : (
                      <p>
                        {Object.entries(job.counts?.[s] ?? {})
                          .filter(
                            ([k]) =>
                              k !== "frames" && !k.startsWith("history_"),
                          )
                          .map(([k, n]) => number(n) + " " + k)
                          .join(" · ")}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              {inv && (
                <p>
                  {number(job.recipes ?? 0)} recipe variants ·{" "}
                  {number(job.duplicates ?? 0)} duplicates replaced
                </p>
              )}
              {!inv && <Histories job={job} />}
              {job.families && (
                <div className={css.metrics}>
                  {Object.entries(job.families).map(([k, n]) => (
                    <span key={k}>
                      {k.replaceAll("_", " ")} <b>{number(n)}</b>
                    </span>
                  ))}
                </div>
              )}
              {job.error && <p role="alert">{job.error}</p>}
              {trained.map((j) => (
                <div key={j.id}>
                  <b>
                    {stages.find((s) => s.id === "phase" + j.stage)?.code} ·{" "}
                    {j.id.slice(0, 8)} · {j.status}
                  </b>
                  <p>
                    {configuration(j) && <>{configuration(j)} · </>}
                    {j.epoch ?? 0} / {j.epochs ?? "—"} epochs
                    {j.testLoss != null && (
                      <> · Test loss {j.testLoss.toPrecision(4)}</>
                    )}
                  </p>
                  {j.qualification && (
                    <p>
                      Qualification{" "}
                      {j.qualification.passed
                        ? j.stage === "2d"
                          ? "passed on held-out observations and gameplay"
                          : "passed on the test split"
                        : Object.values(j.qualification.metrics).some(
                              (v) => v == null,
                            )
                          ? "pending evidence"
                          : j.stage === "2d"
                            ? "requires passing all matched gameplay lessons and the held-out baseline"
                            : "targets missed on the test split"}
                    </p>
                  )}
                  {j.error && <p role="alert">{j.error}</p>}
                  <Comparison job={j} />
                  <Measures job={j} />
                </div>
              ))}
              <div className={css.actions}>
                {job.status === "completed" && (
                  <Link
                    className="secondary"
                    href={destination(inv ? "phase2f" : "phase2d")}
                  >
                    Open training <ArrowUpRight size={13} />
                  </Link>
                )}
                {job.status === "completed" &&
                  !job.external &&
                  [
                    "dataset.json",
                    ...(inv
                      ? ["inventory.sqlite", "registry.json"]
                      : job.storage === "sqlite"
                        ? ["frames.sqlite"]
                        : []),
                  ].map((file) => (
                    <a
                      key={file}
                      className="secondary"
                      href={path + file}
                      download
                    >
                      <Download size={13} />
                      {file}
                    </a>
                  ))}
                {active(job.status) && !job.external && (
                  <button
                    disabled={working}
                    className="secondary"
                    onClick={() => void submit(job.id + "/cancel", {})}
                  >
                    {inv ? "Pause generation" : "Cancel"}
                  </button>
                )}
                {inv && ["cancelled", "failed"].includes(job.status) && (
                  <button
                    disabled={busy || job.external}
                    className="secondary"
                    onClick={() =>
                      void submit("inventory", {
                        resume: job.id,
                        size: job.size,
                        seed: job.seed,
                      })
                    }
                  >
                    Resume generation
                  </button>
                )}
              </div>
              {job.external && (
                <p>
                  Local batch job. The controller will load its artifacts on
                  restart.
                </p>
              )}
            </div>
          </details>
        );
      })}
    </section>
  );
}
