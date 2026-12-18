"use client";
import { stageCode } from "../lib/training-stages";
import { useState, useEffect } from "react";
import { Repeat2, Play, Pause, SkipForward, Square } from "lucide-react";
import type {
  RotationCommand,
  RotationPhase,
  RotationSettings,
  RotationStatus,
} from "../../../packages/core/src/training-rotation";
import styles from "./architecture-map.module.css";

const endpoint = "/api/control/phase3/rotation";
export function useRotation() {
  const [status, setStatus] = useState<RotationStatus>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const res = await fetch(endpoint, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (!controller.signal.aborted) {
          setStatus(data);
          setError("");
        }
      } catch {
        if (!controller.signal.aborted)
          setError("Rotation controller unavailable");
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy]);
  const [actionError, setActionError] = useState("");
  async function act(
    action: RotationCommand,
    settings?: RotationSettings,
    phase?: RotationPhase,
  ) {
    setBusy(true);
    setActionError("");
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, settings, phase }),
      });
      const data = await res.json();
      if (!res.ok) throw Error(data.error ?? "Unable to update rotation");
      setStatus(data);
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return {
    status,
    busy: busy || !!error,
    error: error || actionError || status?.error,
    act,
  };
}
function remaining(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
}
export function RotationControls({
  status,
  busy,
  error,
  act,
}: ReturnType<typeof useRotation>) {
  const [draft, edit] = useState<RotationSettings>();
  const settings = draft ?? status?.settings ?? { minutes: 120, parallel: 2 };
  const stopped = !status || status.state === "stopped";
  const valid =
    Number.isInteger(settings.minutes) &&
    settings.minutes >= 1 &&
    settings.minutes <= 1440;
  const changed =
    draft &&
    (settings.minutes !== status?.settings.minutes ||
      settings.parallel !== status?.settings.parallel);
  return (
    <div className={styles.rotation}>
      <div className={styles.actions}>
        <label>
          Base minutes per phase
          <input
            type="number"
            min="1"
            max="1440"
            value={settings.minutes || ""}
            onChange={(e) =>
              edit({ ...settings, minutes: Number(e.target.value) })
            }
          />
        </label>
        <label>
          Parallel phases
          <select
            value={settings.parallel}
            onChange={(e) =>
              edit({ ...settings, parallel: e.target.value === "2" ? 2 : 1 })
            }
          >
            <option value="1">1</option>
            <option value="2">2</option>
          </select>
        </label>
        {stopped ? (
          <button
            className="primary"
            disabled={!status || busy || !valid}
            onClick={() => void act("start", settings)}
          >
            <Repeat2 size={16} /> Run Breadth-First Training
          </button>
        ) : (
          <>
            {changed && (
              <button
                className="primary"
                disabled={busy || !valid}
                onClick={() => void act("configure", settings)}
              >
                Apply at next switch
              </button>
            )}
            {status.state === "paused" ? (
              <button
                className="primary"
                disabled={busy || !status.current.length}
                onClick={() => void act("resume")}
              >
                <Play size={14} />
                Resume
              </button>
            ) : (
              <button
                className="secondary"
                disabled={
                  busy ||
                  !["running", "switching", "starting"].includes(status.state)
                }
                onClick={() => void act("pause")}
              >
                <Pause size={14} />
                Pause
              </button>
            )}
            <button
              className="secondary"
              disabled={busy || status.state !== "running"}
              onClick={() => void act("next")}
            >
              <SkipForward size={14} />
              {status.current.length === 2 ? "Advance both" : "Next phase"}
            </button>
            <button
              className="secondary"
              disabled={busy || status.state === "stopping"}
              onClick={() => void act("stop")}
            >
              <Square size={13} />
              Stop
            </button>
          </>
        )}
      </div>
      <div className={styles.queue}>
        Progress-based scheduling gives improving phases up to twice the base
        time and consistent passes up to three times the base. Stalled lessons
        get half a turn for corrective practice. Each server switches
        independently.
      </div>
      {!stopped && (
        <div className={styles.queue}>
          <strong>
            Loop {status.round} · {status.state}
          </strong>
          {status.current.map((i) => (
            <span key={i.phase}>
              {stageCode(i.phase)} · {i.status} · {remaining(i.remainingMs)}{" "}
              left
              {i.allocation && (
                <>
                  {" "}
                  · {i.allocation.minutes} min ({i.allocation.kind}
                  {i.allocation.reason && ` · ${i.allocation.reason}`}
                  {i.allocation.target && ` · ${i.allocation.target}`})
                </>
              )}
            </span>
          ))}
          <span>
            Next ·{" "}
            {status.next.map(stageCode).join(" / ") || "No eligible phases"}
          </span>
        </div>
      )}
      {status?.suspended &&
        (Object.keys(status.suspended) as RotationPhase[]).map((phase) => (
          <div className={styles.actions} key={phase}>
            <span role="alert">
              {stageCode(phase)} suspended after repeated errors ·{" "}
              {status.suspended?.[phase]?.reason}
            </span>
            <button
              className="secondary"
              disabled={busy || status.current.some((t) => t.phase === phase)}
              onClick={() => void act("retry", undefined, phase)}
            >
              Return {stageCode(phase)} to rotation
            </button>
          </div>
        ))}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
