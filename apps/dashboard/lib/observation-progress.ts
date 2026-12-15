import type { GoalModelJob, Run } from "@mlcraft/core";
import { observationCoverage } from "../../../packages/core/src/observation-coverage";
import {
  active,
  goalProgress,
  type Progress,
  type SegmentationJob,
} from "./training-progress";

export type ObservationHistory = {
  datasets?:
    { status: string; generatorId: string; artifacts: string[] }[] | null;
  recordings?: { world: string }[] | null;
  perception?: SegmentationJob[] | null;
  segmentation?: SegmentationJob[] | null;
  goals?: GoalModelJob[] | null;
};
const requirements: Record<string, string> = {
  "2a": "First-person RGB",
  "2b": "Masks or mob import",
  "2c": "Instrumented blocks",
  "2d": "Observation frames",
  "2e": "Visible entities",
  "2f": "Inventory slots",
  "2g": "Consecutive frames",
};
type StateJob = Pick<GoalModelJob, "stageId" | "status" | "id"> &
  Partial<Pick<GoalModelJob, "datasetId" | "evaluation">>;
type Encoder = Pick<
  SegmentationJob,
  "kind" | "stage" | "status" | "validated" | "qualification"
>;
export function qualifiedInputs(history: {
  goals?: StateJob[] | null;
  perception?: Encoder[] | null;
}) {
  const qualified = new Set<string>();
  for (const j of history.perception ?? []) {
    if (
      j.kind === "model" &&
      j.status === "completed" &&
      j.validated &&
      j.qualification?.passed &&
      j.stage &&
      j.stage in requirements
    )
      qualified.add("phase" + j.stage);
  }
  for (const j of history.goals ?? []) {
    if (
      j.stageId === "phase1b" &&
      j.status === "completed" &&
      j.datasetId &&
      progressionQualified(j, history.goals ?? [])
    )
      qualified.add(j.stageId);
  }
  return qualified;
}
export function progressionChecks(model: StateJob, reference?: StateJob) {
  const metrics = [
    ["top1", "Masked top-1"],
    ["raw_top1", "Raw top-1"],
    ["raw_invalid_rate", "Invalid choices"],
    ["blocked_accuracy", "Blocked states"],
  ] as const;
  return ["test", "ood_test"].map((split) => ({
    split,
    rows: metrics.map(([key, label]) => {
      const value = model.evaluation?.splits[split]?.[key];
      const base =
        reference?.datasetId === model.datasetId
          ? reference?.evaluation?.splits[split]?.[key]
          : undefined;
      const pass =
        value != null && base != null
          ? key === "raw_invalid_rate"
            ? value <= base
            : value >= base
          : undefined;
      return { key, label, value, base, pass };
    }),
  }));
}
export function progressionQualified(model: StateJob, goals: StateJob[]) {
  const reference = goals.find(
    (j) =>
      j.status === "completed" &&
      (j.stageId ?? "phase1a") === "phase1a" &&
      j.datasetId === model.datasetId,
  );
  return progressionChecks(model, reference).every((group) =>
    group.rows.every((row) => row.pass === true),
  );
}
export function observationProgress(
  id: string,
  history: ObservationHistory,
  runs: {
    status: Run["status"];
    spec: { curriculum?: { composition: { sources: Record<string, string> } } };
  }[],
): Progress {
  const unknown: Progress = {
    status: "unavailable",
    detail: "History unavailable",
  };
  const loading: Progress = { status: "loading", detail: "Checking inputs" };
  const goal = id === "phase1b";
  const stage = id.slice(5);
  const semantic = id === "phase2b";
  const sources = runs.flatMap((r) =>
    r.status === "running" && r.spec.curriculum
      ? [r.spec.curriculum.composition.sources]
      : [],
  );
  const jobs = goal
    ? history.goals?.filter((j) => j.stageId === id)
    : [
        ...(history.perception ?? []).filter(
          (j) => j.stage === stage && j.kind === "model",
        ),
        ...(semantic
          ? (history.segmentation ?? []).filter((j) => j.kind === "model")
          : []),
      ].sort((a, b) => b.createdAt - a.createdAt);
  const completed = jobs?.filter((j) => j.status === "completed") ?? [];
  const live = completed.find((j) =>
    sources.some((s) => j.id === (goal ? s.goal : s.perception)),
  );
  if (live)
    return {
      status: "running",
      label: "Live",
      detail: "Checkpoint " + live.id.slice(0, 8),
    };
  const running = jobs?.find((j) => active(j.status));
  if (running)
    return goal
      ? goalProgress(running as GoalModelJob)
      : {
          status: running.status,
          detail:
            "epochs" in running && running.epochs
              ? (running.epoch ?? 0) + " / " + running.epochs + " epochs"
              : "Model " + running.id.slice(0, 8),
        };
  const model =
    completed.find(
      (j) => "qualification" in j && j.qualification?.passed && j.validated,
    ) ?? completed[0];
  if (model) {
    const evidence = goal ? goalProgress(model as GoalModelJob) : undefined;
    const loss = "testLoss" in model ? model.testLoss : undefined;
    const dataset = history.perception?.find((j) => j.id === model.datasetId);
    const context =
      dataset?.generator === "inventory"
        ? "Synthetic"
        : dataset?.worlds
          ? dataset.worlds + " worlds"
          : undefined;
    return {
      status: "completed",
      label:
        (goal &&
          progressionQualified(model as GoalModelJob, history.goals ?? [])) ||
        ("qualification" in model &&
          model.qualification?.passed &&
          model.validated)
          ? "Qualified"
          : "validated" in model && model.validated
            ? "Validated"
            : "Trained",
      detail:
        (context ? context + " · " : "") +
        model.id.slice(0, 8) +
        (typeof loss === "number" ? " · Test loss " + loss.toPrecision(3) : ""),
      metric: evidence?.metric,
    };
  }
  const lists = goal
    ? [history.goals, history.datasets]
    : [history.perception, ...(semantic ? [history.segmentation] : [])];
  if (lists.some((v) => v === undefined)) return loading;
  if (lists.some((v) => v === null)) return unknown;
  const recorded = history.perception?.find(
    (j) =>
      j.kind === "dataset" &&
      j.status === "completed" &&
      (j.generator !== "inventory" || stage === "2f") &&
      observationCoverage(stage, j.counts).ready,
  );
  const mob =
    semantic &&
    history.segmentation?.some(
      (j) => j.kind === "dataset" && j.status === "completed",
    );
  const progression =
    goal &&
    history.datasets?.some(
      (d) =>
        d.status === "completed" &&
        d.generatorId === "progression" &&
        d.artifacts.includes("train.jsonl"),
    );
  if (progression || recorded || mob) {
    const count = recorded
      ? observationCoverage(stage, recorded.counts).splits[0]
      : 0;
    return {
      status: "ready",
      label: "Ready to train",
      detail: progression
        ? "Progression data"
        : recorded
          ? count.toLocaleString() + " training examples"
          : "Mob dataset",
    };
  }
  const importing =
    semantic &&
    history.segmentation?.some((j) => j.kind === "dataset" && active(j.status));
  if (importing)
    return { status: "running", label: "Importing", detail: "Mob dataset" };
  if (
    !goal &&
    history.perception?.some(
      (j) => j.kind === "dataset" && j.status === "completed" && !j.counts,
    )
  )
    return {
      status: "unavailable",
      label: "Check data",
      detail: "Coverage unknown",
    };
  return {
    status: "unavailable",
    label: "Awaiting data",
    detail: goal ? "Progression data" : requirements[stage],
  };
}
