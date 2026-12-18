import { generalistIds } from "../../../packages/core/src/phase3.js";
import {
  fullGameLesson,
  speedGameLesson,
  type AgentComposition,
  type CurriculumRun,
} from "../../../packages/core/src/curriculum.js";
import type {
  SavedController,
  SimulationTrial,
} from "../../../packages/core/src/simulation.js";
import type { Run } from "@mlcraft/core";
import {
  speedrunReport,
  standardSurvival,
  type TimedAttempt,
} from "../../../packages/core/src/speedrun.js";
import { verifyRewards } from "./game-rewards.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import type { SurvivalAdapter } from "./simulations.js";

export type GameHost = {
  adapter: SurvivalAdapter;
  scheduler: Scheduler;
  busy: () => boolean;
};

export const gameSeed = (seed: number, index: number) =>
  1 + ((seed + index * 7919) % 2147483646);

export async function launchGame(
  host: GameHost,
  store: Store,
  batch: CurriculumRun,
  signal: AbortSignal,
) {
  if (host.busy()) throw Error("The dedicated survival server is busy");
  host.adapter.assertIdle();
  const composition = batch.compositions[0];
  const controllers: SavedController[] = [];
  for (const key of generalistIds) {
    const id = composition.sources[key];
    if (!id) continue;
    const source = store.getRun(id);
    if (!source || !composition.hashes[key])
      throw Error("Missing frozen controller " + key);
    const { stage, skill, combat } = source.spec;
    controllers.push({
      id,
      hash: composition.hashes[key],
      stage,
      skill,
      combat,
    });
  }
  const seed = gameSeed(batch.seed, batch.cursor);
  const generation = await host.adapter.prepare(seed, signal);
  signal.throwIfAborted();
  return host.adapter.launch(seed, generation, {
    batch: batch.id,
    source: composition.id,
    offset: batch.cursor,
    fullGame: { composition, ticks: batch.ticks, speedrun: batch.speedrun },
    agent: { id: composition.id, name: composition.name, controllers },
  });
}

export function verifyGame(
  batch: CurriculumRun,
  run: Run,
  trial: SimulationTrial,
) {
  const tag = run.spec.simulation;
  const seed = gameSeed(batch.seed, batch.cursor);
  const agent = batch.compositions[0];
  const won =
    trial.creditsMs !== undefined &&
    trial.creditsMs === trial.ms &&
    trial.endMs !== undefined &&
    trial.dragonMs !== undefined &&
    trial.endMs >= 0 &&
    trial.dragonMs >= trial.endMs &&
    trial.ms >= trial.dragonMs &&
    trial.ms > 0;
  if (
    !tag?.fullGame ||
    !!tag.fullGame.speedrun !== !!batch.speedrun ||
    run.status !== "completed" ||
    !Number.isFinite(Date.parse(run.createdAt)) ||
    !standardSurvival(run.spec, run.world) ||
    run.spec.backend !== "mineflayer" ||
    !trial.generation ||
    [trial.netherMs, trial.endMs, trial.dragonMs, trial.creditsMs].some(
      (ms) =>
        ms !== undefined && (!Number.isFinite(ms) || ms < 0 || ms > trial.ms),
    ) ||
    (trial.creditsMs !== undefined && !won) ||
    (trial.dragonMs !== undefined &&
      (trial.endMs === undefined || trial.dragonMs < trial.endMs)) ||
    tag.fullGame.ticks !== batch.ticks ||
    tag.batch !== batch.id ||
    tag.offset !== batch.cursor ||
    tag.source !== agent.id ||
    tag.fullGame.composition.id !== agent.id ||
    tag.fullGame.composition.hashes.selector !== agent.hashes.selector ||
    run.spec.component !== "evaluation" ||
    run.spec.seed !== seed ||
    !run.world ||
    run.world.settings.seed !== String(seed) ||
    run.world.generationId !== trial.generation ||
    trial.child !== run.id ||
    trial.trial !== batch.cursor + 1 ||
    trial.seed !== seed ||
    trial.agent !== agent.id ||
    !Number.isFinite(trial.ms) ||
    trial.ms <= 0 ||
    !Number.isInteger(trial.deaths) ||
    trial.deaths < 0 ||
    !Number.isInteger(trial.steps) ||
    trial.steps < 1 ||
    trial.steps > batch.ticks ||
    trial.success !== won ||
    (!won && trial.steps !== batch.ticks)
  )
    throw Error("Unverified or incomplete full-game rollout");
  return {
    progress: verifyRewards(trial),
    lesson: batch.speedrun ? speedGameLesson : fullGameLesson,
    timing: {
      id: run.id,
      generation: trial.generation,
      startedAt: Date.parse(run.createdAt),
      speedrun: !!batch.speedrun,
      status: "completed",
      splits: {
        "enter-nether": trial.netherMs,
        "enter-end": trial.endMs,
        "kill-dragon": trial.dragonMs,
        credits: trial.creditsMs,
      },
    } satisfies TimedAttempt,
    success: won,
    survived: trial.deaths === 0,
    seed,
  };
}

// Only solo attempts by this frozen composition can qualify it. Aborted
// worlds also consume a slot, so cancelling a bad seed cannot protect a streak.
export function speedHistory(
  batches: CurriculumRun[],
  agent: AgentComposition,
  lookup: (id: string) => Run | undefined,
) {
  const attempts: TimedAttempt[] = [];
  for (const r of batches) {
    const source = r.compositions[0];
    if (
      !r.fullGame ||
      !r.fineTuneSelector ||
      r.mode !== "End-to-end" ||
      source?.id !== agent.id ||
      !agent.hashes.selector ||
      source.hashes.selector !== agent.hashes.selector
    )
      continue;
    const verified = new Set<string>();
    for (const [i, result] of r.results.entries()) {
      const a = result.timing;
      if (
        !a ||
        a.id !== r.rollouts?.[i] ||
        result.composition !== agent.id ||
        result.lesson !== (r.speedrun ? speedGameLesson : fullGameLesson)
      )
        continue;
      attempts.push(a);
      verified.add(a.id);
    }
    for (const id of r.children) {
      if (verified.has(id)) continue;
      const child = lookup(id);
      if (
        !child?.world ||
        child.spec.simulation?.batch !== r.id ||
        !child.spec.simulation.fullGame
      )
        continue;
      if (
        ["failed", "cancelled", "interrupted"].includes(child.status) ||
        (child.status === "completed" &&
          (r.child !== id || !["running", "paused"].includes(r.status)))
      )
        attempts.push({
          id,
          generation: child.world.generationId,
          startedAt: Date.parse(child.createdAt),
          status: child.status,
          speedrun: !!r.speedrun,
          splits: {},
        });
    }
  }
  return speedrunReport(attempts);
}
