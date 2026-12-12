import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import { combatAttackTicks, combatSight, projectileIntercept } from "../packages/agents/src/inputs/combat-perception.js";
import type {
  CombatFullRun,
  Observation,
  PolicyObservation,
  RunSpec,
} from "@mlcraft/core";
import {
  combatArena,
  combatValidationArena,
  combatDuelArena,
  combatDuelGenomeSlot,
  combatDuelPopulationOrder,
  insertCombatDuels,
  combatTrialPlan,
  combatRebatchEpisode,
  combatContinuousScenario,
  combatReward,
  combatSessions,
  combatSetup,
  combatMobTypes,
  combatMobTemperament,
  combatFullRunTargetEpisodes,
  combatMeleeSessions,
  combatMeleeContinuationSessions,
} from "../packages/core/src/combat.js";

import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";
import {
  arenaBlockCount,
  arenaCellOrigin,
  arenaSpawn,
  ARENA_BLOCK_BUDGET,
} from "../packages/core/src/arenas.js";
import {
  CombatNeat,
  CombatPolicy,
  ScriptedCombatPolicy,
  combatFeatures,
} from "../packages/agents/src/combat-neat.js";
import { inspectModels } from "../packages/agents/src/inspection.js";
import { allocateNeatOffspring, validGenome, type Genome } from "../packages/agents/src/neat-learning.js";
import { Store } from "../apps/control/src/store.js";

test("melee continuation skips projectile, caster and skeleton stages after C4", () => {
  assert.deepEqual(combatMeleeContinuationSessions.map((session) => session.id), [
    "C7", "C8", "C9", "C12", "C13", "C14", "C17", "C18", "C21",
    "C22", "C23", "C24", "C29", "C30", "C32", "C33", "C34",
  ]);
  assert.deepEqual(combatMeleeSessions.slice(0, 5).map((session) => session.id),
    ["C0", "C1", "C2", "C3", "C4"]);
});

test("every combat session has a valid 64-agent arena and real loadout", () => {
  const plugin = readFileSync(
    join(
      process.cwd(),
      "plugins/viewer-guard/src/dev/rlcraft/viewer/TrainingArenas.java",
    ),
    "utf8",
  );
  for (const mob of combatMobTypes)
    assert.ok(
      plugin.includes(`"${mob}"`),
      `${mob} must be spawnable by the plugin`,
    );
  for (const mob of combatMobTypes)
    assert.ok(combatMobTemperament[mob], `${mob} needs a temperament input`);
  const weapons = new Set(combatSessions.map((session) => session.weapon));
  for (const material of [
    "wooden",
    "golden",
    "stone",
    "iron",
    "diamond",
    "netherite",
  ])
    for (const kind of ["sword", "axe"])
      assert.ok(
        weapons.has(
          `${material}_${kind}` as NonNullable<
            (typeof combatSessions)[number]["weapon"]
          >,
        ),
      );
  for (const weapon of ["bow", "crossbow", "trident"])
    assert.ok(
      weapons.has(
        weapon as NonNullable<(typeof combatSessions)[number]["weapon"]>,
      ),
    );
  for (const session of combatSessions) {
    const arena = arenaSpecSchema.parse(combatArena(session.id, 42));
    const setup = combatSetup(session.id);
    assert.equal(arena.layout, "individual");
    assert.ok(arena.blueprint.entities.length >= 1);
    assert.ok(arenaBlockCount(arena, 64) <= ARENA_BLOCK_BUDGET);
    assert.ok(
      arena.blueprint.entities.reduce(
        (count, entity) => count + entity.count,
        0,
      ) *
        64 <=
        128,
    );
    validateArenaRun({
      stage: "pvp",
      combat: session.id,
      mode: "minecraft",
      component: "pipeline",
      agents: 64,
      episodes: 3,
      ticksPerEpisode: 10,
      tickMs: 100,
      seed: 42,
      arena,
      setup,
    });
    assert.equal(
      new Set(setup.items.map((item) => item.slot)).size,
      setup.items.length,
    );
    assert.equal(setup.applyEachEpisode, true);
  }
});

test("combat scenarios vary deterministically without changing arena bounds", () => {
  const first = combatArena("C0", 42);
  const repeated = combatArena("C0", 42);
  const other = combatArena("C0", 43);
  assert.deepEqual(first, repeated);
  assert.notDeepEqual(first.blueprint.entities[0].position, other.blueprint.entities[0].position);
  assert.deepEqual(first.origin, other.origin);
  arenaSpecSchema.parse(first);
  arenaSpecSchema.parse(other);
});

test("training, validation, and frozen combat use disjoint spawn layouts", () => {
  for (const session of combatSessions) {
    const layouts = (arena: (id: typeof session.id, seed: number) => ReturnType<typeof combatArena>) =>
      new Set(Array.from({ length: 80 }, (_, seed) => JSON.stringify(arena(session.id, seed).blueprint.spawn)));
    const training = layouts(combatArena);
    const validation = layouts(combatValidationArena);
    const frozen = layouts((id, seed) => combatValidationArena(id, seed, true));
    assert.ok([...validation].every((spawn) => !training.has(spawn)));
    assert.ok([...frozen].every((spawn) => !training.has(spawn) && !validation.has(spawn)));
  }
});

function longestHiddenPath(genome: Genome) {
  const distances = new Map<number, number>();
  const outgoing = new Map<number, number[]>();
  for (const edge of genome.connections) {
    if (!edge.enabled || edge.recurrent) continue;
    const targets = outgoing.get(edge.from);
    if (targets) targets.push(edge.to);
    else outgoing.set(edge.from, [edge.to]);
  }
  let longest = 0;
  for (const { id, depth } of [...genome.nodes].sort((a, b) => a.depth - b.depth)) {
    const incoming = depth === 0 ? 0 : distances.get(id);
    if (incoming === undefined) continue;
    if (depth === 1) longest = Math.max(longest, incoming);
    const distance = incoming + Number(depth > 0 && depth < 1);
    for (const target of outgoing.get(id) ?? [])
      distances.set(target, Math.max(distance, distances.get(target) ?? 0));
  }
  return longest;
}

