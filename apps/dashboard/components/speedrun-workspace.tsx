"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Flag, Timer, LockKeyhole, Play } from "lucide-react";
import { DEFAULT_TRAINING_RULES, type Run } from "@mlcraft/core";
import {
  speedrunGate,
  splitNames,
  type Split,
  type SpeedrunReport,
} from "../../../packages/core/src/speedrun";
import { active } from "../lib/training-progress";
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

export function SpeedrunWorkspace({
  online,
  runs,
}: {
  online: boolean;
  runs: Run[];
}) {
  const [report, setReport] = useState<SpeedrunReport | null>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const current = runs.find((r) => r.spec.speedrun && active(r.status));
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
  }, [online, current?.id]);
  async function start() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/control/runs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          stage: "survival",
          component: "pipeline",
          mode: "minecraft",
          backend: "mineflayer",
          speedrun: true,
          agents: 1,
          episodes: 1,
          ticksPerEpisode: 100000,
          tickMs: 100,
          rules: { ...DEFAULT_TRAINING_RULES, keepInventory: false },
        }),
      });
      if (!response.ok)
        throw Error(
          (await response.json()).error ?? "Unable to start speedrun",
        );
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const locked = !online || !report?.ready || !report.trainerAvailable;
  const splits = current
    ? current.timing?.speedrun?.splits
    : report?.best?.splits;
  const status = !online
    ? "Offline"
    : current
      ? current.status
      : report === null
        ? "History unavailable"
        : !report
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
            onClick={start}
          >
            <Play size={14} />
            Start speedrun
          </button>
        </div>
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
            full-game attempts. Only the first timed solo attempt in each
            survival world generation counts.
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
          {!report?.trainerAvailable && (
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
                : !report
                  ? "Loading attempts…"
                  : "No timed attempts yet. Use a fresh survival world, one agent, one episode, an empty inventory and standard damage. Turn off Keep Inventory."}
          </p>
        )}
        {report?.recent.map((a) => (
          <div className={s.row} key={a.id}>
            <Link href={"/?view=training&run=" + a.id}>
              {a.speedrun ? "Speedrun" : "Survival"} · {a.id.slice(0, 8)}
            </Link>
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
