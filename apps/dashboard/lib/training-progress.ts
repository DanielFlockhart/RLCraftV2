import { roleStages, stageCode } from "./training-stages";
import {
  arbitrationComponents,
  curriculumComponents,
} from "../../../packages/core/src/curriculum";
import {
  networkPhase,
  skillGeneralistIds,
  skillSessionName,
} from "../../../packages/core/src/phase3";
import {
  currentCourse,
  newCourse,
} from "../../../packages/core/src/skill-course";
import type { SkillPlan } from "../../../packages/core/src/skill-plan";
import type {
  CombatChampion,
  GoalModelJob,
  Metric,
  Run,
  RunStatus,
} from "@mlcraft/core";

export const fullRunSkills = [
  "phase3a",
  "phase3b",
  "phase3c",
  "phase3d",
] as const;
export const skills = [
  ...fullRunSkills,
  "phase3e",
  "phase3f",
  "phase3g",
  "phase3h",
  "phase3i",
  "phase3j",
  "phase3k",
  "phase3l",
] as const;
export type Skill = (typeof skills)[number];

import {
  memoryStages,
  type MemoryStage,
} from "../../../packages/core/src/planning";
export function isWorkspaceStage(id?: string): id is MemoryStage {
  return !!id && Object.hasOwn(memoryStages, id);
}
function roleCard(id: keyof typeof roleStages): [string, string] {
  const {name, description} = roleStages[id];
  return [name, description];
}

export const components = {
  ...memoryStages,
  ...curriculumComponents,
  ...arbitrationComponents,
  phase4b: roleCard("phase4b"),
  phase4r: roleCard("phase4r"),
  phase9: roleCard("phase9"),
  phase10: roleCard("phase10"),
  phase11: ["Sticking point detection", "Find recurring failures and recommend focused retraining."],
  phase12: [
    "Speedrunning",
    "Minimise full-game completion time after consistent survival wins.",
  ],
  phase1b: [
    "State representations",
    "Encode carried items, storage and player context.",
  ],
  phase1c: ["Goal embeddings", "Learn dependencies and goal similarities."],
  phase1d: [
    "Partial observations",
    "Recover decisions under missing or stale observations.",
  ],
  phase1f: [
    "Candidate scoring",
    "Rank parameterised goals with a shared scorer.",
  ],
  phase2a: [
    "Visual encoder",
    "Learn colour, contrast and scene content from RGB frames and available masks.",
  ],
  phase2c: [
    "Spatial encoder",
    "Learn occupancy, footing, headroom, adjacent steps and hazards in a 7 × 7 × 7 grid.",
  ],
  phase2d: ["Multimodal fusion", "Fuse available observation channels."],
  phase2e: [
    "Entity attention",
    "Estimate entity types, distances and nearest movement from visible entities.",
  ],
  phase2f: [
    "Inventory embeddings",
    "Learn item quantities, tools and recipe ingredients from inventory slots.",
  ],
  phase2g: ["Temporal GRU", "Predict the next frame from recent observations."],
  phase1a: [
    "Goal identification",
    "Predict the next survival goal from player state.",
  ],
  phase1e: [
    "Multi-encoder goals",
    "Combine seven learned state representations for progression.",
  ],
  phase2b: [
    "Semantic perception",
    "Segment mobs, terrain and resources from labelled images.",
  ],
  phase3e: ["Crafting", "Make recipe batches with personal and table grids."],
  phase3f: [
    "Placement and construction",
    "Build rows, pillars, walls and walkways.",
  ],
  phase3g: [
    "Containers and smelting",
    "Transfer stacks and process materials.",
  ],
  phase3h: [
    "Item and fluid use",
    "Use consumables, operate gates, levers and tables, and collect or place water.",
  ],
  phase3i: [
    "Survival and recovery",
    "Escape water and pits, avoid magma and recover hunger or health.",
  ],
  phase3j: [
    "Local search and pickup",
    "Locate a dropped item and collect it in an isolated cell.",
  ],
  phase3k: [
    "Entity interaction",
    "Approach cows and sheep and interact using the supplied equipment.",
  ],
  phase3l: [
    "Vehicle traversal",
    "Launch a boat, board, dismount and return to land.",
  ],
  phase3a: [
    "Primitive motor skills",
    "Master movement, camera control and precision across 96 lessons.",
  ],
  phase3b: ["Locomotion", "Navigate routes, obstacles, gaps and water."],
  phase3c: [
    "Targeting and mining",
    "Learn targeting, harvesting and extraction across 48 lessons.",
  ],
  phase3d: ["Combat", "Train one PvP generalist across combat scenarios."],
};
export const goalNetworks = {
  phase1a: "mlp",
  phase1b: "state",
  phase1c: "embedding",
  phase1d: "partial",
  phase1e: "multi",
  phase1f: "candidate",
} as const;
export function isGoal(id?: string): id is keyof typeof goalNetworks {
  return !!id && Object.hasOwn(goalNetworks, id);
}
export function isPerception(
  id?: string,
): id is Extract<ComponentId, `phase2${string}`> {
  return !!id && /^phase2[a-g]$/.test(id);
}
export type ComponentId = keyof typeof components;

