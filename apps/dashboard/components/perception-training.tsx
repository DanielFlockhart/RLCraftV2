"use client";

import { observationCoverage } from "../../../packages/core/src/observation-coverage";
import { stageCode } from "../lib/training-stages";
import type { AgentState } from "@mlcraft/core";
import { useEffect, useState } from "react";
import {
  components,
  type ComponentId,
  type SegmentationJob as Job,
} from "../lib/training-progress";
import styles from "./perception.module.css";

type Recording = {
  frames?: number;
  channels?: string[];
  id: string;
  world: string;
  backend: string;
  stage: string;
};
const api = "/api/control/perception";
const artifact = (id: string, file: string) =>
  api + "/" + id + "/artifacts/" + file;
const toggle = (ids: string[], id: string) =>
  ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];

async function request(path: string, body?: unknown) {
  const response = await fetch(
    api + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok)
    throw Error(data.message ?? data.error ?? "Perception service unavailable");
  return data;
}

export function PerceptionRecords({ jobs }: { jobs: Job[] }) {
  const [stats, setStats] = useState<
    Record<
      string,
      {
        profile: string;
        trainable?: number;
        frozen?: number;
        comparison?: {
          reference: string;
          metric: string;
          targets: number;
          model: number | null;
          baseline: number | null;
          passed: boolean;
        };
        loss?: number;
        examples?: number;
        channels: Record<string, Record<string, number>>;
      }
    >
  >({});
  const [reports, setReports] = useState<Record<string, string>>({});
  async function inspect(job: Job) {
    if (job.status !== "completed" || reports[job.id]) return;
    try {
      const files =
        job.kind === "dataset"
          ? ["dataset.json"]
          : ["config.json", "evaluation.json"];
      const reports = await Promise.all(
        files.map((file) => request("/" + job.id + "/artifacts/" + file)),
      );
      const [config, metrics] = reports;
      setStats((old) => ({
        ...old,
        [job.id]: {
          profile: config.profile,
          trainable: config.trainable,
          frozen: config.frozen,
          comparison: metrics?.comparison,
          loss: metrics?.loss,
          examples: metrics?.examples,
          channels: config.channels ?? config.counts,
        },
      }));
      setReports((old) => ({
        ...old,
        [job.id]: reports
          .map(({ architecture, ...report }) =>
            [architecture, JSON.stringify(report, null, 2)]
              .filter(Boolean)
              .join("\n"),
          )
          .join("\n"),
      }));
    } catch (e) {
      setReports((old) => ({ ...old, [job.id]: String(e) }));
    }
  }
  return (
    <div className={styles.records}>
      {jobs.map((j) => (
        <details
          key={j.id}
          onToggle={(e) => {
            if (e.currentTarget.open && !j.external) void inspect(j);
          }}
        >
          <summary>
            {j.stage ? stageCode(j.stage) : "Dataset"} · {j.id.slice(0, 8)} ·{" "}
            {j.status} · {new Date(j.createdAt).toLocaleString()}
          </summary>
          {j.error && <p role="alert">{j.error}</p>}
          {j.external && (
            <p>
              Local batch ·{" "}
              <a href="/?view=datasets#phase-one">
                Inspect results and coverage
              </a>
            </p>
          )}
          {!j.external && j.status === "completed" && j.kind === "model" && (
            <p>
              <a href={artifact(j.id, "checkpoint.pt")}>Checkpoint</a> ·{" "}
              <a href={artifact(j.id, "history.jsonl")}>Epoch history</a>
            </p>
          )}
          {stats[j.id] && (
            <>
              <p>Profile · {stats[j.id].profile}</p>
              {stats[j.id].comparison &&
                (() => {
                  const c = stats[j.id].comparison!;
                  return (
                    <p>
                      {c.passed ? "Validated" : "Baseline not beaten"} ·{" "}
                      {c.metric} {c.model?.toFixed(5) ?? "unavailable"} ·{" "}
                      {c.reference} {c.baseline?.toFixed(5) ?? "unavailable"} ·{" "}
                      {c.targets.toLocaleString()} held-out values
                    </p>
                  );
                })()}
              {stats[j.id].loss !== undefined && (
                <p>
                  Test loss <strong>{stats[j.id].loss?.toFixed(5)}</strong> on{" "}
                  {stats[j.id].examples} examples ·{" "}
                  {stats[j.id].trainable?.toLocaleString()} trainable ·{" "}
                  {stats[j.id].frozen?.toLocaleString()} frozen
                </p>
              )}
              {Object.entries(stats[j.id].channels ?? {}).map(
                ([split, counts]) => (
                  <p key={split}>
                    <strong>{split}</strong> ·{" "}
                    {Object.entries(counts)
                      .map(([k, v]) => v + " " + k)
                      .join(" · ")}
                  </p>
                ),
              )}
            </>
          )}
          {reports[j.id] ? (
            <details>
              <summary>Architecture and saved metrics</summary>
              <pre>{reports[j.id]}</pre>
            </details>
          ) : (
            <pre>{j.logs?.slice(-6).join("\n")}</pre>
          )}
        </details>
      ))}
    </div>
  );
}

