import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { gameplayReports } from "../../core/src/perception-gameplay.js";

export type Benchmark = {
  metric: string;
  model: number;
  baseline: number;
  reference: string;
  missing?: Record<string, number>;
  iou?: Record<string, number | null>;
  pixels?: Record<string, number>;
};
export function benchmark(report: {
  comparison?: Pick<Benchmark, "metric" | "model" | "baseline" | "reference">;
  missing_channel_mse?: Benchmark["missing"];
  iou?: Benchmark["iou"];
  pixel_support?: Benchmark["pixels"];
}): Benchmark | undefined {
  const c = report.comparison;
  if (!c || !Number.isFinite(c.model) || !Number.isFinite(c.baseline)) return;
  return {
    metric: c.metric,
    model: c.model,
    baseline: c.baseline,
    reference: c.reference,
    missing: report.missing_channel_mse,
    iou: report.iou,
    pixels: report.pixel_support,
  };
}

type Report = ReturnType<typeof gameplayReports>[number];
export type TrialProgress = {
  id: string;
  updatedAt: number;
  model?: string;
  queue?: string;
  status: string;
  message: string;
  lesson?: string;
  trial?: number;
  outcomes?: ReturnType<typeof trialOutcomes>;
};

// Show only committed episodes. These provisional counts never qualify a model.
function trialOutcomes(root: string, model: string, lesson: string) {
  const path = join(root, "runs");
  if (!existsSync(path)) return [];
  const result = [];
  for (const child of readdirSync(path)) {
    if (!/^[a-f0-9-]{36}$/.test(child)) continue;
    const journal = join(path, child, "curriculum.jsonl");
    if (!existsSync(journal)) continue;
    try {
      const job = JSON.parse(
        readFileSync(join(path, child, "config.json"), "utf8"),
      ).spec.curriculum;
      if (!job?.heldOut || job.lesson !== lesson) continue;
      const encoder = job.composition.sources.perception;
      if (encoder && encoder !== model) continue;
      const failures = new Map<string, number>();
      const seen = new Set<number>();
      let wins = 0,
        survived = 0;
      for (const line of readFileSync(journal, "utf8")
        .split("\n")
        .slice(0, -1)) {
        if (!line) continue;
        const row = JSON.parse(line);
        if (
          !row.heldOut ||
          row.child !== child ||
          row.composition !== job.composition.id ||
          row.lesson !== lesson ||
          !Number.isInteger(row.episode) ||
          seen.has(row.episode)
        )
          continue;
        seen.add(row.episode);
        if (row.success === true) wins++;
        else {
          const cause =
            typeof row.failure === "string" ? row.failure : "Unknown";
          failures.set(cause, (failures.get(cause) ?? 0) + 1);
        }
        if (row.survived === true) survived++;
      }
      result.push({
        candidate: !!encoder,
        completed: seen.size,
        composition: job.composition.id,
        failures: Object.fromEntries(failures),
        wins,
        survived,
      });
    } catch {
      /* Pending worker output. */
    }
  }
  return result.sort((a, b) => Number(a.candidate) - Number(b.candidate));
}
type Candidate = {
  id: string;
  datasetId?: string;
  stage?: string;
  validated?: boolean;
  counts?: Record<string, Record<string, number>>;
  qualification?: { passed: boolean; metrics: Record<string, number | null> };
};

export function evaluationResults(
  artifacts: string,
  jobs: Candidate[],
  existing: Report[] = [],
) {
  const root = join(artifacts, "phase-one", "evaluations");
  const gameplay = [...existing];
  const evaluations: TrialProgress[] = [];
  if (existsSync(root))
    for (const id of readdirSync(root)) {
      if (!/^[a-f0-9-]{36}$/.test(id)) continue;
      try {
        const record = JSON.parse(
          readFileSync(join(root, id, "report.json"), "utf8"),
        );
        if (
          record.id !== id ||
          record.status === "verified" ||
          !Array.isArray(record.reports)
        )
          continue;
        const { model, queue, updatedAt, lesson, trial } = record;
        let { status, message } = record;
        if (
          ["waiting", "running", "preparing"].includes(status) &&
          Number.isSafeInteger(record.pid) &&
          record.pid > 0
        ) {
          try {
            process.kill(record.pid, 0);
          } catch {
            status = "interrupted";
            message = "Evaluation process stopped. Restart the comparison.";
          }
        }
        if (model && !jobs.some((j) => j.id === model && j.stage === "2d"))
          continue;
        evaluations.push({
          id,
          model,
          queue,
          updatedAt,
          status,
          message,
          lesson,
          trial,
          outcomes:
            status === "running" && model && lesson
              ? trialOutcomes(join(root, id), model, lesson)
              : undefined,
        });
        for (const r of record.reports as Report[]) {
          if (
            r.model === model &&
            r.group.split("/")[0] === model &&
            Array.isArray(r.rows)
          ) {
            const current = gameplay.find((g) => g.group === r.group);
            const group = current ?? {
              ...r,
              passed: status === "completed" && r.passed,
            };
            if (!current) gameplay.push(group);
            // Older sidecars only store the differences. Recover absolute
            // scores from verified child journals for display only.
            for (const row of group.rows) {
              if (
                row.candidateSuccess != null &&
                row.candidateFailures &&
                row.baselineFailures
              )
                continue;
              const [, , base, agent] = group.group.split("/");
              const pair = trialOutcomes(
                join(root, id),
                model,
                row.lesson,
              ).filter(
                (p) =>
                  p.completed === row.trials &&
                  p.composition === (p.candidate ? agent : base),
              );
              if (pair.length !== 2 || pair[0].candidate || !pair[1].candidate)
                continue;
              if (
                pair.some((p) => {
                  const score = p.candidate
                    ? row.candidateSuccess
                    : row.baselineSuccess;
                  return (
                    score != null &&
                    Math.abs(score - (100 * p.wins) / row.trials) > 1e-6
                  );
                })
              )
                continue;
              row.baselineFailures ??= pair[0].failures;
              row.candidateFailures ??= pair[1].failures;
              if (row.candidateSuccess != null) continue;
              row.baselineSuccess = (100 * pair[0].wins) / row.trials;
              row.candidateSuccess = (100 * pair[1].wins) / row.trials;
              row.baselineSurvival = (100 * pair[0].survived) / row.trials;
              row.candidateSurvival = (100 * pair[1].survived) / row.trials;
            }
          }
        }
      } catch {
        /* No committed report for this run. */
      }
    }
  evaluations.sort((a, b) => b.updatedAt - a.updatedAt);
  return { evaluations, gameplay };
}

export function withGameplay<T extends Candidate>(
  jobs: T[],
  gameplay: Report[],
): T[] {
  return jobs.map((job) => {
    if (job.stage !== "2d" || !job.qualification) return job;
    const results = gameplay.filter((r) => r.model === job.id);
    const report = results.find((r) => r.passed) ?? results[0];
    if (!report) return job;
    const passed =
      report.passed &&
      job.validated === true &&
      (jobs.find((j) => j.id === job.datasetId)?.counts?.test?.frames ?? 0) >=
        100;
    return {
      ...job,
      qualification: {
        ...job.qualification,
        passed,
        metrics: { gameplay_improvement: report.gain / 100 },
      },
    };
  });
}
