"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  BarChart3,
  Download,
  FlaskConical,
  Map as MapIcon,
  History,
  Pause,
  Play,
  RefreshCw,
  Square,
} from "lucide-react";
import { AgentMinimap } from "./agent-minimap";
import { generalistIds } from "../../../packages/core/src/phase3";
import type { AgentState, Run } from "@mlcraft/core";
import {
  simulationActive,
  type SimulationCatalog,
  type Simulation,
  type SimulationDetails,
  type SimulationTrial,
} from "../../../packages/core/src/simulation";
import s from "./curriculum.module.css";
import ui from "./simulate.module.css";

const api = "/api/control/simulations";
async function read<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(api + path, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const result = await response.json();
  if (!response.ok)
    throw Error(result.error ?? result.message ?? "Simulation request failed");
  return result;
}
const pct = (n: number, total: number) =>
  total ? ((100 * n) / total).toFixed(1) + "%" : "—";
const seconds = (ms?: number | null) =>
  ms == null ? "—" : (ms / 1000).toFixed(2) + " s";
const pretty = (n: number) => n.toLocaleString("en-US");
type Page = { items: SimulationTrial[]; more: boolean };

function Results({
  id,
  online,
  refresh,
  runs,
  action,
  busy,
}: {
  id: string;
  online: boolean;
  refresh: number;
  runs: Run[];
  action: (path: string) => void;
  busy: boolean;
}) {
  const [report, setReport] = useState<SimulationDetails>();
  const [page, setPage] = useState<Page>();
  const [offset, move] = useState(0),
    [agent, filter] = useState(""),
    [failed, failures] = useState(false);
  const [error, warn] = useState("");
  useEffect(() => {
    if (!online) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    setPage(undefined);
    async function poll() {
      try {
        const [detail, rows] = await Promise.all([
          read<SimulationDetails>("/" + id),
          read<Page>(
            "/" +
              id +
              "/trials?offset=" +
              offset +
              "&limit=50" +
              (failed ? "&failed=1" : "") +
              (agent ? "&agent=" + encodeURIComponent(agent) : ""),
          ),
        ]);
        if (!live) return;
        setReport(detail);
        setPage(rows);
        warn("");
        if (simulationActive(detail.batch.status))
          timer = setTimeout(poll, 4000);
      } catch (e) {
        if (live) warn(String(e));
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [online, id, offset, agent, failed, refresh]);
  if (!report)
    return (
      <p>
        {error || (online ? "Loading simulation…" : "Connect to view results.")}
      </p>
    );
  const b = report.batch,
    total = b.repeats * b.agents.length,
    done = report.summary.reduce((n, row) => n + row.count, 0);
  const child = runs.find((r) => r.id === b.child);
  const names = new Map(b.agents.map((a) => [a.id, a.name]));
  const ranked = [...report.summary].sort(
    (a, b) =>
      b.wins / b.count - a.wins / a.count ||
      b.end / b.count - a.end / a.count ||
      a.meanMs - b.meanMs,
  );
  return (
    <>
      <section className={s.banner}>
        <div className={s.line}>
          <h3>{b.name}</h3>
          <span className={s.pill}>{b.status}</span>
          {b.status === "running" && (
            <button
              disabled={busy || !online}
              onClick={() => action("/" + id + "/pause")}
            >
              <Pause size={14} />
              Pause
            </button>
          )}
          {b.status === "paused" && (
            <button
              disabled={busy || !online}
              onClick={() => action("/" + id + "/resume")}
            >
              <Play size={14} />
              Resume
            </button>
          )}
          {simulationActive(b.status) && (
            <button
              disabled={busy || !online}
              onClick={() => action("/" + id + "/cancel")}
            >
              <Square size={14} />
              Cancel
            </button>
          )}
          {["failed", "interrupted"].includes(b.status) && (
            <button
              disabled={busy || !online}
              onClick={() => action("/" + id + "/retry")}
            >
              Retry unfinished runs
            </button>
          )}
          <a href={api + "/" + id + "/export"} download>
            <Download size={15} />
            Export CSV
          </a>
        </div>
        <p>Minecraft survival · {pretty(b.repeats)} runs per agent</p>
        {b.agents[0]?.random && (
          <p>
            {b.agents[0].random.version
              ? "Full agent"
              : "Legacy random network"}{" "}
            · Initialization seed {b.agents[0].random.seed}
          </p>
        )}
        {b.status === "running" && !b.child && (
          <p>Preparing a fresh survival world…</p>
        )}
        <div className={s.stats}>
          <div>
            <small>Recorded runs</small>
            <strong>
              {pretty(done)} / {pretty(total)}
            </strong>
          </div>
          <div>
            <small>Agents</small>
            <strong>{b.agents.length}</strong>
          </div>
          <div>
            <small>Success</small>
            <strong>
              {pct(
                ranked.reduce((a, v) => a + v.wins, 0),
                done,
              )}
            </strong>
          </div>
          <div>
            <small>Reached the End</small>
            <strong>
              {pct(
                ranked.reduce((a, v) => a + v.end, 0),
                done,
              )}
            </strong>
          </div>
        </div>
        <div className={s.bar}>
          <i style={{ width: (100 * done) / total + "%" }} />
        </div>
        {child && (
          <div className={s.line}>
            <span>
              {names.get(child.spec.simulation?.source ?? "")} · {child.status}{" "}
              · {pct(child.progress, 1)} of decision limit
            </span>
            <Link href={"/?view=agents&run=" + child.id}>
              Agent feed <ArrowUpRight size={14} />
            </Link>
          </div>
        )}
        {b.reason && <p className={s.problem}>{b.reason}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
      <section className={s.card}>
        <div className={s.line}>
          <h3>Agent comparison</h3>
          <Link href={"/?view=data-science&simulation=" + b.id}>
            Data Science <ArrowUpRight size={14} />
          </Link>
        </div>
        {!ranked.length ? (
          <p>Results appear after each completed run.</p>
        ) : (
          <div className={ui.table}>
            <table>
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>Runs</th>
                  <th>Success</th>
                  <th>Nether</th>
                  <th>End</th>
                  <th>Dragon</th>
                  <th>Avg. time</th>
                  <th>Best win</th>
                  <th>Deaths</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((a) => (
                  <tr key={a.agent}>
                    <td>
                      <button
                        title={a.agent}
                        onClick={() => {
                          filter(a.agent);
                          move(0);
                        }}
                      >
                        {names.get(a.agent)}
                      </button>
                    </td>
                    <td>{pretty(a.count)}</td>
                    <td>
                      {pct(a.wins, a.count)}
                      <div className={s.bar}>
                        <i style={{ width: pct(a.wins, a.count) }} />
                      </div>
                    </td>
                    <td>{pct(a.nether, a.count)}</td>
                    <td>{pct(a.end, a.count)}</td>
                    <td>{pct(a.dragons, a.count)}</td>
                    <td>{seconds(a.meanMs)}</td>
                    <td>{seconds(a.bestMs)}</td>
                    <td>{a.deaths}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {report.failures.length > 0 && (
          <div className={s.line}>
            <strong>Unfinished runs by milestone</strong>
            {report.failures
              .filter((f) => !agent || f.agent === agent)
              .map((f) => (
                <span key={f.agent + f.failure} className={s.pill}>
                  {names.get(f.agent)} · {f.failure} × {f.count}
                </span>
              ))}
          </div>
        )}
      </section>
      <section className={s.card}>
        <div className={s.line}>
          <h3>Run history</h3>
          <select
            aria-label="Filter by agent"
            value={agent}
            onChange={(e) => {
              filter(e.target.value);
              move(0);
            }}
          >
            <option value="">All agents</option>
            {b.agents.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.id.slice(0, 8)}
              </option>
            ))}
          </select>
          <label className={ui.check}>
            <input
              type="checkbox"
              checked={failed}
              onChange={(e) => {
                failures(e.target.checked);
                move(0);
              }}
            />
            Failures only
          </label>
        </div>
        {page?.items.length ? (
          <div className={ui.table}>
            <table>
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Agent</th>
                  <th>World seed</th>
                  <th>Outcome</th>
                  <th>Milestones</th>
                  <th>Time</th>
                  <th>Decisions</th>
                  <th>Deaths</th>
                  <th>Nether</th>
                  <th>End</th>
                  <th>Dragon</th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((v) => (
                  <tr key={v.agent + "-" + v.trial}>
                    <td>
                      <Link href={"/?view=server&run=" + v.child}>
                        #{v.trial} ↗
                      </Link>
                    </td>
                    <td>{names.get(v.agent)}</td>
                    <td>{v.seed}</td>
                    <td>{v.success ? "Credits" : (v.failure ?? "Failed")}</td>
                    <td>
                      {v.milestones && Object.keys(v.milestones).length ? (
                        <details>
                          <summary>
                            {Object.keys(v.milestones).length} reached
                          </summary>
                          {Object.entries(v.milestones).map(([name, ms]) => (
                            <div key={name}>
                              {name.replaceAll("-", " ")} · {seconds(ms)}
                            </div>
                          ))}
                        </details>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{seconds(v.ms)}</td>
                    <td>{v.steps}</td>
                    <td>{v.deaths}</td>
                    <td>{seconds(v.netherMs)}</td>
                    <td>{seconds(v.endMs)}</td>
                    <td>{seconds(v.dragonMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>{page ? "No matching runs." : "Loading runs…"}</p>
        )}
        <div className={s.line}>
          <button disabled={!offset} onClick={() => move(offset - 50)}>
            Newer
          </button>
          <small>Page {1 + offset / 50}</small>
          <button disabled={!page?.more} onClick={() => move(offset + 50)}>
            Older
          </button>
        </div>
      </section>
    </>
  );
}

export default function Simulate({
  agents,
  online,
  runs,
}: {
  online: boolean;
  runs: Run[];
  agents: AgentState[];
}) {
  const [tab, show] = useState<
    "New simulation" | "Minimap" | "Results" | "History"
  >("New simulation");
  const [catalog, load] = useState<SimulationCatalog>(),
    [history, list] = useState<Simulation[]>([]);
  const [mode, select] = useState<"trained" | "random">("trained");
  const [ids, pick] = useState<string[]>([]);
  const [repeats, repeat] = useState(1);
  const [error, warn] = useState(""),
    [busy, wait] = useState(false),
    [refresh, reload] = useState(0),
    [id, inspect] = useState("");
  const current = history.find((b) => simulationActive(b.status)),
    activeId = id || current?.id || history[0]?.id;
  const selectedBatch = history.find((b) => b.id === activeId);
  const liveRun =
    current &&
    runs.find(
      (r) =>
        r.id === current.child &&
        r.spec.simulation?.batch === current.id &&
        simulationActive(r.status),
    );
  const players = liveRun ? agents.filter((a) => a.runId === liveRun.id) : [];
  const entries = catalog?.agents ?? [];
  const selected = entries.filter((a) => ids.includes(a.id));
  const amount = mode === "random" ? 1 : selected.length;
  useEffect(() => {
    if (!online) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    read<SimulationCatalog>("/catalog")
      .then((v) => {
        if (live) load(v);
      })
      .catch((e) => live && warn(String(e)));
    async function poll() {
      try {
        const rows = await read<Simulation[]>("");
        if (live) list(rows);
      } catch (e) {
        if (live) warn(String(e));
      } finally {
        if (live) timer = setTimeout(poll, 5000);
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [online, refresh]);
  async function act(path: string, body: object = {}) {
    warn("");
    wait(true);
    try {
      const b = await read<Simulation>(path, body);
      if (path === "") {
        inspect(b.id);
        list((rows) => [b, ...rows.filter((row) => row.id !== b.id)]);
        show("Minimap");
      }
      reload((v) => v + 1);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function open(key: string) {
    inspect(key);
    show("Results");
  }
  return (
    <div className={s.workspace}>
      <Link href="/?view=training">← Training overview</Link>
      <div className={s.line}>
        <span>
          <FlaskConical size={23} />
          <h1>Simulate</h1>
        </span>
        <button
          disabled={busy || !online}
          onClick={() => {
            warn("");
            reload((v) => v + 1);
          }}
        >
          <RefreshCw size={15} />
          Refresh
        </button>
      </div>
      <div className={s.tabs + " " + ui.tabs}>
        {(["New simulation", "Minimap", "Results", "History"] as const).map(
          (t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
              {t === "Minimap" ? (
                <MapIcon size={15} />
              ) : t === "Results" ? (
                <BarChart3 size={15} />
              ) : t === "History" ? (
                <History size={15} />
              ) : (
                <FlaskConical size={15} />
              )}
              {t}
            </button>
          ),
        )}
      </div>
      {error && (
        <p className={s.problem} role="alert">
          {error}
        </p>
      )}
      {current &&
        tab !== "Minimap" &&
        (tab !== "Results" || current.id !== activeId) && (
          <div className={s.line}>
            <span>
              {current.name} · {current.status}
            </span>
            <button onClick={() => open(current.id)}>
              View active simulation
            </button>
          </div>
        )}
      {tab === "New simulation" ? (
        <form
          className={ui.layout}
          onSubmit={(e) => {
            e.preventDefault();
            if (
              online &&
              catalog?.dedicatedServer &&
              !busy &&
              !current &&
              amount
            )
              void act("", {
                selection: mode,
                ids: mode === "random" ? [] : selected.map((a) => a.id),
                repeats,
              });
          }}
        >
          <section className={s.card}>
            <div className={s.line}>
              <h3>Agents</h3>
              {mode === "trained" && (
                <span className={s.pill}>{selected.length} selected</span>
              )}
            </div>
            <div className={s.tabs}>
              <button
                type="button"
                aria-pressed={mode === "trained"}
                onClick={() => select("trained")}
              >
                Trained agents
              </button>
              <button
                type="button"
                aria-pressed={mode === "random"}
                onClick={() => select("random")}
              >
                Random agent
              </button>
            </div>
            {mode === "random" ? (
              <p>
                Start with randomly initialized perception, goals, memory,
                planning, arbitration and all {generalistIds.length} generalist
                networks. The same agent plays every run in this batch.
              </p>
            ) : entries.length ? (
              <>
                <div className={s.line}>
                  <button
                    type="button"
                    onClick={() => pick(entries.map((a) => a.id))}
                  >
                    Select all
                  </button>
                  <button
                    type="button"
                    disabled={!selected.length}
                    onClick={() => pick([])}
                  >
                    Clear
                  </button>
                </div>
                <div className={ui.agents}>
                  {entries.map((a) => (
                    <label key={a.id} className={ui.check}>
                      <input
                        type="checkbox"
                        checked={ids.includes(a.id)}
                        onChange={(e) =>
                          pick(
                            e.target.checked
                              ? [...ids, a.id]
                              : ids.filter((i) => i !== a.id),
                          )
                        }
                      />
                      <strong>{a.name}</strong>
                      <small>{a.detail}</small>
                    </label>
                  ))}
                </div>
              </>
            ) : (
              <p>
                {!online
                  ? "Connect to load agents."
                  : !catalog
                    ? "Loading agents…"
                    : "No saved agents yet. Choose Random agent to start."}
              </p>
            )}
          </section>
          <section className={s.banner}>
            <div className={s.line}>
              <h3>Complete Minecraft</h3>
              <span className={s.pill}>Survival · Normal</span>
            </div>
            <p>
              Start empty-handed in a fresh world. Reach the End, defeat the
              dragon and enter the exit portal.
            </p>
            <label className={ui.field}>
              Runs per agent
              <input
                type="number"
                min={1}
                step={1}
                required
                value={repeats || ""}
                onChange={(e) => repeat(+e.target.value)}
              />
            </label>
            <div className={s.line}>
              <strong>{pretty(amount * repeats)} total runs</strong>
              <small>Up to 100,000 decisions each</small>
            </div>
            {catalog && !catalog.dedicatedServer ? (
              <p role="alert" className={s.problem}>
                The control service still uses the training server. Restart it
                after training finishes to enable the dedicated simulation
                server.
              </p>
            ) : (
              <p>
                Each run saves a fresh world on a dedicated Minecraft server.
                Training can continue alongside it.
              </p>
            )}
            <button
              className="primary"
              type="submit"
              disabled={
                !online ||
                !catalog?.dedicatedServer ||
                busy ||
                !!current ||
                !amount ||
                !repeats
              }
            >
              <Play size={15} />
              {busy ? "Starting…" : "Run simulation"}
            </button>
          </section>
        </form>
      ) : tab === "Minimap" ? (
        !online ? (
          <p>Connect to the control service to view live terrain.</p>
        ) : !current ? (
          <section className={s.card}>
            <h3>
              {selectedBatch
                ? selectedBatch.name + " · " + selectedBatch.status
                : "Live minimap"}
            </h3>
            {selectedBatch?.reason ? (
              <p role="alert" className={s.problem}>
                {selectedBatch.reason}
              </p>
            ) : (
              <p>Start a simulation to follow the agent across its world.</p>
            )}
            <div className={s.line}>
              <button onClick={() => show("New simulation")}>
                New simulation
              </button>
              {activeId && (
                <button onClick={() => open(activeId)}>View results</button>
              )}
            </div>
          </section>
        ) : !liveRun ? (
          <section className={s.card}>
            <h3>
              {current.status === "paused"
                ? "Simulation paused"
                : "Preparing the survival world…"}
            </h3>
            <p>The map opens when the agent joins Minecraft.</p>
            <button onClick={() => open(current.id)}>
              View active simulation
            </button>
          </section>
        ) : (
          <div className={ui.stack}>
            <div className={s.line}>
              <strong>
                Run {pretty((liveRun.spec.simulation?.offset ?? 0) + 1)} of{" "}
                {pretty(current.repeats)} · World seed{" "}
                {liveRun.world?.settings.seed ?? liveRun.spec.seed}
              </strong>
              {players[0] && (
                <span>
                  Health {players[0].health?.toFixed(1) ?? "—"} · Food{" "}
                  {players[0].food ?? "—"}
                </span>
              )}
              <button onClick={() => open(current.id)}>
                {current.status === "paused" ? "Paused · " : ""}Run controls
              </button>
            </div>
            <AgentMinimap key={liveRun.id} runs={[liveRun]} agents={players} />
          </div>
        )
      ) : tab === "History" ? (
        <section className={s.card}>
          <h3>Saved simulations</h3>
          {!history.length && <p>No simulations recorded.</p>}
          {history.map((b) => (
            <div className={s.row} key={b.id}>
              <div>
                <strong>{b.name}</strong>
                <p>{new Date(b.created).toLocaleString()}</p>
              </div>
              <span>
                {b.agents.length} × {pretty(b.repeats)} · {b.status}
              </span>
              <button onClick={() => open(b.id)}>View results</button>
            </div>
          ))}
        </section>
      ) : activeId ? (
        <Results
          key={activeId}
          id={activeId}
          online={online}
          refresh={refresh}
          runs={runs}
          action={act}
          busy={busy}
        />
      ) : (
        <p>Start a simulation or choose one from History.</p>
      )}
    </div>
  );
}
