"use client";

import type { AgentState } from "@mlcraft/core";
import { useEffect, useState } from "react";
import {
  components,
  type ComponentId,
  type SegmentationJob as Job,
} from "../lib/training-progress";
import styles from "./perception.module.css";

type Recording = { id: string; world: string; backend: string; stage: string };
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
            if (e.currentTarget.open) void inspect(j);
          }}
        >
          <summary>
            {j.stage?.toUpperCase() ?? "Dataset"} · {j.id.slice(0, 8)} ·{" "}
            {j.status} · {new Date(j.createdAt).toLocaleString()}
          </summary>
          {j.error && <p role="alert">{j.error}</p>}
          {j.status === "completed" && j.kind === "model" && (
            <p>
              <a href={artifact(j.id, "checkpoint.pt")}>Checkpoint</a> ·{" "}
              <a href={artifact(j.id, "history.jsonl")}>Epoch history</a>
            </p>
          )}
          {stats[j.id] && (
            <>
              <p>Profile · {stats[j.id].profile}</p>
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
}: {
  stage: ComponentId;
  online: boolean;
  agents: AgentState[];
}) {
  const [agentId, setAgentId] = useState("");
  const [modelId, setModelId] = useState("");
  const [result, setResult] = useState<{
    features: number[];
    channels: string[];
    missing: string[];
    prediction: number[] | Record<string, number>;
    at: number;
  }>();
  const [jobs, setJobs] = useState<Job[]>([]);
  const [sources, setSources] = useState<Recording[]>([]);
  const [runs, setRuns] = useState<string[]>([]);
  const [profile, setProfile] = useState("structured");
  const [dataset, setDataset] = useState("");
  const [parents, setParents] = useState<string[]>([]);
  const [freeze, setFreeze] = useState(false);
  const [epochs, setEpochs] = useState(5);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [name, description] = components[stage];
  const datasets = jobs.filter(
    (j) => j.kind === "dataset" && j.status === "completed",
  );
  const datasetId = dataset || datasets[0]?.id;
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
  const blocked = !online || busy || !!active;
  useEffect(() => {
    if (!online) return;
    let live = true;
    async function poll() {
      try {
        const data = await request("");
        if (live) setJobs(data.jobs);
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
        <small>RECORDED OBSERVATIONS · {stage.slice(5).toUpperCase()}</small>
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
        {error && <p role="alert">{error}</p>}
        {active && (
          <button
            disabled={busy}
            onClick={() => submit("/" + active.id + "/cancel", {})}
          >
            Cancel running {active.kind}
          </button>
        )}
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
              <option value="structured">Player-observable structured</option>
              <option value="human">Human-like · RGB and audio</option>
              <option value="instrumented">
                Instrumented · includes loaded blocks
              </option>
            </select>
          </label>
          <p>
            Choose at least three world generations. Up to 500 frames per split.
            Only recorded policy inputs are available.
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
                {s.world.slice(0, 8)}
              </label>
            ))}
            {!sources.length && (
              <p>
                No finished recordings. Enable input recording on a Minecraft
                run.
              </p>
            )}
          </div>
          <button
            disabled={blocked || runs.length < 3}
            onClick={() => submit("/datasets", { runs, profile })}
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
          <h4>Reuse trained encoders</h4>
          <div className={styles.sources}>
            {jobs
              .filter(
                (j) =>
                  j.kind === "model" &&
                  j.status === "completed" &&
                  j.datasetId === datasetId,
              )
              .map((j) => (
                <label key={j.id}>
                  <input
                    type="checkbox"
                    checked={parents.includes(j.id)}
                    onChange={() => setParents(toggle(parents, j.id))}
                  />
                  {j.stage?.toUpperCase()} · {j.id.slice(0, 8)}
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
            disabled={blocked || !datasetId || !epochs}
            onClick={() =>
              submit("/models", {
                datasetId,
                stage: stage.slice(5),
                epochs,
                parents,
                freeze,
              })
            }
          >
            Train {stage.slice(5).toUpperCase()}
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
          disabled={!online || busy || !model || !agent}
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
