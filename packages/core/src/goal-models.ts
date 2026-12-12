export interface GoalMemory {
  at: number;
  episode: number;
  milestones: string[];
  storage: {
    id: string;
    size: number;
    accessible: boolean;
    seenAt: number;
    slots: { slot: number; item: string; count: number }[];
  }[];
  sources: {
    item: string;
    seenAt: number;
    position?: { x: number; y: number; z: number };
  }[];
}
export interface GoalValidation {
  modelId: string;
  runId: string;
  username: string;
  objective: string;
  started: number;
  at: number;
  episode: number;
  samples: number;
  matched: number;
  recovered: number;
  observed: number;
  expired: number;
  repeats: number;
  durationMs: number;
  milestones: string[];
  outcomes: {
    goal: string;
    failures: number;
    succeeded: boolean;
    at: number;
  }[];
  pending?: {
    goal: string;
    since: number;
    count: number;
    food: number;
    milestones: string[];
  };
  recent: {
    at: number;
    goal: string | null;
    teacher: string | null;
    event: string;
  }[];
}
export interface GoalTrainingParameters {
  network?: "mlp" | "multi" | "state" | "embedding" | "partial" | "candidate";
  balance?: "on" | "off";
  epochs: number;
  batchSize: number;
  width: number;
  layers: number;
  learningRate: number;
  dropout: number;
  hardWeight: number;
  patience: number;
  seed: number;
  threads: number;
  device: "cpu" | "cuda";
}
export interface GoalEpochMetric {
  epoch: number;
  train_loss: number;
  validation_loss: number;
  validation_top1: number | null;
  validation_top3: number | null;
  validation_blocked_accuracy: number;
  elapsed_seconds: number;
}
export interface GoalSplitEvaluation {
  raw_ece?: number;
  prerequisite_error_rate?: number | null;
  ambiguous_accuracy?: number | null;
  ambiguous_rows?: number;
  legal_choice_counts?: Record<
    string,
    { rows: number; correct: number; raw_correct: number; invalid: number }
  >;
  policy_top1?: number | null;
  rows: number;
  actionable_rows?: number;
  blocked_rows?: number;
  loss: number | null;
  top1: number | null;
  top3: number | null;
  raw_top1: number | null;
  raw_invalid_rate: number | null;
  masked_invalid_rate: number | null;
  blocked_accuracy: number | null;
  blocked_precision: number | null;
  blocked_recall: number | null;
  per_goal?: Record<string, { rows: number; accuracy: number | null }>;
  per_objective?: Record<string, { rows: number; accuracy: number | null }>;
  per_world_scenario?: Record<
    string,
    { rows: number; accuracy: number | null }
  >;
  per_family?: Record<
    string,
    {
      rows: number;
      goal_accuracy: number | null;
      selection_accuracy: number | null;
    }
  >;
  defined_case_selection_accuracy?: number | null;
  confusion_matrix?: number[][];
  confusion_labels?: string[];
}
export interface GoalEvaluation {
  best_epoch: number;
  epochs_completed: number;
  parameter_count: number;
  training_seconds: number;
  baseline_validation: GoalSplitEvaluation;
  splits: Record<string, GoalSplitEvaluation>;
  input_overlap: Record<string, number>;
  slot_order_invariant: boolean;
  latency: {
    device: string;
    samples: number;
    median_ms: number;
    p95_ms: number;
    includes: string;
  };
}
export interface GoalModelJob {
  id: string;
  /** Training roadmap stage that owns this model. */
  stageId?: string;
  datasetId: string;
  parentId?: string;
  trainingMode?: "from_scratch" | "fine_tune" | "continue";
  modelVersion: string;
  sourceHash: string;
  parameters: GoalTrainingParameters;
  status: "running" | "completed" | "failed" | "cancelled";
  createdAt: number;
  finishedAt?: number;
  phase?: string;
  error?: string;
  logs: string[];
  metrics: GoalEpochMetric[];
  evaluation?: GoalEvaluation;
  artifacts: string[];
}
export interface GoalModelSnapshot {
  decisionReview?: boolean;
  defaults: GoalTrainingParameters;
  jobs: GoalModelJob[];
}
export interface GoalPrediction {
  raw_goal?: string;
  masked_goal?: string | null;
  teacher_goal?: string | null;
  recovery?: boolean;
  feasibility?: number;
  expected_progress?: number;
  model_version: string;
  objective: string;
  goal: string | null;
  goal_id: number | null;
  status: "actionable" | "complete" | "blocked";
  blocked_probability: number;
  probabilities: Record<string, number>;
  calibrated_confidence?: number | null;
  calibration_samples?: number;
  auxiliary_source?: "mixed" | "synthetic";
  raw_confidence?: number;
  legal_count?: number;
  uncertainty?: number;
  raw_probabilities: Record<string, number>;
  valid_goals: Record<string, boolean>;
  ranked_goals: { goal: string; goal_id: number; probability: number }[];
  latency_ms: number;
}
