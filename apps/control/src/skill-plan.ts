import {
  recordRetention,
  retentionTarget,
  weakExercise,
} from "./skill-retention.js";
import { playerExercise } from "../../../packages/core/src/player-lessons.js";
import { motorStep } from "../../../packages/core/src/motor-lessons.js";
import { miningExercise } from "../../../packages/core/src/skill-sampling.js";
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

// Keep cumulative generations and the review round. New screens need fresh
// seeds, while the previous review and its source stay in the history.
function nextTraining(p: SkillPlan) {
  p.repeatCheck = undefined;
  p.retentionStep = undefined;
  p.phase = "train";
  p.sharedScreen=undefined;
  p.scores = [];
  p.slots = [];
  p.selected = undefined;
}

export function resumeSkillReview(p: SkillPlan) {
  if (
    p.status !== "unqualified" ||
    !p.source ||
    p.current ||
    p.trained < budget(p) ||
    p.history.at(-1)?.source !== p.source
  )
    throw Error("Expected a finished skill review with a training checkpoint");
  nextTraining(p);
  p.status = "paused";
}

// The operator can transfer a population without counting a skipped lesson
// as qualified. The final lesson leads to ongoing mixed practice.
export function nextSkillLesson(p: SkillPlan, backwards = false) {
  if (backwards ? !p.mixed && p.step === 0 : p.mixed)
    throw Error("No lesson in that direction");
  if (!p.source || !p.trained || p.current)
    throw Error("Finish a training block before switching lessons");
  if (p.scores.length)
    p.history.push({ step: p.step, source: p.source, scores: p.scores });
  if (backwards) {
    if (p.mixed) p.mixed = false;
    else p.step--;
  } else if (p.step === skillCourse(p.settings).final) p.mixed = true;
  else p.step++;
  p.trained = 0;
  p.reviewSpacing=undefined;
  p.revision = undefined;
  p.retentionStep = undefined;
  p.nextRequested = undefined;
  p.previousRequested = undefined;
  nextTraining(p);
}
const modernMotor = (p: SkillPlan) => p.settings.motorVersion === 2;
export function skillTask(p: SkillPlan) {
  const weak = retentionTarget(p, true);
  const prior =
    p.retentionStep === undefined
      ? (p.champions.findLast((c) => c.step < p.step || p.mixed) ?? weak)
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
    (p.settings.seed +
      100003 * p.round +
      offset * 1009 +
      p.step * 7919 +
      (p.repeatCheck ? 104729 : 0)) %
    2147483648;
  const slot =
    panel === "screen" ? p.slots[p.scores.length] : (ref?.slot ?? p.selected);
  const step = comparison ? prior!.step : p.step;
  const course = skillCourse(p.settings);
  const track=weak && p.retention?.[weak.step];
  const gaps=track?.exercises??[];
  const correction = weak && ((gaps.length ? gaps[p.round%gaps.length] : undefined) ?? track?.exercise ?? weak.step);
  const screenSlots=panel==="screen" && p.sharedScreen ? p.slots : undefined;
  const priority = correction ?? p.revision;
  const practice =
    (modernMotor(p) || p.adaptivePractice) && !panel && (!p.mixed || !!weak);
  const teacher = weak ?? prior;
  return {
    ...savedSession(p.settings),
    generalist: true as const,
    screenSlots,
    agents:screenSlots ? Math.floor(p.settings.agents/screenSlots.length)*screenSlots.length : p.settings.agents,
    revising: practice && priority !== undefined,
    repairs: practice && weak && correction !== undefined ? (gaps.length ? gaps : [correction]) : undefined,
    rehearsal: practice
      ? [
          ...new Set([
            ...(priority !== undefined ? [priority] : []),
            ...gaps,
            ...(p.revision !== undefined ? [p.revision] : []),
            ...p.champions
              .filter(
                (c) => !p.mixed && c.step !== p.step && !course.exam(c.step),
              )
              .sort((a, b) => a.rate - b.rate)
              .map((c) => c.step),
          ]),
        ]
      : undefined,
    mixed: panel ? false : p.mixed,
    step,
    sourceRunId: ref?.runId ?? p.source,
    evaluate: !!panel,
    panel,
    slot,
    panelSeed: panel ? seed : undefined,
    planId: p.id,
    segment: p.segment,
    recall:
      !panel && teacher
        ? { runId: teacher.runId, slot: teacher.slot }
        : undefined,
    generations: panel
      ? (screenSlots ? 8 : course.panelTrials(step) ?? reviewTrials(panel))
      : p.mixed
        ? 3
        : p.trained >= budget(p)
          ? (p.reviewSpacing??1)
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
  if (p.mixed && !p.champions.length) return;
  if (!p.mixed && p.trained >= 3 && p.trained < budget(p) && improving(rates))
    return;
  // Use only the two scored scenarios for the plateau signal. Missing
  // history or improving training results keep the normal review cadence.
  const recent = rates.slice(-3);
  p.trainingFlat = recent.length === 3 &&
    Math.max(...recent) - Math.min(...recent) < .02 &&
    Math.max(...recent) < skillCourse(p.settings).gate(p.step, p.threshold, p.settings.examThreshold);
  p.slots = finalists(slots).slice(0, 3);
  // Freeze the format for the entire review, including restart/replay.
  const course=skillCourse(p.settings);
  p.sharedScreen=(!p.mixed && p.slots.length===3 && p.settings.agents>=30 &&
    ["3B.1","3E.1","3H.1","3K.1"].includes(p.settings.network) &&
    course.cumulative && !course.exam(p.step)) || undefined;
  p.round++;
  p.retentionStep = retentionTarget(p)?.step;
  p.phase = p.mixed ? "reference" : "screen";
  if (p.mixed) p.selected = p.slots[0];
}
export function finishPanel(p: SkillPlan, score: SkillScore) {
  const step = p.step;
  const task = skillTask(p);
  if (
    score.slot !== task.slot ||
    score.panel !== task.panel ||
    score.trials !== task.agents / (task.screenSlots?.length??1) * task.generations ||
    !Number.isSafeInteger(score.wins) ||
    score.wins < 0 ||
    score.wins > score.trials
  )
    throw Error("Mismatched skill panel");
  const course = skillCourse(p.settings);
  const gate = course.gate(step, p.threshold, p.settings.examThreshold);
  p.scores.push({ ...score, testedStep: task.step, repeat: p.repeatCheck });
  const floor = course.moduleGate;
  const decision = reviewDecision(p.slots, p.scores, {
    gate: p.mixed ? undefined : gate,
    prior:
      p.retentionStep !== undefined || p.champions.some((c) => c.step < step),
    auditAfterFailure: true,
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
  if (decision.delta !== undefined && !recordRetention(p, decision.delta))
    return;
  // Extra practice does not relax the existing qualification threshold.
  if (decision.passed && decision.evidence && !p.scores.some((s) => s.repeat)) {
    if (p.phase === "regression" && course.cumulative && course.exam(step)) {
      // Keep the previous lesson and completed module exams mandatory even when the rotation picked another skill.
      const earlier = p.champions.find(
        (c) =>
          c.step < step &&
          (c.step === step - 1 || course.exam(c.step)) &&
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
    const champion = {
      runId: p.source!,
      slot: p.selected!,
      step: p.step,
      rate: decision.evidence.rate,
      ...(p.phase === "regression" ? { regressionDelta: decision.delta } : {}),
    };
    const index = p.champions.findIndex((c) => c.step === step);
    if (index < 0) p.champions.push(champion);
    else if (champion.rate >= p.champions[index].rate)
      p.champions[index] = champion;
  }
  if (modernMotor(p) || p.adaptivePractice) {
    const failed = p.scores.findLast(
      (s) =>
        s.panel === "confirmB" ||
        (s.panel === "screen" && s.slot === decision.selected),
    );
    p.revision =
      !decision.passed && !p.mixed && failed ? weakExercise(failed) : undefined;
  }
  p.retentionStep = undefined;
  const previous=p.history.at(-1);
  const best=(scores:SkillScore[])=>Math.max(0,...scores.filter(s=>s.panel==="screen").map(s=>s.wins/s.trials));
  // Never stretch a confirmation or an active retention repair.
  p.reviewSpacing=p.trainingFlat && p.trained>=budget(p) && !p.mixed && previous?.step===step &&
    !p.champions.some(c=>c.step===step) && !retentionTarget(p,true) &&
    best(p.scores)<gate && best(previous.scores)<gate &&
    Math.abs(best(p.scores)-best(previous.scores))<.02 ? 2 : undefined;
  p.history.push({ source: p.source!, step, scores: p.scores });
  nextTraining(p);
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
      JSON.stringify(skill.screenSlots)!==JSON.stringify(task.screenSlots) ||
      skill.candidate !== task.slot ||
      skill.panel !== task.panel
    )
      throw Error("Wrong skill evaluation");
    const exercises: NonNullable<SkillScore["exercises"]> = {};
    const course = skillCourse(p.settings);
    const hotbar: NonNullable<SkillScore["hotbar"]> = {};
    const sweep =
      task.network === "3G.1" && task.skillVersion === 2 && task.step === 0;
    const modules = course.modules.map(() => ({ wins: 0, trials: 0 }));
    let wins = 0,
      trials = 0;
    const rows = (await load("interaction-trials.jsonl")).trim().split("\n");
    const shared=task.screenSlots?.map(slot=>({slot,wins:0,trials:0}));
    if(rows.length!==task.generations)throw Error("Incomplete skill panel");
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
      if(shared) {
        if(!Array.isArray(row.screen) || row.screen.length!==shared.length)
          throw Error("Missing shared screen scores");
        let successes=0;
        for(const [j,total] of shared.entries()) {
          const result=row.screen[j];
          if(result?.slot!==total.slot || result.trials!==task.agents/shared.length ||
            !Number.isSafeInteger(result.wins) || result.wins<0 || result.wins>result.trials)
            throw Error("Invalid shared screen score");
          total.wins+=result.wins;
          total.trials+=result.trials;
          successes+=result.wins;
        }
        if(successes!==row.successes)throw Error("Shared screen total mismatch");
      }
      if (sweep) {
        const slot = (spec.seed + i) % 9;
        if (row.player?.requestedSlot !== slot || hotbar[slot])
          throw Error("Incorrect hotbar review position");
        hotbar[slot] = { wins: row.successes, trials: row.trials };
      }
      const travel = task.travelVersion === 2;
      const lesson = modernMotor(p)
        ? motorStep(task.step, i, spec.seed)
        : task.skillVersion === 2
          ? playerExercise(task, i, spec.seed)
          : travel
            ? travelStep(task.step, i, spec.seed)
            : task.network === "3C.1"
              ? miningExercise(task.step, i, spec.seed)
              : undefined;
      if (lesson !== undefined) {
        // An already completed pre-upgrade practical has no variant field.
        // Its single lesson is unambiguous. Exams must always prove coverage.
        if (
          task.network === "3C.1" &&
          (course.exam(task.step) || row.mining?.variant !== undefined) &&
          row.mining?.variant !== lesson
        )
          throw Error("Incorrect mining review exercise");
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
    if(shared) {
      for(const total of shared) {
        const score={wins:total.wins,trials:total.trials};
        finishPanel(p,{runId:run.id,panel:"screen",...total,
          exercises:{[task.step]:score},
          modules:course.modules.map((_,i)=>Math.floor(task.step/course.size)===i ? score : {wins:0,trials:0})});
      }
    } else finishPanel(p, {
      runId: run.id,
      slot: task.slot!,
      panel: task.panel,
      wins,
      ...(course.cumulative ? { exercises, modules } : {}),
      ...(sweep ? { hotbar } : {}),
      trials,
    });
  }
  p.segment++;
  p.current = undefined;
}
