"use client";
import { useEffect, useState } from "react";
import type { Run } from "@mlcraft/core";
import { readLessonStats, type LessonStats } from "../lib/skill-lesson-stats";

type Snapshot = { version: string; data?: LessonStats; error?: boolean };
async function artifact(id: string, file: string, signal: AbortSignal) {
  const response = await fetch(
    "/api/control/runs/" + id + "/artifacts/" + file + ".jsonl",
    { cache: "no-store", signal },
  );
  if (response.status === 404) return "";
  if (!response.ok) throw Error("History unavailable");
  return response.text();
}

export function useLessonHistory(
  runs: Run[],
  online: boolean,
  fitnessOnly = false,
) {
  const [cache, setCache] = useState<Record<string, Snapshot>>({});
  // Refresh only when the worker advances. Cache completed segments across polls.
  const key = JSON.stringify(
    runs.map((r) => [r.id, r.episode + "/" + r.status]),
  );
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const work = JSON.parse(key) as [string, string][];
    async function load() {
      while (!controller.signal.aborted) {
        const next = work.shift();
        if (!next) return;
        const [id, version] = next;
        if (cache[id]?.version === version) continue;
        try {
          const [trials, evolution] = await Promise.all([
            fitnessOnly
              ? ""
              : artifact(id, "interaction-trials", controller.signal),
            artifact(id, "evolution", controller.signal),
          ]);
          if (controller.signal.aborted) return;
          const data = readLessonStats(trials, evolution);
          setCache((old) => ({ ...old, [id]: { version, data } }));
        } catch {
          if (!controller.signal.aborted)
            setCache((old) => ({
              ...old,
              [id]: { version, error: true, data: old[id]?.data },
            }));
        }
      }
    }
    const workers = Math.min(work.length, 3);
    for (let i = 0; i < workers; i++) void load();
    return () => controller.abort();
  }, [key, online, fitnessOnly]);
  return cache;
}