export function isTrainer(id: string): id is ComponentId {
  return Object.hasOwn(components, id);
}

// Common fields of the four full-run endpoints.
export type Plan = {
  id: string;
  status: RunStatus;
  updatedAt: string;
  stageIndex: number;
  retryRequested?: boolean;
  retryAt?: number;
  stages: {
    session: string;
    duel?: boolean;
    continuous?: boolean;
    champion?: CombatChampion;
    lastSuccessRate?: number;
    lastWinRate?: number;
    evaluationWinRate?: number;
    failedReviews?: number;
  }[];
};

export type SegmentationJob = {
  generator?: "inventory" | "recordings";
  parents?: string[];
  freeze?: boolean;
  width?: number;
  window?: number;
  size?: number;
  completed?: number;
  epoch?: number;
  epochs?: number;
  external?: boolean;
  seed?: number;
  duplicates?: number;
  coverage?: Record<string, number>;
  items?: number;
  recipes?: number;
  families?: Record<string, number>;
  storage?: string;
  worlds?: number;
  schemaVersion?: number;
  rgbWidth?: number;
  qualification?: {
    passed: boolean;
    thresholds: Record<string, number>;
    metrics: Record<string, number | null>;
    support?: Record<string, number>;
    decision_thresholds?: Record<string, number>;
  };
  counts?: import("../../../packages/core/src/observation-coverage").ObservationCounts;
  profile?: string;
  benchmark?: import("../../../packages/runtime/src/phase-evaluations").Benchmark;
  testLoss?: number;
  validated?: boolean;
  stage?: string;
  datasetId?: string;
  error?: string;
  logs?: string[];
  id: string;
  status: RunStatus;
  kind: "dataset" | "model";
  createdAt: number;
};

export type Progress = {
  label?: string;
  status: RunStatus | "ready" | "offline" | "loading" | "unavailable";
  detail: string;
  metric?: { label: string; rate: number; value?: string };
  lessons?: ReturnType<typeof fraction>;
};

export function active(status: Progress["status"]) {
  return ["running", "queued", "pausing", "paused"].includes(status);
}

// The same 9A–9N lesson can be a selector rollout or a frozen assessment.
// Use the recorded training intent before looking at the lesson prefix.
export function assessmentRuns<T extends {fineTuneSelector?: boolean; queue: string[]}>(
  runs: T[], arena: boolean,
) {
  return runs.filter((run) =>
    !run.fineTuneSelector && run.queue[0]?.startsWith(arena ? "4" : "9"),
  );
}

