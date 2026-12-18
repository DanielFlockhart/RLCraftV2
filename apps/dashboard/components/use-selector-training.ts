"use client";
import { useState, useEffect } from "react";
import type {
  AgentComposition,
  CurriculumRun,
} from "../../../packages/core/src/curriculum";
import type { SelectorJob } from "../../../packages/core/src/skill-selector";

export const base = "/api/control/curriculum";
export async function readCurriculum<T>(
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await fetch(
    (path.startsWith("/models") ? "/api/control/arbitration" : base) + path,
    {
      cache: "no-store",
      ...(body
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : {}),
    },
  );
  const data = await res.json();
  if (!res.ok) throw Error(data.error ?? "Request failed");
  return data;
}
const read = readCurriculum;

export function useSelectorTraining(
  online: boolean,
  phase: "7A" | "7B" | "10",
) {
  const [supported, support] = useState<boolean>();
  const [models, history] = useState<SelectorJob[]>([]);
  const [configs, load] = useState<AgentComposition[]>([]);
  const [jobs, update] = useState<CurriculumRun[]>([]);
  const [busy, wait] = useState(false);
  const [error, warn] = useState("");
  const [version, refresh] = useState(0);

  useEffect(() => {
    if (!online) return;
    let live = true,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const [catalog, models, configs, runs] = await Promise.all([
          fetch("/api/control/arbitration/catalog", { cache: "no-store" }).then(
            (r) => r.json(),
          ),
          read<SelectorJob[]>("/models"),
          phase === "7A" ? [] : read<AgentComposition[]>("/compositions"),
          read<CurriculumRun[]>("/runs"),
        ]);
        if (live) {
          support(
            phase === "7A"
              ? catalog.selectorContextVersion === 2
              : phase === "7B"
                ? catalog.skillScenarios === true
                : catalog.requiredSelectorUpdate === true && catalog.fullGame === true,
          );
          history(models);
          load(configs);
          update(runs);
        }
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
  }, [online, version, phase]);
  async function act(path: string, body: object = {}) {
    wait(true);
    warn("");
    try {
      await read(path, body);
      refresh((v) => v + 1);
    } catch (e) {
      warn(String(e));
    } finally {
      wait(false);
    }
  }

  return { supported, models, configs, jobs, busy, error, warn, act };
}
