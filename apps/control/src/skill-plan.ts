import { playerExercise } from "../../../packages/core/src/player-lessons.js";
import { motorStep } from "../../../packages/core/src/motor-lessons.js";
import { travelStep } from "../../../packages/core/src/travel-lessons.js";
import {
  savedSession,
  validLesson,
  currentVersions,
  skillCourse,
  defaultTolerance,
} from "../../../packages/core/src/skill-course.js";
import {
  reviewDecision,
  reviewTrials,
  finalists,
  improving,
  trainingBlock,
  confirmation,
} from "../../../packages/core/src/neat-review.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Run } from "@mlcraft/core";
import type {
  SkillPlan,
  SkillSettings,
  SkillScore,
} from "../../../packages/core/src/skill-plan.js";

export function createSkillPlan(
  id: string,
  settings: SkillSettings,
  threshold: number,
): SkillPlan {
  const courseSettings = {
    ...settings,
    generalist: settings.generalist ?? true,
    ...currentVersions(settings.network),
  };
  if (!validLesson(courseSettings))
    throw Error("Select a valid phase generalist lesson");
  return {
    id,
    settings: courseSettings,
    adaptivePractice: true,
    threshold,
    status: "running",
    step: settings.step,
    source: settings.sourceRunId,
    segment: 0,
    trained: 0,
    round: 0,
    champions: [],
    scores: [],
    slots: [],
    phase: "train",
    history: [],
  };
}

const budget = (p: SkillPlan) =>
  p.settings.lessonGenerations?.[p.step] ?? p.settings.generations;
const modernMotor = (p: SkillPlan) => p.settings.motorVersion === 2;
export function skillTask(p: SkillPlan) {
  const prior =
    p.retentionStep === undefined
      ? p.champions.at(-1)
      : p.champions.find((c) => c.step === p.retentionStep);
  const panel = p.phase === "train" ? undefined : p.phase;
  const comparison = panel === "reference" || panel === "regression";
  const ref = panel === "reference" ? prior : undefined;
  // Every candidate sees the same screen. Compare old and new champions on identical starts.
  const offset =
    panel === "screen"
      ? 1
      : panel === "confirmA"
        ? 2
        : panel === "confirmB"
          ? 3
          : 4;
  const seed =
    (p.settings.seed + 100003 * p.round + offset * 1009 + p.step * 7919) %
    2147483648;
  const slot =
    panel === "screen" ? p.slots[p.scores.length] : (ref?.slot ?? p.selected);
  const step = comparison ? prior!.step : p.step;
  const course = skillCourse(p.settings);
  const practice = (modernMotor(p) || p.adaptivePractice) && !panel && !p.mixed;
  return {
    ...savedSession(p.settings),
    generalist: true as const,
    revising: practice && p.revision !== undefined,
    rehearsal: practice
      ? [
          ...new Set([
            ...(p.revision !== undefined ? [p.revision] : []),
            ...p.champions
              .filter((c) => !course.exam(c.step))
              .sort((a, b) => a.rate - b.rate)
              .map((c) => c.step),
          ]),
        ]
      : undefined,
    mixed: p.mixed,
    step,
    sourceRunId: ref?.runId ?? p.source,
    evaluate: !!panel,
    panel,
    slot,
    panelSeed: panel ? seed : undefined,
    planId: p.id,
    segment: p.segment,
    recall:
      !panel && prior ? { runId: prior.runId, slot: prior.slot } : undefined,
    generations: panel
      ? (course.examTrials(step) ?? reviewTrials(panel))
      : p.mixed
        ? 3
        : Math.min(trainingBlock(p.trained), budget(p) - p.trained),
  };
}

export function finishTraining(
  p: SkillPlan,
  runId: string,
  slots: number[],
  rates: number[],
) {
  p.source = runId;
  p.trained += skillTask(p).generations;
  if (p.mixed) return;
  if (p.trained >= 3 && p.trained < budget(p) && improving(rates)) return;
  p.slots = finalists(slots).slice(0, 3);
  p.round++;
  p.phase = "screen";
}
export function finishPanel(p: SkillPlan, score: SkillScore) {
  const step = p.step;
  const task = skillTask(p);
  if (
    score.slot !== task.slot ||
    score.panel !== task.panel ||
    score.trials !== p.settings.agents * task.generations ||
    !Number.isSafeInteger(score.wins) ||
    score.wins < 0 ||
    score.wins > score.trials
  )
    throw Error("Mismatched skill panel");
  const course = skillCourse(p.settings);
  const gate = course.gate(step, p.threshold, p.settings.examThreshold);
  p.scores.push({ ...score, testedStep: task.step });
  const floor = course.moduleGate;
  const decision = reviewDecision(p.slots, p.scores, {
    gate,
    prior: p.champions.length > 0,
    tolerance: p.settings.regressionTolerance ?? defaultTolerance,
    modulesPass: (a, b) =>
      step !== course.final ||
      floor === undefined ||
      course.modules.every((_, i) => {
        const x = a.modules?.[i],
          y = b.modules?.[i];
        return !!(
          x &&
          y &&
          x.trials + y.trials > 0 &&
          confirmation(x, y).rate >= floor
        );
      }),
  });
  if (decision.next) {
    if (decision.selected !== undefined) p.selected = decision.selected;
    p.phase = decision.next;
    return;
  }
  if (decision.passed && decision.evidence) {
    if (p.phase === "regression" && course.cumulative && course.exam(step)) {
      // Replay completed module exams after the previous lesson check.
      const earlier = p.champions.find(
        (c) =>
          course.exam(c.step) &&
          !p.scores.some(
            (s) => s.panel === "regression" && s.testedStep === c.step,
          ),
      );
      if (earlier) {
        p.retentionStep = earlier.step;
        p.phase = "reference";
        return;
      }
    }
    p.champions.push({
      runId: p.source!,
      slot: p.selected!,
      step: p.step,
      rate: decision.evidence.rate,
      ...(p.phase === "regression" ? { regressionDelta: decision.delta } : {}),
    });
    if (p.step === course.final) {
      if (p.settings.continueMixed) {
        p.mixed = true;
        p.trained = 0;
      } else p.status = "completed";
    } else {
      p.step++;
      p.trained = 0;
    }
  }
  if (modernMotor(p) || p.adaptivePractice) {
    const weak = Object.entries(score.exercises ?? {}).sort(
      ([, a], [, b]) => a.wins / a.trials - b.wins / b.trials,
    )[0];
    p.revision =
      p.step === step && p.status !== "completed" && !p.mixed && weak
        ? Number(weak[0])
        : undefined;
  }
  p.retentionStep = undefined;
  p.history.push({ source: p.source!, step, scores: p.scores });
  if (p.status === "completed") return;
  if (p.trained >= budget(p)) {
    p.status = "unqualified";
    return;
  }
  p.phase = "train";
  p.scores = [];
  p.selected = undefined;
}

