import type { GoalModelJob, Run } from "@mlcraft/core";
import type { SegmentationJob } from "./training-progress";
import { trainingGroups } from "./training-stages";

import { qualifiedInputs } from "./observation-progress";
type Model = Pick<
  SegmentationJob,
  "stage" | "kind" | "status" | "validated" | "qualification"
>;
type Activity = {
  status: Run["status"];
  spec: { curriculum?: { composition: { sources: Record<string, string> } } };
};
type InputHistory = {
  goals?: Pick<GoalModelJob, "stageId" | "id" | "status">[] | null;
  perception?: Model[] | null;
  segmentation?: Model[] | null;
  planning?: { jobs: Model[]; sessions: { watch: boolean }[] } | null;
};

const completedModel = (job: Model) =>
  job.kind === "model" && job.status === "completed";

export function inputStatus(
  online: boolean,
  runs: Activity[],
  history: InputHistory,
) {
  const { goals, perception, segmentation, planning } = history;
  // A stage can have several checkpoints, and 2B has two training pipelines.
  const trained = new Set<string>();
  const goalStages = new Map<string, string>();
  for (const job of goals ?? []) {
    const id = job.stageId ?? "phase1a";
    goalStages.set(job.id, id);
    if (job.status === "completed") trained.add(id);
  }
  for (const job of perception ?? []) {
    if (completedModel(job)) trained.add("phase" + job.stage);
  }
  if (segmentation?.some(completedModel)) trained.add("phase2b");

  const live = runs.flatMap(({ status, spec }) =>
    status === "running" && spec.curriculum
      ? [spec.curriculum.composition.sources]
      : [],
  );
  const known = live.every(({ goal }) => !goal || goalStages.has(goal));
  function models(phase: 1 | 2) {
    const stages = trainingGroups[phase].stages;
    const ids = new Set<string>(stages.map((stage) => stage.id));
    const inputs = phase === 1;
    const loaded = goals && (!inputs || (perception && segmentation));
    const count = stages.filter((stage) => trained.has(stage.id)).length;
    const using = live.filter(
      ({ perception, goal }) =>
        (inputs && perception) || ids.has(goalStages.get(goal) ?? ""),
    ).length;
    return {
      training:
        online && loaded
          ? `${count}/${stages.length} trained`
          : "Training unknown",
      live:
        online && known
          ? `${using} live curriculum run${using === 1 ? "" : "s"}`
          : "Live use unknown",
    };
  }

  const observers = planning?.sessions.filter(
    (session) => session.watch,
  ).length;
  const memoryRuns = live.filter(({ memory }) => memory).length;
  const goalModels = models(2);
  const sharedModel =
    !online || !planning
      ? "Shared model unknown"
      : planning.jobs.some(completedModel)
        ? "Shared model trained"
        : "Shared model untrained";
  return {
    inputs: {
      ...models(1),
      ...(online && goals && perception
        ? { qualified: qualifiedInputs(history).size }
        : {}),
    },
    goals: {
      ...goalModels,
      training: goalModels.training + " (goals) · " + sharedModel,
    },
    memory: {
      training: sharedModel,
      live:
        online && observers != null
          ? `${observers} live observer${observers === 1 ? "" : "s"}` +
            (memoryRuns
              ? ` · ${memoryRuns} curriculum run${memoryRuns === 1 ? "" : "s"}`
              : "")
          : "Live use unknown",
    },
  };
}

export type InputStatus = ReturnType<typeof inputStatus>;
