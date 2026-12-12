import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PolicyObservation, RunSpec } from "@mlcraft/core";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";
import { trainingPlugins } from "../packages/agents/src/registry.js";
import { motorTrialPlan } from "../packages/core/src/motor.js";

test("motor, locomotion and interaction share combat NEAT operators and preserve training behaviors", async () => {
  const settings = { mode: "minecraft", component: "pipeline", agents: 8,
    episodes: 3, ticksPerEpisode: 1, tickMs: 100, seed: 42 } as const;
  const combat = new CombatNeat({ ...settings, stage: "pvp", combat: "C0" }).inspect("trainer");
  const stages = [
    { stage: "motor", motor: "M0" },
    { stage: "motor", locomotion: "L0" },
    { stage: "interaction", interaction: "A0" },
  ] as const;
  for (const stage of stages) {
    const spec: RunSpec = { ...settings, ...stage };
    const plugin = trainingPlugins[spec.stage];
    const trainer = plugin.createTrainer(spec);
    const policies = Array.from({ length: spec.agents }, (_, index) =>
      plugin.createPolicy(`agent_${index}`, spec));
    const inspection = await trainer.inspectModel!();
    for (const key of ["freshGenomeMaxHiddenNodes","freshGenomeMaxHiddenDepth","evolutionVersion",
      "addHiddenNodeRate","addConnectionRate","addFeedbackRate","structureOnlyChance",
      "longestPathBias","duplicateBranchRate","crossSpeciesChance","addChainRate"]) {
      assert.equal(inspection.hyperparameters[key],combat.hyperparameters[key],key);
    }
    assert.equal(combat.hyperparameters.evolutionVersion, 3);
    for (const key of ["weightMutationRate", "weightResetChance", "pruneConnectionRate"]) {
      assert.equal(inspection.hyperparameters[key], combat.hyperparameters[key], `${inspection.implementation} ${key}`);
    }
    assert.ok(inspection.nodes.some((node) => node.kind === "hidden"));

    const observation = {
      inputs: { channels: {} } as PolicyObservation["inputs"],
      tick: 0,
      motor: { targetDx: 10, targetDy: 0, targetDz: 0 },
      ...(spec.stage === "interaction" ? {
        interaction: { targetTier: 0, weakToolTier: 0, strongToolTier: 0, tools: [] },
      } : {}),
    };
    for (let episode = 1; episode <= 3; episode++) {
      for (const [index, policy] of policies.entries()) {
        await policy.reset(episode);
        const progress = episode === 3 ? 0.9 : index < 4 ? 0.3 : 0.7;
        await trainer.observe(`test:${index}`, {
          observation,
          nextObservation: { ...observation, motor: { ...observation.motor, targetDx: 10 * (1 - progress) } },
          interactionAimProgress: progress,
          action: {}, reward: episode === 3 ? 1_000 : index, done: true,
        });
      }
      const report = await trainer.endEpisode(episode);
      if (episode === 3) {
        assert.equal(report.generation, 1);
        assert.equal(report.behaviorNiches, 2);
        assert.equal(report.bestFitness, 7);
        assert.equal(report.heldoutPopulationMeanReward, 1_000);
      }
    }
  }
});

type Population = MotorNeat | CombatNeat;
type Score = (
  candidate: number,
  scenario: number,
  generation: number,
) => {
  reward: number;
  won: boolean;
};
const engines = [
  {
    name: "motor",
    stage: { stage: "motor", motor: "M7" } as const,
    resumeKey: "motorResume",
    sourceKey: "motorSource",
    create: (spec: RunSpec, root?: string): Population =>
      new MotorNeat(spec, root),
  },
  {
    name: "combat",
    stage: { stage: "pvp", combat: "C3" } as const,
    resumeKey: "combatResume",
    sourceKey: "combatSource",
    create: (spec: RunSpec, root?: string): Population =>
      new CombatNeat(spec, root),
  },
];

function advance(
  population: Population,
  spec: RunSpec,
  episodes: number,
  score: Score,
) {
  for (let step = 0; step < episodes; step++) {
    const trial = motorTrialPlan(
      population.checkpoint().episode + 1,
      spec.agents,
    );
    for (let index = 0; index < spec.agents; index++) {
      population.assign(index);
      const result = score(
        trial.batch * spec.agents + index,
        trial.scenario,
        trial.evolution,
      );
      population.observe(index, result.reward, result.won);
    }
    population.endEpisode();
  }
}

function assertPreservedChampion(
  population: Population,
  expected: { nodes: unknown; connections: unknown },
) {
  const saved = population.checkpoint();
  assert.deepEqual(saved.champion.nodes, expected.nodes);
  assert.deepEqual(saved.champion.connections, expected.connections);
  assert.deepEqual(saved.population[0].nodes, expected.nodes);
  assert.deepEqual(saved.population[0].connections, expected.connections);
  assert.equal(saved.population[0].fitness, 0);
  assert.equal(saved.population[0].wins, 0);
}

