import { travelStep } from "../../../packages/core/src/travel-lessons.js";
import { examination, lessons } from "../../../packages/core/src/generalist.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Run } from "@mlcraft/core";
import type {
  SkillPlan,
  SkillSettings,
  SkillScore,
} from "../../../packages/core/src/skill-plan.js";
import { panelScore } from "./combat-review.js";

export function createSkillPlan(
  id: string,
  settings: SkillSettings,
  threshold: number,
): SkillPlan {
  return {
    id,
    settings: settings.network.startsWith("3B")
      ? { ...settings, travelVersion: 2 }
      : settings,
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
const legacy = (p: SkillPlan) =>
  p.settings.network === "3B.1" && p.settings.travelVersion !== 2;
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
  const exam =
    p.settings.travelVersion === 2 && p.settings.generalist && step % 8 === 7;
  return {
    ...p.settings,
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
      ? exam
        ? step === 47
          ? 42
          : 7
        : panel === "screen"
          ? 4
          : 8
      : p.mixed
        ? 3
        : Math.min(p.trained ? 2 : 3, budget(p) - p.trained),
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
  const [base, a, b] = rates.slice(-3);
  if (p.trained >= 3 && p.trained < budget(p) && (a + b) / 2 >= base + 0.02)
    return;
  p.slots = [...new Set(slots)].slice(0, 3);
  p.round++;
  p.phase = "screen";
}
const rate = (s: SkillScore) => s.wins / s.trials;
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
    throw Error("Mismatched specialist panel");
  const gate =
    p.settings.generalist &&
    (legacy(p) ? step === 10 : examination(p.settings.network, step))
      ? (p.settings.examThreshold ?? 0.85)
      : p.threshold;
  p.scores.push({ ...score, testedStep: task.step });
  if (p.phase === "screen") {
    if (p.scores.length < p.slots.length) return;
    const best = p.scores.reduce((a, b) => (rate(b) > rate(a) ? b : a));
    if (rate(best) >= gate) {
      p.selected = best.slot;
      p.phase = "confirmA";
      return;
    }
  } else if (p.phase === "confirmA") {
    p.phase = "confirmB";
    return;
  } else {
    const [a, b] = p.scores.filter(
      (s) => s.panel === "confirmA" || s.panel === "confirmB",
    );
    const pooled = (a.wins + b.wins) / (a.trials + b.trials);
    const regression =
      p.phase === "regression" ? rate(score) - rate(p.scores.at(-2)!) : 0;
    const modulesPass =
      step !== 47 ||
      p.settings.travelVersion !== 2 ||
      Array.from({ length: 6 }, (_, i) => {
        const x = a.modules?.[i],
          y = b.modules?.[i];
        return (
          x &&
          y &&
          x.trials + y.trials > 0 &&
          (x.wins + y.wins) / (x.trials + y.trials) >= 0.75
        );
      }).every(Boolean);
    if (
      modulesPass &&
      pooled >= gate &&
      (!p.settings.generalist ||
        regression + 1e-9 >= -(p.settings.regressionTolerance ?? 0.1))
    ) {
      if (p.phase === "confirmB" && p.champions.length) {
        p.phase = "reference";
        return;
      }
      if (p.phase === "reference") {
        p.phase = "regression";
        return;
      }
      if (
        p.phase === "regression" &&
        p.settings.travelVersion === 2 &&
        step % 8 === 7
      ) {
        // Replay completed module exams after the previous lesson check.
        const earlier = p.champions.find(
          (c) =>
            c.step % 8 === 7 &&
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
        rate: pooled,
        ...(p.phase === "regression"
          ? { regressionDelta: rate(score) - rate(p.scores.at(-2)!) }
          : {}),
      });
      if (
        p.step ===
        (p.settings.generalist
          ? legacy(p)
            ? 10
            : lessons(p.settings.network).length - 1
          : 3)
      ) {
        if (p.settings.generalist && p.settings.continueMixed) {
          p.mixed = true;
          p.trained = 0;
        } else p.status = "completed";
      } else {
        p.step++;
        p.trained = 0;
      }
    }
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
    skill?.planId !== p.id ||
    skill.segment !== p.segment ||
    skill.network !== task.network ||
    (skill.travelVersion ?? 1) !== (task.travelVersion ?? 1) ||
    !!skill.generalist !== !!task.generalist ||
    !!skill.mixed !== !!task.mixed ||
    skill.step !== task.step ||
    spec.agents !== task.agents ||
    spec.seed !== (task.panelSeed ?? task.seed) ||
    spec.component !== (task.evaluate ? "evaluation" : "pipeline")
  )
    throw Error("Wrong specialist segment");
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
      throw Error("Incomplete specialist training checkpoint");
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
      skill.panel !== task.panel ||
      (spec.stage === "pvp" &&
        (spec.combatPanel !== task.panel || spec.combatCandidate !== task.slot))
    )
      throw Error("Wrong specialist evaluation");
    const modules = Array.from({ length: 6 }, () => ({ wins: 0, trials: 0 }));
    let wins = 0,
      trials = 0;
    if (spec.stage === "pvp") ({ wins, trials } = await panelScore(root, run));
    else {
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
          throw Error("Invalid specialist trial");
        if (task.travelVersion === 2 && task.step === 47) {
          const bucket = modules[Math.floor(row.travel?.lesson / 8)];
          if (!bucket || row.travel.lesson !== travelStep(47, i, spec.seed))
            throw Error("Incorrect final examination exercise");
          bucket.trials += row.trials;
          bucket.wins += row.successes;
        }
        wins += row.successes;
        trials += row.trials;
      }
    }
    finishPanel(p, {
      runId: run.id,
      slot: task.slot!,
      panel: task.panel,
      wins,
      ...(task.travelVersion === 2 && task.step === 47 ? { modules } : {}),
      trials,
    });
  }
  p.segment++;
  p.current = undefined;
}
