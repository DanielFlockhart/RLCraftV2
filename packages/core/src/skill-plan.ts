import type { NetworkId } from "./phase3.js";

export type SkillSettings = {
  skillVersion?: 1 | 2;
  motorVersion?: 1 | 2;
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
export type SkillPanel = import("./neat-review.js").ReviewPanel;
export type SkillScore = {
  hotbar?: Record<number, { wins: number; trials: number }>;
  exercises?: Record<number, { wins: number; trials: number }>;
  modules?: { wins: number; trials: number }[];
  testedStep?: number;
  repeat?: boolean;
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
  /** Requested by the operator, applied between workers. */
  nextRequested?: boolean;
  previousRequested?: boolean;
  pendingAgents?: number;
  /** A controller advertises new controls without changing persisted plans. */
  controlsVersion?: 2;
  retention?: Record<number, {
    round: number;
    delta: number;
    repeat?: number;
    practice: boolean;
    exercise?: number;
    exercises?: number[];
    reference: string;
    challenger: string;
  }>;
  repeatCheck?: boolean;
  adaptivePractice?: boolean;
  sharedScreen?: boolean;
  reviewSpacing?: 2;
  trainingFlat?: boolean;
  revision?: number;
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
  retryAt?: number;
  retryRequested?: boolean;
  history: { step: number; source: string; scores: SkillScore[] }[];
};
