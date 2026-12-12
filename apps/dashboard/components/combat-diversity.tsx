"use client";

import { useState } from "react";
import {
  CartesianGrid,
  ResponsiveContainer,
  ScatterChart,
  Scatter,
  XAxis,
  YAxis,
  Tooltip,
} from "recharts";
import type { CombatArchitectureSnapshot } from "../lib/combat-architectures";

type Evolution = NonNullable<CombatArchitectureSnapshot["evolution"]>;
type Row = Evolution["history"][number];
const labels = {
  hidden: ["0–16", "17–32", "33–64", "65–128", "129–256", "257+"],
  depth: ["0–2", "3–5", "6–9", "10–15", "16+"],
  feedback: ["0", "1–2", "3–5", "6–10", "11+"],
};
const colors = [
  "#607e79",
  "#7fc4af",
  "#93c4fa",
  "#b499ec",
  "#f0b373",
  "#e890ac",
];
const names = {
  hidden: "Hidden nodes",
  depth: "Hidden depth",
  feedback: "Feedback connections",
};
type Measure = keyof typeof labels;
function Distribution({
  history,
  measure,
}: {
  history: Row[];
  measure: Measure;
}) {
  const latest = history.at(-1)!;
  return (
    <div>
      <h5>{names[measure]}</h5>
      <div
        className="evo-bars"
        role="img"
        aria-label={names[measure] + " distribution by generation"}
      >
        {history.map((row) => {
          const counts = row.distributions[measure];
          const total = counts.reduce((a, b) => a + b, 0);
          return (
            <div
              key={row.generation}
              title={
                "Gen " +
                row.generation +
                " · " +
                counts.map((v, i) => labels[measure][i] + " = " + v).join(", ")
              }
            >
              {counts.map((n, i) => (
                <span
                  key={i}
                  style={{
                    height: (100 * n) / total + "%",
                    backgroundColor: colors[i],
                  }}
                />
              ))}
            </div>
          );
        })}
      </div>
      <div className="evo-labels">
        {labels[measure].map((v, i) => (
          <span key={v} style={{ color: colors[i] }}>
            {v} · {latest.distributions[measure][i]}
          </span>
        ))}
      </div>
    </div>
  );
}

function Lineage({
  history,
  row,
  slot,
  select,
}: {
  history: Row[];
  row: Row;
  slot: number;
  select: (row: Row, slot: number) => void;
}) {
  const p = row.points[slot];
  const children = history.flatMap((r) =>
    r.points.flatMap((pt, i) =>
      pt.parents.some(
        (parent) =>
          parent.slot === slot && parent.generation === row.generation,
      )
        ? [{ r, i }]
        : [],
    ),
  );
  return (
    <div className="evo-lineage">
      <h5>Genome ancestry</h5>
      <div className="combat-network-options">
        <select
          aria-label="Ancestry generation"
          value={row.generation}
          onChange={(e) =>
            select(
              history.find((r) => r.generation === Number(e.target.value))!,
              0,
            )
          }
        >
          {[...history].reverse().map((r) => (
            <option key={r.generation} value={r.generation}>
              {r.stage} · Gen {r.generation}
            </option>
          ))}
        </select>
        <select
          aria-label="Ancestry genome"
          value={slot}
          onChange={(e) => select(row, Number(e.target.value))}
        >
          {row.points.map((pt, i) => (
            <option key={i} value={i}>
              #{i + 1} · {pt.hidden} hidden · depth {pt.depth} · {pt.wins} wins
            </option>
          ))}
        </select>
      </div>
      <p>
        Species {p.species} · {p.kind}
        {p.structural ? " · structural mutation" : ""} · {p.feedback} feedback ·
        fitness {p.fitness.toFixed(2)}
      </p>
      <div className="evo-links">
        <strong>Parents</strong>
        {!p.parents.length &&
          (p.kind === "seed" ? "Initial checkpoint" : "Fresh genome")}
        {p.parents.map((parent) => {
          const r = history.find((x) => x.generation === parent.generation);
          return (
            <button
              key={parent.slot}
              disabled={!r}
              title={r ? "Trace parent" : "Outside saved history"}
              onClick={() => r && select(r, parent.slot)}
            >
              G{parent.generation} #{parent.slot + 1}
            </button>
          );
        })}
      </div>
      <div className="evo-links">
        <strong>Scored descendants</strong>
        {children.length === 0
          ? "None in saved generations"
          : children.map(({ r, i }) => (
              <button key={r.generation + "-" + i} onClick={() => select(r, i)}>
                G{r.generation} #{i + 1}
              </button>
            ))}
      </div>
    </div>
  );
}

