"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
} from "recharts";
import type { DatasetSplit } from "@mlcraft/core";
import type {
  AnalysisState,
  Counts,
  InventoryLocation,
} from "../lib/dataset-analysis-types";
import { itemIcon, itemName } from "./player-inventory";

const colors = ["#76c9a4", "#77aff0", "#ddb673", "#b39aec"];
const names = (name: string) => name.replaceAll("_", " ");
const fmt = (value: number | null | undefined) =>
  value == null
    ? "—"
    : value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const rate = (count: number, total: number) =>
  total ? (count / total) * 100 : 0;
function save(content: string, filename: string, mime: string) {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function Distribution({
  title,
  counts,
  total,
  percent,
  numeric = false,
}: {
  title: string;
  counts: Counts;
  total: number;
  percent: boolean;
  numeric?: boolean;
}) {
  const data = Object.entries(counts)
    .sort((a, b) => (numeric ? Number(a[0]) - Number(b[0]) : b[1] - a[1]))
    .map(([key, count]) => ({
      key,
      count,
      name: names(key),
      value: percent ? rate(count, total) : count,
    }));
  return (
    <section className="panel analytics-chart">
      <h3>{title}</h3>
      {data.length ? (
        <ResponsiveContainer
          width="100%"
          height={Math.max(220, data.length * 25)}
        >
          <BarChart
            data={data}
            layout="vertical"
            margin={{ left: 12, right: 24 }}
            accessibilityLayer
          >
            <CartesianGrid stroke="#ffffff12" horizontal={false} />
            <XAxis
              type="number"
              unit={percent ? "%" : undefined}
              tick={{ fill: "#acb8c4", fontSize: 11 }}
            />
            <YAxis
              type="category"
              dataKey="name"
              width={150}
              tick={{ fill: "#acb8c4", fontSize: 11 }}
            />
            <Tooltip
              contentStyle={{ background: "#18232c", borderColor: "#415363" }}
              formatter={(value) =>
                `${fmt(Number(value))}${percent ? "%" : " rows"}`
              }
            />
            <Bar
              dataKey="value"
              name={percent ? "Percentage of rows" : "Rows"}
              fill={colors[0]}
              radius={[0, 3, 3, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      ) : (
        <p>No observations in this split.</p>
      )}
      <details>
        <summary>View chart data</summary>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Category</th>
                <th>Rows</th>
                <th>Percentage</th>
              </tr>
            </thead>
            <tbody>
              {data.map((entry) => (
                <tr key={entry.key}>
                  <td>{entry.name}</td>
                  <td>{fmt(entry.count)}</td>
                  <td>{fmt(rate(entry.count, total))}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
export function DatasetAnalytics({ id }: { id: string }) {
  const [state, setState] = useState<AnalysisState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pollGeneration, setPollGeneration] = useState(0);
  const [split, setSplit] = useState<DatasetSplit>("train");
  const [location, setLocation] = useState<InventoryLocation>("carried");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(25);
  const [percent, setPercent] = useState(true);
  const [goal, setGoal] = useState("");
  const [field, setField] = useState("health");
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const res = await fetch(`/api/dataset-analysis/${id}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const result = await res.json();
        if (!res.ok) throw new Error(result.error ?? "Analysis unavailable");
        if (!controller.signal.aborted) {
          setState(result);
          setError("");
        }
        if (result.status !== "running") return;
      } catch (err) {
        if (!controller.signal.aborted) setError((err as Error).message);
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2500);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [id, pollGeneration]);
  async function run() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/dataset-analysis/${id}`, {
        method: "POST",
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Analysis failed");
      setState(result);
      setPollGeneration((value) => value + 1);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const report = state?.report;
  const summary = report?.splits[split];
  const inventory = summary?.inventory[location] ?? {};
  const items = useMemo(
    () =>
      Object.entries(inventory)
        .filter(([item]) =>
          `${item} ${itemName(item)}`
            .toLowerCase()
            .includes(search.toLowerCase()),
        )
        .sort((a, b) => b[1].rows - a[1].rows || a[0].localeCompare(b[0])),
    [inventory, search],
  );
  const allGoals = [
    ...new Set([
      ...(Array.isArray(report?.metadata.goals)
        ? report.metadata.goals
        : Object.keys(report?.metadata.goals ?? {})),
      ...Object.keys(summary?.goals ?? {}),
    ]),
  ].sort();
  const selectedContext = summary?.context[field];
  const itemGoalCounts = Object.fromEntries(
    items
      .map(([item, stats]) => [itemName(item), stats.goals[goal] ?? 0])
      .filter(([, count]) => Number(count) > 0)
      .sort((a, b) => Number(b[1]) - Number(a[1]))
      .slice(0, limit),
  );
  const splitRows = Object.entries(report?.splits ?? {});
  const comparison = allGoals
    .map((name) => ({
      name,
      ...Object.fromEntries(
        splitRows.map(([key, value]) => [
          key,
          percent
            ? rate(value.goals[name] ?? 0, value.rows)
            : (value.goals[name] ?? 0),
        ]),
      ),
    }))
    .sort(
      (a, b) => (summary?.goals[b.name] ?? 0) - (summary?.goals[a.name] ?? 0),
    );
  const missingGoals = allGoals.filter((name) => !summary?.goals[name]);
  const catalog =
    report?.metadata.items ??
    Object.keys(report?.metadata.inventory_schema?.item_stack_limits ?? {});
  const missingItems = catalog.filter(
    (item) =>
      !inventory[item.startsWith("minecraft:") ? item : `minecraft:${item}`],
  );
  function exportItems() {
    const quote = (value: unknown) =>
      `"${String(value).replaceAll('"', '""')}"`;
    const rows = [
      [
        "item",
        "rows",
        "percentage",
        "stacks",
        "quantity",
        "mean_quantity_when_present",
        "location",
        "split",
      ],
      ...items.map(([item, stat]) => [
        item,
        stat.rows,
        rate(stat.rows, summary?.rows ?? 0),
        stat.stacks,
        stat.quantity,
        stat.quantity / stat.rows,
        location,
        split,
      ]),
    ];
    save(
      rows.map((row) => row.map(quote).join(",")).join("\r\n"),
      `${id}-${split}-${location}-items.csv`,
      "text/csv",
    );
  }
  return (
    <main className="dataset-inspector-page dataset-analytics-page">
      <Link href="/?view=datasets" className="agent-back-link">
        ← Back to datasets
      </Link>
      <div className="dataset-inspector-heading">
        <div>
          <div className="eyebrow">DATASET ANALYSIS</div>
          <h1>Understand the training data.</h1>
          <p>
            Dataset {id.slice(0, 8)} · {state?.job.generatorId ?? "Loading"}{" "}
            {state?.job.generatorVersion}
          </p>
        </div>
        <Link className="run-link" href={`/datasets/${id}`}>
          Inspect examples →
        </Link>
      </div>
      {(error || state?.error) && (
        <p role="alert" className="notice error">
          {error || state?.error}
        </p>
      )}
      <section className="panel analytics-intro">
        <h2>Full dataset analysis</h2>
        <p>
          Scan every row across all available splits. Explore label balance,
          realistic inventory profiles, item prevalence, known storage and world
          conditions. Reports are saved for reuse; datasets and training inputs
          stay intact.
        </p>
        {!state && !error && <p role="status">Loading dataset…</p>}
        {state &&
          state.status !== "completed" &&
          state.status !== "running" && (
            <button
              className="primary"
              disabled={busy || state.job.status !== "completed"}
              onClick={() => void run()}
            >
              {busy
                ? "Starting…"
                : state.status === "failed"
                  ? "Retry analysis"
                  : "Run full analysis"}
            </button>
          )}
        {state?.status === "running" && (
          <div role="status">
            <p>
              Analysing {names(state.split ?? "dataset")} · {fmt(state.scanned)}{" "}
              / {fmt(state.total)} rows scanned. You can leave this page and
              return.
            </p>
            <progress max={Math.max(1, state.total)} value={state.scanned} />
          </div>
        )}
        {report && (
          <div className="dataset-actions">
            <span>
              All rows analysed · {new Date(report.created_at).toLocaleString()}
            </span>
            <button
              onClick={() =>
                save(
                  JSON.stringify(report, null, 2),
                  `${id}-analysis.json`,
                  "application/json",
                )
              }
            >
              Download full report (JSON)
            </button>
            <button onClick={exportItems}>Export filtered items (CSV)</button>
          </div>
        )}
      </section>
      {report && (
        <>
          <section className="panel analytics-controls">
            <label>
              Split
              <select
                aria-label="Split"
                value={split}
                onChange={(event) =>
                  setSplit(event.target.value as DatasetSplit)
                }
              >
                {splitRows.map(([key, value]) => (
                  <option key={key} value={key}>
                    {names(key)} · {fmt(value.rows)} rows
                  </option>
                ))}
              </select>
            </label>
            <label>
              Inventory source
              <select
                aria-label="Inventory source"
                value={location}
                onChange={(event) =>
                  setLocation(event.target.value as InventoryLocation)
                }
              >
                <option value="carried">Player inventory</option>
                <option value="known">All known storage</option>
                <option value="accessible">Accessible storage only</option>
              </select>
            </label>
            <label>
              Chart values
              <select
                aria-label="Chart values"
                value={percent ? "percent" : "count"}
                onChange={(event) =>
                  setPercent(event.target.value === "percent")
                }
              >
                <option value="percent">Percentage of rows</option>
                <option value="count">Row counts</option>
              </select>
            </label>
          </section>
          {summary ? (
            <>
              <div className="analytics-cards">
                {[
                  ["Rows", fmt(summary.rows)],
                  [
                    "Distinct items in this source",
                    fmt(Object.keys(inventory).length),
                  ],
                  [
                    "Observed goal labels",
                    fmt(
                      Object.keys(summary.goals).filter(
                        (key) => key !== "(no goal)",
                      ).length,
                    ),
                  ],
                  [
                    "Rows with known storage",
                    `${fmt(rate(summary.rows_with_storage, summary.rows))}%`,
                  ],
                  [
                    "Rows with inaccessible storage",
                    `${fmt(rate(summary.rows_with_inaccessible_storage, summary.rows))}%`,
                  ],
                  [
                    "Catalog coverage rows",
                    `${fmt(rate(summary.catalog_rows, summary.rows))}%`,
                  ],
                ].map(([label, value]) => (
                  <section className="panel" key={label}>
                    <small>{label}</small>
                    <strong>{value}</strong>
                  </section>
                ))}
              </div>
              <section className="panel">
                <h2>Split health and coverage</h2>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Split</th>
                        <th>Valid / scanned rows</th>
                        <th>Declared rows</th>
                        <th>Malformed rows</th>
                        <th>Invalid stacks</th>
                        <th>Invalid labels</th>
                        <th>File integrity</th>
                        <th>Required cases covered</th>
                      </tr>
                    </thead>
                    <tbody>
                      {splitRows.map(([key, value]) => {
                        const coverage = report.metadata.coverage?.[key];
                        return (
                          <tr key={key}>
                            <td>{names(key)}</td>
                            <td>
                              {fmt(value.rows)} / {fmt(value.lines)}
                            </td>
                            <td>
                              {fmt(value.expected_rows)}
                              {value.expected_rows !== null &&
                              value.expected_rows !== value.lines
                                ? " ⚠ mismatch"
                                : ""}
                            </td>
                            <td>{fmt(value.malformed)}</td>
                            <td>{fmt(value.invalid_stacks)}</td>
                            <td>{fmt(value.invalid_labels)}</td>
                            <td>
                              {value.hash_matches === null
                                ? "No recorded hash"
                                : value.hash_matches
                                  ? "SHA-256 verified"
                                  : "Hash mismatch"}
                            </td>
                            <td>
                              {coverage
                                ? `${fmt(coverage.covered_cases)} / ${fmt(coverage.required_cases)}`
                                : "Not recorded"}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="world-help">
                  Checks validate recorded file hashes, row shape, slot/count
                  consistency and label probabilities. Duplicate states and
                  train/test leakage are not audited by this report.
                </p>
                <details>
                  <summary>Missing coverage in {names(split)}</summary>
                  <p>
                    {missingGoals.length
                      ? `Absent goal labels: ${missingGoals.join(", ")}`
                      : "All declared goal labels are represented."}
                  </p>
                  <p>
                    {catalog.length
                      ? `${missingItems.length} / ${catalog.length} catalog items absent from ${location} inventories.`
                      : "No item catalog declared by this generator."}
                  </p>
                  {missingItems.length > 0 && (
                    <p className="analytics-long-list">
                      {missingItems.map((item) => itemName(item)).join(", ")}
                    </p>
                  )}
                  <p>
                    {report.metadata.coverage?.[split]?.missing_cases?.join(
                      ", ",
                    ) || "No missing required cases recorded."}
                  </p>
                </details>
              </section>
              <section className="panel analytics-chart">
                <h2>Goal balance across splits</h2>
                <p className="world-help">
                  Compare proportions to spot label imbalance or distribution
                  shifts. Every goal is shown; the selected split determines the
                  ordering.
                </p>
                <div className="analytics-scroll-chart">
                  <ResponsiveContainer
                    width="100%"
                    height={Math.max(300, allGoals.length * 52)}
                  >
                    <BarChart
                      data={comparison}
                      layout="vertical"
                      margin={{ right: 24 }}
                      accessibilityLayer
                    >
                      <CartesianGrid stroke="#ffffff12" horizontal={false} />
                      <XAxis type="number" unit={percent ? "%" : undefined} />
                      <YAxis
                        type="category"
                        dataKey="name"
                        width={200}
                        tick={{ fill: "#acb8c4", fontSize: 11 }}
                      />
                      <Tooltip
                        contentStyle={{
                          background: "#18232c",
                          borderColor: "#415363",
                        }}
                        formatter={(value) =>
                          `${fmt(Number(value))}${percent ? "%" : " rows"}`
                        }
                      />
                      <Legend />
                      {splitRows.map(([key], index) => (
                        <Bar
                          key={key}
                          dataKey={key}
                          name={names(key)}
                          fill={colors[index]}
                        />
                      ))}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </section>
              <div className="analytics-grid">
                <Distribution
                  title="Inventory profiles"
                  counts={summary.profiles}
                  total={summary.rows}
                  percent={percent}
                />
                <Distribution
                  title="Progression stages"
                  counts={summary.stages}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
                <Distribution
                  title="Label status"
                  counts={summary.statuses}
                  total={summary.rows}
                  percent={percent}
                />
                <Distribution
                  title="Sampling families"
                  counts={summary.families}
                  total={summary.rows}
                  percent={percent}
                />
              </div>
              <section className="panel">
                <h2>Item explorer</h2>
                <p className="world-help">
                  Presence counts each item once per example, even across
                  repeated stacks or multiple chests. Known storage includes
                  inaccessible containers; accessible storage is a subset.
                  Quantities count all individual items.
                </p>
                <div className="analytics-controls">
                  <label>
                    Search all items
                    <input
                      aria-label="Search all items"
                      type="search"
                      value={search}
                      onChange={(event) => setSearch(event.target.value)}
                      placeholder="Coal, pickaxe, copper…"
                    />
                  </label>
                  <label>
                    Show top
                    <select
                      aria-label="Show top"
                      value={limit}
                      onChange={(event) => setLimit(Number(event.target.value))}
                    >
                      <option value={25}>25 items</option>
                      <option value={50}>50 items</option>
                      <option value={100}>100 items</option>
                      <option value={2000}>All matching items</option>
                    </select>
                  </label>
                </div>
                <p>
                  {fmt(items.length)} matching items in {names(location)}{" "}
                  inventories.
                </p>
                <div className="analytics-scroll-chart">
                  <Distribution
                    title="Item prevalence"
                    counts={Object.fromEntries(
                      items
                        .slice(0, limit)
                        .map(([item, stat]) => [itemName(item), stat.rows]),
                    )}
                    total={summary.rows}
                    percent={percent}
                  />
                </div>
                <div className="table-wrap analytics-item-table">
                  <table>
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th>Examples present</th>
                        <th>Prevalence</th>
                        <th>Stacks</th>
                        <th>Total quantity</th>
                        <th>Mean quantity when present</th>
                        <th>Example</th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.slice(0, limit).map(([item, stat]) => (
                        <tr key={item}>
                          <td>
                            <span className="analytics-item-name">
                              {itemIcon(item) && (
                                <img
                                  src={itemIcon(item)}
                                  alt=""
                                  width={24}
                                  height={24}
                                />
                              )}
                              <span>
                                {itemName(item)}
                                <small>{item}</small>
                              </span>
                            </span>
                          </td>
                          <td>{fmt(stat.rows)}</td>
                          <td>{fmt(rate(stat.rows, summary.rows))}%</td>
                          <td>{fmt(stat.stacks)}</td>
                          <td>{fmt(stat.quantity)}</td>
                          <td>{fmt(stat.quantity / stat.rows)}</td>
                          <td>
                            <Link
                              href={`/datasets/${id}?split=${split}&offset=${stat.first_index}`}
                            >
                              Inspect row {fmt(stat.first_index + 1)}
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <section className="panel">
                <h2>Goal and item relationships</h2>
                <label>
                  Goal
                  <select
                    aria-label="Goal"
                    value={goal}
                    onChange={(event) => setGoal(event.target.value)}
                  >
                    <option value="">Select a goal</option>
                    {allGoals.map((name) => (
                      <option key={name} value={name}>
                        {name} · {fmt(summary.goals[name] ?? 0)} rows
                      </option>
                    ))}
                  </select>
                </label>
                {goal ? (
                  <>
                    <p>
                      {fmt(summary.goals[goal] ?? 0)} examples labelled {goal}.
                      The item search and inventory source above apply here.
                    </p>
                    {summary.first_goals[goal] !== undefined && (
                      <Link
                        href={`/datasets/${id}?split=${split}&offset=${summary.first_goals[goal]}`}
                      >
                        Inspect an example of this goal →
                      </Link>
                    )}
                    <div className="analytics-scroll-chart">
                      <Distribution
                        title="Items present in examples with this goal"
                        counts={itemGoalCounts}
                        total={summary.goals[goal] ?? 0}
                        percent={percent}
                      />
                    </div>
                  </>
                ) : (
                  <p className="world-help">
                    Select a goal to see which items occur alongside its label.
                    These associations describe the dataset; they do not
                    establish causation.
                  </p>
                )}
              </section>
              <div className="analytics-grid">
                <Distribution
                  title="Occupied player slots"
                  counts={summary.occupancy}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
                <Distribution
                  title="Occupied known-storage slots"
                  counts={summary.stored_occupancy}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
                <Distribution
                  title="Known containers per example"
                  counts={summary.storage_count}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
                <Distribution
                  title="Accessible containers per example"
                  counts={summary.accessible_storage_count}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
              </div>
              <section className="panel">
                <h2>World conditions and player state</h2>
                <label>
                  Variable
                  <select
                    aria-label="Variable"
                    value={field}
                    onChange={(event) => setField(event.target.value)}
                  >
                    <option value="">Select a variable</option>
                    {Object.keys(summary.context)
                      .sort()
                      .map((key) => (
                        <option key={key} value={key}>
                          {names(key)}
                        </option>
                      ))}
                  </select>
                </label>
                {selectedContext && (
                  <>
                    <div className="analytics-grid">
                      <Distribution
                        title={`${names(field)}: observed values`}
                        counts={selectedContext.histogram}
                        total={summary.rows}
                        percent={percent}
                        numeric
                      />
                      <Distribution
                        title="Known and unknown values"
                        counts={{
                          "Known true / 1": selectedContext.true,
                          "Known false / 0": selectedContext.false,
                          "Other numeric values": selectedContext.other,
                          Unknown: selectedContext.unknown,
                          Missing: selectedContext.missing,
                        }}
                        total={summary.rows}
                        percent={percent}
                      />
                    </div>
                    <p className="world-help">
                      Numeric histograms use integer buckets, capped at 128
                      distinct buckets plus overflow. Unknown values (−1 or
                      null) and missing fields are tracked separately from
                      false.
                    </p>
                  </>
                )}
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Variable</th>
                        <th>Observed</th>
                        <th>Mean</th>
                        <th>Std. deviation</th>
                        <th>Min</th>
                        <th>Max</th>
                        <th>True / 1</th>
                        <th>False / 0</th>
                        <th>Unknown / missing</th>
                      </tr>
                    </thead>
                    <tbody>
                      {Object.entries(summary.context)
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([key, stat]) => (
                          <tr key={key}>
                            <td>
                              <button
                                className="run-link"
                                onClick={() => setField(key)}
                              >
                                {names(key)}
                              </button>
                            </td>
                            <td>{fmt(stat.count)}</td>
                            <td>{fmt(stat.mean)}</td>
                            <td>{fmt(stat.stddev)}</td>
                            <td>{fmt(stat.min)}</td>
                            <td>{fmt(stat.max)}</td>
                            <td>{fmt(stat.true)}</td>
                            <td>{fmt(stat.false)}</td>
                            <td>
                              {fmt(stat.unknown)} / {fmt(stat.missing)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              </section>
              <div className="analytics-grid">
                <Distribution
                  title="Objectives"
                  counts={summary.objectives}
                  total={summary.rows}
                  percent={percent}
                />
                <Distribution
                  title="World scenarios"
                  counts={summary.scenarios}
                  total={summary.rows}
                  percent={percent}
                />
                <Distribution
                  title="Valid goals per example"
                  counts={summary.valid_goal_count}
                  total={summary.rows}
                  percent={percent}
                  numeric
                />
                <Distribution
                  title="Teacher maximum probability"
                  counts={Object.fromEntries(
                    Object.entries(summary.confidence).map(([bin, count]) => [
                      `${Number(bin) * 10}–${(Number(bin) + 1) * 10}%`,
                      count,
                    ]),
                  )}
                  total={summary.rows}
                  percent={percent}
                />
              </div>
            </>
          ) : (
            <section className="panel">
              <p>
                This split has no artifact to analyse. Choose an available
                split.
              </p>
            </section>
          )}
        </>
      )}
    </main>
  );
}
