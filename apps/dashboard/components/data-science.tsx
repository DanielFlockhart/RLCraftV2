"use client";
import { useEffect, useState, useRef } from "react";
import {
  ArrowUpRight,
  Download,
  RefreshCw,
  Bookmark,
  SlidersHorizontal,
  FlaskConical,
} from "lucide-react";
import {
  aggregates,
  charts,
  sources,
  type Source,
  type Analysis,
  type IndexStatus,
  type Report,
  type Row,
} from "../../../packages/core/src/analytics";
import { ScienceChart, format, label } from "./science-chart";
import s from "./data-science.module.css";

const tabs: Record<string, Source[]> = {
  Overview: ["runs"],
  Experiments: ["runs", "trials", "episodes"],
  Training: ["trials", "telemetry", "episodes", "skills"],
  Agents: ["agents", "skills"],
  Evolution: ["evolution"],
  Models: ["models", "epochs", "runs"],
  Datasets: ["datasets", "families"],
  Progression: ["progress", "transitions"],
  Infrastructure: ["host", "telemetry"],
  "Analysis Lab": [...sources],
};
type Preset = [
  string,
  string,
  Analysis["chart"],
  string,
  string,
  Analysis["aggregate"]?,
  string?,
];
const presets: Record<Source, Preset> = {
  runs: [
    "Run history",
    "One record per experiment. Rates use pooled trial counts within each run. Gap is training success minus pooled held-out and evaluation success.",
    "line",
    "day",
    "meanReward",
    "mean",
    "stage",
  ],
  telemetry: [
    "Worker telemetry",
    "Individual worker samples. A run with more samples carries more weight.",
    "line",
    "day",
    "stepsPerSecond",
    "mean",
    "stage",
  ],
  trials: [
    "Trial outcomes",
    "One row per batch. Success rate is the fraction of trials won or completed in that batch.",
    "line",
    "generation",
    "successRate",
    "mean",
    "split",
  ],
  episodes: [
    "Episodes",
    "Completed episode records, including the reason each episode ended.",
    "bar",
    "reason",
    "durationMs",
  ],
  agents: [
    "Agent ranking",
    "Episode averages per agent and split, dated by the latest observation. Survival is the fraction ending with positive health.",
    "bar",
    "agent",
    "reward",
  ],
  skills: [
    "Skill attempts",
    "Individual skill results. Times use the trial timestamp or run start when unavailable.",
    "bar",
    "reason",
    "episode",
    "count",
  ],
  evolution: [
    "Population fitness",
    "Generation reports. Compare fitness, species diversity and stagnation within a run.",
    "line",
    "generation",
    "generationBestFitness",
    "mean",
    "stage",
  ],
  models: [
    "Model evaluation",
    "One row per model and evaluation split where available. Choose a metric shared by the selected models.",
    "bar",
    "split",
    "top1",
    "mean",
    "model",
  ],
  epochs: [
    "Learning curves",
    "Epoch measurements, dated by job creation. Gap is validation loss minus training loss.",
    "line",
    "epoch",
    "validation_loss",
    "mean",
    "model",
  ],
  datasets: [
    "Dataset coverage",
    "Split sizes and coverage from generation metadata. Quality fields require a local dataset audit.",
    "bar",
    "split",
    "rows",
    "sum",
    "stage",
  ],
  families: [
    "Class balance",
    "Counts by goal label or sampling family. Select a single kind to avoid overlapping populations.",
    "bar",
    "family",
    "rows",
    "sum",
    "split",
  ],
  transitions: [
    "Milestone sequences",
    "Time between successive eligible observations for the same agent and run. Sequences can suggest dependencies but do not prove prerequisites.",
    "bar",
    "transition",
    "minutes",
    "median",
  ],
  progress: [
    "Milestone timing",
    "First evidence per agent, milestone and eligibility class. Minutes include pauses since run creation.",
    "bar",
    "milestone",
    "minutes",
    "median",
  ],
  host: [
    "Host resources",
    "Retained host samples only. Compare CPU, memory and event loop delay against time.",
    "line",
    "at",
    "cpuPercent",
  ],
};
function preset(source: Source): Analysis {
  const [, , chart, x, y, aggregate = "mean", group = ""] = presets[source];
  return {
    source,
    chart,
    x,
    y,
    aggregate,
    group,
    filters:
      source === "progress"
        ? { status: "eligible" }
        : source === "families"
          ? { kind: "goal" }
          : {},
  };
}
function start(tab: string) {
  const q = preset(tabs[tab][0]);
  if (tab === "Overview")
    Object.assign(q, { y: "episodes", aggregate: "sum", chart: "bar" });
  if (tab === "Analysis Lab")
    Object.assign(q, { x: "elapsedMinutes", chart: "scatter" });
  return q;
}
const storageKey = "mlcraft-analyses-v1";
async function request<T>(
  route: string,
  body?: object,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch("/api/control/analytics/" + route, {
    method: body ? "POST" : "GET",
    cache: "no-store",
    signal,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw Error(result.error || "Unable to load analysis");
  return result;
}
function download(blob: Blob, file: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = file;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function csv(v: unknown) {
  const str = String(v ?? "");
  return (
    '"' +
    (typeof v === "string" && /^[=+@\-\t\r]/.test(str) ? "'" : "") +
    str.replaceAll('"', '""') +
    '"'
  );
}
function Select({
  title,
  value,
  values,
  change,
  empty,
  raw = false,
}: {
  title: string;
  value: string;
  values: readonly string[];
  change: (value: string) => void;
  empty?: string;
  raw?: boolean;
}) {
  if (values.length > 250)
    return (
      <Search
        title={title}
        value={value}
        values={values}
        change={change}
        empty={empty}
      />
    );
  return (
    <label>
      {title}
      <select value={value} onChange={(e) => change(e.target.value)}>
        {empty && <option value="">{empty}</option>}
        {value && !values.includes(value) && (
          <option value={value}>{value} (unavailable)</option>
        )}
        {values.map((v) => (
          <option key={v} value={v}>
            {raw ? v : label(v)}
          </option>
        ))}
      </select>
    </label>
  );
}
function Search({
  title,
  value,
  values,
  change,
  empty,
}: Parameters<typeof Select>[0]) {
  const [term, set] = useState(value);
  useEffect(() => set(value), [value]);
  return (
    <label>
      {title}
      <input
        type="search"
        list={"science-" + title}
        placeholder={empty ?? "Search…"}
        value={term}
        onChange={(e) => {
          const v = e.target.value;
          set(v);
          if (!v || values.includes(v)) change(v);
        }}
        onBlur={() => set(value)}
      />
      <datalist id={"science-" + title}>
        {values
          .filter((v) => v.includes(term))
          .slice(0, 60)
          .map((v) => (
            <option key={v} value={v} />
          ))}
      </datalist>
    </label>
  );
}
function Tiles({ items }: { items: Record<string, unknown> }) {
  return (
    <div className={s.tiles}>
      {Object.entries(items).map(([k, v]) => (
        <div key={k}>
          <span>{label(k)}</span>
          <strong>{format(v)}</strong>
        </div>
      ))}
    </div>
  );
}
function recordLink(row: Row) {
  if (row.run) return "/?view=server&run=" + row.run;
  if (row.kind === "datasets" && row.dataset) return "/datasets/" + row.dataset;
  if (row.model || row.dataset)
    return row.stage === "progression"
      ? "/?view=datasets"
      : "/?view=training&stage=" +
          (row.kind === "goal-models" ? row.stage : "phase2d");
}
const day = 86400000;
export default function DataScience() {
  const [batch] = useState(() =>
    typeof window === "undefined"
      ? null
      : new URLSearchParams(window.location.search).get("simulation"),
  );
  const [tab, setTab] = useState(batch ? "Experiments" : "Overview"),
    [q, setQ] = useState<Analysis>(() =>
      batch
        ? {
            ...preset("trials"),
            chart: "bar",
            x: "model",
            group: "",
            filters: { stage: "simulation", plan: batch },
          }
        : start("Overview"),
    );
  const [status, setStatus] = useState<IndexStatus>(),
    [r, setReport] = useState<Report>();
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [refresh, setRefresh] = useState(0);
  const [saved, setSaved] = useState<Record<string, Analysis>>({}),
    [exporting, setExporting] = useState("");
  const chart = useRef<HTMLDivElement>(null),
    records = useRef<HTMLDivElement>(null);
  useEffect(() => {
    try {
      setSaved(JSON.parse(localStorage.getItem(storageKey) ?? "{}"));
    } catch {}
  }, []);
  useEffect(() => {
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll(first = false) {
      try {
        const result = await request<IndexStatus>(
          first ? "refresh" : "status",
          first ? {} : undefined,
          ac.signal,
        );
        if (ac.signal.aborted) return;
        setStatus(result);
        if (result.error) setError(result.error);
        else if (!result.at) timer = setTimeout(() => poll(), 800);
      } catch (err) {
        if (!ac.signal.aborted) setError(String(err));
      }
    }
    setError("");
    setStatus(undefined);
    void poll(true);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [refresh]);
  useEffect(() => {
    if (!status?.at) return;
    const ac = new AbortController();
    setBusy(true);
    setError("");
    const timer = setTimeout(
      () =>
        request<Report>("query", q, ac.signal)
          .then((data) => {
            if (!ac.signal.aborted) setReport(data);
          })
          .catch((err) => {
            if (!ac.signal.aborted) setError(String(err));
          })
          .finally(() => {
            if (!ac.signal.aborted) setBusy(false);
          }),
      120,
    );
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [q, status]);
  useEffect(() => {
    if (!busy && q.bucket !== undefined)
      records.current?.scrollIntoView({ behavior: "smooth" });
  }, [busy, q.bucket, q.offset]);
  function update(p: Partial<Analysis>) {
    setQ({ ...q, offset: 0, bucket: undefined, series: undefined, ...p });
  }
  function open(name: string, next = start(name), restore = false) {
    if (!restore) {
      const sameRunDomain = (source: Source) =>
        [
          "runs",
          "trials",
          "episodes",
          "telemetry",
          "agents",
          "evolution",
          "skills",
          "progress",
          "transitions",
        ].includes(source);
      const retain =
        sameRunDomain(q.source) && sameRunDomain(next.source)
          ? [
              "stage",
              "mode",
              "backend",
              "world",
              "session",
              "difficulty",
              "seed",
              "run",
              "plan",
            ]
          : q.source === next.source
            ? Object.keys(q.filters)
            : [];
      next = {
        ...next,
        from: q.from,
        to: q.to,
        filters: {
          ...next.filters,
          ...Object.fromEntries(
            Object.entries(q.filters).filter(([k]) => retain.includes(k)),
          ),
        },
      };
    }
    setTab(name);
    setReport(undefined);
    setError("");
    setQ(next);
  }
  function save(remove?: string) {
    const name = remove ?? prompt("Name this analysis")?.trim();
    if (!name) return;
    const next = {
      ...saved,
      [name]: { ...q, offset: 0, bucket: undefined, series: undefined },
    };
    if (remove) delete next[name];
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setSaved(next);
    } catch {
      setError("Browser storage unavailable");
    }
  }
  async function exportData(type: string) {
    try {
      setExporting(type);
      const parts: string[] = [],
        keys = columns;
      if (type === "csv") parts.push(keys.map(csv).join(",") + "\r\n");
      else parts.push("[");
      let offset = 0;
      do {
        const batch = await request<{ rows: Row[]; total: number }>("export", {
          ...q,
          offset,
        });
        if (!batch.rows.length) break;
        if (type === "csv")
          parts.push(
            batch.rows
              .map((row) => keys.map((k) => csv(row[k])).join(",") + "\r\n")
              .join(""),
          );
        else
          parts.push(
            (offset ? "," : "") +
              batch.rows.map((row) => JSON.stringify(row)).join(","),
          );
        offset += batch.rows.length;
        setExporting(format(offset) + " / " + format(batch.total));
        if (offset >= batch.total) break;
      } while (true);
      if (type === "json") parts.push("]");
      download(
        new Blob(parts, {
          type: type === "csv" ? "text/csv" : "application/json",
        }),
        q.source + "." + type,
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setExporting("");
    }
  }
  function image() {
    const svg = chart.current?.querySelector("svg")?.cloneNode(true) as
      SVGSVGElement | undefined;
    if (!svg) return;
    svg.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    svg.style.background = "#101b17";
    download(
      new Blob([svg.outerHTML], { type: "image/svg+xml" }),
      q.source + "-" + q.y + ".svg",
    );
  }
  const fields = r?.fields ?? [],
    options = r?.options ?? {},
    dims = Object.keys(options);
  const columns = [
    ...new Set([
      q.y,
      q.x,
      q.group,
      "at",
      "run",
      "stage",
      "split",
      "agent",
      "status",
      ...dims,
      ...fields,
      ...(r?.rows.flatMap(Object.keys) ?? []),
    ]),
  ].filter(
    (k) =>
      k &&
      (fields.includes(k) ||
        dims.includes(k) ||
        r?.rows.some((row) => k in row)),
  );
  const stats = r?.stats,
    c = r?.comparisons,
    offset = q.offset ?? 0;
  const [title, note] = presets[q.source];
  const overview = tab === "Overview";
  const select = (
    key: keyof Analysis,
    title: string,
    values: readonly string[],
    empty?: string,
  ) => (
    <Select
      title={title}
      values={values}
      value={String(q[key] ?? "")}
      empty={empty}
      raw={key === "baseline" || key === "candidate"}
      change={(v) =>
        update({
          [key]: v,
          ...(key === "chart" && v === "scatter" && !fields.includes(q.x)
            ? { x: fields.find((k) => k !== q.y && k !== "at") ?? q.y }
            : {}),
          ...(key === "chart" && v === "box" && q.x === "day"
            ? { x: dims[0] ?? q.y }
            : {}),
          ...(key === "group"
            ? { baseline: undefined, candidate: undefined }
            : {}),
        })
      }
    />
  );
  return (
    <div className={s.page}>
      <div className={s.heading}>
        <div>
          <h1>Data Science</h1>
          <p>
            {status?.at
              ? "Indexed " +
                new Date(status.at).toLocaleString("en-GB") +
                " · " +
                status.missing +
                " runs without measurements · " +
                status.skipped +
                " unreadable entries"
              : "Local experiment history"}
          </p>
        </div>
        <button
          className="secondary"
          disabled={!error && !status?.at}
          onClick={() => setRefresh((v) => v + 1)}
        >
          <RefreshCw size={14} /> Refresh index
        </button>
      </div>
      <div className={s.tabs}>
        {Object.keys(tabs).map((name) => (
          <button
            key={name}
            aria-pressed={name === tab}
            onClick={() => open(name)}
          >
            {name === "Analysis Lab" && <FlaskConical size={14} />}
            {name}
          </button>
        ))}
      </div>
      {error && (
        <div role="alert" className="notice error">
          {error}
        </div>
      )}
      {!error && !status?.at && (
        <div className={s.panel} role="status">
          Indexing experiment history · {status?.done ?? 0} of{" "}
          {status?.total || "…"} runs
          <progress value={status?.done} max={status?.total || 1} />
        </div>
      )}
      {!!status?.at && (
        <>
          {overview && r && (
            <Tiles
              items={{
                "Runs indexed": r.counts.runs,
                Completed: r.overview.completed,
                Failed: r.overview.failed,
                "Trial batches": r.counts.trials,
                "Agent summaries": r.counts.agents,
                "Telemetry samples": r.counts.telemetry,
              }}
            />
          )}
          <div className={s.toolbar}>
            {tabs[tab].map((source) => (
              <button
                className={s.chip}
                aria-pressed={q.source === source}
                key={source}
                onClick={() =>
                  open(tab, tab === "Overview" ? start(tab) : preset(source))
                }
              >
                {presets[source][0]}
              </button>
            ))}
            <button className={s.chip} onClick={() => save()}>
              <Bookmark size={13} /> Save
            </button>
            {Object.keys(saved).length > 0 && (
              <details>
                <summary>Saved analyses ({Object.keys(saved).length})</summary>
                {Object.entries(saved).map(([name, analysis]) => (
                  <div key={name} className={s.row}>
                    <button
                      onClick={() => open("Analysis Lab", analysis, true)}
                    >
                      {name}
                    </button>
                    <button onClick={() => save(name)}>Remove</button>
                  </div>
                ))}
              </details>
            )}
          </div>
          {r && (
            <div className={s.filters}>
              <div className={s.row}>
                <SlidersHorizontal size={15} />
                {["from", "to"].map((key, i) => (
                  <label key={key}>
                    {label(key)} (UTC)
                    <input
                      type="date"
                      value={
                        q[key as "from" | "to"]
                          ? new Date(Number(q[key as "from" | "to"]) - i * day)
                              .toISOString()
                              .slice(0, 10)
                          : ""
                      }
                      onChange={(e) =>
                        update({
                          [key]: e.target.value
                            ? Date.parse(e.target.value) + i * day
                            : undefined,
                        })
                      }
                    />
                  </label>
                ))}
                {["stage", "run", "split", "mode"]
                  .filter((k) => options[k])
                  .map((k) => (
                    <Select
                      key={k}
                      raw
                      title={label(k)}
                      values={options[k]}
                      value={q.filters[k] ?? ""}
                      empty="All"
                      change={(v) => {
                        const filters = { ...q.filters };
                        if (v) filters[k] = v;
                        else delete filters[k];
                        update({ filters });
                      }}
                    />
                  ))}
                <button
                  className={s.chip}
                  onClick={() =>
                    update({ filters: {}, from: undefined, to: undefined })
                  }
                >
                  Reset filters
                </button>
              </div>
              <details>
                <summary>
                  More filters ·{" "}
                  {Object.entries(q.filters)
                    .map(([k, v]) => label(k) + " = " + v)
                    .join(" · ") || "All records"}
                </summary>
                <div className={s.row}>
                  {dims
                    .filter(
                      (k) => !["stage", "run", "split", "mode"].includes(k),
                    )
                    .map((k) => (
                      <Select
                        key={k}
                        raw
                        title={label(k)}
                        values={options[k]}
                        value={q.filters[k] ?? ""}
                        empty="All"
                        change={(v) => {
                          const filters = { ...q.filters };
                          if (v) filters[k] = v;
                          else delete filters[k];
                          update({ filters });
                        }}
                      />
                    ))}
                </div>
              </details>
            </div>
          )}
          {busy && <div role="status">Calculating {title.toLowerCase()}…</div>}
          {r && !busy && !error && (
            <>
              <div className={s.layout}>
                <section className={s.panel}>
                  <div className={s.heading}>
                    <h2>
                      {q.chart === "heatmap"
                        ? "Correlation matrix"
                        : label(q.y)}{" "}
                      {q.chart !== "histogram" &&
                        q.chart !== "heatmap" &&
                        "by " + label(q.x).toLowerCase()}
                    </h2>
                    <button
                      disabled={!r.points.length && !r.matrix.length}
                      className={s.chip}
                      onClick={image}
                    >
                      <Download size={14} /> SVG
                    </button>
                  </div>
                  <p>{note}</p>
                  <div className={s.row}>
                    {select("chart", "Chart", charts)}
                    {!["heatmap", "histogram"].includes(q.chart) &&
                      select(
                        "x",
                        "X axis",
                        q.chart === "scatter"
                          ? fields
                          : [...new Set(["day", ...dims, ...fields])],
                      )}
                    {select("y", "Metric", fields)}
                    {!["scatter", "box", "histogram", "heatmap"].includes(
                      q.chart,
                    ) && select("aggregate", "Aggregate", aggregates)}
                    {select("group", "Group by", dims, "None")}
                  </div>
                  <div ref={chart}>
                    <ScienceChart
                      q={q}
                      r={r}
                      pick={(point) => {
                        update({
                          bucket: String(point.x),
                          series: point.series,
                        });
                      }}
                      pair={(x, y) => update({ x, y, chart: "scatter" })}
                    />
                  </div>
                  <p>
                    {r.truncated
                      ? q.chart === "bar" || q.chart === "box"
                        ? "Highest values shown. "
                        : "Evenly sampled display. "
                      : ""}
                    {q.chart === "heatmap"
                      ? "Pearson correlations for up to nine metrics. Select a cell to explore the pair."
                      : q.chart === "box"
                        ? "Whiskers span the full range. The box shows Q1, median and Q3."
                        : q.chart === "histogram"
                          ? "Counts by bin, labelled with the lower bound."
                          : "Select a point or bar to inspect records."}
                  </p>
                </section>
                <aside className={s.panel}>
                  <h2>Distribution</h2>
                  <p>
                    {format(stats?.n ?? 0)} of {format(r.total)} records contain{" "}
                    {label(q.y).toLowerCase()}
                  </p>
                  {stats && (
                    <dl>
                      {Object.entries({
                        Mean: stats.mean,
                        Median: stats.median,
                        "Std. deviation": stats.sd,
                        Minimum: stats.min,
                        "5th percentile": stats.p05,
                        "95th percentile": stats.p95,
                        Maximum: stats.max,
                        Outliers: stats.outliers,
                        ...(q.source === "runs" && stats.ci !== null
                          ? {
                              "95% CI (mean)":
                                format(stats.mean - stats.ci) +
                                " – " +
                                format(stats.mean + stats.ci),
                            }
                          : {}),
                      }).map(([name, v]) => (
                        <div key={name}>
                          <dt>{name}</dt>
                          <dd>{format(v)}</dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {r.correlation.n > 0 && (
                    <>
                      <h3>Correlation · {format(r.correlation.n)} pairs</h3>
                      <p>
                        Pearson {format(r.correlation.pearson)} · Spearman{" "}
                        {format(r.correlation.spearman)}
                      </p>
                    </>
                  )}
                  {r.insights.map((i) => (
                    <div className={s.insight} key={i}>
                      {i}
                    </div>
                  ))}
                </aside>
              </div>
              <section className={s.panel}>
                <h2>Compare groups</h2>
                <div className={s.row}>
                  {select("group", "Compare by", dims, "Choose dimension")}
                  {q.group && (
                    <>
                      {select("baseline", "Baseline", r.groups, "Select")}
                      {select("candidate", "Candidate", r.groups, "Select")}
                    </>
                  )}
                </div>
                {c ? (
                  <>
                    <Tiles
                      items={{
                        ["Baseline · n = " + c.a.n]: c.a.mean,
                        ["Candidate · n = " + c.b.n]: c.b.mean,
                        "Mean change": c.delta,
                        "Change (%)": c.percent,
                        "Cohen’s d": c.effect,
                        "Permutation p": c.p,
                      }}
                    />
                  </>
                ) : (
                  <p>
                    Choose two different groups with measured values for{" "}
                    {label(q.y).toLowerCase()}.
                  </p>
                )}
                <p>
                  Confidence intervals assume independent runs and use a normal
                  approximation from 30 runs. Two-sided permutation tests
                  require at least five standalone runs per group, distinct
                  seeds and matching stages, modes and sessions.
                </p>
              </section>
              <div ref={records} className={s.panel}>
                <div className={s.heading}>
                  <h2>Records · {format(r.matched)}</h2>
                  <div className={s.row}>
                    {q.bucket !== undefined && (
                      <button className={s.chip} onClick={() => update({})}>
                        Clear selection · {q.bucket} ×
                      </button>
                    )}
                    {exporting ||
                      ["csv", "json"].map((type) => (
                        <button
                          className={s.chip}
                          key={type}
                          onClick={() => void exportData(type)}
                        >
                          Export all filtered {type.toUpperCase()}
                        </button>
                      ))}
                  </div>
                </div>
                <div className={s.scroll}>
                  <table>
                    <thead>
                      <tr>
                        <th>Inspect</th>
                        {columns.map((k) => (
                          <th key={k}>{label(k)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {r.rows.map((row, i) => (
                        <tr key={i}>
                          <td>
                            {recordLink(row) && (
                              <a
                                href={recordLink(row)}
                                target="_blank"
                                rel="noreferrer"
                              >
                                Open <ArrowUpRight size={12} />
                              </a>
                            )}
                          </td>
                          {columns.map((k) => (
                            <td key={k} title={String(row[k] ?? "")}>
                              {k === "at" && row[k]
                                ? new Date(row[k]).toLocaleString("en-GB")
                                : format(row[k])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={s.row}>
                  <button
                    className={s.chip}
                    disabled={!offset}
                    onClick={() => setQ({ ...q, offset: offset - 25 })}
                  >
                    Previous
                  </button>
                  {offset + (r.matched ? 1 : 0)}–{offset + r.rows.length} of{" "}
                  {format(r.matched)}
                  <button
                    className={s.chip}
                    disabled={offset + 25 >= r.matched}
                    onClick={() => setQ({ ...q, offset: offset + 25 })}
                  >
                    Next
                  </button>
                </div>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