test("fresh mob and duel populations have reproducible, varied feedforward and recurrent topologies", () => {
  const spec: RunSpec = {
    stage: "pvp",
    combat: "C1",
    combatDuel: true,
    mode: "minecraft",
    component: "pipeline",
    agents: 8,
    combatPopulation: 128,
    episodes: 3,
    ticksPerEpisode: 10,
    tickMs: 100,
    seed: 42,
  };
  const { population } = new CombatNeat(spec).checkpoint();
  assert.deepEqual(population, new CombatNeat(spec).checkpoint().population);
  assert.notDeepEqual(population, new CombatNeat({ ...spec, seed: 43 }).checkpoint().population);

  const hiddenCounts = new Set<number>();
  const connectionCounts = new Set<number>();
  for (const genome of population) {
    const hidden = genome.nodes.filter((node) => node.depth > 0 && node.depth < 1);
    hiddenCounts.add(hidden.length);
    const nodes = new Map(genome.nodes.map((node) => [node.id, node]));
    const enabled = genome.connections.filter((edge) => edge.enabled);
    connectionCounts.add(enabled.length);
    assert.equal(nodes.size, genome.nodes.length);
    assert.equal(new Set(genome.connections.map((edge) => edge.innovation)).size, genome.connections.length);
    for (const edge of enabled) {
      const from = nodes.get(edge.from);
      const to = nodes.get(edge.to);
      assert.ok(from && to && (edge.recurrent ? from.depth >= to.depth : from.depth < to.depth));
    }
    for (const node of hidden) {
      assert.ok(enabled.some((edge) => edge.to === node.id));
      assert.ok(enabled.some((edge) => edge.from === node.id));
    }
  }
  assert.ok(Math.min(...hiddenCounts) <= 8);
  assert.ok(population.some(g => g.connections.some(e => e.recurrent)));
  assert.ok(hiddenCounts.size > 20);
  assert.ok(Math.max(...hiddenCounts) > 128 && Math.max(...hiddenCounts) <= 256);
  assert.ok(connectionCounts.size > 20);
  const pathDepths = new Set(population.map(longestHiddenPath));
  assert.ok(Math.max(...pathDepths) >= 10 && Math.max(...pathDepths) <= 12);
  assert.ok(pathDepths.size >= 9);
  assert.ok(population.some((genome) => genome.nodes.some(({ id, depth }) =>
    depth > 0 && depth < 1 &&
    genome.connections.filter((edge) => edge.enabled && edge.to === id).length > 1 &&
    genome.connections.filter((edge) => edge.enabled && edge.from === id).length > 1)));

  const mobPopulation = new CombatNeat({ ...spec, combatDuel: false }).checkpoint().population;
  assert.deepEqual(mobPopulation, population);
});

test("a crossover cannot split the same connection twice in one combat genome", () => {
  const neat = new CombatNeat({
    stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
  });
  const internals = neat as unknown as {
    random: () => number;
    addHiddenNode: (genome: Genome) => void;
    crossover: (first: Genome, second: Genome) => Genome;
  };
  function splitFirst(genome: Genome) {
    internals.random = () => 0;
    internals.addHiddenNode(genome);
  }
  const first = neat.checkpoint().population[0];
  const second = structuredClone(first);
  splitFirst(first);
  first.wins = 2;
  internals.random = () => 0.9;
  const child = internals.crossover(first, second);
  assert.equal(child.connections[0].enabled, true);
  splitFirst(child);
  assert.equal(new Set(child.nodes.map((node) => node.id)).size, child.nodes.length);
  assert.equal(new Set(child.connections.map((edge) => edge.innovation)).size, child.connections.length);
});

test("combat crossover can inherit both tied parents' structures and usually keeps disabled genes disabled", () => {
  const neat = new CombatNeat({
    stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
  });
  const internals = neat as unknown as {
    random: () => number;
    crossover: (first: Genome, second: Genome) => Genome;
  };
  const input = { id: 0, depth: 0 }, output = { id: 222, depth: 1 };
  const parent = (hiddenId: number, innovation: number, directEnabled: boolean): Genome => ({
    nodes: [input, output, { id: hiddenId, depth: 0.5 }],
    connections: [
      { innovation: 1, from: input.id, to: output.id, weight: 0.5, enabled: directEnabled },
      { innovation, from: input.id, to: hiddenId, weight: 1, enabled: true },
      { innovation: innovation + 1, from: hiddenId, to: output.id, weight: 0.5, enabled: true },
    ],
    fitness: 5,
    wins: 1,
  });
  const first = parent(250, 2, false), second = parent(251, 4, true);
  internals.random = () => 0;
  const tied = internals.crossover(first, second);
  assert.ok(validGenome(tied));
  assert.deepEqual(tied.nodes.map(({ id }) => id), [0, 222, 250, 251]);
  assert.deepEqual(tied.connections.map(({ innovation, enabled }) => [innovation, enabled]),
    [[1, false], [2, true], [3, true], [4, true], [5, true]]);
  first.wins++;
  assert.deepEqual(internals.crossover(first, second).connections.map(({ innovation }) => innovation), [1, 2, 3]);
});