export function PerceptionTraining({
  stage,
  online,
  agents,
  configureRecording,
}: {
  stage: ComponentId;
  online: boolean;
  agents: AgentState[];
  configureRecording: () => void;
}) {
  const [agentId, setAgentId] = useState("");
  const [modelId, setModelId] = useState("");
  const [result, setResult] = useState<{
    estimates?: Record<string, number>;
    presence?: Record<string, { threshold: number; detected: boolean }>;
    features: number[];
    channels: string[];
    missing: string[];
    prediction: number[] | Record<string, number>;
    at: number;
  }>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [capture, setCapture] = useState(false);
  const [recording, setRecording] = useState(false);
  const [notice, setNotice] = useState("");
  const [sources, setSources] = useState<Recording[]>([]);
  const [runs, setRuns] = useState<string[]>([]);
  const [profile, setProfile] = useState(
    stage === "phase2c" ? "instrumented" : "structured",
  );
  const [dataset, setDataset] = useState("");
  const [parents, setParents] = useState<string[]>([]);
  const [freeze, setFreeze] = useState(false);
  const [epochs, setEpochs] = useState(5);
  const [limit, setLimit] = useState(500);
  const [width, setWidth] = useState(32);
  const [windowSize, setWindowSize] = useState(3);
  const fusion = stage === "phase2d" || stage === "phase2g";
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, description] = components[stage];
  const datasets = jobs.filter(
    (j) =>
      j.kind === "dataset" &&
      j.status === "completed" &&
      (j.generator !== "inventory" || stage === "phase2f"),
  );
  const datasetId =
    dataset ||
    datasets.find((j) => observationCoverage(stage.slice(5), j.counts).ready)
      ?.id ||
    datasets[0]?.id;
  const selected = datasets.find((j) => j.id === datasetId);
  const coverage = observationCoverage(stage.slice(5), selected?.counts);
  const selectedWorlds = new Set(
    sources.filter((s) => runs.includes(s.id)).map((s) => s.world),
  ).size;
  const models = jobs.filter(
    (j) => j.stage === stage.slice(5) && j.status === "completed",
  );
  const ready = agents.filter((a) => a.status === "active");
  const agent = ready.find((a) => a.id === agentId) ?? ready[0];
  const model = models.find((j) => j.id === modelId) ?? models[0];
  async function predict() {
    if (!agent || !model) return;
    setBusy(true);
    setError("");
    setResult(undefined);
    try {
      setResult(
        await request("/" + model.id + "/predict", {
          runId: agent.runId,
          username: agent.username,
        }),
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const active = jobs.find((j) => j.status === "running");
  const blocked = !online || busy || recording || !!active;
  async function collect() {
    if (!agent) return;
    setRecording(true);
    setError("");
    setNotice("");
    try {
      const sample: Recording = await request("/recordings", {
        runId: agent.runId,
        username: agent.username,
      });
      setSources((prev) => [sample, ...prev.filter((s) => s.id !== sample.id)]);
      setRuns((prev) => [...new Set([...prev, sample.id])]);
      setNotice(
        "Saved " +
          sample.frames +
          " frames in world " +
          sample.world.slice(0, 8) +
          ".",
      );
    } catch (e) {
      setError(String(e));
    } finally {
      setRecording(false);
    }
  }
  useEffect(() => {
    if (!online) return;
    let live = true;
    async function poll() {
      try {
        const data = await request("");
        if (live) {
          setJobs(data.jobs);
          setCapture(!!data.capture);
        }
      } catch (e) {
        if (live) setError(String(e));
      }
    }
    void poll();
    void request("/recordings")
      .then((data) => {
        if (live) setSources(data);
      })
      .catch((e) => setError(String(e)));
    const timer = setInterval(poll, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [online]);
  async function submit(path: string, body: unknown) {
    setBusy(true);
    setError("");
    try {
      const job = await request(path, body);
      setJobs((old) => [job, ...old.filter((j) => j.id !== job.id)]);
      if (path === "/models") {
        setDataset(datasetId);
        setParents([]);
      }
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className={styles.lab}>
      <section className="panel">
        <small>RECORDED OBSERVATIONS · {stageCode(stage)}</small>
        <h2>{name}</h2>
        <p>{description}</p>
        {stage === "phase2b" && (
          <p>
            Requires aligned semantic masks. The original mob dataset and
            trainer remain available below.
          </p>
        )}
        {stage === "phase2c" && (
          <p>Requires the instrumented profile with block shapes and pose.</p>
        )}
        {stage === "phase2g" && (
          <p>Requires episode IDs and consecutive frames within one second.</p>
        )}
        <a href="/?view=datasets#phase-one">
          Phase 1 datasets and training progress ?
        </a>
        {selected?.external && (
          <p>
            Batch generated locally. Training controls become available after
            the controller reloads its datasets.
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        {active && !active.external && (
          <button
            disabled={busy}
            onClick={() => submit("/" + active.id + "/cancel", {})}
          >
            Cancel running {active.kind}
          </button>
        )}
      </section>
      <section id="observations" className="panel">
        <small>OBSERVATION COLLECTION</small>
        <h3>Set up a recording run</h3>
        <p>
          Review a short Minecraft run with recording enabled. Use different
          world generations for training, validation and testing. A new seed
          alone does not change the world generation.
        </p>
        <button
          disabled={!online || busy || recording}
          onClick={configureRecording}
        >
          Configure recording run
        </button>
        <h3>Sample an active agent</h3>
        <p>
          Collect up to 20 observations from one agent in a single episode. A
          sample includes enabled player, entity, block, RGB and audio channels.
          Each recording stops at 32 MiB. Evaluation runs are excluded.
        </p>
        {capture ? (
          <>
            <label>
              Active agent
              <select
                value={agent?.id ?? ""}
                onChange={(e) => setAgentId(e.target.value)}
              >
                {!ready.length && <option value="">No active agent</option>}
                {ready.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.username} · {a.runId.slice(0, 8)}
                  </option>
                ))}
              </select>
            </label>
            <button disabled={!agent || blocked} onClick={() => void collect()}>
              {recording ? "Recording…" : "Record sample"}
            </button>
          </>
        ) : (
          <p role="status">
            {online
              ? "Restart the controller to enable short recordings. Existing datasets remain available."
              : "Connect the controller to collect observations."}
          </p>
        )}
        {notice && <p role="status">{notice}</p>}
      </section>
      <div className={styles.grid}>
        <section className="panel">
          <h3>01 · Prepare observations</h3>
          <label>
            Observation profile
            <select
              value={profile}
              onChange={(e) => setProfile(e.target.value)}
            >
              <option disabled={stage === "phase2c"} value="structured">
                Player-observable structured
              </option>
              <option
                disabled={["phase2c", "phase2e", "phase2f"].includes(stage)}
                value="human"
              >
                Human-like · RGB and audio
              </option>
              <option value="instrumented">
                Instrumented · includes loaded blocks
              </option>
            </select>
          </label>
          <p>
            Choose at least three world generations. Only the first selected
            examples up to the limit in each split are imported. Only recorded
            policy inputs are available.
          </p>
          <div className={styles.sources}>
            {sources.map((s) => (
              <label key={s.id}>
                <input
                  type="checkbox"
                  checked={runs.includes(s.id)}
                  onChange={() => setRuns(toggle(runs, s.id))}
                />
                {s.stage} · {s.backend} · {s.id.slice(0, 8)} · world{" "}
                <span>
                  {s.world.slice(0, 8)}
                  {s.frames
                    ? " · " + s.frames + " frames · " + s.channels?.join(", ")
                    : ""}
                </span>
              </label>
            ))}
            {!sources.length && (
              <p>
                No finished recordings. Enable input recording on a Minecraft
                run.
              </p>
            )}
          </div>
          <p role="status">
            {selectedWorlds} distinct world generations selected · 3 required.
            The importer checks usable inputs in the training, validation and
            test splits.
          </p>
          <label>
            Frame limit per split
            <input
              type="number"
              min={1}
              max={2000000}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            />
          </label>
          <button
            disabled={
              blocked ||
              selectedWorlds < 3 ||
              runs.length > 2000 ||
              limit < 1 ||
              limit > 2000000
            }
            onClick={() => submit("/datasets", { runs, profile, limit })}
          >
            Prepare dataset
          </button>
          <PerceptionRecords jobs={jobs.filter((j) => j.kind === "dataset")} />
        </section>
        <section className="panel">
          <h3>02 · Train {name}</h3>
          <label>
            Dataset
            <select
              value={datasetId ?? ""}
              onChange={(e) => {
                setDataset(e.target.value);
                setParents([]);
              }}
            >
              {!datasets.length && <option>No prepared dataset</option>}
              {datasets.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.id.slice(0, 8)} · {new Date(j.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          {selected?.counts && (
            <p role="status">
              {coverage.channel} · {coverage.splits[0]} training ·{" "}
              {coverage.splits[1]} validation · {coverage.splits[2]} test
              {!coverage.ready &&
                " · Missing compatible examples. Choose another dataset or collect the required channels."}
            </p>
          )}
          <label>
            Epochs
            <input
              type="number"
              min="1"
              max="1000"
              value={epochs}
              onChange={(e) => setEpochs(Number(e.target.value))}
            />
          </label>
          <p>
            Validated means the checkpoint beat a constant baseline on held-out
            worlds. This measures prediction quality. Gameplay still needs a
            separate test.
          </p>
          {fusion && (
            <label>
              Fusion width
              <select
                value={width}
                onChange={(e) => {
                  setWidth(Number(e.target.value));
                  setParents([]);
                }}
              >
                {[32, 64, 128, 256].map((n) => (
                  <option key={n} value={n}>
                    {n} hidden features
                  </option>
                ))}
              </select>
            </label>
          )}
          {stage === "phase2g" && (
            <label>
              Recent observations
              <select
                value={windowSize}
                onChange={(e) => setWindowSize(Number(e.target.value))}
              >
                {[3, 8, 16, 32].map((n) => (
                  <option key={n} value={n}>
                    Up to {n} frames
                  </option>
                ))}
              </select>
            </label>
          )}
          <h4>Reuse trained encoders</h4>
          <div className={styles.sources}>
            {jobs
              .filter(
                (j) =>
                  j.kind === "model" &&
                  j.status === "completed" &&
                  !j.external &&
                  selected?.generator !== "inventory" &&
                  (j.datasetId === datasetId ||
                    ((fusion || stage === "phase2f") &&
                      j.stage === "2f" &&
                      jobs.some(
                        (d) =>
                          d.id === j.datasetId && d.generator === "inventory",
                      ))),
              )
              .map((j) => (
                <label key={j.id}>
                  <input
                    type="checkbox"
                    checked={parents.includes(j.id)}
                    onChange={() => setParents(toggle(parents, j.id))}
                  />
                  {j.stage && stageCode(j.stage)} · {j.id.slice(0, 8)}
                </label>
              ))}
            <label>
              <input
                type="checkbox"
                checked={freeze}
                onChange={(e) => setFreeze(e.target.checked)}
              />{" "}
              Freeze reused weights
            </label>
          </div>
          <button
            disabled={
              blocked ||
              !!selected?.external ||
              !datasetId ||
              !epochs ||
              (!!selected?.counts && !coverage.ready)
            }
            onClick={() =>
              submit("/models", {
                datasetId,
                stage: stage.slice(5),
                epochs,
                parents,
                freeze,
                width: fusion ? width : 32,
                window: stage === "phase2g" ? windowSize : 3,
              })
            }
          >
            Train {stageCode(stage)}
          </button>
          <PerceptionRecords
            jobs={jobs.filter((j) => j.stage === stage.slice(5))}
          />
        </section>
      </div>
      <section className="panel">
        <h3>03 · Inspect live features</h3>
        <p>
          Sample a connected agent using the checkpoint’s observation profile.
          The current controller keeps control.
        </p>
        <div className={styles.grid}>
          <label>
            Checkpoint
            <select
              disabled={busy}
              value={model?.id ?? ""}
              onChange={(e) => {
                setModelId(e.target.value);
                setResult(undefined);
              }}
            >
              {!model && <option>No trained checkpoint yet</option>}
              {models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Agent
            <select
              disabled={busy}
              value={agent?.id ?? ""}
              onChange={(e) => {
                setAgentId(e.target.value);
                setResult(undefined);
              }}
            >
              {!agent && <option>No active agent</option>}
              {ready.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.username} · {a.runId.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
        </div>
        <button
          disabled={!online || busy || !model || model.external || !agent}
          onClick={() => void predict()}
        >
          Sample agent
        </button>
        {result && (
          <div className={styles.records}>
            <p>
              {new Date(result.at).toLocaleTimeString()} · Received{" "}
              {result.channels.join(", ")} · Missing{" "}
              {result.missing.join(", ") || "none"}
            </p>
            {result.estimates && Object.keys(result.estimates).length > 0 && (
              <details open>
                <summary>Context estimates · raw model scores</summary>
                <pre>
                  {Object.entries(result.estimates)
                    .map(([k, v]) => {
                      const label = result.presence?.[k];
                      return (
                        k +
                        " " +
                        v.toFixed(3) +
                        (label
                          ? " · " +
                            (label.detected ? "Present" : "Absent") +
                            " at " +
                            label.threshold.toFixed(2)
                          : "")
                      );
                    })
                    .join("\n")}
                </pre>
              </details>
            )}
            <details open>
              <summary>
                Feature vector · {result.features.length} values
              </summary>
              <pre>{result.features.map((v) => v.toFixed(3)).join("  ")}</pre>
            </details>
            <details>
              <summary>
                {stage === "phase2b"
                  ? "Predicted pixel counts"
                  : "Predicted values"}
              </summary>
              <pre>{JSON.stringify(result.prediction, null, 2)}</pre>
            </details>
          </div>
        )}
      </section>
    </div>
  );
}
