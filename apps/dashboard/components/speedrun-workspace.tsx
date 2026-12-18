"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Flag, Timer, LockKeyhole, Play } from "lucide-react";
import { speedGameLesson } from "../../../packages/core/src/curriculum";
import type { SelectorJob } from "../../../packages/core/src/skill-selector";
import {
  speedrunGate,
  splitNames,
  type Split,
  type SpeedrunReport,
} from "../../../packages/core/src/speedrun";
type SpeedState = SpeedrunReport & {
  agents?: {
    id: string;
    name: string;
    report: Omit<SpeedrunReport, "trainerAvailable">;
  }[];
  busy?: boolean;
  latest?: {
    id: string;
    agent: string;
    status: string;
    reason?: string;
    model?: SelectorJob;
    splits?: Partial<Record<Split, number>>;
  };
};
import s from "./curriculum.module.css";

function time(ms?: number) {
  if (ms === undefined) return "—";
  ms = Math.round(ms);
  return (
    [
      Math.floor(ms / 3600000),
      Math.floor(ms / 60000) % 60,
      Math.floor(ms / 1000) % 60,
    ]
      .map((n) => String(n).padStart(2, "0"))
      .join(":") +
    "." +
    String(ms % 1000).padStart(3, "0")
  );
}

export function SpeedrunWorkspace({ online }: { online: boolean }) {
  const [state, setReport] = useState<SpeedState | null>();
  const [selection, select] = useState("");
  const [version, refreshNow] = useState(0);
  const chosen =
    state?.agents?.find((a) => a.id === selection) ??
    (!selection ? state?.agents?.[0] : undefined);
  const report = state === null ? null : chosen?.report;
  const latest = state?.latest;
  const current =
    latest && ["running", "paused"].includes(latest.status)
      ? latest
      : undefined;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/control/speedruns", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!controller.signal.aborted) setReport(data);
      } catch {
        if (!controller.signal.aborted) setReport(null);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refresh, 10000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, version]);
  async function submit(route: string, payload: object = {}) {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/control/" + route, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok)
        throw Error(
          (await response.json()).error ?? "Unable to start speedrun",
        );
      setReport(undefined);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
      refreshNow((v) => v + 1);
    }
  }
  const locked =
    !online || !report?.ready || !state?.trainerAvailable || !!state.busy;
  const splits = current ? current.splits : report?.best?.splits;
  const status = !online
    ? "Offline"
    : current
      ? current.status
      : state?.busy
        ? "Busy"
        : report === null
          ? "History unavailable"
          : !state
            ? "Loading"
            : locked
              ? "Locked"
              : "Ready";
  return (
    <div className={s.workspace}>
      <section className={s.banner}>
        <div className={s.line}>
          <Timer size={20} />
          <h3>Fastest verified finish</h3>
          <span className={s.pill}>
            {locked && <LockKeyhole size={13} />}
            {status}
          </span>
        </div>
        <p>
          Beat the game in the shortest elapsed time. The clock starts on the
          first playable tick and stops at the server’s win event after a
          credited dragon defeat.
        </p>
        <label>
          Frozen agent
          <select
            value={chosen?.id ?? ""}
            disabled={busy || !!current}
            onChange={(e) => select(e.target.value)}
          >
            {!chosen && <option value="">Choose a saved agent</option>}
            {state?.agents?.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.report.wins}/10 wins
              </option>
            ))}
          </select>
        </label>
        {state && !state.agents?.length && (
          <p>
            {state.agents
              ? "Save an agent with a trained selector and at least two skills in Phase 9."
              : "Update the control service to enable speed training."}
          </p>
        )}
        <p>
          One fresh world trains a new selector candidate. The original agent
          stays frozen.
        </p>
        <div className={s.stats}>
          <div>
            <small>Verified wins</small>
            <strong>
              {report ? report.wins + " / " + speedrunGate.window : "—"}
            </strong>
          </div>
          <div>
            <small>Best time</small>
            <strong>{time(report?.best?.time)}</strong>
          </div>
          <div>
            <small>Median time</small>
            <strong>{time(report?.medianMs)}</strong>
          </div>
        </div>
        <div className={s.line}>
          <Link href="/?view=training&stage=phase11">
            ← Sticking point detection
          </Link>
          <span className={s.pill}>Phase 12</span>
          <button
            className={s.primary}
            disabled={locked || busy || !!current}
            onClick={() =>
              submit("curriculum/runs", {
                composition: chosen?.id,
                lesson: speedGameLesson,
                mode: "End-to-end",
                agents: 1,
                trials: 1,
                difficulty: 4,
                ticks: 100000,
                seed: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
              })
            }
          >
            <Play size={14} />
            Train speed selector
          </button>
        </div>
        {state?.busy && !current && (
          <p>
            Waiting for the simulation server, curriculum or selector trainer.
          </p>
        )}
        {latest && (
          <div className={s.line}>
            <strong>
              Latest attempt · {latest.agent} · {latest.status}
            </strong>
            {latest.reason && <span>{latest.reason}</span>}
            {latest.model?.status === "completed" && (
              <Link
                href={
                  "/?view=training&stage=phase4r&configure=1&selector=" +
                  latest.model.id
                }
              >
                Candidate {latest.model.id.slice(0, 8)} · reward{" "}
                {latest.model.meanReward?.toFixed(4)} ↗
              </Link>
            )}
            {current && (
              <button
                disabled={busy || !online}
                onClick={() =>
                  submit(
                    current.model?.status === "running"
                      ? "arbitration/models/" + current.model.id + "/cancel"
                      : "curriculum/runs/" + current.id + "/cancel",
                  )
                }
              >
                Cancel
              </button>
            )}
            {latest.status === "paused" && (
              <button
                disabled={busy || !online}
                onClick={() =>
                  submit("curriculum/runs/" + latest.id + "/resume")
                }
              >
                Resume
              </button>
            )}
            {!current &&
              latest.model &&
              ["failed", "cancelled", "interrupted"].includes(
                latest.model.status,
              ) && (
                <button
                  disabled={busy || !online || state?.busy}
                  onClick={() =>
                    submit("arbitration/models", {
                      kind: "selector-rl",
                      runs: [latest.id],
                    })
                  }
                >
                  Retry selector update
                </button>
              )}
          </div>
        )}
        {error && (
          <p className={s.problem} role="alert">
            {error}
          </p>
        )}
      </section>
      <div className={s.grid}>
        <section className={s.card}>
          <h3>Consistency check</h3>
          <p>
            Win at least {speedrunGate.wins} of the last {speedrunGate.window}{" "}
            full-game attempts by this saved agent. Only the first timed solo
            attempt in each survival world generation counts.
          </p>
          <div className={s.bar}>
            <i
              style={{
                width: (100 * (report?.wins ?? 0)) / speedrunGate.window + "%",
              }}
            />
          </div>
          <div className={s.line}>
            <span>
              {report?.ready
                ? "Consistency verified"
                : report
                  ? report.recent.length +
                    " / " +
                    speedrunGate.window +
                    " attempts recorded"
                  : "Awaiting run history"}
            </span>
            <Link href="/?view=training&stage=phase10">
              Full-game training ↗
            </Link>
          </div>
          {!state?.trainerAvailable && (
            <p>Speed training requires the Phase 10 full-game trainer.</p>
          )}
        </section>
        <section className={s.card}>
          <div className={s.line}>
            <h3>{current ? "Live splits" : "Best run splits"}</h3>
            <Flag size={17} />
          </div>
          {(Object.keys(splitNames) as Split[]).map((key) => (
            <div className={s.line} key={key}>
              <span>{splitNames[key]}</span>
              <small>{time(splits?.[key])}</small>
            </div>
          ))}
          <p>
            Only finish time earns reward. Splits show where the agent can save
            time. Unfinished runs earn zero.
          </p>
        </section>
      </div>
      <section className={s.card}>
        <div className={s.line}>
          <h3>Last ten attempts</h3>
          <Link href="/?view=progress">Game progress ↗</Link>
        </div>
        {!report?.recent.length && (
          <p>
            {!online
              ? "Connect to the control service to see attempts."
              : report === null
                ? "Could not load timed attempts."
                : !state
                  ? "Loading attempts…"
                  : "Use Phase 10 full-game training to collect verified survival attempts for this agent."}
          </p>
        )}
        {report?.recent.map((a) => (
          <div className={s.row} key={a.id}>
            <span>
              {a.speedrun ? "Speedrun" : "Survival"} · {a.id.slice(0, 8)}
            </span>
            <small>{new Date(a.startedAt).toLocaleString()}</small>
            <strong>
              {a.time === undefined ? "Did not finish" : time(a.time)}
            </strong>
          </div>
        ))}
      </section>
    </div>
  );
}
