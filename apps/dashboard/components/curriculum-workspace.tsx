"use client";
import { useState, useEffect } from "react";
import Link from "next/link";
import {
  ArrowUpRight,
  Check,
  LockKeyhole,
  Play,
  Settings2,
  Activity,
  Layers3,
  Flag,
} from "lucide-react";
import type { AgentState, Run } from "@mlcraft/core";
import {
  curriculum,
  lessons,
  operations,
  modes,
  difficulties,
  gates,
  qualification,
  type Phase9Id,
  type AgentComposition,
  type CurriculumRun,
  type DecisionTrace,
  type Episode,
} from "../../../packages/core/src/curriculum";
import {
  networkPhase,
  phase3Networks,
  type NetworkId,
} from "../../../packages/core/src/phase3";
import { MinecraftIcon } from "./minecraft-icon";
import { trainingStages } from "../lib/training-stages";
import s from "./curriculum.module.css";

const tabs = [
  "Overview",
  "Configuration",
  "Live",
  "Results",
  "Diagnostics",
  "History",
] as const;
const base = "/api/control/curriculum";
const href = (id: string) => "/?view=training&stage=" + id;
const short = (id?: string) => id?.slice(0, 8) ?? "—";
const pct = (v?: number) => (v === undefined ? "—" : v.toFixed(1) + "%");
const networks = [...new Set(Object.values(operations).map((row) => row[0]))];
type Inventory = {
  choices: { id: string; step: number; network: NetworkId; status: string }[];
  world: { ready: boolean; reason: string };
};
type Trace = DecisionTrace & {
  episode: number;
  child: string;
  agent: string;
  lesson: string;
  seed: number;
  heldOut: boolean;
};
async function read<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(base + path, {
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await res.json();
  if (!res.ok) throw Error(data.error ?? "Request failed");
  return data;
}
function download(name: string, value: unknown) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(value, null, 2)], { type: "application/json" }),
  );
  a.download = name + ".json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
