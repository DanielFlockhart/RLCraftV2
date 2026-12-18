import type { RunStatus, RunSpec } from "./index.js";
import type { SpeedrunClock } from "./speedrun.js";
export type SavedController = Pick<
  RunSpec,
  "stage" | "skill" | "motor" | "interaction" | "combat" | "locomotion"
> & { id: string; hash: string };
export const architectureVersion = "survival-v2";
export type RandomArchitecture = {
  version: typeof architectureVersion;
  seed: number;
};
export interface SurvivalIntent {
  goal: string;
  skill: string;
  item: string;
  target?: { x: number; y: number; z: number };
  forecast: number;
  ranking: import("./phase3.js").NetworkId[];
  selector: import("./arbitration.js").ArbitrationModel;
}
export type SimulationSource = {
  id: string;
  name: string;
  random?: RandomArchitecture;
  controllers?: SavedController[];
};
export type SimulationTag = {
  fullGame?: { speedrun?: boolean; composition: import("./curriculum.js").AgentComposition; ticks: number };
  batch: string;
  source: string;
  offset: number;
  agent: SimulationSource;
};
export interface Simulation {
  id: string;
  name: string;
  created: number;
  updated: number;
  status: RunStatus;
  reason?: string;
  kind: "survival";
  agents: SimulationSource[];
  repeats: number;
  seed: number;
  cursor: number;
  child?: string;
}
export type GameReward = {
  id: keyof typeof import("./game-rewards.json");
  tick: number;
  source: "inventory" | "dimension" | "advancement";
  evidence: string;
};
export type SimulationTrial = {
  progress?: GameReward[];
  creditsMs?: number;
  agent: string;
  trial: number;
  seed: number;
  child: string;
  generation: string;
  success: boolean;
  ms: number;
  steps: number;
  deaths: number;
  netherMs?: number;
  endMs?: number;
  dragonMs?: number;
  failure?: string;
  milestones?: Record<string, number>;
};
export type SimulationSummary = {
  agent: string;
  count: number;
  wins: number;
  meanMs: number;
  bestMs: number | null;
  nether: number;
  end: number;
  dragons: number;
  deaths: number;
};
export type SimulationDetails = {
  batch: Simulation;
  summary: SimulationSummary[];
  failures: { agent: string; failure: string; count: number }[];
};
export type SimulationCatalog = {
  dedicatedServer: boolean;
  agents: { id: string; name: string; detail: string }[];
};
export const simulationActive = (s: RunStatus) =>
  ["running", "paused", "queued", "pausing"].includes(s);
export function nextAttempt(b: Simulation) {
  const offset = Math.floor(b.cursor / b.agents.length);
  if (offset >= b.repeats) return;
  const agent = b.agents[b.cursor % b.agents.length];
  // Minecraft treats 0 as a request for a nondeterministic seed.
  const seed = 1 + ((b.seed - 1 + (offset % 2147483646) * 7919) % 2147483646);
  return { seed, tag: { batch: b.id, source: agent.id, offset, agent } };
}
export function survivalResult(
  tag: SimulationTag,
  child: string,
  generation: string,
  seed: number,
  clock: SpeedrunClock,
  elapsed: number,
  deaths: number,
  steps: number,
): SimulationTrial {
  const {
    ["enter-nether"]: netherMs,
    ["enter-end"]: endMs,
    ["kill-dragon"]: dragonMs,
    credits,
  } = clock.splits;
  const success =
    credits !== undefined &&
    credits > 0 &&
    dragonMs !== undefined &&
    endMs !== undefined &&
    credits >= dragonMs &&
    dragonMs >= endMs &&
    endMs >= 0;
  return {
    agent: tag.source,
    trial: tag.offset + 1,
    child,
    generation,
    seed,
    netherMs,
    endMs,
    dragonMs,
    success,
    ms: success ? credits : elapsed,
    ...(tag.fullGame ? { creditsMs: credits, progress: [] } : {}),
    deaths,
    steps,
    failure: success
      ? undefined
      : dragonMs !== undefined
        ? "Dragon defeated"
        : endMs !== undefined
          ? "The End"
          : netherMs !== undefined
            ? "Nether"
            : "Overworld",
  };
}
