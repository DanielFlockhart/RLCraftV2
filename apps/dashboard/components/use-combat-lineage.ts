"use client";

import { useEffect, useState } from "react";
import type { Run } from "@mlcraft/core";
import {
  combatRecords,
  type CombatRecord,
} from "../../../packages/core/src/combat-lineage";
import type { CombatHistory } from "../lib/combat-training-state";

interface ModelIndex {
  checkpointRunIds: string[];
  training?: CombatRecord[];
}

export function useCombatLineage(runs: Run[], online: boolean): CombatHistory {
  const [index, setIndex] = useState<ModelIndex>();
  const recent = combatRecords(runs);
  const key = recent
    .map((r) => [r.id, r.status, r.generation].join(":"))
    .join("|");
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const response = await fetch("/api/control/phase3d/saved-models", {
          signal: controller.signal,
          cache: "no-store",
        });
        if (!response.ok) throw new Error("Combat history unavailable");
        const data: ModelIndex = await response.json();
        if (!controller.signal.aborted) setIndex(data);
      } catch {
        if (!controller.signal.aborted) setIndex(undefined);
      }
      if (!controller.signal.aborted) timer = setTimeout(refresh, 30000);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [key, online]);
  const seen = new Set(recent.map((r) => r.id));
  return {
    records: [
      ...recent,
      ...(index?.training ?? []).filter((r) => !("skill" in r && r.skill) && !seen.has(r.id)),
    ],
    saved: index ? new Set(index.checkpointRunIds) : undefined,
    supported: !!index?.training,
  };
}
