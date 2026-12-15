"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { Snapshot } from "@mlcraft/core";
import {
  active,
  sessionName,
  trialCount,
  runStage,
  components,
  isTrainer,
} from "../lib/training-progress";
import { trainingStages } from "../lib/training-stages";
import { MinecraftIcon } from "./minecraft-icon";
import styles from "./training-servers.module.css";

export function useControllerSnapshot(prefix: "" | "mining/") {
  const [state, setState] = useState<{ data?: Snapshot; configured?: boolean }>(
    {},
  );
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const res = await fetch("/api/control/" + prefix + "snapshot", {
          signal,
          cache: "no-store",
        });
        if (res.status === 204 && prefix) {
          setState({ configured: false });
          return;
        }
        if (!res.ok) throw Error("Controller offline");
        const data: Snapshot = await res.json();
        if (!signal?.aborted) setState({ data, configured: true });
      } catch {
        if (!signal?.aborted) setState({ configured: true });
      }
    },
    [prefix],
  );
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      await refresh(controller.signal);
      if (!controller.signal.aborted) timer = setTimeout(poll, 2000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [refresh]);
  return { ...state, refresh };
}

export function TrainingServers({
  primary,
  mining,
  selected,
}: {
  primary?: Snapshot;
  mining?: Snapshot;
  selected?: "3c" | "3d";
}) {
  return (
    <nav className={styles.servers} aria-label="Training servers">
      {(["3d", "3c"] as const).map((id) => {
        const data = id === "3c" ? mining : primary;
        const run = data?.runs.find(
          (r) => !r.spec.simulation && active(r.status),
        );
        const host = data?.hostMetrics.at(-1);
        const phase = run && runStage(run);
        const stage = trainingStages.find((s) => s.id === phase);
        const label =
          stage && isTrainer(stage.id)
            ? stage.code + " · " + components[stage.id][0]
            : id === "3c"
              ? "Secondary server"
              : "Primary server";
        return (
          <div key={id} className={styles.card} data-selected={selected === id}>
            <MinecraftIcon
              name={
                stage?.icon ?? (id === "3c" ? "iron_pickaxe" : "iron_sword")
              }
              size={28}
            />
            <div>
              <Link
                href={
                  stage
                    ? "/?view=training&stage=" + stage.id
                    : "/?view=architecture"
                }
              >
                {label}
              </Link>{" "}
              <span
                className={styles.state}
                data-live={data?.server.status === "running"}
              >
                {data ? (run?.status ?? data.server.status) : "Offline"}
              </span>
              <p>
                {data
                  ? [
                      data.capacity.activeAgents + " agents",
                      run && sessionName(run),
                      run && trialCount(run),
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : "Controller unavailable"}
              </p>
              {host && (
                <p>
                  Controller · {Math.round(host.memoryMb)} MB ·{" "}
                  {host.cpuPercent.toFixed(1)}% CPU
                </p>
              )}
            </div>
            <Link
              aria-current={selected === id ? "page" : undefined}
              aria-label={label + " server and logs"}
              className="secondary"
              href={"/?view=server&server=" + id}
            >
              Server &amp; logs
            </Link>
          </div>
        );
      })}
    </nav>
  );
}
