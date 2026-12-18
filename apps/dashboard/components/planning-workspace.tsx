"use client";
import {
  sections,
  trainingGroups,
  workspacePhase,
  workspaceSection,
} from "../lib/training-stages";
import { useEffect, useState } from "react";
import Link from "next/link";
import type { AgentState, Run, GoalModelJob } from "@mlcraft/core";
import {
  memoryStages,
  defaults,
  benchmarks,
  type MemoryStage,
  type AgentMemory,
  type Experience,
  type PlanStep,
} from "../../../packages/core/src/planning";
import { knowledge } from "../../../packages/core/src/planning-catalog";
import type { SegmentationJob as Job } from "../lib/training-progress";
import styles from "./planning.module.css";

type Snapshot = AgentMemory & {
  episodes: Experience[];
  count: number;
  bytes: number;
  retrieval: { score: number; e: Experience }[];
  summary: {
    item: string;
    skill: string;
    status: string;
    count: number;
    duration: number;
  }[];
};
type DatasetReadiness = Record<
  string,
  {
    worlds: number;
    bothClasses: boolean;
    outcomes: Record<string, number>;
    missingSkills: string[];
    missingLabels: string[];
  }
>;
type Index = {
  sessions: Pick<
    Snapshot,
    "id" | "username" | "world" | "runId" | "objective" | "watch" | "at"
  >[];
  jobs: Job[];
  selectors?: string[];
};
const endpoint = "/api/control/planning";
const percent = (n: number) => Math.round(n * 100) + "%";
const short = (s: string) => s.slice(0, 8);
const title = (s: string) => s.replaceAll("_", " ");
async function read(path: string, body?: unknown) {
  const response = await fetch(
    endpoint + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const value = await response.json();
  if (!response.ok)
    throw Error(value.message ?? value.error ?? "Planning request failed");
  return value;
}
type Action = (action: string, options?: object) => void;

function Atlas({ m, action }: { m: Snapshot; action: Action }) {
  const [zoom, setZoom] = useState(1),
    [center, pan] = useState([0, 0]),
    [dim, setDim] = useState(""),
    [search, filter] = useState(""),
    [label, name] = useState("");
  const map = m.map,
    p = map.position ?? { x: 0, y: 0, z: 0 },
    dimension = dim || map.dimension;
  const locations = map.locations.filter((l) => l.dimension === dimension);
  const selected = locations.filter(
    (l) =>
      (l.kind !== "path" || l.label || l.id === map.last) &&
      [l.item, l.kind, l.label, l.block]
        .join(" ")
        .toLowerCase()
        .includes(search.toLowerCase()),
  );
  const colors: Record<string, string> = {
    hazard: "#ff8864",
    incident: "#fa6051",
    death: "#ff435e",
    container: "#f9bf64",
    portal: "#ba97fa",
    workstation: "#83cfff",
    resource: "#95edb7",
    path: "#6f8dad",
  };
  const x = (n: number) => 260 + (n - p.x - center[0]) * zoom * 10,
    z = (n: number) => 156 + (n - p.z - center[1]) * zoom * 10;
  const ids = new Map(locations.map((l) => [l.id, l]));
  return (
    <div className={styles.panel}>
      <h3>Spatial memory</h3>
      <div className={styles.row}>
        <select
          aria-label="Dimension"
          value={dim}
          onChange={(e) => setDim(e.target.value)}
        >
          <option value="">Current dimension</option>
          {Array.from(new Set(map.locations.map((l) => l.dimension))).map(
            (d) => (
              <option key={d}>{d}</option>
            ),
          )}
        </select>
        <button onClick={() => setZoom(Math.min(6, zoom * 1.5))}>
          Zoom in
        </button>
        <button onClick={() => setZoom(Math.max(0.05, zoom / 1.5))}>
          Zoom out
        </button>
        <button
          onClick={() => {
            pan([0, 0]);
            setZoom(1);
            setDim("");
          }}
        >
          Centre agent
        </button>
      </div>
      <svg
        role="img"
        aria-label="Agent map. Drag to pan"
        viewBox="0 0 520 312"
        className={styles.map}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            const k = 52 / e.currentTarget.clientWidth / zoom;
            pan(([a, b]) => [a - e.movementX * k, b - e.movementY * k]);
          }
        }}
      >
        {dimension === map.dimension &&
          Object.entries(map.cells).map(([key, v]) => {
            const [a, b, c] = key.split(",").map(Number);
            return (
              b === Math.floor(p.y) && (
                <rect
                  key={key}
                  x={x(a)}
                  y={z(c)}
                  width={9 * zoom}
                  height={9 * zoom}
                  fill={v ? "#495566" : "#1d3636"}
                />
              )
            );
          })}
        {Object.values(map.edges).map((e) => {
          const a = ids.get(e.from),
            b = ids.get(e.to);
          return (
            a &&
            b && (
              <line
                key={e.from + e.to}
                x1={x(a.x)}
                y1={z(a.z)}
                x2={x(b.x)}
                y2={z(b.z)}
                stroke="#80a7ce"
              >
                <title>
                  {e.mode} · {e.visits} traversals · {e.ms} ms
                </title>
              </line>
            )
          );
        })}
        {dimension === map.dimension &&
          map.frontiers.map((f, i) => (
            <circle
              key={i}
              cx={x(f.x)}
              cy={z(f.z)}
              r={6}
              fill="none"
              stroke="#e8e2ff"
              strokeDasharray="3 2"
            >
              <title>Frontier · {f.score.toFixed(2)}</title>
            </circle>
          ))}
        {locations
          .filter((l) => l.kind !== "path" || l.label)
          .map((l) => (
            <circle
              key={l.id}
              cx={x(l.x)}
              cy={z(l.z)}
              r={l.label ? 6 : 3.5}
              fill={l.depleted ? "none" : (colors[l.kind] ?? "#ddd")}
              stroke={l.label ? "white" : colors[l.kind]}
              opacity={l.depleted ? 0.25 : l.at < m.at - 1500 ? 0.5 : 1}
            >
              <title>
                {l.label || l.item} · {l.x}, {l.y}, {l.z}
              </title>
            </circle>
          ))}
        {map.position && dimension === map.dimension && (
          <path
            transform={`translate(${x(p.x)} ${z(p.z)})`}
            d="M0 -9 L7 8 L0 5 L-7 8Z"
            fill="white"
          />
        )}
      </svg>
      <p>
        ▲ Agent · Green resources · Amber storage · Coral risk · Faded
        remembered · Dashed frontier · Dark unknown
      </p>
      <p>
        {dimension ?? "No pose or dimension"} · {Object.keys(map.cells).length}{" "}
        observed cells · {locations.length} locations ·{" "}
        {Object.keys(map.edges).length} paths
      </p>
      <div className={styles.row}>
        <input
          placeholder="Filter places"
          value={search}
          onChange={(e) => filter(e.target.value)}
        />
        <input
          placeholder="Name to pin"
          maxLength={64}
          value={label}
          onChange={(e) => name(e.target.value)}
        />
      </div>
      <div className={styles.list}>
        {selected.slice(0, 150).map((l) => (
          <div className={styles.row} key={l.id}>
            <button onClick={() => pan([l.x - p.x, l.z - p.z])}>
              {l.label || l.item}
            </button>
            <span>
              {l.x}, {l.y}, {l.z} ·{" "}
              {l.depleted ? "gone" : percent(l.confidence)}
            </span>
            <button
              disabled={!label && !l.label}
              onClick={() => action("pin", { location: l.id, label })}
            >
              {label ? "Pin" : "Unpin"}
            </button>
          </div>
        ))}
      </div>
      <details>
        <summary>Exploration ranking and storage snapshots</summary>
        <pre>
          {JSON.stringify(
            { frontiers: map.frontiers, storage: m.goal?.storage },
            null,
            2,
          )}
        </pre>
      </details>
    </div>
  );
}

