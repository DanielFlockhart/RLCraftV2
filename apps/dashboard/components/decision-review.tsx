"use client";
import { stageCode } from "../lib/training-stages";
import { useEffect, useState } from "react";
import type {
  AgentState,
  Run,
  GoalModelJob,
  GoalSelectionExample,
  GoalValidation,
  GoalMemory,
  GoalPrediction,
} from "@mlcraft/core";
import progression from "../../../packages/core/src/progression-catalog.json";
import { PlayerInventory } from "./player-inventory";
import { KnownStorageInventories } from "./storage-inventories";
import styles from "./decision-review.module.css";

type Counts = {
  rows: number;
  active: number;
  raw: number;
  masked: number;
  policy: number;
  blocked: number;
  detected: number;
  false_blocks: number;
  invalid: number;
  equivalent: number;
};
type ErrorRow = {
  index: number;
  objective: string;
  family: string;
  teacher: string | null;
  raw: string;
  masked: string | null;
  policy: string | null;
  choices: number;
  confidence: number;
  blocked: boolean;
};
type Report = {
  groups: Record<string, Counts>;
  errors: ErrorRow[];
  confusion: [string, string, number][];
  confidence: Record<
    string,
    { rows: number; correct: number; confidence: number }
  >;
};
type Review = Record<string, Report>;
const rate = (count = 0, total = 1) =>
  total ? ((count * 100) / total).toFixed(2) + "%" : "—";
const label = (s: string) => s.replaceAll("_", " ");
const base = "/api/control/goal-models/";
async function read<T>(
  url: string,
  signal: AbortSignal,
  body?: unknown,
): Promise<T> {
  const r = await fetch(url, {
    signal,
    cache: "no-store",
    ...(body
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }
      : {}),
  });
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => null))?.error ??
        "Service unavailable (" + r.status + ")",
    );
  return r.json();
}

