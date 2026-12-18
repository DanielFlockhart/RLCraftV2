import type { SkillResult } from "./interaction.js";
import type { GoalMemory } from "./goal-models.js";

export const memoryStages = {
  phase5a: [
    "Local spatial mapping",
    "Track known occupancy in a 33 × 17 × 33 local volume.",
  ],
  phase5b: [
    "Location memory",
    "Remember distinct resources, workstations, portals and named places.",
  ],
  phase5c: [
    "Navigation graph",
    "Return waypoints using observed paths and traversal costs.",
  ],
  phase5d: [
    "Frontier exploration",
    "Rank unexplored boundaries by novelty, travel cost and risk.",
  ],
  phase5e: [
    "Environmental risk",
    "Track hazards and decay temporary risk after incidents.",
  ],
  phase5f: [
    "Spatial representation",
    "Encode local occupancy and adjacent landmarks for route estimates.",
  ],
  phase6a: [
    "Working memory",
    "Maintain the task, recent events and interrupted steps.",
  ],
  phase6b: [
    "Episodic memory",
    "Record attempted skills, outcomes and state changes.",
  ],
  phase6c: [
    "Semantic knowledge",
    "Inspect recipes, substitutes and milestone prerequisites.",
  ],
  phase6d: [
    "Memory retrieval",
    "Retrieve up to eight experiences for the active decision.",
  ],
  phase6e: [
    "Consolidation",
    "Summarise repeated experiences and protect rare outcomes.",
  ],
  phase6f: [
    "Memory fusion",
    "Combine the current query and retrieved experiences using attention.",
  ],
  phase7a: [
    "State transitions",
    "Predict inventory changes and the next observed state.",
  ],
  phase7b: [
    "Skill feasibility",
    "Estimate success probability and failure causes.",
  ],
  phase7c: [
    "Execution cost",
    "Estimate duration and consumption before acting.",
  ],
  phase7d: ["Risk prediction", "Estimate health loss and interruption risk."],
  phase7e: ["Objective value", "Estimate expected progress toward a goal."],
  phase7f: [
    "Predictive simulation",
    "Compare up to five steps while tracking uncertainty.",
  ],
  phase8a: [
    "Objective decomposition",
    "Resolve prerequisites, quantities and batch sizes.",
  ],
  phase8b: [
    "Candidate plans",
    "Search alternative sources and recipes within a bounded budget.",
  ],
  phase8c: [
    "Plan scoring",
    "Compare safety, feasibility, progress, cost and information gain.",
  ],
  phase8d: [
    "Execution tracking",
    "Inspect verified progress or run a supported preview pilot.",
  ],
  phase8e: [
    "Recovery",
    "Reobserve failed targets and replan around repeated failures.",
  ],
  phase8f: [
    "Learned ranking",
    "Compare predicted plan utility against deterministic ranking.",
  ],
  phase8g: [
    "Long-horizon progression",
    "Follow milestone sequences and evaluate prerequisite coverage.",
  ],
} as const;
export type MemoryStage = keyof typeof memoryStages;
export type Point = { x: number; y: number; z: number };
export type Landmark = Point & {
  id: string;
  dimension: string;
  kind: string;
  item: string;
  at: number;
  confidence: number;
  risk: number;
  label?: string;
  quantity?: number;
  block?: string;
  depleted?: boolean;
};
export type SpatialMap = {
  locations: Landmark[];
  cells: Record<string, number>;
  edges: Record<
    string,
    {
      from: string;
      to: string;
      distance: number;
      ms: number;
      visits: number;
      failures: number;
      at: number;
      mode: string;
    }
  >;
  last?: string;
  position?: Point;
  dimension?: string;
  frontiers: (Point & { score: number })[];
};
export type ActionContext = {
  item: string;
  objective: string;
  skill: string;
  quantity: number;
  tool?: string;
  workstation?: string;
  stationReady: boolean;
  needs: Record<string, number>;
  inventory: Record<string, number>;
};
export type Experience = {
  context?: ActionContext;
  goalLabel?: string;
  observedAt?: number;
  goalInput?: Record<string, unknown>;
  memoryInput?: { model: string; features: number[] };
  id: string;
  at: number;
  world: string;
  episode: number;
  objective: string;
  skill: string;
  item: string;
  target?: string;
  result: SkillResult;
  progress: number;
  before: Record<string, number>;
  after: Record<string, number>;
  health?: number;
  healthDelta?: number;
  foodDelta?: number;
  verified: boolean;
  source: string;
  checkpoint?: string;
  origin?: string;
  prediction?: OutcomePrediction;
  features: number[];
  sequence?: number[][];
  map?: number[];
  utility?: number;
};
export type MemoryQuery = {
  objective: string;
  item?: string;
  target?: string;
  skill?: string;
};
export type OutcomePrediction = {
  success: number;
  seconds: number;
  risk: number;
  progress: number;
  uncertainty: number;
  samples: number;
  inventory: Record<string, number>;
  health?: number;
  food?: number;
  failures: Record<string, number>;
  utility?: number;
};
export type PlanStep = {
  id: string;
  parent?: string;
  skill: string;
  item: string;
  quantity: number;
  needs: Record<string, number>;
  target?: string;
  why: string;
  blocked?: string;
  prediction: OutcomePrediction;
  waypoints?: Point[];
  station?: string;
};
export type Plan = {
  id: string;
  objective: string;
  steps: PlanStep[];
  score: number;
  explanation: string;
  status: "ready" | "partial" | "blocked" | "completed";
  simulation: {
    health?: number;
    food?: number;
    inventoryDelta: Record<string, number>;
    duration: number;
    success: number;
    risk: number;
    uncertainty: number;
    steps: number;
    stop: string;
  };
  expanded: number;
};
export type PlanExecution = {
  state:
    | "proposed"
    | "ready"
    | "executing"
    | "verifying"
    | "paused"
    | "replanning"
    | "blocked"
    | "completed"
    | "stopped";
  step?: PlanStep;
  attempt?: string;
  since: number;
  reason?: string;
};
export type AgentMemory = {
  version: 1;
  id: string;
  runId: string;
  username: string;
  world: string;
  profile: string;
  episode: number;
  at: number;
  objective: string;
  amount: number;
  inventory: Record<string, number>;
  known: boolean;
  health?: number;
  food?: number;
  map: SpatialMap;
  goal?: GoalMemory;
  events: { at: number; text: string }[];
  recent: number[][];
  history: number[][];
  failures: Record<string, number>;
  plans: Plan[];
  execution: PlanExecution;
  pilot: boolean;
  watch: boolean;
  weights: number[];
  retries: number;
  goalModel?: string;
  recommendation?: string;
  goalEstimate?: { feasibility: number; progress: number };
  previewMode?: "mining" | "skills";
  operation?: string;
  selector?: string;
  goalScores?: Record<string, number>;
  transferred?: number;
  pilotSteps?: number;
  model?: string;
  embedding?: number[];
  learned?: Record<string, OutcomePrediction>;
  retrieved?: string[];
  error?: string;
};
export const defaults = [0.3, 0.25, 0.2, 0.1, 0.1, 0.05];
export const benchmarks = [
  ["Retrieve stored wood", "item:oak_log"],
  ["Return to waypoint", "return_waypoint"],
  ["Collect wood", "wood"],
  ["Make a crafting table", "table"],
  ["Make a wooden pickaxe", "item:wooden_pickaxe"],
  ["Make a stone pickaxe", "stone-pick"],
  ["Obtain iron", "iron"],
  ["Establish base storage", "item:chest"],
  ["Find a portal", "see-portal"],
  ["Reach a fortress", "fortress"],
  ["Complete survival", "survival_complete"],
] as const;