export async function acceptSkillRun(root: string, p: SkillPlan, run: Run) {
  const task = skillTask(p),
    spec = run.spec,
    skill = spec.skill;
  if (
    spec.stage !== "skill" ||
    skill?.planId !== p.id ||
    skill.segment !== p.segment ||
    skill.network !== task.network ||
    (skill.skillVersion ?? 1) !== (task.skillVersion ?? 1) ||
    (skill.motorVersion ?? 1) !== (task.motorVersion ?? 1) ||
    (skill.travelVersion ?? 1) !== (task.travelVersion ?? 1) ||
    !skill.generalist ||
    !!skill.mixed !== !!task.mixed ||
    skill.step !== task.step ||
    spec.agents !== task.agents ||
    spec.seed !== (task.panelSeed ?? task.seed) ||
    spec.component !== (task.evaluate ? "evaluation" : "pipeline")
  )
    throw Error("Wrong skill segment");
  const load = async (file: string) =>
    readFile(resolve(root, run.id, file), "utf8");
  if (!task.panel) {
    const cp = JSON.parse(await load("checkpoint.json"));
    if (
      cp.runId !== run.id ||
      cp.episode !== spec.episodes ||
      !cp.resumeState?.hasChampion ||
      cp.population?.length !== task.population
    )
      throw Error("Incomplete skill training checkpoint");
    const diversity = cp.resumeState.diversity;
    const rates = diversity.history
      .slice(-3)
      .map(
        (h: { points: { wins: number }[] }) =>
          h.points.reduce((n, v) => n + v.wins, 0) / (2 * task.population),
      );
    finishTraining(p, run.id, diversity.finalistSlots ?? [0], rates);
  } else {
    if (
      spec.episodes !== task.generations ||
      skill.source !== task.sourceRunId ||
      skill.candidate !== task.slot ||
      skill.panel !== task.panel
    )
      throw Error("Wrong skill evaluation");
    const exercises: NonNullable<SkillScore["exercises"]> = {};
    const course = skillCourse(p.settings);
    const modules = course.modules.map(() => ({ wins: 0, trials: 0 }));
    let wins = 0,
      trials = 0;
    const rows = (await load("interaction-trials.jsonl")).trim().split("\n");
    for (const [i, line] of rows.entries()) {
      const row = JSON.parse(line);
      if (
        row.episode !== i + 1 ||
        !row.heldOut ||
        row.seed !== spec.seed ||
        row.trials !== task.agents ||
        !Number.isSafeInteger(row.successes) ||
        row.successes < 0 ||
        row.successes > row.trials
      )
        throw Error("Invalid skill trial");
      const travel = task.travelVersion === 2;
      const lesson = modernMotor(p)
        ? motorStep(task.step, i, spec.seed)
        : task.skillVersion === 2
          ? playerExercise(task, i, spec.seed)
          : travel
            ? travelStep(task.step, i, spec.seed)
            : undefined;
      if (lesson !== undefined) {
        if (modernMotor(p) && row.motorSkills?.lesson !== lesson)
          throw Error("Incorrect motor review exercise");
        if (
          task.skillVersion === 2 &&
          (row.player?.lesson !== lesson || row.player.partition !== "frozen")
        )
          throw Error("Incorrect player review exercise");
        if (
          travel &&
          (task.step === course.final || p.adaptivePractice) &&
          row.travel?.lesson !== lesson
        )
          throw Error("Incorrect travel review exercise");
        const ex = (exercises[lesson] ??= { wins: 0, trials: 0 });
        for (const bucket of [ex, modules[Math.floor(lesson / course.size)]]) {
          bucket.wins += row.successes;
          bucket.trials += row.trials;
        }
      }
      wins += row.successes;
      trials += row.trials;
    }
    finishPanel(p, {
      runId: run.id,
      slot: task.slot!,
      panel: task.panel,
      wins,
      ...(course.cumulative ? { exercises, modules } : {}),
      trials,
    });
  }
  p.segment++;
  p.current = undefined;
}
