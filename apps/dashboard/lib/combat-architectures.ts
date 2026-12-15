import { paths, type Diversity } from "../../../packages/agents/src/neat-diversity";
import type { Genome } from "../../../packages/agents/src/neat-learning";
import { neatSchemaMigration } from "../../../packages/agents/src/neat-schema";
import { neatActions } from "../../../packages/core/src/neat-actions";

type NodeKind = "input" | "bias" | "hidden" | "output";

export type CombatArchitecture = {
  id: string;
  label: string;
  source: "champion" | "species" | "population" | "archive";
  generation: number;
  wins: number;
  fitness: number;
  pathDepth: number;
  nodes: { id: number; label: string; kind: NodeKind; depth: number }[];
  connections: Genome["connections"];
};

type CombatCheckpoint = {
  kind: string;
  session: string;
  episode: number;
  generation: number;
  inputs: string[];
  outputs: readonly string[];
  champion?: Genome;
  population: Genome[];
  speciesLineages?: { id: number; representative: Genome; lastImproved?: number }[];
  speciesHistory?: {
    generation: number;
    species: { id: number; bestWins?: number; bestFitness: number }[];
  }[];
  resumeState?: { diversity?: Diversity; hasChampion?: boolean; evaluated?: [number, number[]][] };
};

type RankedGenome = Omit<CombatArchitecture, "nodes" | "connections" | "pathDepth"> & { genome: Genome };
const compare = (a: RankedGenome, b: RankedGenome) => b.wins - a.wins || b.fitness - a.fitness;

export function summarizeCombatArchitectures(checkpoint: CombatCheckpoint) {
  if (checkpoint.kind !== "neat-rl" || !/^(?:[CLAM]\d+|3[A-L](?:\.\d+| general)\/(?:v2\/)?(?:\d+|mixed))$/.test(checkpoint.session) ||
    !Array.isArray(checkpoint.inputs) || !Array.isArray(checkpoint.outputs) ||
    !Array.isArray(checkpoint.population)) return null;
  const { inputs, outputs, population, generation, episode, champion, resumeState } = checkpoint;
  const outputStart = inputs.length + 1;
  const hiddenStart = outputStart + outputs.length;
  const candidates: RankedGenome[] = [];
  if (champion && (resumeState?.hasChampion ?? generation > 0)) {
    candidates.push({
      id: "champion", label: "Champion", source: "champion", generation,
      wins: champion.wins ?? 0, fitness: champion.fitness, genome: champion,
    });
  }

  const scored = (resumeState?.evaluated ?? []).flatMap<RankedGenome>(([slot, scenarios]) => {
    const genome = population[slot];
    return genome && scenarios.includes(0) && scenarios.includes(1) ? [{
      id: `genome-${slot}`, label: `Genome ${slot + 1}`, source: "population", generation: generation + 1,
      wins: genome.wins ?? 0, fitness: genome.fitness, genome,
    }] : [];
  }).sort(compare);
  candidates.push(...scored.slice(0, 4));

  const lastSpecies = checkpoint.speciesHistory?.at(-1);
  // Transfers retain the source stage history but clear its champion and scores.
  if (candidates[0]?.source === "champion" && lastSpecies?.generation === generation) {
    const scores = new Map(lastSpecies.species.map((species) => [species.id, species]));
    const championEdges = JSON.stringify(champion?.connections);
    const leaders = (checkpoint.speciesLineages ?? []).flatMap<RankedGenome>(({ id, representative, lastImproved }) => {
      const score = scores.get(id);
      return score && lastImproved === generation &&
        JSON.stringify(representative.connections) !== championEdges ? [{
        id: `species-${id}`, label: `Species ${id} leader`, source: "species", generation,
        wins: score.bestWins ?? 0, fitness: score.bestFitness, genome: representative,
      }] : [];
    }).sort(compare);
    candidates.push(...leaders.slice(0, 3));
  }

  const diversity = resumeState?.diversity;
  for (const entry of diversity?.archive ?? []) {
    const { genome, cell, generation } = entry;
    const shape = `${genome.nodes.length - hiddenStart} hidden · depth ${paths(genome).depth}`;
    candidates.push({ id: "archive-" + cell, label: "Archive · " + shape,
      source: "archive", generation, fitness: genome.fitness, wins: genome.wins, genome });
  }
  const live = population.map((genome, slot) => ({
    slot, hidden: genome.nodes.length - hiddenStart, depth: paths(genome).depth,
    feedback: genome.connections.filter(edge => edge.enabled && edge.recurrent).length,
  }));
  const extremes = [
    ["depth", "Deepest"], ["hidden", "Most hidden nodes"], ["feedback", "Most feedback"],
  ] as const;
  for (const [key, name] of extremes) {
    if (!live.length) break;
    const { slot } = live.reduce((a, b) => a[key] >= b[key] ? a : b);
    const genome = population[slot];
    candidates.push({ id: "shape-" + key, label: name + " · #" + (slot + 1),
      source: "population", generation: generation + 1, wins: genome.wins ?? 0, fitness: genome.fitness, genome });
  }
  const migration = neatSchemaMigration(inputs, outputs, inputs, neatActions);
  const actions = migration ? neatActions : outputs;
  const architectures = candidates.map(({ genome: original, ...row }): CombatArchitecture => {
    const genome = migration ? migration.remap(original) : original;
    return {
      ...row,
      pathDepth: paths(genome).depth,
      nodes: genome.nodes.map(({ id, depth }) => {
        const kind = id < inputs.length ? "input" : id === inputs.length ? "bias" :
          id < outputStart + actions.length ? "output" : "hidden";
        const label = kind === "input" ? inputs[id] : kind === "output" ? actions[id - outputStart] :
          kind === "bias" ? "bias" : `hidden ${id}`;
        return { id, depth, kind, label };
      }),
      connections: genome.connections,
    };
  });
  return { episode, generation, architectures, scored: scored.length, population: population.length, live,
    ...(diversity ? { evolution: { history: diversity.history, cells: diversity.archive.map(a => a.cell) } } : {}) };
}

export type CombatArchitectureSnapshot = NonNullable<ReturnType<typeof summarizeCombatArchitectures>>;
