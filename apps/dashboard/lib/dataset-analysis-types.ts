import type { DatasetJob, DatasetSplit } from "@mlcraft/core";
export type Counts = Record<string, number>;
export type InventoryLocation = "carried" | "known" | "accessible";
export interface ItemSummary {
  rows: number;
  stacks: number;
  quantity: number;
  first_index: number;
  goals: Counts;
}
export interface ContextSummary {
  count: number;
  mean: number | null;
  min: number | null;
  max: number | null;
  stddev: number | null;
  true: number;
  false: number;
  unknown: number;
  missing: number;
  other: number;
  histogram: Counts;
}
export interface SplitSummary {
  rows: number;
  lines: number;
  bytes: number;
  malformed: number;
  invalid_stacks: number;
  invalid_labels: number;
  goals: Counts;
  objectives: Counts;
  statuses: Counts;
  stages: Counts;
  profiles: Counts;
  families: Counts;
  scenarios: Counts;
  schemas: Counts;
  first_goals: Counts;
  inventory: Record<InventoryLocation, Record<string, ItemSummary>>;
  occupancy: Counts;
  stored_occupancy: Counts;
  storage_count: Counts;
  accessible_storage_count: Counts;
  rows_with_storage: number;
  rows_with_inaccessible_storage: number;
  catalog_rows: number;
  confidence: Counts;
  valid_goal_count: Counts;
  context: Record<string, ContextSummary>;
  sha256: string;
  hash_matches: boolean | null;
  expected_rows: number | null;
}
export interface AnalysisReport {
  version: number;
  dataset_id: string;
  generator: string;
  generator_version: string;
  source_hash: string;
  created_at: string;
  mode: "full";
  metadata: {
    goals?: string[] | Record<string, number>;
    items?: string[];
    inventory_schema?: { item_stack_limits?: Counts };
    coverage?: Record<
      string,
      { required_cases: number; covered_cases: number; missing_cases: string[] }
    >;
  };
  splits: Partial<Record<DatasetSplit, SplitSummary>>;
}
export interface AnalysisState {
  status: "idle" | "running" | "completed" | "failed";
  job: Omit<DatasetJob, "logs">;
  scanned: number;
  total: number;
  split?: string;
  split_rows?: number;
  error?: string;
  report?: AnalysisReport;
}
