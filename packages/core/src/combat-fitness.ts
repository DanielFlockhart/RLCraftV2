import { combatTrialPlan } from "./combat.ts";

export type CombatFitnessSegment = {
  runId: string;
  agents: number;
  population?: number;
  episodes: Array<{
    episode: number;
    agents: Array<{ reward: number }>;
    combat?: { trials: number };
  }>;
  evolutions: Array<{
    episode: number;
    generation: number;
    generationMeanFitness?: number;
    heldoutPopulationMeanReward?: number;
  }>;
};

export function summarizeCombatFitness(segments: CombatFitnessSegment[]) {
  const episodes = new Map<string, { row: CombatFitnessSegment["episodes"][number]; agents: number; trial: ReturnType<typeof combatTrialPlan> }>();
  const evolutions = new Map<number, CombatFitnessSegment["evolutions"][number] & { runId: string }>();
  for (const segment of segments) {
    if (segment.agents < 1) continue;
    for (const row of segment.episodes) {
      if (!Number.isSafeInteger(row.episode) || row.episode < 1) continue;
      const trial = combatTrialPlan(row.episode, segment.agents, segment.population);
      episodes.set(`${trial.evolution}:${trial.scenario}:${trial.batch * segment.agents}`, { row, agents: segment.agents, trial });
    }
    for (const evolution of segment.evolutions)
      if (Number.isSafeInteger(evolution.generation))
        evolutions.set(evolution.generation, { ...evolution, runId: segment.runId });
  }
  const agents = segments[0]?.agents ?? 0;
  if (agents < 1) return [];
  const { population } = combatTrialPlan(1, agents, segments[0]?.population);
  return [...evolutions.values()]
    .sort((a, b) => a.generation - b.generation)
    .flatMap((evolution) => {
      let meanFitness = evolution.generationMeanFitness;
      if (!Number.isFinite(meanFitness)) {
        const trainingTrials = evolution.heldoutPopulationMeanReward === undefined ? 3 : 2;
        let sum = 0;
        let count = 0;
        for (const { row: episode, agents, trial } of episodes.values()) {
          if (trial.evolution + 1 !== evolution.generation ||
              trial.scenario >= trainingTrials) continue;
          const active = Math.min(
            Math.max(0, episode.combat?.trials ?? agents),
            population - trial.batch * agents,
            episode.agents.length,
          );
          for (const agent of episode.agents.slice(0, active)) {
            if (!Number.isFinite(agent.reward)) continue;
            sum += agent.reward;
            count++;
          }
        }
        if (count !== trainingTrials * population) return [];
        meanFitness = sum / count;
      }
      return [{
        stageGeneration: 0,
        generation: evolution.generation,
        episode: evolution.episode,
        meanFitness: meanFitness!,
        runId: evolution.runId,
      }];
    })
    .map((point, index) => ({ ...point, stageGeneration: index + 1 }));
}
