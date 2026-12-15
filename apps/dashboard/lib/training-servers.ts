import type { Snapshot } from "@mlcraft/core";
import { secondaryPhase } from "../../../packages/core/src/training-rotation";
import type { SkillPlan } from "../../../packages/core/src/skill-plan";

export function trainingHistory(
  primary: SkillPlan[] | null,
  mining: SkillPlan[] | null | undefined,
) {
  if (mining === undefined) return primary;
  // A copied plan has the same UUID on both controllers. Prefer the owner.
  const remote = (mining ?? []).filter((p) =>
    secondaryPhase(p.settings.network.slice(0, 2)),
  );
  const owned = new Set(remote.map((p) => p.settings.network));
  return [
    ...remote,
    ...(primary ?? []).filter(
      (p) => p.settings.network !== "3C.1" && !owned.has(p.settings.network),
    ),
  ];
}

// Combine only fleet data. Server logs, world settings and commands stay local.
export function combinedSnapshot(
  primary?: Snapshot,
  mining?: Snapshot,
): Snapshot | undefined {
  if (!primary || !mining) return primary ?? mining;
  const ids = new Set(mining.runs.map((r) => r.id));
  const runs = [
    ...mining.runs,
    ...primary.runs.filter((r) => !ids.has(r.id)),
  ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const a = primary.capacity,
    b = mining.capacity;
  return {
    ...primary,
    runs,
    agents: [
      ...primary.agents.filter((x) => !ids.has(x.runId)),
      ...mining.agents,
    ],
    metrics: [
      ...primary.metrics.filter((x) => !ids.has(x.runId)),
      ...mining.metrics,
    ].sort((a, b) => a.at - b.at),
    capacity: {
      activeRuns: a.activeRuns + b.activeRuns,
      maxRuns: a.maxRuns + b.maxRuns,
      activeAgents: a.activeAgents + b.activeAgents,
      maxAgents: a.maxAgents + b.maxAgents,
    },
  };
}
