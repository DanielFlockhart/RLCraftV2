import type { Metric, Run, RunSpec } from "@mlcraft/core";
import {
  MOTOR_TRIALS_PER_EVOLUTION,
  playerTrialPlan,
} from "../../../packages/core/src/motor.js";

// A retry replays the same population batch and layout. Only the worker knows
// how to hold the world safely between two batches.
export async function* trainingEpisodes(
  spec: RunSpec,
  worker: {
    checkpoint: () => Promise<Record<string, unknown>>;
    stopping: () => boolean;
    hold: (first: boolean) => Promise<void>;
    progress: (episode: number) => void;
  },
) {
  const resume =
    spec.stage === "skill" ? spec.skill?.resume : spec.combatResume;
  const firstEpisode = resume
    ? Number((await worker.checkpoint()).episode) + 1
    : 1;
  if (firstEpisode > 1) worker.progress(firstEpisode - 1);
  let retrying = false;
  for (
    let episode = firstEpisode;
    episode <= spec.episodes && !worker.stopping();
  ) {
    await worker.hold(episode === firstEpisode);
    if (worker.stopping()) break;
    const trial = playerTrialPlan(spec, episode);
    const heldOut =
      spec.component === "evaluation" ||
      trial.scenario === MOTOR_TRIALS_PER_EVOLUTION - 1;
    let repeat = false;
    yield {
      episode,
      firstEpisode,
      trial,
      heldOut,
      retrying,
      retry: () => {
        repeat = true;
      },
    };
    retrying = repeat;
    if (!repeat) episode++;
  }
}

export function episodeCheckpoint(
  run: Run,
  episode: number,
  snapshot: Record<string, unknown>,
) {
  return {
    ...snapshot,
    runId: run.id,
    stage: run.spec.stage,
    seed: run.spec.seed,
    episode,
    createdAt: new Date().toISOString(),
  };
}

export function neatMetrics(
  report: Record<string, number>,
  population: number,
): NonNullable<Metric["neat"]> {
  return {
    generation: report.generation ?? 0,
    species: report.species ?? 1,
    bestFitness: report.bestFitness ?? 0,
    population: report.population ?? population,
    generationBestFitness: report.generationBestFitness ?? 0,
    generationMeanFitness: report.generationMeanFitness,
    behaviorNiches: report.behaviorNiches,
    behaviorPreserved: report.behaviorPreserved,
    overflowImmigrants: report.overflowImmigrants,
    bestWins: report.bestWins ?? 0,
    generationBestWins: report.generationBestWins ?? 0,
    heldoutPopulationMeanReward: report.heldoutPopulationMeanReward ?? 0,
  };
}