test("combat mutations reset weights, find open connections, create feedback and prune orphaned nodes", () => {
  const neat = new CombatNeat({
    stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
  });
  const internals = neat as unknown as {
    random: () => number;
    mutate: (genome: Genome) => void;
    pruneConnection: (genome: Genome) => void;
  };
  const { inputs } = neat.checkpoint();
  const output = inputs.length + 1;
  const genome: Genome = {
    nodes: [{ id: 0, depth: 0 }, { id: 1, depth: 0 }, { id: output, depth: 1 }],
    connections: [{ innovation: -1, from: 0, to: output, weight: 3.5, enabled: true }],
    fitness: 0,
    wins: 0,
  };
  const draws = [0, 0, 0.75, 0, 0, 0, 0.5, 0.9, 0, 0, 0, 0.75, 0.9];
  internals.random = () => draws.shift() ?? 0.9;
  internals.mutate(genome);
  assert.ok(validGenome(genome));
  assert.equal(genome.connections[0].weight, 0.5);
  assert.ok(genome.connections.some((edge) => edge.from === 1 && edge.to === output && edge.enabled));
  assert.ok(genome.connections.some((edge) => edge.from === output && edge.to === output && edge.recurrent));
  const hidden = output + 50;
  genome.nodes.push({ id: hidden, depth: 0.5 });
  genome.connections.unshift(
    { innovation: -2, from: hidden, to: output, weight: 1, enabled: true },
    { innovation: -3, from: 0, to: hidden, weight: 1, enabled: true },
  );
  internals.random = () => 0;
  internals.pruneConnection(genome);
  assert.ok(validGenome(genome));
  assert.ok(!genome.nodes.some((node) => node.id === hidden));
});

test("combat feedback uses the previous decision and resets between agent trials", async () => {
  const neat = new CombatNeat({
    stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
  });
  const checkpoint = neat.checkpoint();
  const bias = checkpoint.inputs.length;
  const output = bias + 1;
  const genome = checkpoint.population[0];
  genome.connections = [
    { innovation: 1, from: bias, to: output, weight: 1, enabled: true },
    { innovation: 2, from: output, to: output, weight: -2, enabled: true, recurrent: true },
  ];
  checkpoint.population[1] = genome;
  const first = new CombatPolicy(neat, 0), second = new CombatPolicy(neat, 1);
  const observation = { inputs: { channels: {} } } as PolicyObservation;
  await first.reset(42);
  await second.reset(42);
  assert.equal((await first.act(observation)).controls?.forward, true);
  assert.equal((await first.act(observation)).controls?.forward, false);
  assert.equal((await second.act(observation)).controls?.forward, true);
  await first.reset(42);
  assert.equal((await first.act(observation)).controls?.forward, true);
  neat.endEpisode();
  await first.reset(42);
  assert.equal((await first.act(observation)).controls?.forward, true);
});

test("scripted combat scans when no opponent is visible", async () => {
  const baseline = new ScriptedCombatPolicy();
  const observation = {
    inputs: { channels: { "self.pose": { data: { yaw: 1 } } } },
    combat: { targets: 0 },
  } as unknown as PolicyObservation;
  assert.equal((await baseline.act(observation)).look?.yaw, 1.25);
});

test("agent duels give each pair an isolated cell and rotate their opponents", () => {
  const agents = 32;
  const arena = combatDuelArena("C1", 43);
  assert.deepEqual(arena.blueprint.entities, []);
  assert.deepEqual(arenaCellOrigin(arena, 0), arenaCellOrigin(arena, 1));
  assert.notDeepEqual(arenaCellOrigin(arena, 1), arenaCellOrigin(arena, 2));
  assert.equal(arenaSpawn(arena, 0).x, arenaSpawn(arena, 1).x);
  assert.notEqual(arenaSpawn(arena, 0).z, arenaSpawn(arena, 1).z);
  assert.equal(arenaBlockCount(arena, agents) * 2, arenaBlockCount(combatArena("C1", 43), agents));
  const opponents = new Map<number, Set<number>>();
  for (let scenario = 0; scenario < 3; scenario++) {
    const slots = Array.from({ length: agents }, (_, index) => combatDuelGenomeSlot(index, agents, scenario, 40));
    assert.deepEqual([...slots].sort((a, b) => a - b), Array.from({ length: agents }, (_, index) => index));
    slots.forEach((genome, index) => {
      const previous = opponents.get(genome) ?? new Set<number>();
      previous.add(slots[index ^ 1]);
      opponents.set(genome, previous);
    });
  }
  assert.ok([...opponents.values()].every((set) => set.size === 3));
});

test("duel matchmaking shuffles the whole population and keeps pairs together", () => {
  const population = 256, agents = 64, seed = 43, evolution = 150;
  const first = combatDuelPopulationOrder(population, 0, evolution, seed);
  assert.deepEqual(first, combatDuelPopulationOrder(population, 0, evolution, seed));
  assert.notDeepEqual(first, combatDuelPopulationOrder(population, 0, evolution + 1, seed));
  const opponents = new Map<number, Set<number>>();
  for (let scenario = 0; scenario < 3; scenario++) {
    const order = combatDuelPopulationOrder(population, scenario, evolution, seed);
    assert.equal(order.length, population);
    assert.deepEqual([...order].sort((a, b) => a - b), Array.from({ length: population }, (_, i) => i));
    for (let batch = 0; batch < population / agents; batch++) {
      const seats = order.slice(batch * agents, (batch + 1) * agents);
      assert.ok(new Set(seats.map((genome) => Math.floor(genome / agents))).size > 1);
      seats.forEach((genome, i) => {
        const prior = opponents.get(genome) ?? new Set<number>();
        prior.add(seats[i ^ 1]);
        opponents.set(genome, prior);
      });
    }
  }
  assert.ok([...opponents.values()].every((matches) => matches.size === 3));
});