export function runStage({ spec }: Run) {
  if (spec.simulation) return spec.simulation.fullGame ? spec.simulation.fullGame.speedrun ? "phase12" : "phase10" : undefined;
  if (spec.speedrun) return "phase12";
  if (spec.curriculum?.fineTuneSelector)
    return spec.curriculum.lesson.startsWith("4R") ||
      spec.curriculum.selectorStage === "7B"
      ? "phase4r"
      : "phase10";
  if (spec.curriculum)
    return spec.curriculum.lesson.startsWith("4") ? "phase4r" : "phase9";
  if (spec.preview) return "phase0";
  if (spec.skill)
    return spec.skill.generalist ? networkPhase(spec.skill.network) : undefined;
  switch (spec.stage) {
    case "motor":
      return spec.locomotion ? "phase3b" : "phase3a";
    case "pvp":
      return "phase3d";
    case "interaction":
      return "phase3c";
  }
}

export function sessionName({ spec }: Run) {
  if (spec.skill) return stageCode(skillSessionName(spec.skill));
  const session =
    spec.locomotion ?? spec.motor ?? spec.interaction ?? spec.combat;
  return spec.combatDuel && session ? `${session} duel` : session;
}

export function runName(run: Run) {
  if (run.spec.simulation)
    return (runStage(run) === "phase12" ? "Phase 12 · Speed training · " : runStage(run) === "phase10" ? "Phase 10 · Full-game training · " : "Simulate · ") +
      (run.spec.simulation.agent?.name ?? "Survival");
  const id = runStage(run);
  const name =
    id === "phase0"
      ? "Agent preview"
      : id
        ? components[id][0]
        : run.spec.stage.replaceAll("_", " ");
  return [name, sessionName(run)].filter(Boolean).join(" · ");
}

export function trialCount(run: Run) {
  const count = run.episode.toLocaleString("en-US");
  return run.spec.continuous
    ? `${count} trials`
    : `Trial ${count} / ${run.spec.episodes.toLocaleString("en-US")}`;
}

function fraction(label: string, count: number, total: number) {
  return { label, rate: count / total, value: `${count} / ${total}` };
}

export function lessonProgress(
  id: Skill,
  generalists: SkillPlan[] | null | undefined,
  combat: Plan[] | null | undefined,
) {
  if (id === "phase3d") {
    if (!combat) return;
    const plan = combat.find((p) => active(p.status)) ?? combat[0];
    const encounters = plan?.stages.filter((s) => !s.duel && !s.continuous);
    if (!encounters?.length)
      return { label: "Lessons qualified", rate: 0, value: "" };
    return fraction(
      "Lessons qualified",
      encounters.filter((s) => s.champion).length,
      encounters.length,
    );
  }
  const network = skillGeneralistIds.find((key) => networkPhase(key) === id);
  if (!network || !generalists) return;
  const plans = generalists.filter(
    (p) =>
      p.settings.generalist &&
      p.settings.network === network &&
      currentCourse(p.settings),
  );
  const plan =
    plans.find((p) => p.status === "running" || p.status === "paused") ??
    plans[0];
  // Starting partway through a course or skipping lessons doesn't qualify them.
  return fraction(
    "Lessons qualified",
    plan?.champions.length ?? 0,
    newCourse(network).steps.length,
  );
}

export function evaluationProgress(job: GoalModelJob) {
  if (job.status !== "running") return;
  if (job.phase === "Loading decision diagnostics") return "Checking decisions";
  const split = job.phase?.match(
    /^Loading evaluation · (train|validation|test|ood_test)$/,
  )?.[1];
  if (split) {
    const names: Record<string, string> = {
      train: "training data",
      validation: "validation data",
      test: "test data",
      ood_test: "unseen scenarios",
    };
    return "Evaluating " + names[split];
  }
  if (job.metrics.at(-1)?.epoch === job.parameters.epochs)
    return "Evaluating decisions";
}

