import type { Run, RunSpec, WorldRunContext } from "./index.js";
import type { ProgressEvidence } from "./progression.js";

export const speedrunGate = { window: 10, wins: 9 };
export const splitNames = {
  "enter-nether": "Nether entry",
  "enter-end": "End entry",
  "kill-dragon": "Dragon defeated",
  credits: "Finish",
} as const;
export type Split = keyof typeof splitNames;
export interface SpeedrunClock {
  startedAt: number;
  splits: Partial<Record<Split, number>>;
}

// All timestamps are relative to the first playable tick. Loading the server
// and connecting the agent are outside the measured interval.
export function recordSplit(clock: SpeedrunClock, evidence: ProgressEvidence) {
  const id = evidence.milestoneId as Split;
  const elapsed = evidence.at - clock.startedAt;
  if (
    !Object.hasOwn(splitNames, id) ||
    evidence.origin !== "live" ||
    evidence.gameMode !== "survival" ||
    !Number.isFinite(elapsed) ||
    elapsed < 0 ||
    clock.splits[id] !== undefined ||
    clock.splits.credits !== undefined
  )
    return;
  if (id === "credits") {
    if (
      evidence.source !== "credits" ||
      clock.splits["kill-dragon"] === undefined ||
      elapsed < clock.splits["kill-dragon"] ||
      elapsed === 0
    )
      return;
  } else if (id === "kill-dragon") {
    if (
      !["statistic", "advancement"].includes(evidence.source) ||
      clock.splits["enter-end"] === undefined ||
      elapsed < clock.splits["enter-end"]
    )
      return;
  } else if (evidence.source !== "dimension") return;
  clock.splits[id] = elapsed;
}

// The only reward is a terminal, strictly decreasing function of finish time.
// Scale by one hour to keep ordinary survival runs numerically well separated.
export function speedrunReward(finishMs?: number) {
  return finishMs && Number.isFinite(finishMs) && finishMs > 0
    ? 3_600_000 / (3_600_000 + finishMs)
    : 0;
}

export function eligibleAttempt(spec: RunSpec, world?: WorldRunContext) {
  return spec.component === "pipeline" && !spec.simulation && standardSurvival(spec, world);
}

export function standardSurvival(spec: RunSpec, world?: WorldRunContext) {
  const setup = spec.setup,
    rules = spec.rules;
  return (
    spec.stage === "survival" &&
    spec.mode === "minecraft" &&
    !spec.preview &&
    !spec.arena &&
    !spec.curriculum &&
    !spec.skill &&
    spec.agents === 1 &&
    spec.episodes === 1 &&
    world?.settings.type === "survival" &&
    world.settings.structures &&
    world.settings.gamemode === "survival" &&
    world.settings.difficulty !== "peaceful" &&
    !!setup &&
    setup.clearInventory &&
    !setup.items.length &&
    !setup.spawn &&
    (setup.gamemode === "world" || setup.gamemode === "survival") &&
    setup.experienceLevel === 0 &&
    !!rules &&
    !rules.keepInventory &&
    !rules.noHungerLoss &&
    rules.difficulty !== "peaceful" &&
    rules.drowningDamage &&
    rules.fallDamage &&
    rules.fireDamage &&
    rules.creeperEntityDamage &&
    rules.creeperBlockDamage &&
    Object.keys(rules.world).length === 0
  );
}

export type TimedAttempt = SpeedrunClock & {
  id: string;
  generation: string;
  status: Run["status"];
  speedrun: boolean;
};

export function speedrunReport(attempts: TimedAttempt[]) {
  const seen = new Set<string>();
  const recent = [...attempts]
    .sort((a, b) => a.startedAt - b.startedAt)
    .filter((a) => {
      if (seen.has(a.generation)) return false;
      seen.add(a.generation);
      return ["completed", "cancelled", "failed", "interrupted"].includes(
        a.status,
      );
    })
    .reverse()
    .slice(0, speedrunGate.window)
    .map((a) => {
      const end = a.splits["enter-end"];
      const kill = a.splits["kill-dragon"];
      const finish = a.splits.credits;
      const time =
        a.status === "completed" &&
        end !== undefined &&
        kill !== undefined &&
        finish !== undefined &&
        end >= 0 &&
        kill >= end &&
        finish >= kill &&
        finish > 0
          ? finish
          : undefined;
      return { ...a, time, reward: speedrunReward(time) };
    });
  const finishes = recent
    .filter((a) => a.reward > 0)
    .sort((a, b) => a.time! - b.time!);
  const wins = finishes.length;
  return {
    recent,
    wins,
    ready: recent.length === speedrunGate.window && wins >= speedrunGate.wins,
    best: finishes[0],
    medianMs: wins
      ? (finishes[Math.floor((wins - 1) / 2)].time! +
          finishes[Math.floor(wins / 2)].time!) /
        2
      : undefined,
  };
}
export type SpeedrunReport = ReturnType<typeof speedrunReport> & {
  trainerAvailable: boolean;
};