test("legacy duel checkpoints finish the old scenario and resume shuffled seating deterministically", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-matchmaking-"));
  try {
    const id = "00000000-0000-4000-8000-000000000125";
    const spec: RunSpec = {
      stage: "pvp", combat: "C3", combatDuel: true, mode: "minecraft", component: "pipeline",
      agents: 8, combatPopulation: 32, episodes: 12, ticksPerEpisode: 10, tickMs: 100, seed: 43,
    };
    const checkpoint = new CombatNeat(spec, root).checkpoint();
    const { duelPopulationPairingFrom: _newField, ...legacyState } = checkpoint.resumeState;
    mkdirSync(join(root, id));
    const save = (value: object) => writeFileSync(join(root, id, "checkpoint.json"),
      JSON.stringify({ ...value, seed: spec.seed }));
    save({
      ...checkpoint, episode: 1,
      resumeState: { ...legacyState, evaluated: Array.from({ length: 8 }, (_, i) => [i, [0]]) },
    });
    const resume = () => new CombatNeat({ ...spec, combatResume: id }, root);
    let neat = resume();
    const assignBatch = () => Array.from({ length: 8 }, (_, i) => {
      neat.assign(i);
      return neat.inspect("policy", i).hyperparameters.genomeIndex;
    });
    for (let batch = 1; batch < 4; batch++) {
      assert.deepEqual(assignBatch(), Array.from({ length: 8 }, (_, i) =>
        batch * 8 + combatDuelGenomeSlot(i, 8, 0, 0)));
      neat.endEpisode();
    }
    const order = combatDuelPopulationOrder(32, 1, 0, spec.seed);
    assert.equal(neat.checkpoint().resumeState.duelPopulationPairingFrom, 5);
    assert.deepEqual(assignBatch(), order.slice(0, 8));
    neat.endEpisode();
    save(neat.checkpoint());
    neat = resume();
    for (let batch = 1; batch < 4; batch++) {
      assert.deepEqual(assignBatch(), order.slice(batch * 8, (batch + 1) * 8));
      neat.endEpisode();
    }
    assert.equal(neat.checkpoint().trialEvaluations, 64);
    assert.equal(neat.checkpoint().resumeState.duelPopulationPairingFrom, 5);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("duel insertion leaves completed stages and the running stage in place", () => {
  const stages: CombatFullRun["stages"] = (["C1", "C2", "C3", "C4"] as const).map((session) => ({
    session, agents: 32, population: 256, episodes: 480, ticksPerEpisode: 240, tickMs: 100,
    seed: 43, runIds: session === "C2" ? ["active-run"] : [],
  }));
  const result = insertCombatDuels(stages, 1, 3);
  assert.deepEqual(result.map((stage) => [stage.session, !!stage.duel]), [
    ["C1", false], ["C2", false], ["C2", true], ["C3", false], ["C3", true], ["C4", false],
  ]);
  assert.deepEqual(result[1].runIds, ["active-run"]);
  assert.equal(result[2].episodes, 72);
  assert.deepEqual(insertCombatDuels(result, 1, 3), result);
  assert.throws(() => insertCombatDuels(stages.map((stage) => ({ ...stage, agents: 5 })), 1, 3));
});

test("256 combat genomes evolve only after all 24 batches", () => {
  const spec: RunSpec = {
    stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
    agents: 32, combatPopulation: 256, episodes: 48, ticksPerEpisode: 10, tickMs: 100, seed: 43,
  };
  const neat = new CombatNeat(spec);
  const scenarios = new Map<number, ReturnType<typeof combatContinuousScenario>>();
  for (let episode = 1; episode <= 24; episode++) {
    const plan = combatTrialPlan(episode, spec.agents, spec.combatPopulation);
    assert.equal(plan.episodesPerEvolution, 24);
    assert.equal(plan.batch, (episode - 1) % 8);
    const scenario = combatContinuousScenario(episode, spec.agents, spec.seed, spec.combatPopulation);
    if (scenarios.has(plan.scenario)) assert.deepEqual(scenario, scenarios.get(plan.scenario));
    else scenarios.set(plan.scenario, scenario);

    for (let agent = 0; agent < spec.agents; agent++) {
      neat.assign(agent);
      neat.observe(agent, plan.scenario === 2 ? 900 : plan.batch);
    }
    assert.equal(neat.endEpisode(), episode === 24);
    if (episode < 24) assert.equal(neat.report().trialEvaluations, episode * 32);
  }
  const nextPopulation = neat.checkpoint().population;
  assert.equal(nextPopulation.length, 256);
  const immigrantHiddenCounts = new Set(nextPopulation.slice(-25).map((genome) =>
    genome.nodes.filter((node) => node.depth > 0 && node.depth < 1).length));
  assert.ok(immigrantHiddenCounts.size > 1);
  assert.ok(nextPopulation.slice(-25).some((genome) => longestHiddenPath(genome) >= 3));
  assert.equal(neat.report().generation, 1);
  assert.equal(neat.report().generationMeanFitness, 3.5);
  assert.equal(neat.report().heldoutPopulationMeanReward, 900);
});

test("combat batching resumes a partial generation and can transfer at a different batch size", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-batch-"));
  try {
    const id = "00000000-0000-4000-8000-000000000121";
    const spec: RunSpec = {
      stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
      agents: 4, combatPopulation: 10, episodes: 30, ticksPerEpisode: 10, tickMs: 100, seed: 43,
    };
    const partial = new CombatNeat(spec);
    const runTrial = (neat: CombatNeat, scenario: number) => {
      for (let agent = 0; agent < spec.agents; agent++) {
        neat.assign(agent);
        neat.observe(agent, scenario);
      }
      return neat.endEpisode();
    };
    runTrial(partial, 0);
    mkdirSync(join(root, id));
    const save = (neat: CombatNeat) =>
      writeFileSync(join(root, id, "checkpoint.json"), JSON.stringify({ ...neat.checkpoint(), seed: spec.seed }));
    save(partial);
    const resumed = new CombatNeat({ ...spec, combatResume: id }, root);
    for (let episode = 2; episode <= 9; episode++) {
      const plan = combatTrialPlan(episode, spec.agents, spec.combatPopulation);
      assert.equal(runTrial(resumed, plan.scenario), episode === 9);
      if (episode === 3) assert.equal(resumed.report().trialEvaluations, 10);
    }
    assert.equal(resumed.report().generationMeanFitness, 0.5);
    save(resumed);
    assert.throws(() => new CombatNeat({ ...spec, agents: 5, combatResume: id }, root));
    const transferred = new CombatNeat({ ...spec, agents: 5, combatResume: id, combatTransfer: true }, root);
    assert.equal(transferred.checkpoint().episode, 6);
    assert.equal(transferred.report().population, 10);
    assert.equal(transferred.report().trialEvaluations, 0);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("same-stage combat rebatching preserves a partial generation and skips all scored genomes", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-rebatch-"));
  try {
    const id = "00000000-0000-4000-8000-000000000124";
    const spec: RunSpec = {
      stage: "pvp", combat: "C1", component: "pipeline", mode: "minecraft",
      agents: 4, combatPopulation: 16, episodes: 30, ticksPerEpisode: 10, tickMs: 100, seed: 43,
    };
    assert.throws(() => combatRebatchEpisode(5, 0, 4, 8, 16));
    assert.throws(() => combatRebatchEpisode(6, 0, 4, 8, 16, true));
    const before = new CombatNeat(spec);
    for (let episode = 1; episode <= 6; episode++) {
      for (let agent = 0; agent < spec.agents; agent++) {
        before.assign(agent);
        before.observe(agent, episode);
      }
      assert.equal(before.endEpisode(), false);
    }
    const original = before.checkpoint();
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, "checkpoint.json"), JSON.stringify({ ...original, seed: spec.seed }));
    const after = new CombatNeat({ ...spec, agents: 8, combatResume: id, combatRebatch: true }, root);
    const restored = after.checkpoint();
    assert.equal(restored.episode, 3);
    assert.equal(restored.trialEvaluations, 24);
    assert.deepEqual(restored.population, original.population);
    assert.deepEqual(restored.resumeState, original.resumeState);
    for (let agent = 0; agent < 8; agent++) {
      after.assign(agent);
      assert.equal(after.inspect("policy", agent).hyperparameters.genomeIndex, 8 + agent);
    }
    assert.equal(after.endEpisode(), false);
    assert.equal(after.report().trialEvaluations, 32);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("third combat scenario is held out of fitness", () => {
  const spec: RunSpec = { stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline", agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 7 };
  const neat = new CombatNeat(spec);
  for (let episode = 0; episode < 3; episode++) {
    for (let index = 0; index < 8; index++) {
      neat.assign(index);
      neat.observe(index, episode === 2 ? 1000 : 2 + episode);
    }
    neat.endEpisode();
  }
  assert.equal(neat.report().heldoutPopulationMeanReward, 1000);
  assert.equal(neat.checkpoint().speciesHistory[0].bestFitness, 2.5);
});

test("verified wins outrank higher shaping reward and survive checkpoint resume", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-win-priority-"));
  try {
    const sourceId = "00000000-0000-4000-8000-000000000121";
    const spec: RunSpec = { stage: "pvp", combat: "C3", mode: "minecraft", component: "pipeline", agents: 8, episodes: 6, ticksPerEpisode: 10, tickMs: 100, seed: 42 };
    const neat = new CombatNeat(spec, root);
    for (let episode = 0; episode < 3; episode++) {
      for (let index = 0; index < 8; index++) {
        neat.assign(index);
        neat.observe(index, index === 0 ? -100 : 100, index === 0);
      }
      neat.endEpisode();
    }
    const checkpoint = neat.checkpoint();
    assert.equal(checkpoint.champion.wins, 2);
    assert.equal(checkpoint.champion.fitness, -100);
    assert.equal(checkpoint.generationBestWins, 2);
    assert.equal(checkpoint.generationMeanFitness, 75);
    mkdirSync(join(root, sourceId));
    writeFileSync(join(root, sourceId, "checkpoint.json"), JSON.stringify({ ...checkpoint, seed: 42 }));
    const restored = new CombatNeat({ ...spec, combatResume: sourceId }, root).checkpoint();
    assert.equal(restored.champion.wins, 2);
    assert.equal(restored.population.length, 8);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("retrying a combat Full Run keeps the original episode target", () => {
  assert.equal(combatFullRunTargetEpisodes(64, 252, 252), 316);
  assert.equal(combatFullRunTargetEpisodes(64, 285, 252), 316);
  assert.equal(combatFullRunTargetEpisodes(129, 285, 252), 381);
  assert.equal(combatFullRunTargetEpisodes(264, 100008, 99756, Number.MAX_SAFE_INTEGER), 100020);
  assert.throws(() => combatFullRunTargetEpisodes(64, 316, 252));
});

test("large combat populations retain distinct model inspections", async () => {
  const spec: RunSpec = { stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline", agents: 64, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 7 };
  const population = new CombatNeat(spec);
  const policies = Array.from({ length: 64 }, (_, index) => ({ username: `agent_${index}`, policy: new CombatPolicy(population, index) }));
  await Promise.all(policies.map(({ policy }) => policy.reset(7)));
  const variants = await inspectModels("pvp", policies);
  assert.ok(Buffer.byteLength(JSON.stringify(variants)) > 1_000_000);
  assert.equal(variants.reduce((count, variant) => count + variant.agents.length, 0), 64);
  assert.ok(variants.every((variant) => variant.inspection.status === "ready"));
});

test("combat NEAT receives mob identity, temperament, status, secondary threat, projectiles and weapon", () => {
  const spec: RunSpec = {
    stage: "pvp",
    combat: "C18",
    mode: "minecraft",
    component: "pipeline",
    agents: 8,
    episodes: 3,
    ticksPerEpisode: 10,
    tickMs: 100,
    seed: 42,
  };
  const names = new CombatNeat(spec).checkpoint().inputs as string[];
  const observation = {
    tick: 0,
    inputs: { channels: {} },
    combat: {
      health: 18,
      food: 20,
      targets: 2,
      targetDx: 4,
      targetDy: 0,
      targetDz: -3,
      targetHealth: 20,
      attackReady: 1,
      sword: 1,
      axe: 0,
      armor: 1,
      shield: 1,
      targetType: "creeper",
      secondType: "wolf",
      secondDx: -2,
      secondDy: 0,
      secondDz: 5,
      creeperFuse: 1,
      weapon: "diamond_sword",
      projectileCount: 1,
      projectileDx: 3,
      projectileDy: 1,
      projectileDz: 0,
    },
  } as PolicyObservation;
  const values = combatFeatures(observation);
  assert.equal(values.length, names.length);
  const feature = (name: string) => values[names.indexOf(name)];
  assert.equal(feature("opponent_creeper"), 1);
  assert.equal(feature("opponent_hostile"), 1);
  assert.equal(feature("second_opponent_wolf"), 1);
  assert.equal(feature("second_opponent_neutral"), 1);
  assert.equal(feature("creeper_fuse"), 1);
  assert.equal(feature("weapon_diamond"), 1);
  assert.equal(feature("projectile_count"), 0.25);
  assert.equal(feature("opponent_zombie"), 0);
});

test("combat perception distinguishes sight, cover, and incoming projectile trajectories", () => {
  let wall = false;
  const bot = {
    entity: { position: new Vec3(0.5, 0, 0.5), yaw: 0, pitch: 0, eyeHeight: 1.62 },
    blockAt: (at: Vec3) => ({
      shapes: wall && at.z === -2 ? [[0, 0, 0, 1, 1, 1]] : [],
    }),
  } as unknown as Bot;
  const enemy = { position: new Vec3(0.5, 0, -3.5), height: 1.8, width: 0.6 } as Bot["entity"];
  assert.equal(combatSight(bot, enemy, 90).visible, true);
  bot.entity.yaw = Math.PI;
  assert.equal(combatSight(bot, enemy, 90).inView, false);
  bot.entity.yaw = 0;
  wall = true;
  const occluded = combatSight(bot, enemy, 90);
  assert.equal(occluded.inView, true);
  assert.equal(occluded.visible, false);
  assert.deepEqual(projectileIntercept(new Vec3(0, 0, 8), new Vec3(0, 0, -2)), { ticks: 4, miss: 0 });
  assert.equal(projectileIntercept(new Vec3(0, 0, 8), new Vec3(0, 0, 2)), undefined);
  assert.equal(projectileIntercept(new Vec3(3, 0, 8), new Vec3(0, 0, -2)), undefined);
});

test("combat cooldown uses attack speed and equipment modifiers in game ticks", () => {
  const bot = {
    registry: { attributesByName: { attackSpeed: { resource: "generic.attack_speed" } } },
    entity: { attributes: { "generic.attack_speed": { value: 4, modifiers: [{ operation: 0, amount: -3 }] } } },
  } as unknown as Bot;
  assert.equal(combatAttackTicks(bot), 20);
});

test("combat rewards accepted kills and damage while penalizing damage taken", () => {
  const before: Observation = {
    position: { x: 0, y: 64, z: 0 },
    health: 20,
    food: 20,
    inventory: {},
    tick: 0,
    combat: {
      attackReady: 1,
      targets: [
        { id: 1, type: "zombie", position: { x: 2, y: 64, z: 0 }, health: 10 },
      ],
    },
  };
  const hit: Observation = {
    ...before,
    tick: 1,
    combat: {
      attackReady: 0,
      targets: [
        { id: 1, type: "zombie", position: { x: 2, y: 64, z: 0 }, health: 7 },
      ],
    },
  };
  const killed: Observation = {
    ...hit,
    tick: 2,
    combat: { attackReady: 0, targets: [] },
  };
  assert.ok(combatReward(before, hit, { attack: true }) > 0);
  assert.equal(combatReward(before, hit, { attack: true }, 0, 3, false, 1), 2.998);
  const confirmedHit: Observation = {
    ...before,
    tick: 1,
    combat: {
      attackReady: 0,
      confirmedHits: 1,
      targets: [{ id: 1, type: "zombie", position: { x: 2, y: 64, z: 0 } }],
    },
  };
  assert.ok(
    combatReward(
      { ...before, combat: { ...before.combat!, confirmedHits: 0 } },
      confirmedHit,
      { attack: true },
    ) > 1,
  );
  assert.ok(combatReward(hit, killed, { attack: true }) < 1, "a missing client entity cannot earn kill credit");
  assert.ok(combatReward(hit, killed, { attack: true }, 1) > 19);
  assert.ok(combatReward(before, { ...hit, health: 15 }, {}) < 0);
});

test("combat NEAT checkpoint restores and transfers the full population", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-neat-"));
  try {
    const sourceId = "00000000-0000-4000-8000-000000000111";
    const spec: RunSpec = {
      stage: "pvp",
      combat: "C0",
      mode: "minecraft",
      component: "pipeline",
      agents: 8,
      episodes: 3,
      ticksPerEpisode: 10,
      tickMs: 100,
      seed: 42,
    };
    const neat = new CombatNeat(spec, root);
    for (let episode = 1; episode <= 3; episode++) {
      for (let i = 0; i < 8; i++) {
        neat.assign(i);
        neat.observe(i, i + episode);
      }
      neat.endEpisode();
    }
    const original = neat.checkpoint();
    mkdirSync(join(root, sourceId));
    writeFileSync(
      join(root, sourceId, "checkpoint.json"),
      JSON.stringify({ ...original, seed: 42 }),
    );
    const resumed = new CombatNeat(
      { ...spec, combatResume: sourceId, episodes: 5 },
      root,
    ).checkpoint();
    assert.equal(resumed.episode, original.episode);
    assert.deepEqual(resumed.population, original.population);
    const transfer = new CombatNeat(
      {
        ...spec,
        combat: "C1",
        combatResume: sourceId,
        combatTransfer: true,
        episodes: 6,
      },
      root,
    ).checkpoint();
    assert.equal(transfer.session, "C1");
    assert.equal(transfer.population.length, original.population.length);
    assert.deepEqual(
      transfer.population.map((genome) => genome.connections),
      original.population.map((genome) => genome.connections),
    );
    assert.equal(transfer.trialEvaluations, 0);
    assert.ok(transfer.population.every((genome) => genome.fitness === 0));

    const seeded = new CombatNeat(
      { ...spec, combat: "C1", combatSource: sourceId, combatPopulation: 128 },
      root,
    ).checkpoint();
    assert.deepEqual(seeded.population[0].connections, original.champion.connections);
    const freshHiddenCounts = new Set(seeded.population.slice(96).map((genome) =>
      genome.nodes.filter((node) => node.depth > 0 && node.depth < 1).length));
    assert.ok(freshHiddenCounts.size > 1);
    assert.ok(seeded.population.slice(96).some((genome) => longestHiddenPath(genome) >= 3));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("combat evolution preserves distinct species across a stage transfer", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-diversity-"));
  try {
    const sourceId = "00000000-0000-4000-8000-000000000122";
    const spec: RunSpec = {
      stage: "pvp", combat: "C4", mode: "minecraft", component: "pipeline",
      agents: 64, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
    };
    const initial = new CombatNeat(spec, root).checkpoint();
    const population = Array.from({ length: 64 }, (_, index) => {
      const genome = structuredClone(initial.population[0]);
      for (const connection of genome.connections)
        connection.weight = (index % 20) * 0.25;
      return genome;
    });
    mkdirSync(join(root, sourceId));
    writeFileSync(join(root, sourceId, "checkpoint.json"), JSON.stringify({
      ...initial, seed: 42, population,
      resumeState: { ...initial.resumeState, compatibilityThreshold: 0.03 },
    }));
    const neat = new CombatNeat({ ...spec, combatResume: sourceId }, root);
    for (let episode = 0; episode < 3; episode++) {
      for (let index = 0; index < 64; index++) {
        neat.assign(index);
        neat.observe(index, 64 - index);
      }
      neat.endEpisode();
    }
    const evolved = neat.checkpoint();
    assert.equal(evolved.speciesHistory.at(-1)?.species.length, 20);
    assert.equal(evolved.population.length, 64);
    assert.equal(evolved.species, 20);
    assert.ok(evolved.resumeState.compatibilityThreshold > 0.03);
    // The v3 preservation budget is bounded. Young species may continue through mutated offspring.
    assert.equal(evolved.resumeState.diversity!.history.at(-1)!.allocations.species, 8);
    assert.ok(evolved.speciesHistory.at(-1)!.species.every(group => group.offspring > 0));
    assert.equal(evolved.speciesLineages.length, 20);

    writeFileSync(join(root, sourceId, "checkpoint.json"),
      JSON.stringify({ ...evolved, seed: 42 }));
    const transferred = new CombatNeat({
      ...spec, combat: "C5", combatResume: sourceId, combatTransfer: true,
    }, root).checkpoint();
    assert.equal(transferred.population.length, 64);
    assert.equal(transferred.species, 20);
    assert.deepEqual(
      transferred.population.map((genome) => genome.connections),
      evolved.population.map((genome) => genome.connections),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("combat breeding caps dominant lineages and reserves places for other species", () => {
  const result = allocateNeatOffspring([100_000, 12, 8, 1], 100);
  assert.equal(result.offspring[0], 30);
  assert.ok(result.offspring.slice(1).every((count) => count > 0));
  assert.equal(result.offspring.reduce((sum, count) => sum + count, 0), 100);
  assert.deepEqual(allocateNeatOffspring([1], 100), { offspring: [30], overflow: 70 });
});

test("combat reserves distinct engaging behaviors across checkpoint resume using training trials", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-behavior-"));
  try {
    const id = "00000000-0000-4000-8000-000000000123";
    const spec: RunSpec = {
      stage: "pvp", combat: "C3", mode: "minecraft", component: "pipeline",
      agents: 32, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42,
    };
    const shape = new CombatNeat(spec, root).checkpoint();
    const population = Array.from({ length: 32 }, (_, i) => {
      const genome = structuredClone(shape.population[0]);
      genome.connections[0].weight = i / 1000;
      return genome;
    });
    mkdirSync(join(root, id));
    const save = (checkpoint: object) =>
      writeFileSync(join(root, id, "checkpoint.json"), JSON.stringify({ ...checkpoint, seed: 42 }));
    save({ ...shape, population });
    let neat = new CombatNeat({ ...spec, combatResume: id }, root);
    for (let scenario = 0; scenario < 3; scenario++) {
      for (let index = 0; index < 32; index++) {
        neat.assign(index);
        neat.observe(index, 32 - index, index === 0, {
          approach: index === 0 ? 1 : 0.2,
          inReach: index === 0 ? 1 : 0.2,
          lateral: scenario === 2 ? 1 : 0,
          disengage: 0,
          engaged: index < 2 || scenario === 2,
        });
      }
      neat.endEpisode();
      if (scenario === 0) {
        save(neat.checkpoint());
        neat = new CombatNeat({ ...spec, combatResume: id }, root);
      }
    }
    const result = neat.checkpoint();
    assert.equal(result.population.length, 32);
    assert.equal(result.champion.wins, 2);
    assert.equal(result.behaviorNiches, 2);
    assert.equal(result.behaviorPreserved, 1);
    assert.ok(result.population.some((genome) =>
      JSON.stringify(genome.connections) === JSON.stringify(population[1].connections)));
    assert.equal(result.resumeState.trainingBehaviors.length, 0);
    assert.ok(result.speciesHistory.at(-1)!.species.every((group) => group.size <= 8));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("older combat checkpoints gain the new sensor and item-use nodes", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-upgrade-"));
  try {
    const id = "00000000-0000-4000-8000-000000000119";
    const spec: RunSpec = {
      stage: "pvp",
      combat: "C0",
      mode: "minecraft",
      component: "pipeline",
      agents: 8,
      episodes: 3,
      ticksPerEpisode: 10,
      tickMs: 100,
      seed: 42,
    };
    const current = new CombatNeat(spec, root).checkpoint();
    const newInputCount = current.inputs.length;
    const newOutputCount = current.outputs.length;
    const oldInputCount = 39;
    const oldOutputCount = 11;
    const mapId = (node: number): number | undefined =>
      node < oldInputCount
        ? node
        : node === newInputCount
          ? oldInputCount
          : node > newInputCount && node <= newInputCount + oldOutputCount
            ? oldInputCount + node - newInputCount
            : undefined;
    const graph = (genome: (typeof current.population)[number]) => ({
      ...genome,
      nodes: genome.nodes.flatMap((node) => {
        const id = mapId(node.id);
        return id === undefined ? [] : [{ ...node, id }];
      }),
      connections: genome.connections.flatMap((connection) => {
        const from = mapId(connection.from),
          to = mapId(connection.to);
        return from === undefined || to === undefined
          ? []
          : [{ ...connection, from, to }];
      }),
    });
    const old = {
      ...current,
      seed: 42,
      inputs: current.inputs.slice(0, oldInputCount),
      outputs: current.outputs.slice(0, oldOutputCount),
      population: current.population.map(graph),
      resumeState: {
        ...current.resumeState,
        nextNode: oldInputCount + oldOutputCount + 1,
        innovations: current.resumeState.innovations.flatMap(
          ([key, innovation]) => {
            const [from, to] = key.split(":").map(Number).map(mapId);
            return from === undefined || to === undefined
              ? []
              : [[`${from}:${to}`, innovation]];
          },
        ),
      },
    };
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, "checkpoint.json"), JSON.stringify(old));
    const upgraded = new CombatNeat(
      { ...spec, combatResume: id },
      root,
    ).checkpoint();
    assert.equal(upgraded.inputs.length, newInputCount);
    assert.equal(upgraded.outputs.length, newOutputCount);
    assert.equal(upgraded.population.length, old.population.length);
    assert.ok(
      upgraded.population.every((genome) =>
        genome.nodes.some((node) => node.id === newInputCount + newOutputCount),
      ),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("checkpoint migration preserves networks when a mob one-hot input is inserted mid-vector", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-inserted-input-"));
  try {
    const id = "00000000-0000-4000-8000-000000000120";
    const spec: RunSpec = { stage: "pvp", combat: "C0", mode: "minecraft", component: "pipeline",
      agents: 8, episodes: 3, ticksPerEpisode: 10, tickMs: 100, seed: 42 };
    const current = new CombatNeat(spec, root).checkpoint();
    const missing = current.inputs.indexOf("opponent_wolf");
    assert.ok(missing > 39);
    const oldId = (node: number) => node > missing ? node - 1 : node;
    const oldGraph = (genome: typeof current.population[number]) => ({ ...genome,
      nodes: genome.nodes.filter((node) => node.id !== missing)
        .map((node) => ({ ...node, id: oldId(node.id) })),
      connections: genome.connections
        .filter((edge) => edge.from !== missing && edge.to !== missing)
        .map((edge) => ({ ...edge, from: oldId(edge.from), to: oldId(edge.to) })),
    });
    const old = { ...current, seed: 42,
      inputs: current.inputs.filter((_, index) => index !== missing),
      population: current.population.map(oldGraph),
      resumeState: { ...current.resumeState, nextNode: current.resumeState.nextNode - 1,
        innovations: current.resumeState.innovations.flatMap(([key, innovation]) => {
          const [from, to] = key.split(":").map(Number);
          return from === missing || to === missing ? [] : [[`${oldId(from)}:${oldId(to)}`, innovation]];
        }),
      },
    };
    mkdirSync(join(root, id));
    writeFileSync(join(root, id, "checkpoint.json"), JSON.stringify(old));
    const upgraded = new CombatNeat({ ...spec, combatResume: id }, root).checkpoint();
    assert.deepEqual(upgraded.inputs, current.inputs);
    assert.equal(upgraded.population.length, current.population.length);
    assert.ok(upgraded.population.every((genome) =>
      genome.nodes.some((node) => node.id === missing)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("combat Full Run persists stage and checkpoint lineage", () => {
  const root = mkdtempSync(join(tmpdir(), "combat-full-run-"));
  try {
    const plan: CombatFullRun = {
      id: "00000000-0000-4000-8000-000000000112",
      status: "running",
      stageIndex: 2,
      stages: combatSessions.map((session) => ({
        session: session.id,
        agents: 8,
        episodes: 3,
        ticksPerEpisode: 10,
        tickMs: 100,
        seed: 42,
        minWinRate: 0.5,
        maxAttempts: 2,
        runIds: [],
      })),
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-01T00:00:00.000Z",
    };
    const path = join(root, "control.sqlite");
    const store = new Store(path);
    store.saveCombatFullRun(plan);
    store.close();
    const reopened = new Store(path);
    assert.deepEqual(reopened.combatFullRun(plan.id), plan);
    reopened.close();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
