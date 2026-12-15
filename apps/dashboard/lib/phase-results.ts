import type { Programme } from "../../../packages/core/src/perception-programme";
import type { SegmentationJob } from "./training-progress";

import type { CollectionJob } from "../../../packages/runtime/src/collection";

// The overall checkpoint library also contains pilots and synthetic runs.
export function queueResults(queue: Programme, jobs: SegmentationJob[]) {
  const byId = new Map(jobs.map((j) => [j.id, j]));
  const phases = new Set<string>();
  const qualified = new Set<string>();
  const results = new Map<string, string>();
  for (const step of queue.steps) {
    if (!step.stage || step.key === "synthetic") continue;
    phases.add(step.stage);
    if (step.status !== "completed" || !step.jobId || !queue.datasetId)
      continue;
    const model = byId.get(step.jobId);
    if (
      !model ||
      model.status !== "completed" ||
      model.kind !== "model" ||
      model.stage !== step.stage ||
      model.datasetId !== queue.datasetId
    )
      continue;
    if (model.validated && model.qualification?.passed) {
      qualified.add(step.stage);
      results.set(step.key, "Qualified");
    } else if (model.validated) {
      results.set(
        step.key,
        step.stage === "2d"
          ? model.qualification?.metrics?.gameplay_improvement == null
            ? "Validated · gameplay required"
            : "Validated · gameplay target unmet"
          : "Validated · below target",
      );
    } else {
      results.set(step.key, "Trained · baseline not beaten");
    }
  }
  return { phases: phases.size, qualified: qualified.size, results };
}

export function collectionEstimate(
  job: Pick<
    CollectionJob,
    "frames" | "target" | "status" | "startedAt" | "updatedAt" | "sources"
  >,
) {
  if (
    !job.startedAt ||
    job.status !== "collecting" ||
    !job.sources.length ||
    job.updatedAt <= job.startedAt ||
    job.frames <= 0 ||
    job.frames >= job.target
  )
    return;
  const minutes = (job.updatedAt - job.startedAt) / 60000;
  const rate = job.frames / minutes;
  const left = (job.target - job.frames) / rate;
  return {
    rate: Math.round(rate),
    remaining:
      left >= 60 ? Math.ceil(left / 60) + " h" : Math.ceil(left) + " min",
  };
}

export const windows = [3, 8, 16, 32] as const;

export type BatchProgress = {
  phase: string;
  epoch: number;
  rows: number;
  total: number;
  seconds: number;
};

export function pairedProgress(job: SegmentationJob) {
  if (job.stage !== "2d" || job.status !== "running") return;
  for (const line of [...(job.logs ?? [])].reverse()) {
    try {
      const record = JSON.parse(line);
      if (record.event === "perception_progress" || record.validation) return;
      if (record.event !== "paired_progress") continue;
      return (
        "Recorded progression · " +
        record.network +
        " · " +
        record.phase +
        (record.current_epoch
          ? " · Epoch " + record.current_epoch + " / " + record.epochs
          : "") +
        (record.total
          ? " · " +
            record.rows.toLocaleString("en-GB") +
            " / " +
            record.total.toLocaleString("en-GB") +
            " rows"
          : "")
      );
    } catch {
      /* Skip non-JSON diagnostics. */
    }
  }
}

export function batchProgress(job: SegmentationJob): BatchProgress | undefined {
  for (const line of [...(job.logs ?? [])].reverse()) {
    try {
      const event = JSON.parse(line);
      if (
        event.event === "perception_progress" &&
        typeof event.phase === "string" &&
        Number.isSafeInteger(event.rows) &&
        Number.isSafeInteger(event.total) &&
        event.total > 0 &&
        event.rows >= 0 &&
        event.rows <= event.total
      ) {
        return {
          phase: event.phase,
          epoch: event.current_epoch ?? 0,
          rows: event.rows,
          total: event.total,
          seconds: event.seconds,
        };
      }
      if (
        event.event === "paired_progress" ||
        event.event === "training_progress" ||
        event.event === "epoch" ||
        event.event === "loading" ||
        event.comparison
      )
        return;
    } catch {
      /* Other worker messages aren't batch progress. */
    }
  }
}

export function configuration(job: SegmentationJob) {
  const sources = job.parents?.length;
  if (job.stage === "2g")
    return [job.window ?? 3, "frames ·", job.width ?? 32, "hidden units"].join(
      " ",
    );
  if (job.stage === "2d")
    return [
      sources ? (job.freeze ? "Frozen" : "Joint") : "From scratch",
      "·",
      job.width ?? 32,
      "hidden units",
    ].join(" ");
}

export function metricSupport(job: SegmentationJob, key: string) {
  const counts = job.qualification?.support;
  if (!counts) return;
  const value = (n: number) => n.toLocaleString("en-GB");
  if ((key === "identity" || key === "quantity") && counts[key] != null)
    return value(counts[key]) + " occupied slots";
  if (key === "mean_iou" && counts.classes != null)
    return value(counts.classes) + " classes represented";
  if (key === "gain_over_persistence" && counts.full_histories != null)
    return value(counts.full_histories) + " full histories";
  if (key === "safe_cells" && counts.nearby_hazard_0 != null)
    return value(counts.nearby_hazard_0) + " safe observations";
  if (key === "nearby_hazard" && counts.nearby_hazard_1 != null)
    return value(counts.nearby_hazard_1) + " hazard observations";
  if (counts[key + "_0"] != null || counts[key + "_1"] != null)
    return (
      value(counts[key + "_1"] ?? 0) +
      " present · " +
      value(counts[key + "_0"] ?? 0) +
      " absent"
    );
  const n = counts[key === "distance_score" ? "nearest_distance" : key];
  if (n != null) return value(n) + " examples";
}

export function validationMetrics(job: SegmentationJob) {
  for (const line of [...(job.logs ?? [])].reverse()) {
    try {
      const { validation } = JSON.parse(line);
      if (!validation || typeof validation !== "object") continue;
      const metrics: Record<string, number> = {};
      for (const [key, value] of Object.entries(validation)) {
        if (typeof value === "number" && Number.isFinite(value))
          metrics[key] = value;
      }
      if (validation.iou) {
        const present = Object.values(validation.iou).filter(
          (n): n is number => typeof n === "number" && Number.isFinite(n),
        );
        if (present.length)
          metrics.mean_iou_present =
            present.reduce((a, b) => a + b, 0) / present.length;
      }
      return metrics;
    } catch {}
  }
}