function Step({ s }: { s: PlanStep }) {
  const p = s.prediction;
  return (
    <details className={styles.step}>
      <summary>
        {s.id} · {s.skill} {s.quantity} × {title(s.item)} · {percent(p.success)}{" "}
        success
      </summary>
      <p>
        {s.why} · {s.blocked ?? "Supported"} {s.target && " · " + s.target}
      </p>
      <p>
        Required by {s.parent ?? "objective"} ·{" "}
        {Object.entries(s.needs)
          .map(([k, n]) => n + " " + title(k))
          .join(", ") || "No consumed ingredients"}
      </p>
      <p>
        {p.seconds.toFixed(1)} s · risk {percent(p.risk)} · progress{" "}
        {percent(p.progress)} · uncertainty {percent(p.uncertainty)}
      </p>
      <pre>
        {JSON.stringify({ predicted: p, waypoints: s.waypoints }, null, 2)}
      </pre>
    </details>
  );
}
function DependencyTree({
  steps,
  objective,
}: {
  steps: PlanStep[];
  objective: string;
}) {
  const byParent = new Map<string, PlanStep[]>();
  const outputs = new Set(steps.map((s) => s.item));
  for (const s of steps) {
    const parent = s.parent && s.parent !== s.item ? s.parent : objective;
    const list = byParent.get(parent) ?? [];
    list.push(s);
    byParent.set(parent, list);
  }
  const roots = Array.from(byParent.keys()).filter(
    (k) => k === objective || !outputs.has(k),
  );
  const seen = new Set<string>();
  function branch(key: string): React.ReactNode {
    if (seen.has(key)) return null;
    seen.add(key);
    return (
      <ul>
        {byParent.get(key)?.map((s) => (
          <li key={s.id}>
            {s.id} · {s.skill} {s.quantity} × {title(s.item)}
            {branch(s.item)}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <details>
      <summary>Dependencies</summary>
      {roots.map((root) => (
        <div key={root}>
          <strong>{title(root)}</strong>
          {branch(root)}
        </div>
      ))}
    </details>
  );
}
function Plans({ m, action }: { m: Snapshot; action: Action }) {
  return (
    <section className={styles.panel}>
      <h3>Candidate plans · {m.plans.length}</h3>
      <p>
        {m.objective} · {m.execution.state} ·{" "}
        {m.pilot ? "Pilot enabled" : "Observation only"}{" "}
        {m.recommendation && " · Phase 2 suggests " + m.recommendation}
      </p>
      <div className={styles.row}>
        <button
          disabled={
            !m.watch ||
            m.pilot ||
            !m.plans[0]?.steps[0] ||
            (m.previewMode !== "skills" &&
              m.plans[0]?.steps[0]?.skill !== "MINE") ||
            !!m.plans[0]?.steps[0]?.blocked
          }
          onClick={() => action("start")}
        >
          {m.previewMode === "skills"
            ? "Start skill preview"
            : "Start mining pilot"}
        </button>
        <button onClick={() => action("pause")}>Pause pilot</button>
        <button onClick={() => action("stop")}>Stop pilot</button>
      </div>
      <p>
        {m.previewMode === "skills"
          ? "This preview may move, mine, place workstations, use containers, craft and smelt for up to 32 steps."
          : "The mining pilot can break observed blocks in a Mineflayer preview."}{" "}
        Pause and stop prevent the next dispatch. An in-flight action may
        finish.
      </p>
      {m.plans.map((plan, i) => (
        <details key={plan.id} open={i === 0}>
          <summary>
            {i === 0 ? "Selected" : "Alternative " + i} · {percent(plan.score)}{" "}
            · {plan.status} · {plan.steps.length} steps
          </summary>
          <p>{plan.explanation}</p>
          <p>
            Simulation · {plan.simulation.steps} steps ·{" "}
            {plan.simulation.duration.toFixed(1)} s ·{" "}
            {percent(plan.simulation.success)} success ·{" "}
            {percent(plan.simulation.risk)} risk ·{" "}
            {percent(plan.simulation.uncertainty)} uncertainty ·{" "}
            {plan.simulation.stop}
          </p>
          {plan.steps.length > 0 && (
            <DependencyTree steps={plan.steps} objective={plan.objective} />
          )}
          {Object.keys(plan.simulation.inventoryDelta).length > 0 && (
            <p>
              Predicted item changes ·{" "}
              {Object.entries(plan.simulation.inventoryDelta)
                .map(
                  ([k, v]) =>
                    title(k) + " " + (v > 0 ? "+" : "") + v.toFixed(1),
                )
                .join(", ")}
            </p>
          )}
          <div className={styles.list}>
            {plan.steps.map((s) => (
              <Step key={s.id} s={s} />
            ))}
          </div>
        </details>
      ))}
      <h4>Recovery timeline</h4>
      <div className={styles.list}>
        {m.events.map((e, i) => (
          <p key={i}>
            {new Date(e.at).toLocaleTimeString()} · {e.text}
          </p>
        ))}
      </div>
    </section>
  );
}

function Recall({ m }: { m: Snapshot }) {
  return (
    <section className={styles.panel}>
      <h3>Memory explorer</h3>
      <p>
        {m.events.length}/128 working events · {m.count}/10,000 experiences ·{" "}
        {m.map.locations.length}/4,096 locations · {(m.bytes / 1024).toFixed(1)}{" "}
        KiB active state
      </p>
      <details open>
        <summary>Working context</summary>
        <p>
          {m.known
            ? Object.entries(m.inventory)
                .map(([k, v]) => v + " " + title(k))
                .join(", ") || "Empty inventory"
            : "Inventory unavailable"}
        </p>
        <p>Verified milestones · {m.goal?.milestones.join(", ") || "None"}</p>
      </details>
      <details open>
        <summary>Retrieved experiences · {m.retrieval.length}</summary>
        {m.retrieval.map(({ e, score }) => (
          <p key={e.id}>
            {e.skill} {e.item} · {e.result.status} · relevance{" "}
            {score.toFixed(2)}{" "}
            {m.retrieved?.includes(e.id) &&
              " · learned rank " + (1 + m.retrieved.indexOf(e.id))}
          </p>
        ))}
      </details>
      <details>
        <summary>Consolidated outcomes</summary>
        {m.summary.map((s, i) => (
          <p key={i}>
            {s.skill} {s.item} · {s.count} × {s.status} ·{" "}
            {(s.duration / s.count).toFixed()} ms average
          </p>
        ))}
      </details>
      <details>
        <summary>Recent episodes</summary>
        {m.episodes.map((e) => (
          <details key={e.id}>
            <summary>
              {e.skill} {e.item} ·{" "}
              {e.verified ? e.result.status : "Unconfirmed"} ·{" "}
              {e.result.duration_ms} ms
            </summary>
            {e.prediction && (
              <p>
                Predicted {percent(e.prediction.success)} success in{" "}
                {e.prediction.seconds.toFixed(1)} s · observed{" "}
                {e.verified ? e.result.status : "unconfirmed"} in{" "}
                {(e.result.duration_ms / 1000).toFixed(1)} s
              </p>
            )}
            <pre>{JSON.stringify(e, null, 2)}</pre>
          </details>
        ))}
      </details>
    </section>
  );
}
function Knowledge() {
  const [key, set] = useState("stone_pickaxe");
  const graph: Record<
    string,
    Readonly<Record<string, number>>
  > = Object.fromEntries([
    ["chest", { oak_planks: 8 }],
    ...Object.entries(knowledge.recipes).map(([k, v]) => [k, v[1]]),
    ...Object.entries(knowledge.milestones).map(([k, v]) => [k, v.requires]),
  ]);
  return (
    <section className={styles.panel}>
      <h3>Semantic dependencies</h3>
      <select
        aria-label="Recipe or milestone"
        value={key}
        onChange={(e) => set(e.target.value)}
      >
        {Object.keys(graph).map((k) => (
          <option key={k}>{k}</option>
        ))}
      </select>
      <div className={styles.row}>
        {Object.entries(graph[key] ?? {}).map(([k, n]) => (
          <button disabled={!graph[k]} key={k} onClick={() => set(k)}>
            {n} × {title(k)}
          </button>
        ))}{" "}
        → <strong>{title(key)}</strong>
      </div>
      <p>Used by</p>
      <div className={styles.row}>
        {Object.keys(graph)
          .filter((k) => graph[k][key])
          .map((k) => (
            <button key={k} onClick={() => set(k)}>
              {title(k)}
            </button>
          ))}
      </div>
    </section>
  );
}

function Objectives({ select }: { select: (objective: string) => void }) {
  return (
    <section className={styles.panel}>
      <h3>Progression objectives</h3>
      <details>
        <summary>Survival progression</summary>
        <p>{knowledge.route.join(" → ")}</p>
      </details>
      <details>
        <summary>Evaluation objectives</summary>
        <div className={styles.row}>
          {benchmarks.map((b, i) => (
            <button key={b[1]} onClick={() => select(b[1])}>
              P{i} · {b[0]}
            </button>
          ))}
        </div>
      </details>
    </section>
  );
}

export function WorkspaceNav({ phase }: { phase: number }) {
  const section = trainingGroups[phase].section;
  if (section !== sections.goals && section !== sections.memory) return null;
  return (
    <nav className={styles.navigation} aria-label={section.name}>
      <strong>{section.name}</strong>
      {section.phases.map((number) => {
        const group = trainingGroups[number];
        return (
          <Link
            key={number}
            aria-current={number === phase ? "page" : undefined}
            href={"/?view=training&stage=" + group.stages[0].id}
          >
            {number} · {group.name}
          </Link>
        );
      })}
    </nav>
  );
}

export function PlanningWorkspace({
  stage,
  id,
  select,
  runs,
  agents,
  online,
}: {
  stage: MemoryStage;
  id: string;
  select: (session: string) => void;
  runs: Run[];
  agents: AgentState[];
  online: boolean;
}) {
  const section = workspaceSection(stage);
  const planning = section === sections.goals;
  const phase = workspacePhase(stage).phase;
  const families = planning
    ? ["transition", "plans", "recovery"]
    : ["spatial", "retrieval", "retention"];
  const [data, set] = useState<Index>({ sessions: [], jobs: [] }),
    [m, show] = useState<Snapshot>(),
    [error, warn] = useState(""),
    [agentId, pick] = useState(""),
    [busy, wait] = useState(false);
  const [objective, goal] = useState("stone-pick"),
    [amount, quantity] = useState(1),
    [previewMode, preview] = useState("mining"),
    [selector, selectModel] = useState(""),
    [operation, transfer] = useState(""),
    [link, source] = useState(""),
    [model, choose] = useState(""),
    [goalModel, network] = useState(""),
    [models, list] = useState<GoalModelJob[]>([]);
  const [weights, tune] = useState(defaults),
    [retries, limit] = useState(2);
  const [mode, method] = useState("synthetic"),
    [family, kind] = useState(families[0]),
    [size, count] = useState(500),
    [seed, seedFor] = useState(42),
    [epochs, duration] = useState(5),
    [dataset, datasetFor] = useState(""),
    [device, hardware] = useState("cpu"),
    [ensemble, members] = useState(1),
    [report, inspect] = useState(""),
    [sessions, samples] = useState<string[]>([]),
    [runIds, imports] = useState<string[]>([]);
  const [readiness, showReadiness] = useState<DatasetReadiness>();
  useEffect(() => {
    let live = true;
    if (!dataset || !online) return;
    void read("/" + dataset + "/artifacts/dataset.json")
      .then((v) => {
        if (live) showReadiness(v.readiness);
      })
      .catch(() => {
        if (live) warn("Cannot load dataset coverage");
      });
    return () => {
      live = false;
    };
  }, [dataset, online]);
  const available = agents.filter(
    (a) =>
      a.status === "active" &&
      runs.some((r) => r.id === a.runId && r.spec.mode === "minecraft"),
  );
  const agent = available.find((a) => a.id === agentId) ?? available[0];
  const trained = data.jobs.filter(
      (j) => j.kind === "model" && j.status === "completed",
    ),
    datasets = data.jobs.filter(
      (j) => j.kind === "dataset" && j.status === "completed",
    );
  useEffect(() => {
    if (!online) return;
    let live = true;
    const poll = async () => {
      try {
        const index = (await read("")) as Index;
        // Keep the selected session even when it ages out of the recent list.
        const session = id || index.sessions[0]?.id;
        const memory = session ? await read("/" + session) : undefined;
        if (live) {
          set(index);
          if (session && session !== id) select(session);
          show(memory);
        }
      } catch (e) {
        if (live) warn(String(e));
      }
    };
    void poll();
    const timer = setInterval(poll, 2500);
    if (planning)
      void fetch("/api/control/goal-models")
        .then((r) => r.json())
        .then((r) => {
          if (live) list(r.jobs ?? []);
        })
        .catch(() => {});
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [online, id, planning, select]);
  async function submit(path: string, body: unknown) {
    wait(true);
    warn("");
    try {
      const value = await read(path, body);
      if (path === "/watch") {
        select(value.id);
        show(undefined);
      } else if (path.endsWith("/action")) show(await read("/" + m!.id));
      set(await read(""));
    } catch (e) {
      warn(String(e));
    } finally {
      wait(false);
    }
  }
  const worlds = new Set(
    [
      ...data.sessions
        .filter((s) => sessions.includes(s.id))
        .map((s) => s.world),
      ...runs
        .filter((r) => runIds.includes(r.id))
        .map((r) => r.world?.generationId),
    ].filter(Boolean),
  ).size;
  const config = {
    objective,
    previewMode: planning ? previewMode : "mining",
    selector:
      planning && previewMode === "skills" ? selector || undefined : undefined,
    operation:
      planning && objective.startsWith("item:")
        ? operation || undefined
        : undefined,
    amount,
    weights,
    retries,
    model: model || undefined,
    goalModel: goalModel || undefined,
  };
  const action: Action = (action, options) => {
    if (m) void submit("/" + m.id + "/action", { action, ...options });
  };
  return (
    <div className={styles.workspace}>
      <section className={styles.panel}>
        <p>{memoryStages[stage][1]}</p>
        <div className={styles.form}>
          <label>
            Live agent
            <select
              value={agent?.id ?? ""}
              onChange={(e) => pick(e.target.value)}
            >
              {!agent && <option>No active agents</option>}
              {available.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.username} · {short(a.runId)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Continue memory
            <select value={link} onChange={(e) => source(e.target.value)}>
              <option value="">Isolated session</option>
              {data.sessions
                .filter((s) => !s.watch)
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.username} · {short(s.id)}
                  </option>
                ))}
            </select>
          </label>
          {planning && (
            <>
              <label>
                Objective or item
                <input
                  list="objectives"
                  value={objective}
                  onChange={(e) => goal(e.target.value)}
                />
              </label>
              <label>
                Preview controls
                <select
                  value={previewMode}
                  onChange={(e) => preview(e.target.value)}
                >
                  <option value="mining">Mining only</option>
                  <option disabled={!data.selectors} value="skills">Multiple skills{data.selectors ? "" : " · update controller"}</option>
                </select>
              </label>
              {previewMode === "skills" && (
                <label>
                  Skill arbitration
                  <select
                    value={selector}
                    onChange={(e) => selectModel(e.target.value)}
                  >
                    <option value="">Planner ranking</option>
                    {data.selectors?.map((id) => (
                      <option key={id} value={id}>
                        Phase 7 · {short(id)}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {objective.startsWith("item:") && (
                <label>
                  Item objective
                  <select
                    value={operation}
                    onChange={(e) => transfer(e.target.value)}
                  >
                    <option value="">Have in inventory</option>
                    <option value="STORE">Store in a container</option>
                    <option value="RETRIEVE">Retrieve from a container</option>
                  </select>
                </label>
              )}
              <datalist id="objectives">
                {[
                  "survival_complete",
                  "return_waypoint",
                  ...Object.keys(knowledge.milestones),
                  ...Object.keys(knowledge.recipes).map((k) => "item:" + k),
                ].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </datalist>
              <label>
                Item quantity
                <input
                  type="number"
                  min={1}
                  max={4096}
                  value={amount}
                  onChange={(e) => quantity(+e.target.value)}
                />
              </label>
              <label>
                Goal predictor
                <select
                  value={goalModel}
                  onChange={(e) => network(e.target.value)}
                >
                  <option value="">Prerequisites only</option>
                  {models
                    .filter(
                      (j) =>
                        j.status === "completed" &&
                        j.modelVersion.startsWith("progression"),
                    )
                    .map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.parameters.network} · {short(j.id)}
                      </option>
                    ))}
                </select>
              </label>
            </>
          )}
          <label>
            {planning ? "Outcome predictor" : "Memory model"}
            <select value={model} onChange={(e) => choose(e.target.value)}>
              <option value="">
                {planning ? "Historical estimates" : "No checkpoint"}
              </option>
              {trained.map((j) => (
                <option key={j.id} value={j.id}>
                  {short(j.id)}
                </option>
              ))}
            </select>
          </label>
        </div>
        {planning && (
          <details>
            <summary>Scoring and retry settings</summary>
            <div className={styles.form}>
              {[
                "Progress",
                "Success",
                "Safety",
                "Speed",
                "Resource efficiency",
                "Information gain",
              ].map((w, i) => (
                <label key={w}>
                  {w}
                  <input
                    type="number"
                    min="0"
                    step=".05"
                    value={weights[i]}
                    onChange={(e) =>
                      tune(
                        weights.map((v, j) => (i === j ? +e.target.value : v)),
                      )
                    }
                  />
                </label>
              ))}
              <label>
                Retries
                <input
                  type="number"
                  min="1"
                  max="8"
                  value={retries}
                  onChange={(e) => limit(+e.target.value)}
                />
              </label>
            </div>
          </details>
        )}
        <div className={styles.row}>
          <button
            disabled={!online || busy || !agent}
            onClick={() =>
              submit("/watch", {
                ...config,
                username: agent.username,
                runId: agent.runId,
                link: link || undefined,
              })
            }
          >
            Observe live
          </button>
          <select
            aria-label="Memory session"
            value={m?.id || id}
            onChange={(e) => {
              select(e.target.value);
              show(undefined);
            }}
          >
            {m && !data.sessions.some((s) => s.id === m.id) && (
              <option value={m.id}>
                {m.username} · {short(m.id)}
              </option>
            )}
            {data.sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.username} · {short(s.id)} · {s.watch ? "Live" : "Saved"}
              </option>
            ))}
          </select>
          {m?.watch && (
            <button disabled={busy} onClick={() => action("unwatch")}>
              Stop observing
            </button>
          )}
          {planning && (
            <button
              disabled={!m || busy}
              onClick={() => action("plan", config)}
            >
              Generate / replan
            </button>
          )}
          <Link href="/?view=training&stage=phase0">Open agent preview</Link>
        </div>
        {!planning && m?.pilot && (
          <p role="status">
            This agent has an active mining pilot.{" "}
            <Link href="/?view=training&stage=phase8a">
              Manage in Goals &amp; Planning
            </Link>
          </p>
        )}
        {!m && (
          <p>
            Select a recorded session or observe a running Minecraft agent.
            Observation continues after you leave this page.
          </p>
        )}
        {(error || m?.error) && <p role="alert">{error || m?.error}</p>}
      </section>
      <div className={styles.columns}>
        {planning ? (
          <>
            {m && <Plans m={m} action={action} />}
            <Objectives
              select={(v) => {
                goal(v);
                quantity(1);
              }}
            />
            {m && <Recall m={m} />}
          </>
        ) : (
          <>
            {m && phase === 5 && <Atlas m={m} action={action} />}
            {m && <Recall m={m} />}
            {m && phase === 6 && <Atlas m={m} action={action} />}
            <Knowledge />
          </>
        )}
      </div>
      <section className={styles.panel}>
        <h3>{planning ? "Prediction and ranking" : "Memory training"}</h3>
        <p>
          {planning
            ? "Train outcome prediction and utility ranking with the shared model."
            : "Train spatial encoding, recurrent memory and retrieval with the shared model."}{" "}
          Both sections share datasets, checkpoints and job history.
        </p>
        <div className={styles.form}>
          <label>
            Dataset
            <select value={family} onChange={(e) => kind(e.target.value)}>
              {families.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Source
            <select value={mode} onChange={(e) => method(e.target.value)}>
              {["synthetic", "recorded", "hybrid"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            Rows
            <input
              type="number"
              min="40"
              max="20000"
              value={size}
              onChange={(e) => count(+e.target.value)}
            />
          </label>
          <label>
            Seed
            <input
              type="number"
              value={seed}
              onChange={(e) => seedFor(+e.target.value)}
            />
          </label>
        </div>
        {mode !== "synthetic" && (
          <>
            <p>
              Choose verified sessions or completed interaction runs from four
              or more world generations. Selected {worlds} of 4 required worlds.
              Each must contain usable outcomes. Check the dataset report for
              skill coverage, missing labels, successes and failures.
            </p>
            <div className={styles.form}>
              <select
                aria-label="Recorded sessions"
                multiple
                value={sessions}
                onChange={(e) =>
                  samples(Array.from(e.target.selectedOptions, (o) => o.value))
                }
              >
                {m && !data.sessions.some((s) => s.id === m.id) && (
                  <option value={m.id}>
                    {m.username} · {short(m.id)}
                  </option>
                )}
                {data.sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.username} · world {short(s.world)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Skill results"
                multiple
                value={runIds}
                onChange={(e) =>
                  imports(Array.from(e.target.selectedOptions, (o) => o.value))
                }
              >
                {runs
                  .filter(
                    (r) =>
                      r.status === "completed" &&
                      r.spec.component !== "evaluation" &&
                      !r.spec.simulation &&
                      ["skill", "interaction"].includes(r.spec.stage),
                  )
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {short(r.id)} · {r.world?.generationId}
                    </option>
                  ))}
              </select>
            </div>
          </>
        )}
        <button
          disabled={!online || busy || (mode !== "synthetic" && worlds < 4)}
          onClick={() =>
            submit("/datasets", {
              mode,
              family,
              size,
              seed,
              runs: runIds,
              sessions,
            })
          }
        >
          Prepare dataset
        </button>
        <div className={styles.form}>
          <label>
            Training set
            <select
              value={dataset}
              onChange={(e) => {
                showReadiness(undefined);
                datasetFor(e.target.value);
              }}
            >
              <option value="">Choose dataset</option>
              {datasets.map((j) => (
                <option key={j.id} value={j.id}>
                  {short(j.id)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Epochs
            <input
              type="number"
              min={1}
              value={epochs}
              onChange={(e) => duration(+e.target.value)}
            />
          </label>
          <label>
            Device
            <select value={device} onChange={(e) => hardware(e.target.value)}>
              <option>cpu</option>
              <option>cuda</option>
            </select>
          </label>
          <label>
            Models
            <select value={ensemble} onChange={(e) => members(+e.target.value)}>
              <option value="1">Single</option>
              <option value="3">Ensemble of three</option>
            </select>
          </label>
        </div>
        {readiness && (
          <details open>
            <summary>Recorded data coverage</summary>
            {Object.entries(readiness).map(([split, r]) => (
              <p key={split}>
                <strong>{split}</strong> · {r.worlds} worlds ·{" "}
                {Object.entries(r.outcomes)
                  .map(([key, n]) => n + " " + key.toLowerCase())
                  .join(" · ")}
                {r.worlds === 0
                  ? "Synthetic examples only"
                  : !r.bothClasses
                    ? " · Missing successes or failures"
                    : ""}
                {r.missingSkills.length > 0 && (
                  <>
                    <br />
                    Missing skills · {r.missingSkills.join(", ")}
                  </>
                )}
                {r.missingLabels.length > 0 && (
                  <>
                    <br />
                    Missing labels · {r.missingLabels.join(", ")}
                  </>
                )}
              </p>
            ))}
          </details>
        )}
        <button
          disabled={!dataset || busy || !online}
          onClick={() =>
            submit("/models", {
              datasetId: dataset,
              epochs,
              device,
              ensemble,
              seed,
            })
          }
        >
          Train network
        </button>
        <div className={styles.list}>
          {data.jobs.map((j) => (
            <div key={j.id} className={styles.row}>
              <strong>
                {j.kind} · {short(j.id)}
              </strong>{" "}
              {j.status}
              {j.status === "running" && (
                <button onClick={() => submit("/" + j.id + "/cancel", {})}>
                  Cancel
                </button>
              )}
              {j.status === "completed" && (
                <>
                  {(j.kind === "model"
                    ? ["evaluation.json", "config.json"]
                    : ["dataset.json"]
                  ).map((f) => (
                    <button
                      key={f}
                      onClick={() =>
                        read("/" + j.id + "/artifacts/" + f)
                          .then((v) => inspect(JSON.stringify(v, null, 2)))
                          .catch((e) => warn(String(e)))
                      }
                    >
                      {f}
                    </button>
                  ))}
                  {j.kind === "model" && (
                    <a
                      href={endpoint + "/" + j.id + "/artifacts/checkpoint.pt"}
                    >
                      Checkpoint
                    </a>
                  )}
                </>
              )}
              {j.status !== "completed" && (
                <span>{j.logs?.at(-1) ?? j.error}</span>
              )}
            </div>
          ))}
        </div>
        {report && <pre>{report}</pre>}
      </section>
    </div>
  );
}