export function CurriculumWorkspace({
  stage,
  online,
  runs,
  agents,
}: {
  stage: Phase9Id | "phase9";
  online: boolean;
  runs: Run[];
  agents: AgentState[];
}) {
  const group = curriculum.find((c) => c.id === stage);
  const [tab, show] = useState<(typeof tabs)[number]>("Overview"),
    [key, pick] = useState((group ?? curriculum[0]).lessons[0].id);
  const [jobs, setJobs] = useState<CurriculumRun[]>([]),
    [inventory, components] = useState<Inventory>(),
    [configs, load] = useState<AgentComposition[]>([]);
  const [id, select] = useState(""),
    [composition, choose] = useState(""),
    [compare, against] = useState("");
  const [name, label] = useState("Integrated agent"),
    [sources, setSources] = useState<Record<string, string>>({});
  const [mode, method] = useState<(typeof modes)[number]>("Practice"),
    [options, update] = useState({
      difficulty: 2,
      trials: 3,
      seed: 42,
      ticks: 300,
      agents: 1,
      threshold: 85,
      survival: 90,
      regression: 5,
    });
  const [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [version, refresh] = useState(0),
    [offset, page] = useState(0);
  const [decisions, trace] = useState<Trace[]>([]),
    [episodes, results] = useState<Episode[]>([]),
    [more, next] = useState(false);
  const config = configs.find((c) => c.id === composition) ?? configs[0];
  const current =
    jobs.find((r) => r.id === id) ??
    jobs.find(
      (r) => !group || r.queue.some((k) => k.startsWith(group.code + ".")),
    );
  const lesson = lessons.find((l) => l.id === key)!;
  const report = qualification(jobs, config?.id ?? "");
  const passed = new Set(report.passed);
  const recommended = lessons.find((l) => !passed.has(l.id));
  const active = jobs.find((r) => ["running", "paused"].includes(r.status));
  const missing = lesson.networks.filter((n) => !config?.sources[n]);
  const child = runs.find((r) => r.id === current?.child);
  const world = inventory?.world;
  const history = current?.results ?? [];
  const scoped = group ? group.lessons : lessons;
  const latest = history.at(-1);
  const planReasons = (l: typeof lesson) =>
    l.blocked ??
    (l.networks.some((n) => !config?.sources[n])
      ? "Missing checkpoint"
      : undefined);
  const blocked = scoped.filter(planReasons).length;
  const stats = [
    [
      "Qualified lessons",
      scoped.filter((l) => passed.has(l.id)).length + " / " + scoped.length,
    ],
    [
      "Stages passed",
      curriculum.filter((g) => g.lessons.every((l) => passed.has(l.id)))
        .length + " / 14",
    ],
    ["Blocked lessons", blocked],
    ["Latest success", pct(latest?.success)],
    ["Regressions", report.results.filter((r) => r.regression).length],
  ];
  useEffect(() => {
    if (!online) return;
    let live = true;
    Promise.all([
      read<Inventory>("/components"),
      read<AgentComposition[]>("/compositions"),
    ])
      .then(([i, c]) => {
        if (live) {
          components(i);
          load(c);
        }
      })
      .catch((e) => live && warn(String(e)));
    return () => {
      live = false;
    };
  }, [online, version]);
  useEffect(() => {
    if (!online) return;
    let live = true,
      t: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const list = await read<CurriculumRun[]>("/runs");
        if (live) setJobs(list);
        if (current && ["Live", "Results", "Diagnostics"].includes(tab)) {
          const prefix = "/runs/" + current.id + "/";
          const items = await read<{
            items: (Trace | Episode)[];
            more: boolean;
          }>(
            prefix +
              (tab === "Results" ? "episodes" : "decisions") +
              "?limit=50&offset=" +
              offset,
          );
          if (live) {
            next(items.more);
            if (tab === "Results") results(items.items as Episode[]);
            else trace(items.items as Trace[]);
          }
        }
      } catch (e) {
        if (live) warn(String(e));
      } finally {
        if (live) t = setTimeout(poll, 3000);
      }
    }
    void poll();
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [online, current?.id, tab, offset, version]);
  useEffect(() => {
    page(0);
    trace([]);
    results([]);
    next(false);
  }, [current?.id, tab]);
  async function act(path: string, body: object = {}) {
    wait(true);
    warn("");
    try {
      const item = await read<{ id: string }>(path, body);
      if (path === "/compositions") {
        choose(item.id);
        setSources({});
        label("Integrated agent");
      }
      if (path === "/runs" || path === "/compare") {
        select(item.id);
        show("Live");
      }
      refresh((v) => v + 1);
    } catch (e) {
      warn((e as Error).message);
    } finally {
      wait(false);
    }
  }
  function setup(m: typeof mode, l = lesson) {
    pick(l.id);
    method(m);
    update((v) => ({
      ...v,
      ...(m === "Practice" || m === "Diagnostic"
        ? { difficulty: 2, trials: 3 }
        : { difficulty: 4, ...gates }),
    }));
    show("Configuration");
  }
  const status = active?.status ?? (online ? "Idle" : "Offline");
  const pager = (
    <div className={s.line}>
      <button disabled={!offset} onClick={() => page(offset - 50)}>
        Newer
      </button>
      <small>Page {offset / 50 + 1}</small>
      <button disabled={!more} onClick={() => page(offset + 50)}>
        Older
      </button>
    </div>
  );
  const inputs = {
    seed: ["Scenario seed", 0, 2147483647],
    trials: ["Trials per agent", 1, 200],
    ticks: ["Ticks per skill", 20, 2000],
    agents: ["Agents", 1, 8],
    threshold: ["Pass rate %", 1, 100],
    survival: ["Survival %", 1, 100],
    regression: ["Max drop (pp)", 0, 100],
  } as const;
  return (
    <div className={s.workspace}>
      <div className={s.banner}>
        <div className={s.line}>
          <Link href={href("phase9")}>
            <Layers3 size={16} />
            Curriculum
          </Link>
          <span> / </span>
          <select
            aria-label="Curriculum stage"
            value={stage}
            onChange={(e) => location.assign(href(e.target.value))}
          >
            <option value="phase9">All stages</option>
            {curriculum.map((g) => (
              <option key={g.id} value={g.id}>
                {g.code} · {g.name}
              </option>
            ))}
          </select>
          <span className={s.pill}>{status}</span>
        </div>
        <div className={s.stats}>
          {stats.map(([k, v]) => (
            <div key={k}>
              <small>{k}</small>
              <strong>{v}</strong>
            </div>
          ))}
        </div>
        <div className={s.bar}>
          <i style={{ width: (100 * passed.size) / lessons.length + "%" }} />
        </div>
        <div className={s.line}>
          <span>
            <Flag size={14} />{" "}
            {report.qualified
              ? "Qualified"
              : recommended
                ? "Next · " + recommended.id + " " + recommended.name
                : "No remaining lessons"}
          </span>
          <button onClick={() => show("Configuration")}>
            <Settings2 size={14} />
            Configure agent
          </button>
          <button onClick={() => setup("Evaluation")}>Evaluate</button>
          <button
            className={s.primary}
            onClick={() => setup("Full Curriculum", lessons[0])}
          >
            <Play size={14} />
            Full curriculum
          </button>
        </div>
      </div>
      <nav className={s.tabs}>
        {tabs.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
            {t}
          </button>
        ))}
      </nav>
      {error && (
        <div role="alert" className={s.problem}>
          {error} <button onClick={() => warn("")}>Dismiss</button>
        </div>
      )}
      {active && (
        <div className={s.line}>
          <Activity size={15} />
          {active.mode} ·{" "}
          {active.queue[Math.floor(active.cursor / active.compositions.length)]}{" "}
          · {active.status}
          <button
            onClick={() => {
              select(active.id);
              show("Live");
            }}
          >
            Monitor
          </button>
          {[active.status === "paused" ? "resume" : "pause", "cancel"].map(
            (a) => (
              <button
                key={a}
                disabled={busy || !online}
                onClick={() => act("/runs/" + active.id + "/" + a)}
              >
                {a}
              </button>
            ),
          )}
        </div>
      )}
      {tab === "Overview" && (
        <>
          <div className={s.line}>
            <h3>{group ? "Lessons" : "Stage progression"}</h3>
            <span>{config?.name ?? "No saved composition"}</span>
          </div>
          {!group ? (
            <div className={s.grid}>
              {curriculum.map((g) => {
                const done = g.lessons.filter((l) => passed.has(l.id)).length;
                return (
                  <Link className={s.card} key={g.id} href={href(g.id)}>
                    <div className={s.line}>
                      <MinecraftIcon
                        size={23}
                        name={trainingStages.find((t) => t.id === g.id)!.icon}
                      />
                      <small>{g.code}</small>
                      <strong>{g.name}</strong>
                      <ArrowUpRight size={15} />
                    </div>
                    {g.lessons.map((l) => (
                      <div key={l.id} className={s.lesson}>
                        <small>{l.id}</small>
                        {l.name}
                        {passed.has(l.id) ? (
                          <Check size={14} />
                        ) : planReasons(l) ? (
                          <LockKeyhole size={13} aria-label={planReasons(l)} />
                        ) : (
                          <span>○</span>
                        )}
                      </div>
                    ))}
                    <div className={s.segments}>
                      {g.lessons.map((l) => (
                        <i key={l.id} data-pass={passed.has(l.id)} />
                      ))}
                    </div>
                    <small>
                      {done}/4 qualified ·{" "}
                      {g.lessons.filter((l) => !planReasons(l)).length} ready
                    </small>
                  </Link>
                );
              })}
            </div>
          ) : (
            <div className={s.grid}>
              {group.lessons.map((l) => (
                <section className={s.card} key={l.id}>
                  <div className={s.line}>
                    <small>{l.id}</small>
                    <h3>{l.name}</h3>
                    <span className={s.pill}>
                      {passed.has(l.id)
                        ? "Qualified"
                        : planReasons(l)
                          ? "Blocked"
                          : "Ready"}
                    </span>
                  </div>
                  <p>{l.objective}</p>
                  <small>
                    {l.dimension} ·{" "}
                    {l.networks.join(" → ") || "Pending controller"}
                  </small>
                  <ol>
                    {l.steps.map((op, i) => (
                      <li key={i}>{operations[op][2]}</li>
                    ))}
                  </ol>
                  {planReasons(l) && (
                    <p className={s.problem}>{planReasons(l)}</p>
                  )}
                  <div className={s.line}>
                    <button onClick={() => setup("Practice", l)}>
                      Practice
                    </button>
                    <button onClick={() => setup("Evaluation", l)}>
                      Evaluate
                    </button>
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {tab === "Configuration" && (
        <>
          <section className={s.card}>
            <div className={s.line}>
              <h3>Scenario setup</h3>
              <span className={s.pill}>
                {world?.ready ? "World ready" : "World offline"}
              </span>
            </div>
            <div className={s.form}>
              <label>
                Mode
                <select
                  value={mode}
                  onChange={(e) => setup(e.target.value as typeof mode)}
                >
                  {modes.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </label>
              <label>
                Lesson
                <select
                  value={key}
                  disabled={["Full Curriculum", "Regression"].includes(mode)}
                  onChange={(e) => pick(e.target.value)}
                >
                  {lessons.map((l) => (
                    <option value={l.id} key={l.id}>
                      {l.id} · {l.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Agent
                <select
                  value={config?.id ?? ""}
                  onChange={(e) => choose(e.target.value)}
                >
                  {!configs.length && <option>Save an agent below</option>}
                  {configs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {short(c.id)}
                    </option>
                  ))}
                </select>
              </label>
              {mode === "Comparison" && (
                <label>
                  Compare against
                  <select
                    value={compare}
                    onChange={(e) => against(e.target.value)}
                  >
                    <option value="">Choose another agent</option>
                    {configs
                      .filter((c) => c.id !== config?.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} · {short(c.id)}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              <label>
                Difficulty
                <select
                  value={options.difficulty}
                  onChange={(e) =>
                    update({ ...options, difficulty: +e.target.value })
                  }
                >
                  {difficulties.map((d, i) => (
                    <option key={d} value={i + 1}>
                      D{i + 1} · {d}
                    </option>
                  ))}
                </select>
              </label>
              {(Object.keys(inputs) as (keyof typeof inputs)[]).map((k) => (
                <label key={k}>
                  {inputs[k][0]}
                  <input
                    type="number"
                    value={options[k]}
                    min={inputs[k][1]}
                    max={inputs[k][2]}
                    onChange={(e) =>
                      update({ ...options, [k]: +e.target.value })
                    }
                  />
                </label>
              ))}
            </div>
            <p>
              {mode === "Full Curriculum"
                ? "Starts at 9A.1 and pauses at missing capabilities."
                : mode === "Regression"
                  ? "Repeats previously qualified lessons."
                  : lesson.objective}{" "}
              Only D4 evaluations with 40 or more trials can qualify.
            </p>
            {mode !== "Regression" && planReasons(lesson) && (
              <p className={s.problem}>
                {lesson.blocked ?? "Missing champions · " + missing.join(", ")}
              </p>
            )}
            {!world?.ready && (
              <p>
                Preparing the isolated flat world switches the managed server to
                the curriculum world and restarts it.
              </p>
            )}
            <div className={s.line}>
              {!world?.ready && (
                <button
                  disabled={!online || busy}
                  onClick={() => act("/world")}
                >
                  Prepare curriculum world
                </button>
              )}
              <button
                className={s.primary}
                disabled={
                  !online ||
                  busy ||
                  !!active ||
                  !config ||
                  !world?.ready ||
                  (mode !== "Regression" && !!planReasons(lesson))
                }
                onClick={() =>
                  act(mode === "Comparison" ? "/compare" : "/runs", {
                    ...options,
                    mode,
                    lesson: key,
                    composition: config?.id,
                    compare: compare || undefined,
                  })
                }
              >
                Start {mode}
              </button>
            </div>
          </section>
          <section className={s.card}>
            <h3>Agent composition</h3>
            <p>
              Frozen specialist champions · Mineflayer observations · Rule-based
              sequencing
            </p>
            <div className={s.line}>
              <input
                aria-label="Composition name"
                maxLength={64}
                value={name}
                onChange={(e) => label(e.target.value)}
              />
              <button
                disabled={!config}
                onClick={() => config && setSources(config.sources)}
              >
                Copy selected agent
              </button>
              <button
                onClick={() =>
                  setSources(
                    Object.fromEntries(
                      networks.flatMap((n) => {
                        const c = inventory?.choices.find(
                          (c) => c.network === n && c.status === "completed",
                        );
                        return c ? [[n, c.id]] : [];
                      }),
                    ),
                  )
                }
              >
                Latest completed
              </button>
            </div>
            {networks.map((n) => (
              <div className={s.row} key={n}>
                <Link href={href(networkPhase(n))}>
                  {n} · {phase3Networks[n][0]} ↗
                </Link>
                <select
                  aria-label={n}
                  value={sources[n] ?? ""}
                  onChange={(e) =>
                    setSources(
                      Object.fromEntries(
                        Object.entries({
                          ...sources,
                          [n]: e.target.value,
                        }).filter(([, v]) => v),
                      ),
                    )
                  }
                >
                  <option value="">Unassigned</option>
                  {inventory?.choices
                    .filter((c) => c.network === n)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {short(c.id)} · Step {c.step + 1} · {c.status}
                      </option>
                    ))}
                </select>
                <small>
                  {lesson.networks.includes(n) ? "Required" : "Optional"}
                </small>
              </div>
            ))}
            <button
              className={s.primary}
              disabled={
                !online || busy || !name.trim() || !Object.keys(sources).length
              }
              onClick={() => act("/compositions", { name, sources })}
            >
              Validate and save agent
            </button>
          </section>
        </>
      )}
      {tab === "History" && (
        <section className={s.card}>
          <h3>Curriculum runs</h3>
          {!jobs.length && <p>No recorded runs.</p>}
          {jobs.map((r) => (
            <div key={r.id} className={s.row}>
              <div>
                <strong>
                  {r.mode} · {r.queue[0]} · {r.status}
                </strong>
                <p>
                  {new Date(r.created).toLocaleString()} ·{" "}
                  {r.compositions.map((c) => c.name).join(" / ")}
                </p>
              </div>
              <button
                onClick={() => {
                  select(r.id);
                  show("Results");
                }}
              >
                Results
              </button>
              <button
                onClick={() => {
                  select(r.id);
                  show("Diagnostics");
                }}
              >
                Inspect
              </button>
            </div>
          ))}
        </section>
      )}
      {["Live", "Results", "Diagnostics"].includes(tab) &&
        (!current ? (
          <section className={s.card}>
            No session selected.{" "}
            <button onClick={() => show("History")}>View history</button>
          </section>
        ) : (
          <>
            <section className={s.card}>
              <div className={s.line}>
                <h3>
                  {current.mode} · {short(current.id)}
                </h3>
                <span>{current.status}</span>
                <button onClick={() => show("History")}>Switch run</button>
                <a
                  href={base + "/runs/" + current.id + "/report"}
                  target="_blank"
                  rel="noreferrer"
                >
                  Report ↗
                </a>
              </div>
              <p>
                D{current.difficulty} · {current.trials} trials ×{" "}
                {current.agents} agents · Seed {current.seed} ·{" "}
                {current.compositions.map((c) => c.name).join(" vs ")}
              </p>
              {current.reason && <p className={s.problem}>{current.reason}</p>}
              {["blocked", "failed", "interrupted"].includes(
                current.status,
              ) && (
                <button
                  disabled={busy || !online || !!active}
                  onClick={() => act("/runs/" + current.id + "/retry")}
                >
                  Retry unfinished lesson
                </button>
              )}
              <div className={s.line}>
                <button onClick={() => download(current.id, current)}>
                  Export configuration and scores
                </button>
                {current.mode === "Practice" && tab === "Diagnostics" && (
                  <button
                    onClick={() => download("practice-" + offset, decisions)}
                  >
                    Export practice page
                  </button>
                )}
              </div>
            </section>
            {tab === "Live" && (
              <section className={s.card}>
                <h3>
                  {current.queue[
                    Math.floor(current.cursor / current.compositions.length)
                  ] ?? "Finished"}{" "}
                  · {child?.status ?? current.status}
                </h3>
                <div className={s.bar}>
                  <i style={{ width: (child?.progress ?? 0) * 100 + "%" }} />
                </div>
                {child && (
                  <Link href={"/?view=agents&run=" + child.id}>
                    Open live agent feeds ↗
                  </Link>
                )}
                {agents
                  .filter((a) => a.runId === current.child)
                  .map((a) => (
                    <div className={s.row} key={a.id}>
                      <strong>{a.username}</strong>
                      <span>
                        Health {a.health} · Food {a.food}
                      </span>
                      <span>
                        {a.position &&
                          Object.values(a.position).map(Math.round).join(", ")}
                      </span>
                    </div>
                  ))}
              </section>
            )}
            {tab === "Results" ? (
              <section className={s.card}>
                <h3>Evaluation results</h3>
                {history.map((v, i) => (
                  <div key={i}>
                    <div className={s.line}>
                      <strong>
                        {v.lesson} · {short(v.composition)}
                      </strong>
                      <span>
                        {v.regression
                          ? "Regression"
                          : v.passed
                            ? "Passed"
                            : "Below target"}
                      </span>
                      <span>
                        {pct(v.success)} success · {pct(v.survival)} survival ·{" "}
                        {v.score.toFixed(1)} score
                      </span>
                    </div>
                    <div className={s.bar}>
                      <i style={{ width: v.success + "%" }} />
                    </div>
                  </div>
                ))}
                <h3>Episodes</h3>
                {episodes.length > 0 && (
                  <p>
                    Mean time on page ·{" "}
                    {(
                      episodes.reduce((a, b) => a + b.ms, 0) /
                      episodes.length /
                      1000
                    ).toFixed(1)}{" "}
                    s
                  </p>
                )}
                {episodes.map((e, i) => (
                  <div key={i} className={s.row}>
                    <span>
                      {e.lesson} · Trial {e.episode}
                    </span>
                    <span>
                      {e.success ? "Verified" : (e.reason ?? "Failed")} ·{" "}
                      {e.steps} milestones
                    </span>
                    <small>{(e.ms / 1000).toFixed(1)} s</small>
                  </div>
                ))}
                {pager}
              </section>
            ) : (
              <section className={s.card}>
                <h3>Decision timeline</h3>
                {!decisions.length && (
                  <p>Waiting for a recorded skill outcome.</p>
                )}
                {decisions.map((d, i) => (
                  <details key={i}>
                    <summary>
                      {d.lesson} · {d.agent} · Trial {d.episode} · {d.goal} ·{" "}
                      {d.status}
                    </summary>
                    <p>
                      {d.reason} · {d.calls} calls · {d.inferenceMs.toFixed(1)}{" "}
                      ms inference · {d.ms} ms elapsed
                    </p>
                    <pre>
                      {JSON.stringify(
                        {
                          target: d.target,
                          before: d.before,
                          after: d.after,
                          health: d.health,
                          food: d.food,
                        },
                        null,
                        2,
                      )}
                    </pre>
                    <Link href={href(networkPhase(d.network))}>
                      Open {d.network} training ↗
                    </Link>
                  </details>
                ))}
                {pager}
              </section>
            )}
          </>
        ))}
    </div>
  );
}
