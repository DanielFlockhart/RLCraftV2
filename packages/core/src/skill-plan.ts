import type { NetworkId } from "./phase3.js";

export type SkillSettings = {
  travelVersion?: 1 | 2;
  lessonGenerations?: number[];
  network: NetworkId;
  generalist?: boolean;
  continueMixed?: boolean;
  examThreshold?: number;
  regressionTolerance?: number;
  step: number;
  population: number;
  agents: number;
  generations: number;
  ticksPerEpisode: number;
  tickMs: number;
  seed: number;
  sourceRunId?: string;
};
export type SkillPanel =
  "screen" | "confirmA" | "confirmB" | "reference" | "regression";
export type SkillScore = {
  modules?: { wins: number; trials: number }[];
  testedStep?: number;
  runId: string;
  slot: number;
  panel: SkillPanel;
  wins: number;
  trials: number;
};
export type SkillChampion = {
  runId: string;
  slot: number;
  step: number;
  rate: number;
  regressionDelta?: number;
};
export type SkillPlan = {
  id: string;
  settings: SkillSettings;
  threshold: number;
  status:
    "running" | "paused" | "failed" | "cancelled" | "completed" | "unqualified";
  step: number;
  segment: number;
  trained: number;
  retentionStep?: number;
  mixed?: boolean;
  round: number;
  source?: string;
  current?: string;
  champions: SkillChampion[];
  scores: SkillScore[];
  slots: number[];
  selected?: number;
  phase: "train" | SkillPanel;
  error?: string;
  history: { step: number; source: string; scores: SkillScore[] }[];
};