export function goalProgress(job?: GoalModelJob): Progress {
  if (!job) return { status: "ready", detail: "No model yet" };
  const epoch = job.metrics.at(-1);
  const accuracy = job.evaluation?.splits.test?.top1;
  const epochs = job.evaluation?.epochs_completed ?? epoch?.epoch ?? 0;
  const total = job.parameters.epochs;
  return {
    status: job.status,
    detail: evaluationProgress(job) ?? `${epochs} / ${total} epochs`,
    metric:
      accuracy != null
        ? { label: "Top-1 test accuracy", rate: accuracy }
        : epoch?.validation_top1 != null
          ? { label: "Validation accuracy", rate: epoch.validation_top1 }
          : fraction("Epochs", epochs, total),
  };
}

export function segmentationProgress(
  job?: SegmentationJob,
  iou?: number | null,
): Progress {
  if (!job) return { status: "ready", detail: "No model yet" };
  if (job.kind === "dataset")
    return { status: job.status, detail: "Dataset import" };
  return {
    status: job.status,
    detail: "Segmentation model",
    metric:
      iou == null ? undefined : { label: "Test foreground IoU", rate: iou },
  };
}

// Pool actual outcomes, since batches can have different population sizes.
function trialPerformance(run: Run, metrics: Metric[]) {
  let trials = 0,
    successes = 0;
  for (const metric of metrics) {
    if (metric.runId !== run.id) continue;
    const sample = metric.combat ?? metric.motor ?? metric.interaction;
    if (!sample) continue;
    trials += sample.trials;
    successes += "wins" in sample ? sample.wins : sample.successes;
  }
  if (!trials) return;
  const label =
    run.spec.stage === "pvp" ? "Recent win rate" : "Recent success rate";
  return { label, rate: successes / trials };
}

export function stepScore(step: Plan["stages"][number]) {
  if (step.evaluationWinRate != null)
    return { label: "evaluation win rate", rate: step.evaluationWinRate };
  if (step.lastWinRate != null)
    return { label: "win rate", rate: step.lastWinRate };
  if (step.lastSuccessRate != null)
    return { label: "success rate", rate: step.lastSuccessRate };
}

export function skillProgress(
  run: Run | undefined,
  plan: Plan | undefined,
  metrics: Metric[],
): Progress {
  const spec = run?.spec;
  const planId =
    spec?.combatFullRunId ??
    spec?.motorFullRunId ??
    spec?.locomotionFullRunId ??
    spec?.interactionFullRunId;
  const samePlan = plan && plan.id === planId;
  if (
    run &&
    !samePlan &&
    (active(run.status) ||
      !plan ||
      (!active(plan.status) && run.updatedAt > plan.updatedAt))
  ) {
    return {
      status: run.status,
      detail: [sessionName(run), trialCount(run)].filter(Boolean).join(" · "),
      metric:
        trialPerformance(run, metrics) ??
        (!run.spec.continuous && run.spec.episodes > 0
          ? fraction("Trial progress", run.episode, run.spec.episodes)
          : undefined),
    };
  }
  if (!plan) return { status: "ready", detail: "No recent runs" };
  const total = plan.stages.length;
  const count = Math.min(plan.stageIndex, total);
  const current = plan.stages[count];
  const recent = run && samePlan ? trialPerformance(run, metrics) : undefined;
  let metric = recent;
  for (let index = Math.min(count, total - 1); index >= 0 && !metric; index--) {
    const step = plan.stages[index];
    const score = stepScore(step);
    if (score)
      metric = {
        label: `${step.session}${step.duel ? " duel" : ""} ${score.label}`,
        rate: score.rate,
      };
  }
  const session = recent && run ? sessionName(run) : undefined;
  return {
    status: run && samePlan && active(run.status) ? run.status : plan.status,
    detail:
      plan.status === "running" &&
      (plan.retryRequested || plan.retryAt) &&
      current
        ? `Retrying ${current.session}`
        : metric
          ? [session, `${count} / ${total} steps`].filter(Boolean).join(" · ")
          : current
            ? `Step ${current.session}`
            : "Full run",
    metric:
      metric ?? (total ? fraction("Full run steps", count, total) : undefined),
  };
}
