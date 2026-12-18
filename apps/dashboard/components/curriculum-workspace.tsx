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
  curriculumVersion,
  curriculum as phase9,
  lessons as phase9Lessons,
  arbitrationStages,
  arbitrationLessons,
  isArbitration,
  type Phase4Id,
  operations,
  curriculumGeneralists as networks,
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
  phaseGeneralist,
  type NetworkId,
} from "../../../packages/core/src/phase3";
import { MinecraftIcon } from "./minecraft-icon";
import {
  curriculumCode as stageCode,
  trainingStages,
} from "../lib/training-stages";
import s from "./curriculum.module.css";

import { defaults } from "../../../packages/core/src/arbitration";
import { SelectorReinforcement } from "./selector-reinforcement";
import { base, readCurriculum as read } from "./use-selector-training";
import type { SelectorJob as Selector } from "../../../packages/core/src/skill-selector";
import { assessmentRuns } from "../lib/training-progress";
const tabs = [
  "Training",
  "Overview",
  "Configuration",
  "Live",
  "Results",
  "Diagnostics",
  "History",
  "Comparison",
] as const;
const href = (id: string) => "/?view=training&stage=" + id;
const phaseList = (tasks: NetworkId[]) => [
  ...new Set(tasks.map((n) => stageCode(n.slice(0, 2)))),
];
const short = (id?: string) => id?.slice(0, 8) ?? "—";
const pct = (v?: number) => (v === undefined ? "—" : v.toFixed(1) + "%");
type Inventory = {
  models: { network: string; label: string; id: string }[];
  choices: {
    id: string;
    step?: number;
    session?: string;
    network: NetworkId;
    status: string;
  }[];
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
  stage: initialStage,
  arena,
  configure,
  selector,
  online,
  runs,
  agents,
}: {
  stage: "phase4r" | Phase9Id | "phase9";
  arena?: Phase4Id;
  configure?: boolean;
  selector?: string;
  online: boolean;
  runs: Run[];
  agents: AgentState[];
}) {
  const [stage, setStage] = useState(
    initialStage === "phase4r" ? (arena ?? "phase4a") : initialStage,
  );
  const phase4 = isArbitration(stage),
    curriculum = phase4 ? arbitrationStages : phase9,
    lessons = phase4 ? arbitrationLessons : phase9Lessons;
  const [compatible,setCompatible]=useState<boolean>();
  const [supportsSelector, setSupportsSelector] = useState<boolean>();
  const [selectors, setSelectors] = useState<Selector[]>([]),
    [model, setModel] = useState(""),
    [rules, setRules] = useState(defaults);
  const group = curriculum.find((c) => c.id === stage);
  const [tab, show] = useState<(typeof tabs)[number]>(
      configure
        ? "Configuration"
        : initialStage === "phase4r" && !arena
          ? "Training"
          : "Overview",
    ),
    [key, pick] = useState((group ?? curriculum[0]).lessons[0].id);
  const showArena = tab !== "Training";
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
  function changeSuite(id: Phase4Id) {
    setStage(id);
    pick(arbitrationStages.find((s) => s.id === id)!.lessons[0].id);
    select("");
    show("Overview");
  }
  // Reuse the exact input and skill checkpoints from the rollout.
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!selector || copied || !supportsSelector) return;
    const candidate = selectors.find(
      (m) =>
        m.id === selector &&
        m.kind === "skill-selector" &&
        m.status === "completed",
    );
    if (!candidate) return;
    if (candidate.method !== "reinforce") {
      setModel(candidate.id);
      setCopied(true);
      return;
    }
    const source = jobs.find(
      (j) => j.fineTuneSelector && candidate?.runs?.includes(j.id),
    )?.compositions[0];
    if (!source) return;
    setSources(
      Object.fromEntries(
        Object.entries(source.sources).filter(
          ([key]) =>
            !key.startsWith("3") || networks.includes(key as NetworkId),
        ),
      ),
    );
    setRules(source.arbitration?.rules ?? defaults);
    setModel(candidate.id);
    label(source.name.slice(0, 48) + " RL " + short(candidate.id));
    setCopied(true);
  }, [selector, copied, selectors, jobs, supportsSelector]);
  const needsInventory = tab === "Configuration";
  useEffect(() => {
    if (!online || !needsInventory) return;
    let live = true;
    read<Inventory>("/components")
      .then((data) => {
        if (live) components(data);
      })
      .catch((e) => live && warn(String(e)));
    return () => {
      live = false;
    };
  }, [online, needsInventory, version]);
  const config = configs.find((c) => c.id === composition) ?? configs[0];
  const assessments = assessmentRuns(jobs, phase4);
  const current =
    (tab === "Live" ? jobs : assessments).find((r) => r.id === id) ??
    assessments.find((r) =>
      !group
        ? r.queue[0].startsWith("9")
        : r.queue.some((k) => k.startsWith(group.code + ".")),
    );
  const lesson = lessons.find((l) => l.id === key)!;
  const report = qualification(jobs, config?.id ?? "");
  const passed = new Set(
    report.passed.filter((id) => lessons.some((l) => l.id === id)),
  );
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
    (l.stage === "phase4b" &&
    !config?.arbitration?.model &&
    mode !== "Comparison"
      ? "Train or select a classifier"
      : undefined) ??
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
        .length +
        " / " +
        curriculum.length,
    ],
    ["Blocked lessons", blocked],
    ["Latest success", pct(latest?.success)],
    ["Regressions", report.results.filter((r) => r.regression).length],
  ];
  useEffect(() => {
    if (!online || !showArena) return;
    let live = true;
    fetch("/api/control/arbitration/catalog")
      .then((r) => r.json())
      .then((c) => {
        if (live) {
          setCompatible(c.version===curriculumVersion);
          setSupportsSelector(c.skillSelectorVersion === 2);
        }
      })
      .catch(() => {
        if (live) setSupportsSelector(false);
      });
    read<AgentComposition[]>("/compositions")
      .then((c) => {
        if (live) load(c);
      })
      .catch((e) => live && warn(String(e)));
    return () => {
      live = false;
    };
  }, [online, showArena, version]);
  useEffect(() => {
    if (!online || !showArena) return;
    let live = true,
      t: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const [list, models] = await Promise.all([
          read<CurriculumRun[]>("/runs"),
          read<Selector[]>("/models"),
        ]);
        if (live) {
          setJobs(list);
          setSelectors(models);
        }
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
  }, [online, showArena, current?.id, tab, offset, version]);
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
    pick(m === "Full Curriculum" ? lessons[0].id : l.id);
    method(m);
    update((v) => ({
      ...v,
      ...(m === "Practice" || m === "Diagnostic"
        ? { difficulty: 2, trials: 3 }
        : {
            difficulty: 4,
            trials: gates.trials,
            threshold: gates.success,
            survival: gates.survival,
            regression: gates.regression,
          }),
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
  const navigation = (
    <div role="group" aria-label="Curriculum views" className={s.tabs}>
      {tabs
        .filter((t) => phase4 || !["Training", "Comparison"].includes(t))
        .map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => show(t)}>
            {phase4 && t === "Overview" ? "Arena lessons" : t === "Training" ? "Train selector" : t}
          </button>
        ))}
    </div>
  );
  if (!showArena)
    return (
      <div className={s.workspace}>
        {navigation}
        <SelectorReinforcement
          physical
          online={online}
          onConfigure={() => show("Configuration")}
        />
      </div>
    );
  return (
    <div className={s.workspace}>
      {phase4 && navigation}

      <div className={s.banner}>
        <div className={s.line}>
          <Link href={href(phase4 ? "phase4r" : "phase9")}>
            <Layers3 size={16} />
            {phase4 ? "7B · Arena lessons" : "9 · Integration tests"}
          </Link>
          <span> / </span>
          <select
            aria-label="Curriculum stage"
            value={stage}
            onChange={(e) =>
              isArbitration(e.target.value)
                ? changeSuite(e.target.value)
                : location.assign(href(e.target.value))
            }
          >
            {!phase4 && <option value="phase9">All stages</option>}
            {curriculum.map((g) => (
              <option key={g.id} value={g.id}>
                {stageCode(g.code)} · {g.name}
              </option>
            ))}
          </select>
          <span className={s.pill}>{active?.fineTuneSelector ? "Selector " + status : status}</span>
        </div>
        <p>
          {phase4 ? (
            <>Practise or compare saved agents with fixed weights. Use <button onClick={() => show("Training")}>Train selector</button> to save a new 7B checkpoint.</>
          ) : (
            <>Test a saved agent with all weights frozen. Evaluation, Full Curriculum and
              Regression can qualify lessons. Practice and Diagnostic runs help identify weak skills.</>
          )}
        </p>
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
            {passed.size === lessons.length
              ? "Qualified"
              : recommended
                ? "Next · " + stageCode(recommended.id) + " " + recommended.name
                : "No remaining lessons"}
          </span>
          <button onClick={() => show("Configuration")}>
            <Settings2 size={14} />
            Configure agent
          </button>
          <button onClick={() => setup("Evaluation")}>Evaluate</button>
          {!phase4 && (
            <button
              className={s.primary}
              onClick={() => setup("Full Curriculum", lessons[0])}
            >
              <Play size={14} />
              Full curriculum
            </button>
          )}
        </div>
      </div>
      {!phase4 && navigation}
      {!phase4 && compatible===false && <p className={s.problem}>The controller uses an earlier curriculum. Restart the updated controller and Paper at a safe training break to run all 56 lessons.</p>}
      {error && (
        <div role="alert" className={s.problem}>
          {error} <button onClick={() => warn("")}>Dismiss</button>
        </div>
      )}
      {active && (
        <div className={s.line}>
          <Activity size={15} />
          {active.fineTuneSelector ? (
            <>
              {active.speedrun?"12":active.mode === "Skill scenarios" ? "7B" : "10"} · Selector training · {active.status}
              <Link href={href(active.speedrun?"phase12":active.mode === "Skill scenarios" ? "phase4r" : "phase10")}>
                View selector training
              </Link>
            </>
          ) : (
            <>
              {active.mode} ·{" "}
              {stageCode(active.queue[Math.floor(active.cursor / active.compositions.length)] ?? "Finished")}
              {" "}· {active.status}
            </>
          )}
          {(!active.fineTuneSelector || active.cursor < active.queue.length) && (
            <>
              <button onClick={() => { select(active.id); show("Live"); }}>
                Monitor
              </button>
              {[active.status === "paused" ? "resume" : "pause", "cancel"].map(
                (action) => (
                  <button
                    key={action}
                    disabled={busy || !online}
                    onClick={() => act("/runs/" + active.id + "/" + action)}
                  >
                    {action}
                  </button>
                ),
              )}
            </>
          )}
        </div>
      )}
      {tab === "Overview" && (
        <>
          {phase4 && (
            <p>
              Practice records decisions for supervised training. Evaluation
              tests a saved agent. Use the Training tab to update the selector
              from episode rewards.
            </p>
          )}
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
                      <small>{stageCode(g.code)}</small>
                      <strong>{g.name}</strong>
                      <ArrowUpRight size={15} />
                    </div>
                    {g.lessons.map((l) => (
                      <div key={l.id} className={s.lesson}>
                        <small>{stageCode(l.id)}</small>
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
                    <small>{stageCode(l.id)}</small>
                    <h3>{l.name}</h3>
                    <span className={s.pill}>
                      {passed.has(l.id)
                        ? "Qualified"
                        : planReasons(l)
                          ? "Blocked"
                          : "Ready"}
                    </span>
                  </div>
                  {l.objective !== l.name && <p>{l.objective}</p>}
                  <small>
                    {l.dimension} ·{" "}
                    {phaseList(l.networks).join(" → ") || "Pending controller"}
                  </small>
                  <ol>
                    {l.events?.map((e) => (
                      <li key={e}>Respond to {e}</li>
                    ))}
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
                  {modes
                    .filter((m) => !phase4 || m !== "Full Curriculum")
                    .map((m) => (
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
                      {stageCode(l.id)} · {l.name}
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
                ? "Starts at 9A.1, rechecks earlier lessons after each stage and stops at missing capabilities."
                : mode === "Regression"
                  ? "Repeats previously qualified lessons."
                  : lesson.objective}{" "}
              Only D4 evaluations with 40 or more trials can qualify.
            </p>
            {mode !== "Regression" && planReasons(lesson) && (
              <p className={s.problem}>
                {!missing.length
                  ? planReasons(lesson)
                  : (lesson.blocked ??
                    "Missing champions · " + phaseList(missing).join(", "))}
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
                  (!phase4 && !compatible) ||
                  (mode === "Comparison" &&
                    (!compare || compare === config?.id)) ||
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
              Frozen generalist champions · Mineflayer observations ·{" "}
              {config?.arbitration?.model
                ? "Learned arbitration"
                : "Rule-based arbitration"}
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
                onClick={() => {
                  if (config) {
                    setSources(
                      Object.fromEntries(
                        Object.entries(config.sources).filter(
                          ([key]) =>
                            !key.startsWith("3") ||
                            networks.includes(key as NetworkId),
                        ),
                      ),
                    );
                    setRules(config.arbitration?.rules ?? defaults);
                    setModel(config.arbitration?.model ?? "");
                  }
                }}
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
            <p>
              Optional frozen models provide predictions alongside the lesson
              policy.
            </p>
            {["goal", "perception", "memory"].map((n) => (
              <div className={s.row} key={n}>
                <Link
                  href={href(
                    n === "goal"
                      ? "phase1f"
                      : n === "perception"
                        ? "phase2d"
                        : "phase6f",
                  )}
                >
                  {n} ↗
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
                  <option value="">No checkpoint</option>
                  {inventory?.models
                    .filter((m) => m.network === n)
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {stageCode(m.label)} · {short(m.id)}
                      </option>
                    ))}
                </select>
                <small>Optional</small>
              </div>
            ))}
            {selector && !copied && (
              <p role="status">
                {supportsSelector === false
                  ? "Restart the controller to attach the selected checkpoint."
                  : "Waiting for the selected checkpoint and its training data. Check that both are available before saving."}
              </p>
            )}
            <div className={s.form}>
              <label>
                Arbitration policy
                <select
                  value={model}
                  disabled={!!selector && !copied}
                  onChange={(e) => setModel(e.target.value)}
                >
                  <option value="">Baseline rules</option>
                  {selectors
                    .filter(
                      (m) =>
                        m.status === "completed" &&
                        (m.kind !== "skill-selector" || supportsSelector),
                    )
                    .map((m) => (
                      <option value={m.id} key={m.id}>
                        {m.kind === "skill-selector"
                          ? m.method === "reinforce"
                            ? m.stage === "7B"
                              ? "7B reinforcement learning"
                              : m.stage==="12" ? "Phase 12 speed training" : "Phase 10 RL"
                            : "7A supervised"
                          : "Legacy selector"}{" "}
                        {short(m.id)}{" "}
                        {m.promoted ? "(promoted)" : "(candidate)"}
                      </option>
                    ))}
                </select>
              </label>
              {Object.entries(rules).map(([k, v]) => (
                <label key={k}>
                  {
                    (
                      {
                        criticalHealth: "Critical health",
                        hunger: "Hunger threshold",
                        air: "Low air",
                        stableTicks: "Recovery ticks",
                        commit: "Commitment ticks",
                      } as Record<string, string>
                    )[k]
                  }
                  <input
                    type="number"
                    value={v}
                    onChange={(e) =>
                      setRules({ ...rules, [k]: Number(e.target.value) })
                    }
                  />
                </label>
              ))}
            </div>
            {networks.map((n) => (
              <div className={s.row} key={n}>
                <Link href={href(networkPhase(n))}>
                  {stageCode(n.slice(0, 2))} generalist ↗
                </Link>
                <select
                  aria-label={stageCode(n)}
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
                        {short(c.id)} ·{" "}
                        {c.session
                          ? stageCode(c.session)
                          : "Lesson " + ((c.step ?? 0) + 1)}{" "}
                        · {c.status}
                      </option>
                    ))}
                </select>
                <small>
                  {lesson.networks.some((task) => phaseGeneralist(task) === n)
                    ? "Required"
                    : "Optional"}
                </small>
              </div>
            ))}
            <button
              className={s.primary}
              disabled={
                !online ||
                busy ||
                (!!selector && !copied) ||
                !name.trim() ||
                !Object.keys(sources).length
              }
              onClick={() =>
                act("/compositions", {
                  name,
                  sources,
                  arbitration: { version: 1, rules, model: model || undefined },
                })
              }
            >
              Validate and save agent
            </button>
          </section>
        </>
      )}
      {tab === "Comparison" && (
        <section className={s.card}>
          <h3>Matched scenarios</h3>
          <p>
            Compare rules against a classifier using identical generalists,
            thresholds and seeds. Promotion requires a qualifying improvement at
            difficulty 4 over at least 40 trials.
          </p>
          <button onClick={() => setup("Comparison")}>
            Configure comparison
          </button>
          {jobs
            .filter(
              (j) => j.mode === "Comparison" && j.queue[0].startsWith("4"),
            )
            .map((j) => (
              <div key={j.id}>
                <h4>
                  {stageCode(j.queue[0])} / Seed {j.seed} / {j.status}
                </h4>
                {j.results.map((r) => (
                  <p key={r.composition}>
                    {j.compositions.find((c) => c.id === r.composition)?.name} /{" "}
                    {pct(r.success)} success / {pct(r.survival)} survival /{" "}
                    {r.arbitration?.switches} switches /{" "}
                    {r.arbitration?.inferenceMs.toFixed(1)} ms inference
                  </p>
                ))}
                {j.queue[0].startsWith("4B") &&
                  j.status === "completed" &&
                  j.compositions.map(
                    (c) =>
                      c.arbitration?.model && (
                        <button
                          key={c.id}
                          onClick={() =>
                            act(
                              "/models/" + c.arbitration!.model + "/promote",
                              { comparison: j.id },
                            )
                          }
                        >
                          Promote {short(c.arbitration.model)}
                        </button>
                      ),
                  )}
              </div>
            ))}
        </section>
      )}
      {tab === "History" && (
        <section className={s.card}>
          <h3>{phase4 ? "Arena runs" : "Integration test history"}</h3>
          {!assessments.length && <p>No recorded runs.</p>}
          {assessments.map((r) => (
              <div key={r.id} className={s.row}>
                <div>
                  <strong>
                    {r.mode} · {stageCode(r.queue[0])} · {r.status}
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
                  {current.fineTuneSelector
                    ? current.speedrun ? "12 · Speed training" : current.mode === "Skill scenarios" ? "7B · Selector training" : "10 · Progression training"
                    : current.mode} · {short(current.id)}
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
              {current.mode === "Full Curriculum" && (
                <p>
                  Queue · {Math.min(current.cursor + 1, current.queue.length)} /{" "}
                  {current.queue.length} including regression checks
                </p>
              )}
              {history.map(
                (r, i) =>
                  r.arbitration && (
                    <p key={i}>
                      {stageCode(r.lesson)} / Precedence{" "}
                      {pct(r.arbitration.precedence)} / Resumed{" "}
                      {pct(r.arbitration.resumption)} / p95 {r.arbitration.p95}{" "}
                      ticks / slowest handover{" "}
                      {r.arbitration.maxResponseMs.toFixed(1)} ms /{" "}
                      {r.arbitration.calls} calls / {r.arbitration.switches}{" "}
                      switches / {r.arbitration.overrides} overrides
                    </p>
                  ),
              )}
              {tab === "Live" && decisions[0]?.arbitration && (
                <div className={s.grid}>
                  {Array.from(new Set(decisions.map((d) => d.agent))).map(
                    (agent) => {
                      const entry = decisions.find((d) => d.agent === agent)!,
                        a = entry.arbitration;
                      return (
                        a && (
                          <div key={agent} className={s.card}>
                            <strong>
                              {agent} / {stageCode(entry.network)}
                            </strong>
                            <h3>
                              {stageCode(a.executed)} / {a.state.goal}
                            </h3>
                            <p>
                              {a.decision.reason} / {a.transition} /{" "}
                              {a.stack.length} suspended
                            </p>
                            <p>
                              Health {a.state.health} / Food {a.state.food} /
                              Air {a.state.air}
                            </p>
                            {a.decision.ranking
                              .filter((c) => c.eligible)
                              .map((c) => (
                                <span className={s.pill} key={c.skill}>
                                  {c.operation} {c.score.toFixed(2)}
                                </span>
                              ))}
                          </div>
                        )
                      );
                    },
                  )}
                </div>
              )}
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
                  {stageCode(
                    current.queue[
                      Math.floor(current.cursor / current.compositions.length)
                    ] ?? "Finished",
                  )}{" "}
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
                      {a.curriculum && (
                        <span>
                          Trial {a.curriculum.episode} ·{" "}
                          {stageCode(a.curriculum.network)} ·{" "}
                          {a.curriculum.objective} · {a.curriculum.status} (
                          {a.curriculum.completed}/{a.curriculum.total})
                        </span>
                      )}
                      {a.inventory && (
                        <small>
                          {Object.entries(a.inventory)
                            .map(([item, n]) => n + " × " + item)
                            .join(", ") || "Empty inventory"}
                        </small>
                      )}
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
                        {stageCode(v.lesson)} · {short(v.composition)}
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
                        {v.meanMs !== undefined &&
                          " · " + (v.meanMs / 1000).toFixed(1) + " s average"}
                      </span>
                    </div>
                    <div className={s.bar}>
                      <i style={{ width: v.success + "%" }} />
                    </div>
                    {Object.entries(v.failures ?? {}).map(
                      ([network, count]) => (
                        <small key={network}>
                          {stageCode(network)} · {count} failed out of{" "}
                          {v.trials} trials{" "}
                        </small>
                      ),
                    )}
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
                      {stageCode(e.lesson)} · {e.agent} · Trial {e.episode} ·
                      Seed {e.seed}
                    </span>
                    <span>
                      {e.success ? "Verified" : (e.reason ?? "Failed")} ·{" "}
                      {e.steps} milestones
                    </span>
                    <small>{(e.ms / 1000).toFixed(1)} s</small>
                    {!e.success && !e.heldOut && e.replaySeed !== undefined && (
                      <button
                        onClick={() => {
                          const l = lessons.find((l) => l.id === e.lesson);
                          if (!l) return;
                          choose(e.composition);
                          setup("Diagnostic", l);
                          update((v) => ({
                            ...v,
                            difficulty: current.difficulty,
                            seed: e.replaySeed,
                            trials: 1,
                            ticks: current.ticks,
                            agents: current.agents,
                          }));
                        }}
                      >
                        Configure replay
                      </button>
                    )}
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
                      {stageCode(d.lesson)} · {d.agent} · Trial {d.episode} ·{" "}
                      {d.goal} · {d.status}{" "}
                      {d.prediction !== undefined &&
                        " · predicted " + pct(d.prediction * 100)}
                    </summary>
                    <p>
                      {d.reason} · {d.calls} calls · {d.inferenceMs.toFixed(1)}{" "}
                      ms inference · {d.ms} ms elapsed
                    </p>
                    {d.arbitration && (
                      <>
                        <p>
                          Suspended tasks{" "}
                          {d.arbitration.stack
                            .map((f) => f.goal + " / " + stageCode(f.skill))
                            .join(", ") || "None"}
                        </p>
                        {d.arbitration.decision.ranking.map((c) => (
                          <div className={s.line} key={c.skill}>
                            <strong>{c.operation}</strong>
                            {c.eligible ? c.score.toFixed(2) : c.reason}
                          </div>
                        ))}
                      </>
                    )}
                    {d.selection && (
                      <p>
                        Classifier ·{" "}
                        {d.selection.ranking
                          .map(
                            (r) =>
                              stageCode(r.network.slice(0, 2)) +
                              " " +
                              pct(r.probability * 100) +
                              (r.available ? "" : " (unavailable)"),
                          )
                          .join(" · ")}
                      </p>
                    )}
                    <pre>{JSON.stringify(d, null, 2)}</pre>
                    <Link href={href(networkPhase(d.network))}>
                      Open {stageCode(d.network.slice(0, 2))} training ↗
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
