import test from "node:test";
import assert from "node:assert/strict";
import { summarizeCombatFitness } from "../apps/control/src/combat-fitness.js";

const agents = (reward: number) => Array.from({ length: 8 }, () => ({ reward }));

test("combat fitness reconstructs a completed generation across resumed run segments", () => {
  const points = summarizeCombatFitness([
    {
      runId: "first", agents: 8,
      episodes: [{ episode: 1, agents: agents(1), combat: { trials: 8 } }],
      evolutions: [],
    },
    {
      runId: "continued", agents: 8,
      episodes: [
        { episode: 2, agents: agents(3), combat: { trials: 8 } },
        { episode: 3, agents: agents(100), combat: { trials: 8 } },
      ],
      evolutions: [{ episode: 3, generation: 1, heldoutPopulationMeanReward: 100 }],
    },
  ]);
  assert.deepEqual(points, [{ stageGeneration: 1, generation: 1, episode: 3,
    meanFitness: 2, runId: "continued" }]);
});

test("combat fitness uses saved population averages and omits incomplete historical generations", () => {
  const points = summarizeCombatFitness([{
    runId: "run", agents: 8,
    episodes: [{ episode: 1, agents: agents(1), combat: { trials: 8 } }],
    evolutions: [
      { episode: 3, generation: 1, heldoutPopulationMeanReward: 0 },
      { episode: 6, generation: 2, generationMeanFitness: -4.25 },
    ],
  }]);
  assert.deepEqual(points, [{ stageGeneration: 1, generation: 2, episode: 6,
    meanFitness: -4.25, runId: "run" }]);
});
