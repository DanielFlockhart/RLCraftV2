import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";
import {
  validGenome,
  type Genome,
} from "../packages/agents/src/neat-learning.js";
import {
  paths,
  combatBudget,
  combatSpeciesTarget,
  explorationRates,
  reproduce,
  emptyDiversity,
} from "../packages/agents/src/neat-diversity.js";
import { summarizeCombatArchitectures } from "../apps/dashboard/lib/combat-architectures.js";

const spec = {
  stage: "pvp",
  combat: "C5",
  mode: "minecraft",
  agents: 16,
  combatPopulation: 32,
  component: "pipeline",
  episodes: 500,
  ticksPerEpisode: 240,
  tickMs: 100,
  seed: 43,
} as const;

function advance(n: CombatNeat, count: number) {
  for (let i = 0; i < count; i++) {
    const validation = n.checkpoint().episode % 6 >= 4;
    for (let slot = 0; slot < spec.agents; slot++) {
      n.assign(slot);
      n.observe(slot, validation ? 100000 : slot, validation || slot === 1);
    }
    n.endEpisode();
  }
}
test("v3 path measurements ignore feedback, disabled edges and disconnected paths", () => {
  const genome: Genome = {
    fitness: 0,
    wins: 0,
    nodes: [0, 0.25, 0.5, 0.75, 1].map((depth, id) => ({ id, depth })),
    connections: [
      [0, 1],
      [1, 2],
      [2, 4],
      [0, 4],
      [1, 3],
      [3, 4],
      [4, 1],
    ].map(([from, to], i) => ({
      innovation: i,
      from,
      to,
      weight: 1,
      enabled: i !== 4,
      ...(i === 6 ? { recurrent: true as const } : {}),
    })),
  };
  assert.deepEqual(paths(genome), { depth: 2, longest: new Set([0, 1, 2]) });
  const n = new CombatNeat(spec) as unknown as {
    duplicateBranch: (g: Genome) => void;
    nextNode: number;
    nextInnovation: number;
  };
  n.nextNode = 5;
  n.nextInnovation = 7;
  n.duplicateBranch(genome);
  assert.ok(validGenome(genome));
  assert.ok(genome.nodes.length > 5);
});
test("v3 allocation, structural mutations, archive, ancestry and deterministic v2 migration", () => {
  assert.deepEqual(combatBudget(256), {
    elite: 16,
    species: 32,
    behavior: 24,
    archive: 24,
    explore: 24,
    fresh: 24,
  });
  assert.deepEqual(combatSpeciesTarget(256), { low: 24, high: 48 });
  assert.deepEqual(
    [10, 11, 25, 26, 50, 51].map((n) => explorationRates(n).addNode),
    [0.2, 0.3, 0.3, 0.45, 0.45, 0.6],
  );
  const dir = mkdtempSync(join(tmpdir(), "combat-v3-"));
  try {
    mkdirSync(join(dir, "run"));
    const save = (state: object) =>
      writeFileSync(
        join(dir, "run", "checkpoint.json"),
        JSON.stringify({ ...state, seed: spec.seed }),
      );
    const n = new CombatNeat(spec);
    advance(n, 3);
    const partial = n.checkpoint();
    save({
      ...partial,
      resumeState: {
        ...partial.resumeState,
        diversity: undefined,
        evolutionVersion: 2,
      },
    });
    const restored = new CombatNeat({ ...spec, combatResume: "run" }, dir);
    assert.deepEqual(restored.checkpoint().population, partial.population);
    advance(restored, 9);
    advance(n, 9);
    const c = restored.checkpoint();
    assert.deepEqual(c.resumeState, n.checkpoint().resumeState);
    assert.equal(c.evolutionVersion, 3);
    const d = c.resumeState.diversity!;
    assert.equal(d.history.length, 2);
    assert.ok(d.archive.length > 1);
    assert.ok(d.archive.every((e) => e.genome.fitness <= 15));
    assert.ok(c.population.every(validGenome));
    assert.equal(c.population.length, 32);
    assert.equal(
      d.origins.filter((o) => o.kind === "explore" && o.structural).length,
      3,
    );
    assert.equal(d.origins.filter((o) => o.kind === "fresh").length, 3);
    assert.ok(
      d.history[1].points.some((p) => p.parents.length && p.structural),
    );
    assert.equal(
      d.history[1].distributions.depth.reduce((a, b) => a + b, 0),
      32,
    );
    const view = summarizeCombatArchitectures({ ...c, session: "C5" });
    assert.equal(view?.live.length, 32);
    assert.equal(
      view?.architectures.find((entry) => entry.id === "shape-depth")
        ?.pathDepth,
      Math.max(...c.population.map((g) => paths(g).depth)),
    );
    assert.equal(view?.evolution?.cells.length, d.archive.length);
    assert.equal(
      view?.architectures.filter((a) => a.source === "archive").length,
      d.archive.length,
    );
    save(c);
    const transfer = new CombatNeat(
      { ...spec, combat: "C6", combatTransfer: true, combatResume: "run" },
      dir,
    ).checkpoint();
    assert.deepEqual(transfer.resumeState.diversity!.archive, []);
    assert.deepEqual(transfer.resumeState.diversity!.history, d.history);
    assert.deepEqual(
      transfer.population.map((g) => g.connections),
      c.population.map((g) => g.connections),
    );
    const resumed = new CombatNeat({ ...spec, combatResume: "run" }, dir);
    advance(resumed, 6);
    advance(restored, 6);
    assert.deepEqual(
      resumed.checkpoint().resumeState,
      restored.checkpoint().resumeState,
    );
    assert.deepEqual(
      resumed.checkpoint().population,
      restored.checkpoint().population,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("stagnant species lose automatic copies and the archive retains old leaders without flooding reproduction", () => {
  const pop: Genome[] = Array.from({ length: 256 }, (_, i) => ({
    nodes: [
      { id: 0, depth: 0 },
      { id: 1, depth: 1 },
    ],
    connections: [
      { from: 0, to: 1, weight: i / 256, enabled: true, innovation: 1 },
    ],
    fitness: 256 - i,
    wins: 0,
  }));
  const groups = Array.from({ length: 128 }, (_, i) => ({
    id: i,
    representative: pop[2 * i],
    members: pop.slice(2 * i, 2 * i + 2),
    bestFitness: 256 - i * 2,
    bestWins: 0,
    offspring: 0,
    lastImproved: i < 5 ? 100 : 1,
  }));
  const d = emptyDiversity();
  const cycle = (generation: number) =>
    reproduce(
      pop,
      groups.map((g, i) => ({
        ...g,
        members: pop.slice(2 * i, 2 * i + 2),
        offspring: 0,
      })),
      groups,
      pop[0],
      generation,
      d,
      "C5",
      {
        copy: (g) => structuredClone(g),
        fresh: () => structuredClone(pop[0]),
        random: () => 0.5,
        niche: () => undefined,
        compatible: () => false,
        breed: (g) => ({ child: structuredClone(g), structural: false }),
      },
      15,
    );
  const result = cycle(100);
  assert.equal(result.next.length, 256);
  assert.equal(result.continuing.length, 5);
  assert.equal(d.history[0].extinct, 123);
  assert.equal(d.history[0].allocations.species, 4);
  assert.ok(d.origins.every((o) => o.parents.every((p) => p.slot < 10)));
  pop[0] = { ...pop[0], fitness: 255.5 };
  for (let gen = 101; gen <= 168; gen++) cycle(gen);
  assert.equal(d.archive.length, 1);
  assert.equal(d.archive[0].genome.fitness, 256);
  assert.equal(d.stale, 68);
  assert.ok(
    d.origins.some(
      (o) => o.kind === "explore" && o.parents[0].generation === 100,
    ),
  );
  assert.equal(d.history.length, 64);
  assert.equal(d.history.filter((row) => row.points.length).length, 12);
  assert.equal(d.history.at(-1)!.allocations.archive, undefined);
  pop[0] = { ...pop[0], wins: 1 };
  cycle(169);
  assert.equal(d.stale, 0);
  assert.equal(d.archive[0].genome.wins, 1);
});