export function CombatDiversity({
  evolution,
  onInspect,
}: {
  evolution: Evolution;
  onInspect: (cell: string) => void;
}) {
  const [axis, setAxis] = useState<Measure>("depth");
  const [selected, setSelected] = useState<{
    generation: number;
    slot: number;
  }>();
  const { history, cells } = evolution;
  const detailed = history.filter((r) => r.points.length);
  const latest = detailed.at(-1);
  if (!latest)
    return (
      <p>
        Architecture history starts after the first NEAT v3 generation
        completes.
      </p>
    );
  const row =
    detailed.find((r) => r.generation === selected?.generation) ?? latest;
  const slot = selected?.generation === row.generation ? selected.slot : 0;
  return (
    <section className="evo-panel">
      <h4>
        Population evolution · {latest.stage} · Gen {latest.generation}
      </h4>
      <dl className="combat-architecture-stats">
        <div>
          <dt>Unique topologies</dt>
          <dd>
            {latest.unique}
            <small>of {latest.points.length}</small>
          </dd>
        </div>
        {latest.functional !== undefined && <>
          <div><dt>Distinct behaviours</dt><dd>{latest.functional}<small>of {latest.measured} measured</small></dd></div>
          <div><dt>Archive retests</dt><dd>{latest.retested}</dd></div>
          <div><dt>Structure-only offspring</dt><dd>{latest.structureOnly}</dd></div>
          {[3,10].map(age => {
            const cohort = latest.persistence?.find(c => c.age === age);
            return <div key={age}><dt>Edges retained after {age} generations</dt>
              <dd>{cohort ? cohort.retained + " / " + cohort.total : "Pending"}</dd></div>;
          })}
        </>}
        <div>
          <dt>Unchanged in next population</dt>
          <dd>{latest.unchanged}</dd>
        </div>
        <div>
          <dt>Structural mutants selected</dt>
          <dd>
            {latest.mutants
              ? Math.round((100 * latest.survived) / latest.mutants) + "%"
              : "—"}
            <small>
              {latest.survived} of {latest.mutants}
            </small>
          </dd>
        </div>
        <div>
          <dt>Species created / lost</dt>
          <dd>
            +{latest.created} / −{latest.extinct}
          </dd>
        </div>
        <div>
          <dt>Archive cells</dt>
          <dd>
            {cells.length}
            <small>of 30</small>
          </dd>
        </div>
      </dl>
      <p>
        Gen {history[0].generation}–{latest.generation} · Each bar shows one
        evaluated generation. Counts below show the latest population. Depth
        counts hidden nodes on the longest enabled feedforward path.
      </p>
      <div className="evo-grid">
        {(["hidden", "depth", "feedback"] as const).map((key) => (
          <Distribution key={key} measure={key} history={history} />
        ))}
      </div>
      <div className="evo-grid">
        <div>
          <h5>Fitness by architecture</h5>
          <select
            aria-label="Fitness horizontal axis"
            value={axis}
            onChange={(e) => setAxis(e.target.value as Measure)}
          >
            {(Object.keys(names) as Measure[]).map((k) => (
              <option key={k} value={k}>
                {names[k]}
              </option>
            ))}
          </select>
          <ResponsiveContainer width="100%" height={218}>
            <ScatterChart margin={{ top: 12, right: 14, bottom: 4, left: 0 }}>
              <CartesianGrid stroke="#294036" strokeDasharray="3 4" />
              <XAxis
                type="number"
                dataKey={axis}
                name={names[axis]}
                stroke="#9fb9ae"
                allowDecimals={false}
              />
              <YAxis
                type="number"
                dataKey="fitness"
                name="Fitness"
                width={50}
                stroke="#9fb9ae"
                tickFormatter={(n) => String(Math.round(n * 10) / 10)}
              />
              <Tooltip
                content={({ payload }) => {
                  const p = payload?.[0]?.payload;
                  return p ? (
                    <div className="evo-tip">
                      #{p.slot + 1} · {p.hidden} hidden · depth {p.depth}
                      <br />
                      {p.feedback} feedback · {p.wins} wins ·{" "}
                      {p.fitness.toFixed(2)} fitness
                    </div>
                  ) : null;
                }}
              />
              <Scatter
                data={latest.points.map((p, slot) => ({ ...p, slot }))}
                fill="#9ce7b9"
                fillOpacity={0.6}
                isAnimationActive={false}
                onClick={(point) =>
                  setSelected({
                    generation: latest.generation,
                    slot: point.payload.slot,
                  })
                }
              />
            </ScatterChart>
          </ResponsiveContainer>
          <p>Select a point to trace its parents below.</p>
        </div>
        <div>
          <h5>Training win rate · nodes by depth</h5>
          <div className="evo-table">
            <table>
              <thead>
                <tr>
                  <th>Nodes</th>
                  {labels.depth.map((d) => (
                    <th key={d}>{d}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {labels.hidden.map((h, i) => (
                  <tr key={h}>
                    <th>{h}</th>
                    {labels.depth.map((d, j) => {
                      const cell = i + "-" + j,
                        points = latest.points.filter((p) => p.cell === cell);
                      const rate = points.length
                        ? points.reduce((sum, p) => sum + p.wins, 0) /
                          (2 * points.length)
                        : 0;
                      const archived = cells.includes(cell);
                      const title =
                        h +
                        " hidden nodes, depth " +
                        d +
                        " · " +
                        points.length +
                        " genomes" +
                        (archived ? " · Inspect archive leader" : "");
                      return (
                        <td key={cell}>
                          <button
                            title={title}
                            aria-label={title}
                            disabled={!archived}
                            style={{
                              backgroundColor: points.length
                                ? "rgba(90,207,150," + (0.1 + rate * 0.65) + ")"
                                : "transparent",
                            }}
                            onClick={() => onInspect(cell)}
                          >
                            {points.length ? Math.round(rate * 100) + "%" : "—"}
                            {archived ? " *" : ""}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            * Select a cell to inspect its best saved network above. Rates use
            both training trials per genome.
          </p>
        </div>
      </div>
      <Lineage
        history={detailed}
        row={row}
        slot={slot}
        select={(r, i) => setSelected({ generation: r.generation, slot: i })}
      />
      <details>
        <summary>Generation history and selection</summary>
        <p>
          A structural mutant counts as selected if it survives or breeds.
          Unchanged counts exact matches of enabled edges and weights. Empty
          preservation slots go to standard offspring.
        </p>
        <div className="evo-table">
          <table>
            <thead>
              <tr>
                {[
                  "Gen",
                  "Stage",
                  "Topologies",
                  "Behaviours",
                  "Retested",
                  "Retained at 3 / 10 generations",
                  "Unchanged",
                  "Mutants selected",
                  "New species",
                  "Lost species",
                  "No improvement",
                  "Next population",
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...history].reverse().map((r) => (
                <tr key={r.generation}>
                  <td>{r.generation}</td>
                  <td>{r.stage}</td>
                  <td>{r.unique}</td>
                  <td>{r.functional ?? "—"}</td>
                  <td>{r.retested ?? "—"}</td>
                  <td>{[3,10].map(age => {
                    const c = r.persistence?.find(p => p.age === age);
                    return c ? c.retained + " of " + c.total : "—";
                  }).join(" · ")}</td>
                  <td>{r.unchanged}</td>
                  <td>
                    {r.survived}/{r.mutants}
                  </td>
                  <td>{r.created}</td>
                  <td>{r.extinct}</td>
                  <td>{r.stale}</td>
                  <td>
                    {Object.entries(r.allocations)
                      .map(([name, n]) => name + " " + n)
                      .join(" · ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