export function EncoderDiagram() {
  return (
    <div className={styles.block}>
      <h3>Seven state encoders</h3>
      <div className={styles.diagram}>
        {[
          "Inventory",
          "Storage",
          "World",
          "Vitals",
          "Milestones",
          "Outcomes",
          "Objective",
        ].map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>
      <div className={styles.trunk}>↓ Shared decision network ↓</div>
      <div className={styles.diagram}>
        {[
          "Goal ranking",
          "Blocked state",
          "Feasibility",
          "Expected progress",
        ].map((s) => (
          <span key={s}>{s}</span>
        ))}
      </div>
      <p>
        Feasibility and progress use teacher estimates unless verified attempts are linked to training rows. Passive observations never supply these labels.
      </p>
    </div>
  );
}

function Cards({ values }: { values: [string, string][] }) {
  return (
    <div className={styles.cards}>
      {values.map(([key, value]) => (
        <div key={key}>
          <small>{key}</small>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}

function ReviewExample({
  row,
  job,
  split,
}: {
  row: ErrorRow;
  job: GoalModelJob;
  split: string;
}) {
  const [slot, setSlot] = useState<number>();
  const [example, setExample] = useState<GoalSelectionExample>();
  const [error, setError] = useState("");
  useEffect(() => {
    const c = new AbortController();
    const promise =
      split === "challenges"
        ? read<GoalSelectionExample>(
            base + job.id + "/challenge/" + row.index,
            c.signal,
          )
        : read<{ examples: { data: GoalSelectionExample }[] }>(
            "/api/control/datasets/" +
              job.datasetId +
              "/examples?split=" +
              split +
              "&offset=" +
              (row.index - 1) +
              "&limit=1",
            c.signal,
          ).then((r) => r.examples[0]?.data);
    promise
      .then((e) => {
        if (!e) throw Error("Example unavailable");
        setExample(e);
      })
      .catch((e) => {
        if (!c.signal.aborted) setError(e.message);
      });
    return () => c.abort();
  }, [job.id, job.datasetId, row.index, split]);
  if (!example) return <p role="status">{error || "Loading observation…"}</p>;
  return (
    <div className={styles.example}>
      <h4>
        #{row.index} · {label(row.objective)} · {label(row.family)}
      </h4>
      <p>
        Teacher {row.teacher ?? "blocked"} · Raw {row.raw} · Masked{" "}
        {row.masked ?? "blocked"} · Final {row.policy ?? "blocked"} · Blocked
        output {row.blocked ? "yes" : "no"}
      </p>
      <p>
        Legal choices ·{" "}
        {Object.keys(example.target.valid_goals)
          .filter((k) => example.target.valid_goals[k])
          .join(", ") || "None"}
      </p>
      <PlayerInventory
        value={example.inventory}
        onSelect={setSlot}
        organized={false}
      />
      {slot !== undefined && (
        <p>
          Slot {slot} ·{" "}
          {example.inventory.slots.find((s) => s.slot === slot)?.item ??
            "empty"}
        </p>
      )}
      <KnownStorageInventories
        inventories={example.storage_inventories}
        organized={false}
      />
      <details>
        <summary>Context and teacher probabilities</summary>
        <pre className="dataset-raw-data">
          {JSON.stringify(
            {
              context: example.context,
              target: example.target,
              diagnostics: example.diagnostics,
            },
            null,
            2,
          )}
        </pre>
      </details>
    </div>
  );
}

export function DecisionReview({
  job,
  jobs,
}: {
  job: GoalModelJob;
  jobs: GoalModelJob[];
}) {
  const [reports, setReports] = useState<Review | null>();
  const [message, setMessage] = useState("");
  const [split, setSplit] = useState("test");
  const [filter, setFilter] = useState("remaining");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [selection, setSelection] = useState<ErrorRow>();
  const [sort, setSort] = useState("choices");
  const [group, setGroup] = useState("family");
  const [compare, setCompare] = useState(job.parentId ?? "");
  const [other, setOther] = useState<Review | null>();
  useEffect(() => {
    const c = new AbortController();
    read<Review | null>(base + job.id + "/review", c.signal)
      .then(setReports)
      .catch((e) => {
        if (!c.signal.aborted) setMessage(e.message);
      });
    return () => c.abort();
  }, [job.id]);
  useEffect(() => {
    setOther(undefined);
    if (!compare) return;
    const c = new AbortController();
    read<Review | null>(base + compare + "/review", c.signal)
      .then(setOther)
      .catch(() => {
        if (!c.signal.aborted) setOther(null);
      });
    return () => c.abort();
  }, [compare]);
  const r = reports?.[split],
    all = r?.groups.all;
  const models = jobs.filter(
    (j) =>
      j.id !== job.id &&
      j.datasetId === job.datasetId &&
      j.status === "completed",
  );
  if (!reports)
    return (
      <p role="status">
        {message ||
          (reports === null
            ? "No decision review saved. New progression runs generate one automatically."
            : "Loading decision review…")}
      </p>
    );
  const rows = (r?.errors ?? [])
    .filter(
      (e) =>
        (filter === "all" ||
          (filter === "remaining" && e.policy !== e.teacher) ||
          (filter === "explore" && e.masked === "EXPLORE") ||
          (filter === "fixed" &&
            e.policy === e.teacher &&
            e.masked !== e.teacher) ||
          (filter === "blocked" && e.blocked !== (e.teacher === null))) &&
        [e.objective, e.family, e.teacher, e.raw, e.policy]
          .join(" ")
          .toLowerCase()
          .includes(query.toLowerCase()),
    )
    .sort((a, b) =>
      sort === "choices"
        ? b.choices - a.choices
        : sort === "confidence"
          ? b.confidence - a.confidence
          : a.index - b.index,
    );
  const previous = other?.[split]?.groups.all;
  const training = job.evaluation?.splits.train.per_goal ?? {};
  function reset() {
    setPage(0);
    setSelection(undefined);
  }
  return (
    <section className={styles.block}>
      <div className={styles.row}>
        <h3>Decision quality</h3>
        <label>
          Evaluation{" "}
          <select
            value={split}
            onChange={(e) => {
              reset();
              setSplit(e.target.value);
              setGroup(
                e.target.value === "challenges" ? "challenge" : "family",
              );
            }}
          >
            {Object.keys(reports).map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!all ? (
        <p>No rows in this split.</p>
      ) : (
        <>
          <p>
            {all.rows.toLocaleString()} examples ·{" "}
            {all.active?.toLocaleString() ?? 0} non-blocked.{" "}
            {split === "challenges"
              ? "Held-out test variants change observations, storage access, inventory or urgency."
              : split === "ood_test"
                ? "The original distribution shift adds dirt to mixed inventories."
                : "Scores measure next-goal agreement with the synthetic teacher."}
          </p>
          <Cards
            values={[
              ["Network alone", rate(all.raw, all.active ?? 0)],
              ["After legality filter", rate(all.masked, all.active ?? 0)],
              ["With fallback", rate(all.policy, all.active ?? 0)],
              [
                "4+ choices",
                rate(
                  r.groups["choices/4+"]?.policy,
                  r.groups["choices/4+"]?.active ?? 0,
                ),
              ],
            ]}
          />
          <p>
            Starting validation accuracy{" "}
            {rate(job.evaluation?.baseline_validation.top1 ?? 0)} masked ·
            Blocked recall {rate(all.detected, all.blocked ?? 0)} (
            {all.detected ?? 0}/{all.blocked ?? 0}) · False blocks{" "}
            {all.false_blocks ?? 0} · Raw invalid{" "}
            {rate(all.invalid, all.active ?? 0)} · Equal-utility success{" "}
            {rate(all.equivalent, all.active ?? 0)}
          </p>
          {!!models.length && (
            <label>
              Compare on same dataset{" "}
              <select
                value={compare}
                onChange={(e) => setCompare(e.target.value)}
              >
                <option value="">No comparison</option>
                {models.map((m) => (
                  <option key={m.id} value={m.id}>
                    {stageCode(m.stageId ?? "phase1a")} · {m.id.slice(0, 8)}{" "}
                    {job.parentId === m.id ? "(parent)" : ""}
                  </option>
                ))}
              </select>
              {compare &&
                (previous ? (
                  <span>
                    {" "}
                    Previous {rate(previous.policy, previous.active)} · Change{" "}
                    {previous.active && all.active
                      ? (
                          (all.policy / all.active -
                            previous.policy / previous.active) *
                          100
                        ).toFixed(2) + " pp"
                      : "—"}
                  </span>
                ) : other === null ? (
                  " No saved review"
                ) : (
                  ""
                ))}
            </label>
          )}
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Choices</th>
                  <th>Rows</th>
                  <th>Raw</th>
                  <th>Masked</th>
                  <th>Fallback</th>
                </tr>
              </thead>
              <tbody>
                {[
                  "choices/1",
                  "choices/2",
                  "choices/3",
                  "choices/4+",
                  "multiple",
                  ...Object.keys(r.groups).filter((k) =>
                    k.startsWith(group + "/"),
                  ),
                ].map((k) => {
                  const a = r.groups[k];
                  return (
                    a && (
                      <tr key={k}>
                        <td>{label(k.split("/").at(-1)!)}</td>
                        <td>{a.rows}</td>
                        <td>{rate(a.raw, a.active ?? 0)}</td>
                        <td>{rate(a.masked, a.active ?? 0)}</td>
                        <td>{rate(a.policy, a.active ?? 0)}</td>
                      </tr>
                    )
                  );
                })}
              </tbody>
            </table>
          </div>
          <label>
            Breakdown{" "}
            <select value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="family">Sample family</option>
              <option value="objective">Objective</option>
              {split === "challenges" && (
                <option value="challenge">Challenge</option>
              )}
            </select>
          </label>
          <details>
            <summary>Calibration and most frequent confusions</summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Raw confidence</th>
                    <th>Observed accuracy</th>
                    <th>Rows</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(r.confidence).map(([k, b]) => (
                    <tr key={k}>
                      <td>{rate(b.confidence, b.rows)}</td>
                      <td>{rate(b.correct, b.rows)}</td>
                      <td>{b.rows}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {r.confusion.map(([a, b, n]) => (
              <p key={a + "-" + b}>
                {a} → {b} · {n}
              </p>
            ))}
          </details>
          <details>
            <summary>
              Training coverage ·{" "}
              {Object.keys(training).filter((k) => k !== "BLOCKED").length}{" "}
              preferred goals
            </summary>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Preferred goal</th>
                    <th>Rows</th>
                    <th>Masked accuracy</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(training)
                    .filter(([g]) => g !== "BLOCKED")
                    .sort((a, b) => a[1].rows - b[1].rows)
                    .map(([g, v]) => (
                      <tr key={g}>
                        <td>{g}</td>
                        <td>{v.rows}</td>
                        <td>{rate(v.accuracy ?? 0)}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </details>
          <h3>Error inspector</h3>
          <div className={styles.row}>
            <input
              aria-label="Search decisions"
              placeholder="Goal, objective or family"
              value={query}
              onChange={(e) => {
                reset();
                setQuery(e.target.value);
              }}
            />
            <select
              aria-label="Error filter"
              value={filter}
              onChange={(e) => {
                reset();
                setFilter(e.target.value);
              }}
            >
              <option value="remaining">Remaining errors</option>
              <option value="fixed">Fixed by fallback</option>
              <option value="explore">Masked EXPLORE</option>
              <option value="blocked">Blocked mistakes</option>
              <option value="all">All recorded errors</option>
            </select>
            <select
              aria-label="Sort errors"
              value={sort}
              onChange={(e) => {
                reset();
                setSort(e.target.value);
              }}
            >
              <option value="choices">Most choices</option>
              <option value="confidence">Highest raw confidence</option>
              <option value="index">Example number</option>
            </select>
          </div>
          <p>
            {rows.length} matching examples · First 600 disagreements retained
            per split.
          </p>
          {!!rows.length && (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Example</th>
                      <th>Teacher</th>
                      <th>Masked</th>
                      <th>Final</th>
                      <th>Choices</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.slice(page * 6, page * 6 + 6).map((e) => (
                      <tr key={e.index}>
                        <td>
                          <button
                            aria-pressed={selection === e}
                            onClick={() => setSelection(e)}
                          >
                            #{e.index}
                          </button>
                        </td>
                        <td>{e.teacher ?? "blocked"}</td>
                        <td>{e.masked ?? "blocked"}</td>
                        <td>{e.policy ?? "blocked"}</td>
                        <td>{e.choices}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.row}>
                <button
                  disabled={!page}
                  onClick={() => {
                    setSelection(undefined);
                    setPage(page - 1);
                  }}
                >
                  Previous
                </button>
                <span>
                  {page + 1} / {Math.ceil(rows.length / 6)}
                </span>
                <button
                  disabled={(page + 1) * 6 >= rows.length}
                  onClick={() => {
                    setSelection(undefined);
                    setPage(page + 1);
                  }}
                >
                  Next
                </button>
              </div>
            </>
          )}
          {selection && (
            <ReviewExample
              key={split + selection.index}
              job={job}
              row={selection}
              split={split}
            />
          )}
        </>
      )}
    </section>
  );
}

type Observation = {
  validation: GoalValidation;
  memory: GoalMemory;
  prediction: GoalPrediction;
};
export function LiveValidation({
  id,
  agents,
  runs,
  online,
}: {
  id: string;
  agents: AgentState[];
  runs: Run[];
  online: boolean;
}) {
  const [selected, setSelected] = useState("");
  const [objective, setObjective] = useState("survival_complete");
  const [running, setRunning] = useState(false);
  const [current, setCurrent] = useState<Observation>();
  const [history, setHistory] = useState<GoalValidation[]>([]);
  const [error, setError] = useState("");
  const available = agents.filter(
    (a) =>
      a.status === "active" &&
      runs.some(
        (r) =>
          r.id === a.runId &&
          r.spec.mode === "minecraft" &&
          r.status === "running",
      ),
  );
  const agent = available.find((a) => a.id === selected);
  const runId = agent?.runId,
    username = agent?.username;
  useEffect(() => {
    const c = new AbortController();
    if (!running)
      read<GoalValidation[]>(base + id + "/validation", c.signal)
        .then(setHistory)
        .catch((e) => {
          if (!c.signal.aborted) setError(e.message);
        });
    return () => c.abort();
  }, [id, running]);
  useEffect(() => {
    if (!running) return;
    if (!online || !username || !runId) {
      setRunning(false);
      setError("Observation stopped. Agent unavailable.");
      return;
    }
    const c = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function sample() {
      try {
        const result = await read<Observation>(
          base + id + "/validate",
          c.signal,
          { runId, username, objective },
        );
        if (!c.signal.aborted) {
          setCurrent(result);
          setError("");
          timer = setTimeout(sample, 2500);
        }
      } catch (e) {
        if (!c.signal.aborted) {
          setError((e as Error).message);
          setRunning(false);
        }
      }
    }
    void sample();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [running, online, id, username, runId, objective]);
  const v = current?.validation;
  return (
    <section className={styles.block}>
      <h3>Live Minecraft validation</h3>
      <p>
        Observe a running agent every 2.5 seconds while this panel is open. Its
        own controller keeps playing. Observed changes can coincide with a
        recommendation without being caused by it.
      </p>
      <div className={styles.row}>
        <label>
          Agent{" "}
          <select
            disabled={running}
            value={selected}
            onChange={(e) => {
              setSelected(e.target.value);
              setCurrent(undefined);
            }}
          >
            <option value="">Choose an active agent</option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.username} · {a.runId.slice(0, 8)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Objective{" "}
          <select
            disabled={running}
            value={objective}
            onChange={(e) => {
              setObjective(e.target.value);
              setCurrent(undefined);
            }}
          >
            <option value="survival_complete">Full survival</option>
            {progression.steps.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))}
          </select>
        </label>
        <button
          className="primary"
          disabled={!running && (!agent || !online)}
          onClick={() => {
            setError("");
            setRunning(!running);
          }}
        >
          {running ? "Stop observing" : "Start observing"}
        </button>
      </div>
      {!available.length && (
        <p>
          Start a Minecraft run with inventory observations enabled to collect
          evidence.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {current && v && (
        <>
          <h4>
            {current.prediction.goal ?? "Blocked"} ·{" "}
            {current.prediction.recovery
              ? "Recovery active"
              : "Current recommendation"}
          </h4>
          <Cards
            values={[
              ["Observations", String(v.samples)],
              ["Teacher agreement", rate(v.matched, v.samples)],
              ["Matched changes", String(v.observed)],
              ["Unconfirmed windows", String(v.expired)],
            ]}
          />
          <p>
            {current.memory.storage.length} known containers ·{" "}
            {current.memory.sources.length} resources ·{" "}
            {current.memory.milestones.length} verified milestones ·{" "}
            {v.recovered} recovery observations
          </p>
          <p>
            Consecutive repeats {v.repeats} · Unconfirmed windows are observations only. They do not count as attempted failures.
          </p>
          <p>
            New milestones · {v.milestones.join(", ") || "None yet"} · Mean time
            to matching change{" "}
            {v.observed
              ? (v.durationMs / v.observed / 1000).toFixed(1) + " s"
              : "—"}
          </p>
          <details>
            <summary>Recent decisions and evidence</summary>
            {v.recent.map((r) => (
              <p key={r.at}>
                {new Date(r.at).toLocaleTimeString()} · {r.goal ?? "blocked"} ·{" "}
                {r.event}
              </p>
            ))}
          </details>
        </>
      )}
      {!!history.length && (
        <details>
          <summary>
            Saved observations · last 20 agent and objective pairs
          </summary>
          {history.map((h) => (
            <p key={h.runId + h.username + h.objective}>
              {h.username} · {h.objective} · {h.samples} observations ·{" "}
              {h.observed} matched changes · {h.expired} unconfirmed ·{" "}
              {h.milestones.length} new milestones
            </p>
          ))}
        </details>
      )}
    </section>
  );
}
