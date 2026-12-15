"use client";
import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import type { DatasetSnapshot, DatasetJob } from "@mlcraft/core";

import {
  ArrowUpRight,
  ChevronRight,
  Copy,
  Database,
  Download,
  FileJson,
  Plus,
  RefreshCw,
  Search,
  Square,
  X,
} from "lucide-react";
import { Badge } from "./telemetry";
import ui from "./workspace.module.css";
import styles from "./datasets.module.css";
import { PhaseOne } from "./phase-one";

const splits = [
  ["trainSize", "Training"],
  ["validationSize", "Validation"],
  ["testSize", "Test"],
  ["oodSize", "Out-of-distribution"],
] as const;
function splitTotal(parameters: Record<string, number>) {
  return splits.reduce((total, [key]) => total + (parameters[key] ?? 0), 0);
}

export function Datasets({ online }: { online: boolean }) {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState("");
  const editor = useRef<HTMLElement>(null);
  function openEditor() {
    setEditing(true);
    requestAnimationFrame(() =>
      editor.current?.scrollIntoView({ block: "start" }),
    );
  }
  const [data, setData] = useState<DatasetSnapshot>();
  const [generatorId, setGeneratorId] = useState("progression");
  const [parameters, setParameters] = useState<Record<string, number>>({});
  const [parentId, setParentId] = useState("");
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [pollError, setPollError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const res = await fetch("/api/control/datasets", {
          signal: controller.signal,
        });
        if (!res.ok)
          throw new Error(
            (await res.json()).error ?? "Dataset jobs unavailable",
          );
        setData(await res.json());
        setPollError("");
      } catch (err) {
        if (!controller.signal.aborted) setPollError((err as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, []);
  const generator = data?.generators.find((item) => item.id === generatorId);
  const running = data?.jobs.some((job) => job.status === "running") ?? false;
  const parent = data?.jobs.find((job) => job.id === parentId);
  async function act(path: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/control/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Dataset request failed");
      setSelected(result.id);
      setQuery("");
      setEditing(false);
      const refresh = await fetch("/api/control/datasets");
      if (refresh.ok) setData(await refresh.json());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function configure(job: DatasetJob, expand: boolean) {
    setGeneratorId(job.generatorId);
    setParameters({
      ...job.parameters,
      ...(expand ? { seed: (job.parameters.seed + 1) % 2147483648 } : {}),
    });
    setParentId(expand ? job.id : "");
    setSelected(job.id);
    openEditor();
    setError("");
  }
  const generatorFor = (job: DatasetJob) =>
    data?.generators.find((g) => g.id === job.generatorId);
  const datasetName = (job: DatasetJob) =>
    generatorFor(job)?.name ?? job.generatorId;
  const jobs = (data?.jobs ?? []).filter((job) =>
    [job.id, job.status, job.generatorVersion, datasetName(job)].some((field) =>
      field.toLowerCase().includes(query.toLowerCase().trim()),
    ),
  );
  const focus = jobs.find((job) => job.id === selected) ?? jobs[0];
  const current = focus && generatorFor(focus);
  const total = focus ? splitTotal(focus.parameters) : 0;
  const defaults = Object.fromEntries(
    generator?.parameters.map((p) => [p.key, p.default]) ?? [],
  );
  return (
    <div className={ui.workspace}>
      <header className={ui.header}>
        <h1>Datasets</h1>
        <div className={ui.actions}>
          <Link className="secondary" href="/?view=training&stage=phase2d">
            Perception datasets <ArrowUpRight size={14} />
          </Link>
          <Link className="secondary" href="/?view=training&stage=phase1a">
            Goal training <ArrowUpRight size={14} />
          </Link>
          <button
            className="primary"
            disabled={!editing && (!online || busy || !data)}
            aria-expanded={editing}
            onClick={() => {
              if (editing) {
                setEditing(false);
                return;
              }
              setParameters({});
              setParentId("");
              setError("");
              openEditor();
            }}
          >
            {editing ? (
              <>
                <X size={15} />
                Close generator
              </>
            ) : (
              <>
                <Plus size={16} />
                New dataset
              </>
            )}
          </button>
        </div>
      </header>
      {(error || pollError) && (
        <div className="notice error" role="alert">
          {error || pollError}
        </div>
      )}
      {editing && (
        <section ref={editor} className={`panel ${styles.editor}`}>
          <div className={ui.sectionTitle}>
            <h2>
              {parent
                ? "Expand " + parent.id.slice(0, 8)
                : "Generate a dataset"}
            </h2>
            <span>
              {splitTotal({ ...defaults, ...parameters }).toLocaleString()}{" "}
              {parent ? "additional " : ""}rows requested
            </span>
          </div>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void act("datasets", {
                generatorId,
                parameters,
                ...(parentId ? { parentId } : {}),
              });
            }}
          >
            <div className="form-grid">
              <label>
                Generator
                <select
                  value={generatorId}
                  onChange={(event) => {
                    setGeneratorId(event.target.value);
                    setParameters({});
                    setParentId("");
                  }}
                >
                  {data?.generators.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              {generator?.supportsExpansion && (
                <label>
                  Dataset to expand
                  <select
                    value={parentId}
                    onChange={(event) => {
                      const job = data?.jobs.find(
                        (item) => item.id === event.target.value,
                      );
                      if (job) configure(job, true);
                      else setParentId("");
                    }}
                  >
                    <option value="">Create a new dataset</option>
                    {data?.jobs
                      .filter(
                        (job) =>
                          job.status === "completed" &&
                          job.generatorVersion === generator?.version &&
                          job.generatorId === generatorId,
                      )
                      .map((job) => (
                        <option key={job.id} value={job.id}>
                          {job.id.slice(0, 8)} ·{" "}
                          {new Date(job.createdAt).toLocaleString()}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {generator?.parameters.map((p) => (
                <label key={p.key}>
                  {p.label}
                  <input
                    type="number"
                    required
                    min={p.min}
                    max={p.max}
                    step={p.integer ? 1 : "any"}
                    value={parameters[p.key] ?? p.default}
                    disabled={!!parent && p.key === "temperature"}
                    onChange={(event) =>
                      setParameters({
                        ...parameters,
                        [p.key]: Number(event.target.value),
                      })
                    }
                  />
                </label>
              ))}
            </div>
            <p className="world-help">{generator?.description}</p>
            <p className="world-help">
              {parent
                ? "Row counts add new examples to each existing split. Existing rows keep their split. Duplicates are skipped. Use a new seed for expansion."
                : "Row counts set each split's size. Request up to 2,000,000 total new rows. Set a split to zero to disable it."}
            </p>
            <div className={ui.actions}>
              <button
                className="primary"
                type="submit"
                disabled={!online || busy || running || !generator}
              >
                {parent ? "Expand dataset" : "Generate dataset"}
              </button>
              <button
                type="button"
                className="secondary"
                disabled={!generator || busy}
                onClick={() => {
                  setParameters({});
                  setParentId("");
                }}
              >
                Reset parameters
              </button>
            </div>
          </form>
        </section>
      )}
      <PhaseOne online={online} datasets={data} query={query}/>
      <div className={styles.layout}>
        <section className={`panel ${styles.library}`}>
          <h2>
            Dataset history <span className="count">{jobs.length}</span>
          </h2>
          <label className={ui.search}>
            <Search size={15} />
            <input
              type="search"
              aria-label="Search datasets"
              placeholder="Search datasets…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className={styles.versions}>
            {jobs.map((job) => (
              <button
                key={job.id}
                aria-pressed={job.id === focus?.id}
                onClick={() => setSelected(job.id)}
              >
                <div className={ui.line}>
                  <Badge status={job.status} />
                  <ChevronRight size={15} />
                </div>
                <strong>{datasetName(job)}</strong>
                <small>
                  {job.id.slice(0, 8)} ·{" "}
                  {new Date(job.createdAt).toLocaleDateString()}
                </small>
              </button>
            ))}
            {!jobs.length && (
              <p>
                {!data
                  ? pollError
                    ? "History unavailable"
                    : "Loading history…"
                  : data.jobs.length
                    ? "No matching datasets."
                    : "No datasets yet."}
              </p>
            )}
          </div>
        </section>
        {!focus && data?.jobs.length ? (
          <div className={`panel ${ui.empty}`}>
            <Search size={28} />
            <h2>No matching datasets</h2>
            <button className="secondary" onClick={() => setQuery("")}>
              Clear search
            </button>
          </div>
        ) : !focus ? (
          <div className={`panel ${ui.empty}`}>
            <Database size={32} />
            <h2>{data ? "Create your first dataset" : "Dataset library"}</h2>
            <p>
              {data
                ? "Select New dataset to configure a generator."
                : "Waiting for dataset history…"}
            </p>
          </div>
        ) : (
          <div className={styles.detail} key={focus.id}>
            <section className="panel">
              <div className={ui.line}>
                <span className={styles.id}>
                  <Database size={15} /> {focus.id.slice(0, 8)} · v
                  {focus.generatorVersion}
                </span>
                <Badge status={focus.status} />
              </div>
              <h2>{datasetName(focus)}</h2>
              <p>
                Created {new Date(focus.createdAt).toLocaleString()} · Seed{" "}
                {focus.parameters.seed}
                {focus.parentId &&
                  " · Expanded from " + focus.parentId.slice(0, 8)}
              </p>
              {focus.error && (
                <p role="alert" className="notice error">
                  {focus.error}
                </p>
              )}
              {focus.status === "running" && (
                <div className={styles.progress} role="status">
                  {focus.progress ? (
                    <>
                      {focus.progress.split} ·{" "}
                      {focus.progress.rows.toLocaleString()} /{" "}
                      {focus.progress.total.toLocaleString()} rows
                      <progress
                        max={focus.progress.total || 1}
                        value={focus.progress.rows}
                      />
                    </>
                  ) : (
                    "Starting generator…"
                  )}
                </div>
              )}
              <div className={styles.distribution}>
                <div className={ui.line}>
                  <h3>
                    {focus.parentId
                      ? "Requested additions"
                      : "Requested split sizes"}
                  </h3>
                  <strong>{total.toLocaleString()} rows</strong>
                </div>
                <div className={styles.bar} aria-hidden="true">
                  {splits.map(([key]) => (
                    <span
                      key={key}
                      style={{ flex: focus.parameters[key] ?? 0 }}
                    />
                  ))}
                </div>
                <div className={styles.legend}>
                  {splits.map(([key, name]) => (
                    <div key={key}>
                      <span>{name}</span>
                      <strong>
                        {(focus.parameters[key] ?? 0).toLocaleString()}
                      </strong>
                    </div>
                  ))}
                </div>
              </div>
              <div className={ui.actions}>
                <Link
                  className="primary"
                  href={`/datasets/${focus.id}/analyse`}
                >
                  Analyse <ArrowUpRight size={14} />
                </Link>
                {focus.status === "completed" && (
                  <Link className="secondary" href={`/datasets/${focus.id}`}>
                    Inspect examples <ArrowUpRight size={14} />
                  </Link>
                )}
                {focus.status === "running" ? (
                  <button
                    className="secondary"
                    disabled={!online || busy}
                    onClick={() => void act(`datasets/${focus.id}/cancel`)}
                  >
                    <Square size={13} />
                    Cancel
                  </button>
                ) : (
                  <>
                    <button
                      className="secondary"
                      disabled={!online || busy || running}
                      onClick={() => void act(`datasets/${focus.id}/rerun`)}
                    >
                      <RefreshCw size={13} />
                      Rerun
                    </button>
                    <button
                      className="secondary"
                      disabled={busy || !current}
                      onClick={() => configure(focus, false)}
                    >
                      <Copy size={13} />
                      Use parameters
                    </button>
                    {focus.status === "completed" &&
                      current?.supportsExpansion &&
                      current.version === focus.generatorVersion && (
                        <button
                          className="secondary"
                          disabled={busy}
                          onClick={() => configure(focus, true)}
                        >
                          <Plus size={14} />
                          Expand
                        </button>
                      )}
                  </>
                )}
              </div>
            </section>
            {focus.artifacts.length > 0 && (
              <section className="panel">
                <h3>
                  Downloads{" "}
                  <span className="count">{focus.artifacts.length}</span>
                </h3>
                <div className={styles.files}>
                  {focus.artifacts.map((file) => (
                    <a
                      key={file}
                      href={`/api/control/datasets/${focus.id}/artifacts/${file}`}
                      download
                    >
                      <FileJson size={16} />
                      {file}
                      <Download size={14} />
                    </a>
                  ))}
                </div>
              </section>
            )}
            <section className={`panel ${styles.records}`}>
              <details
                open={focus.status === "running" || focus.status === "failed"}
              >
                <summary>Generator log</summary>
                <pre className="dataset-log">
                  {focus.logs.join("\n") || "Waiting for generator output…"}
                </pre>
              </details>
              <details>
                <summary>Parameters and source version</summary>
                <pre className="dataset-log">
                  {JSON.stringify(
                    {
                      generator: focus.generatorId,
                      version: focus.generatorVersion,
                      sourceHash: focus.sourceHash,
                      parameters: focus.parameters,
                      parentId: focus.parentId,
                    },
                    null,
                    2,
                  )}
                </pre>
              </details>
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
