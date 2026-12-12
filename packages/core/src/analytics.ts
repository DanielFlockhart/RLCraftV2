export const sources = [
  "runs",
  "telemetry",
  "episodes",
  "trials",
  "evolution",
  "agents",
  "skills",
  "models",
  "epochs",
  "datasets",
  "families",
  "progress",
  "transitions",
  "host",
] as const;
export type Source = (typeof sources)[number];
export type Row = Record<string, string | number>;
export const charts = [
  "line",
  "bar",
  "scatter",
  "histogram",
  "box",
  "heatmap",
] as const;
export const aggregates = [
  "mean",
  "median",
  "sum",
  "min",
  "max",
  "count",
] as const;
export const dimensions = [
  "stage",
  "mode",
  "backend",
  "session",
  "difficulty",
  "world",
  "split",
  "status",
  "run",
  "agent",
  "model",
  "dataset",
  "milestone",
  "previous",
  "transition",
  "resume",
  "family",
  "reason",
  "kind",
  "scenario",
  "objective",
  "seed",
  "plan",
] as const;
export type Analysis = {
  source: Source;
  filters: Record<string, string>;
  from?: number;
  to?: number;
  x: string;
  y: string;
  group: string;
  chart: (typeof charts)[number];
  aggregate: (typeof aggregates)[number];
  baseline?: string;
  candidate?: string;
  offset?: number;
  bucket?: string;
  series?: string;
};
export type IndexStatus = {
  done: number;
  total: number;
  at: number;
  skipped: number;
  missing: number;
  error?: string;
};
export type Stats = {
  n: number;
  mean: number;
  median: number;
  min: number;
  max: number;
  p05: number;
  p95: number;
  q1: number;
  q3: number;
  sd: number | null;
  ci: number | null;
  outliers: number;
};
export type Point = {
  x: string | number;
  series: string;
  value: number;
  n: number;
  box?: Stats;
};
export type Report = {
  total: number;
  matched: number;
  rows: Row[];
  fields: string[];
  options: Record<string, string[]>;
  stats: Stats | null;
  points: Point[];
  groups: string[];
  matrix: { a: string; b: string; r: number | null }[];
  correlation: { n: number; pearson: number | null; spearman: number | null };
  comparisons?: {
    a: Stats;
    b: Stats;
    delta: number;
    percent: number | null;
    effect: number | null;
    p: number | null;
  };
  insights: string[];
  counts: Record<string, number>;
  overview: Record<string, number>;
  truncated: boolean;
};