for (const engine of engines) {
  const spec: RunSpec = {
    ...engine.stage,
    continuous: true,
    mode: "minecraft",
    component: "pipeline",
    agents: 8,
    episodes: 9,
    ticksPerEpisode: 1,
    tickMs: 100,
    seed: 42,
  };

  test(`${engine.name} replaces a historical champion using current wins, excluding held-out results`, () => {
    const population = engine.create(spec);
    advance(population, spec, 3, (candidate) => ({
      reward: candidate === 0 ? 10000 : 0,
      won: candidate === 0,
    }));
    assert.equal(population.checkpoint().champion.wins, 2);
    const challenger = structuredClone(population.checkpoint().population[1]);
    advance(population, spec, 3, (candidate, scenario) => ({
      reward: scenario === 2 ? 1000000 : candidate === 1 ? -100 : 1000,
      won: scenario === 2 ? candidate === 2 : candidate === 1,
    }));
    const saved = population.checkpoint();
    assertPreservedChampion(population, challenger);
    assert.equal(saved.champion.wins, 2);
    assert.equal(saved.champion.fitness, -100);
    assert.equal(saved.bestFitness, -100);
    assert.equal(saved.speciesHistory.at(-1)?.bestFitness, -100);
    assert.equal(saved.resumeState.lastGlobalImproved, 2);
    assert.equal(saved.population.length, spec.agents);
    assert.equal(saved.heldoutPopulationMeanReward, 1000000);
  });

  test(`${engine.name} compares fresh fitness when current wins tie`, () => {
    const population = engine.create(spec);
    advance(population, spec, 3, (candidate) => ({
      reward: candidate === 0 ? 10000 : 0,
      won: false,
    }));
    const challenger = structuredClone(population.checkpoint().population[1]);
    advance(population, spec, 3, (candidate) => ({
      reward: candidate === 1 ? 5 : 1,
      won: false,
    }));
    assertPreservedChampion(population, challenger);
    assert.equal(population.checkpoint().champion.fitness, 5);
    assert.equal(population.checkpoint().resumeState.lastGlobalImproved, 2);
  });

  test(`${engine.name} refreshes retained champion scores, keeps ties and ignores score drift for stagnation`, () => {
    const population = engine.create(spec);
    advance(population, spec, 3, (candidate) => ({
      reward: candidate === 0 ? 10000 : 0,
      won: candidate === 0,
    }));
    const incumbent = structuredClone(population.checkpoint().champion);
    advance(population, spec, 3, () => ({ reward: 4, won: false }));
    assertPreservedChampion(population, incumbent);
    let saved = population.checkpoint();
    assert.equal(saved.champion.fitness, 4);
    assert.equal(saved.champion.wins, 0);
    assert.equal(saved.bestFitness, 4);
    assert.equal(saved.bestWins, 0);
    assert.equal(saved.speciesHistory.at(-1)?.bestFitness, 4);
    assert.equal(saved.resumeState.lastGlobalImproved, 1);
    advance(population, spec, 3, (candidate) => ({
      reward: candidate === 0 ? 9 : 8,
      won: false,
    }));
    assertPreservedChampion(population, incumbent);
    saved = population.checkpoint();
    assert.equal(saved.champion.fitness, 9);
    assert.equal(saved.resumeState.lastGlobalImproved, 1);
  });

  test(`${engine.name} restores partial generations without changing champion selection or later evolution`, () => {
    const root = mkdtempSync(join(tmpdir(), `${engine.name}-champion-resume-`));
    try {
      const sourceId = "00000000-0000-4000-8000-000000000301";
      const batched = { ...spec, agents: 3 };
      const original = engine.create(batched, root);
      const score: Score = (candidate, scenario, generation) => ({
        reward:
          generation === 0
            ? candidate === 0
              ? 10000
              : 0
            : candidate === 1
              ? 5
              : 1,
        won: scenario !== 2 && generation === 0 && candidate === 0,
      });
      // Nine episodes per evolution: save after training starts in generation two.
      advance(original, batched, 10, score);
      const saved = JSON.parse(
        JSON.stringify({ ...original.checkpoint(), seed: spec.seed }),
      );
      mkdirSync(join(root, sourceId));
      writeFileSync(
        join(root, sourceId, "checkpoint.json"),
        JSON.stringify(saved),
      );
      const restored = engine.create(
        { ...batched, [engine.resumeKey]: sourceId },
        root,
      );
      advance(original, batched, 17, score);
      advance(restored, batched, 17, score);
      const expected = original.checkpoint();
      const actual = restored.checkpoint();
      for (const key of [
        "population",
        "champion",
        "generation",
        "speciesHistory",
        "speciesLineages",
        "resumeState",
      ] as const)
        assert.deepEqual(actual[key], expected[key], key);
      assert.equal(actual.generation, 3);
      assert.equal(actual.champion.fitness, 5);
      assert.equal(actual.champion.wins, 0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${engine.name} frozen source evaluation never refreshes or replaces its champion`, () => {
    const root = mkdtempSync(
      join(tmpdir(), `${engine.name}-champion-evaluation-`),
    );
    try {
      const sourceId = "00000000-0000-4000-8000-000000000302";
      const training = engine.create(spec, root);
      advance(training, spec, 3, (candidate) => ({
        reward: candidate === 0 ? 10000 : 0,
        won: candidate === 0,
      }));
      mkdirSync(join(root, sourceId));
      writeFileSync(
        join(root, sourceId, "checkpoint.json"),
        JSON.stringify(training.checkpoint()),
      );
      const evaluationSpec: RunSpec = {
        ...spec,
        component: "evaluation",
        [engine.sourceKey]: sourceId,
      };
      const evaluation = engine.create(evaluationSpec, root);
      const before = structuredClone(evaluation.checkpoint());
      advance(evaluation, evaluationSpec, 6, (candidate) => ({
        reward: candidate,
        won: candidate === 1,
      }));
      const after = evaluation.checkpoint();
      assert.deepEqual(after.champion, before.champion);
      assert.deepEqual(after.population, before.population);
      assert.deepEqual(after.speciesHistory, before.speciesHistory);
      assert.equal(after.generation, before.generation);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
