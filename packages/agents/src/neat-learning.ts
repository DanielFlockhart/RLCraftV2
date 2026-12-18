import { neatSchemaMigration } from "./neat-schema.js";
import { actionIdentity, actionPaths, editRates, phaseOutputs, rehearsalOrder, type ScoredTrial } from "./neat-selection.js";
import type { Action, ModelInspection, PolicyObservation, RunSpec } from "@mlcraft/core";
import {
  MOTOR_TRIALS_PER_EVOLUTION,
  playerTrialPlan,
} from "../../core/src/motor.js";
import { MAX_INSPECTION_EDGES } from "./inspection.js";

import { combatSpeciesTarget, emptyDiversity, explorationRates, paths, reproduce, seedFamily, standardRates, topology } from "./neat-diversity.js";

const seedTopology = { maxHiddenNodes: 32, maxHiddenDepth: 5 };
const MIN_INITIAL_CONNECTION_CHANCE = 0.05;
const MAX_INITIAL_CONNECTION_CHANCE = 0.45;
export const COMPATIBILITY_THRESHOLD = 0.6;
export const TRANSFER_COMPATIBILITY_THRESHOLD = 0.12;
export const SPECIES_STAGNATION_GENERATIONS = 15;
const GLOBAL_STAGNATION_GENERATIONS = 20;
type Node = { id: number; depth: number };
type Connection = {
  innovation: number;
  from: number;
  to: number;
  weight: number;
  enabled: boolean;
  recurrent?: true;
};
export type Genome = { nodes: Node[]; connections: Connection[]; fitness: number; wins: number };

const mutationRates = {
  weight: 0.12,
  weightReset: 0.1,
  weightStep: 0.25,
  addConnection: 0.2,
  addNode: 0.1,
  addFeedback: 0.05,
  pruneConnection: 0.05,
};

type CompiledNetwork = {
  size: number;
  nodes: { slot: number; incoming: { source: number; weight: number; recurrent?: true }[] }[];
  outputs: (number | undefined)[];
  recurrent: boolean;
};

export type SpeciesLineage = {
  id: number;
  representative: Genome;
  bestFitness: number;
  bestWins: number;
  lastImproved: number;
  born?: number;
};
type SpeciesGroup = SpeciesLineage & { members: Genome[]; offspring: number };

export function upgradeNeatSchema(checkpoint: any, inputs: readonly string[], outputs: readonly string[]) {
  const migration = neatSchemaMigration(checkpoint.inputs, checkpoint.outputs, inputs, outputs);
  if (!migration) return checkpoint;
  const { mapId, remap } = migration;
  const saved = checkpoint.resumeState;
  return {
    ...checkpoint,
    inputs,
    outputs,
    ...(checkpoint.champion ? { champion: remap(checkpoint.champion) } : {}),
    ...(Array.isArray(checkpoint.population) ? { population: checkpoint.population.map(remap) } : {}),
    ...(Array.isArray(checkpoint.speciesLineages) ? {
      speciesLineages: checkpoint.speciesLineages.map((lineage: SpeciesLineage) => ({
        ...lineage, representative: remap(lineage.representative),
      })),
    } : {}),
    ...(saved ? {
      resumeState: {
        ...saved,
        nextNode: mapId(saved.nextNode),
        innovations: saved.innovations.map(([key, innovation]: [string, number]) => {
          const [from, to] = key.split(":").map(Number);
          return [`${mapId(from)}:${mapId(to)}`, innovation];
        }),
        ...(saved.diversity ? { diversity: {
          ...saved.diversity,
          archive: saved.diversity.archive.map((entry: {genome: Genome}) => ({
            ...entry, genome: remap(entry.genome),
          })),
        } } : {}),
        splitNodes: saved.splitNodes.map(([innovation, id]: [number, number]) => [innovation, mapId(id)]),
      },
    } : {}),
  };
}

export function validGenome(genome: Genome | undefined): genome is Genome {
  if (!genome || !Array.isArray(genome.nodes) || !Array.isArray(genome.connections) ||
      !Number.isFinite(genome.fitness)) return false;
  const nodes = new Map(genome.nodes.map((node) => [node.id, node.depth]));
  const innovations = new Set(genome.connections.map((connection) => connection.innovation));
  const endpoints = new Set(genome.connections.map(({ from, to }) => `${from}:${to}`));
  return nodes.size === genome.nodes.length && innovations.size === genome.connections.length &&
    endpoints.size === genome.connections.length &&
    genome.connections.every(({ from, to, weight, recurrent }) => {
      const source = nodes.get(from), target = nodes.get(to);
      return source !== undefined && target !== undefined && Number.isFinite(source) &&
        Number.isFinite(target) && Number.isFinite(weight) &&
        (recurrent ? target > 0 && source >= target : source < target);
    });
}
const compareGenomes = (a: Genome, b: Genome) =>
  b.wins - a.wins || b.fitness - a.fitness;
const betterResult = (wins: number, fitness: number, bestWins: number, bestFitness: number) =>
  wins > bestWins || (wins === bestWins && fitness > bestFitness);
export const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(high, value));

/** Keep room for distinct lineages without letting speciation fill the population. */
export function targetSpeciesRange(population: number) {
  return {
    low: Math.max(3, Math.floor(population / 5)),
    high: Math.max(5, Math.floor(population * 0.375)),
  };
}

export function allocateNeatOffspring(weights: readonly number[], slots: number) {
  const offspring = weights.map(() => 0);
  const cap = Math.max(1, Math.floor(slots * 0.3));
  const protectedSpecies = weights.map((_, index) => index)
    .sort((a, b) => weights[b] - weights[a])
    .slice(0, Math.floor(slots / 3));
  for (const index of protectedSpecies) offspring[index]++;
  let used = protectedSpecies.length;
  // Highest averages apportion the remaining slots by fitness under the cap.
  // Excess capacity becomes fresh genomes when too few lineages can breed.
  while (used < slots) {
    let best = -1;
    let priority = -Infinity;
    for (let index = 0; index < weights.length; index++) {
      if (offspring[index] >= cap) continue;
      const candidate = weights[index] / (offspring[index] + 1);
      if (candidate > priority) {
        best = index;
        priority = candidate;
      }
    }
    if (best < 0) break;
    offspring[best]++;
    used++;
  }
  return { offspring, overflow: slots - used };
}

export abstract class NeatPopulation<Behavior> {
  protected state: number;
  protected innovations = new Map<string, number>();
  protected splitNodes = new Map<number, number>();
  protected nextInnovation = 1;
  protected nextNode: number;
  protected genomes: Genome[] = [];
  protected assigned = new Map<number, number>();
  protected trialRewards = new Map<number, number>();
  protected trialWins = new Set<number>();
  protected trialBehaviors = new Map<number, Behavior>();
  protected trainingBehaviors = new Map<number, Behavior[]>();
  private exercises = new Map<number, NonNullable<import("@mlcraft/core").Transition["skillExercise"]>>();
  private scores = new Map<number,ScoredTrial[]>();
  private readonly activeOutputs?: number[];
  protected behaviorNiches = 0;
  protected behaviorPreserved = 0;
  protected overflowImmigrants = 0;
  protected heldoutRewards = new Map<number, number>();
  protected heldoutPopulationMeanReward = 0;
  protected evaluated = new Map<number, Set<number>>();
  protected episode = 0;
  protected generation = 0;
  protected species = 1;
  protected evolutionVersion: 1 | 2 | 3 = 2;
  protected diversity = emptyDiversity();
  protected compatibilityThreshold = COMPATIBILITY_THRESHOLD;
  protected generationBestFitness = 0;
  protected generationMeanFitness = 0;
  protected generationBestWins = 0;
  protected nextSpeciesId = 1;
  protected lastGlobalImproved = 0;
  protected lineages: SpeciesLineage[] = [];
  protected history: Array<{
    generation: number;
    bestFitness: number;
    bestWins?: number;
    generationBestFitness: number;
    generationMeanFitness?: number;
    generationBestWins?: number;
    behaviorNiches?: number;
    behaviorPreserved?: number;
    overflowImmigrants?: number;
    species: Array<{
      id: number;
      size: number;
      bestFitness: number;
      bestWins?: number;
      offspring: number;
      stagnant: boolean;
    }>;
  }> = [];
  protected champion?: Genome;
  private networks = new WeakMap<Genome, CompiledNetwork>();
  private previousActivations = new Map<number, Float64Array>();
  // Keep only the latest feature array per agent. Inspection must never
  // advance recurrent state or run a stateful feature extractor again.
  private lastInputs = new Map<number, { tick: number; names: string[]; values: number[] }>();
  constructor(
    protected spec: RunSpec,
    private inputCount: number,
    private outputCount: number,
    private behaviorNiche: (trials: readonly Behavior[]) => string | undefined,
    private weightMutationRate = mutationRates.weight,
  ) {
    this.state = spec.seed >>> 0;
    if(spec.skill?.neatRevision===2 || spec.combatNeatRevision===2)
      this.activeOutputs=phaseOutputs(spec,inputCount);
    this.nextNode = inputCount + outputCount + 1;
  }

  abstract act(index: number, observation: PolicyObservation): Action;
  abstract inspect(role: "policy" | "trainer", agentIndex?: number): ModelInspection;

  protected trial(episode: number) {
    return playerTrialPlan(this.spec, episode);
  }

  protected recall?: Genome;
  protected signature(_trials: readonly Behavior[]): string | undefined { return undefined; }
  protected random() {
    return (
      (this.state = (Math.imul(this.state, 1664525) + 1013904223) >>> 0) /
      4294967296
    );
  }
  protected innovation(from: number, to: number) {
    const key = `${from}:${to}`;
    if (!this.innovations.has(key))
      this.innovations.set(key, this.nextInnovation++);
    return this.innovations.get(key)!;
  }
  protected initial(): Genome {
    const sparse = this.activeOutputs && this.random() < .25;
    const sparseCount = sparse ? Math.floor(this.random() * 9) : 0;
    const family = sparse ? { count: sparseCount, depth: Math.min(2, sparseCount), feedback: 0 }
      : this.evolutionVersion === 3 ? seedFamily(() => this.random()) : undefined;
    const hiddenNodes = family?.count ?? Math.floor(this.random() * (seedTopology.maxHiddenNodes + 1));
    const connectionChance = MIN_INITIAL_CONNECTION_CHANCE +
      this.random() * (MAX_INITIAL_CONNECTION_CHANCE - MIN_INITIAL_CONNECTION_CHANCE);
    const nodes: Node[] = Array.from({ length: this.inputCount }, (_, id) => ({ id, depth: 0 }));
    nodes.push({ id: this.inputCount, depth: 0 });
    for (let index = 0; index < this.outputCount; index++)
      nodes.push({ id: this.inputCount + 1 + index, depth: 1 });
    const connections: Connection[] = [];
    for (let from = 0; from <= this.inputCount; from++)
      for (let output = 0; output < this.outputCount; output++) {
        if (from !== this.inputCount && (sparse
            ? !this.activeOutputs!.includes(this.inputCount+1+output) || this.random() >= .12
            : this.random() >= connectionChance))
          continue;
        connections.push({
          innovation: this.innovation(from, this.inputCount + 1 + output),
          from,
          to: this.inputCount + 1 + output,
          weight: (this.random() * 2 - 1) * 0.5,
          enabled: true,
        });
      }
    const genome: Genome = { nodes, connections, fitness: 0, wins: 0 };
    if (hiddenNodes) this.seedHiddenTopology(genome, family ? hiddenNodes : Math.min(hiddenNodes, connections.length), family?.depth);
    for (let k = 0; k < (family?.feedback ?? 0); k++) this.addAvailableConnection(genome, true);
    return genome;
  }
  private seedHiddenTopology(genome: Genome, count: number, requestedDepth?: number) {
    const maxDepth = requestedDepth ?? Math.min(count, 1 + Math.floor(this.random() * seedTopology.maxHiddenDepth));
    const firstHidden = genome.nodes.length;
    const direct = [...genome.connections];
    let pathLength = maxDepth;
    for (let remaining = count; remaining > 0;) {
      if (!direct.length) break;
      const start = Math.floor(this.random() * direct.length);
      let connection = direct[start];
      // Ensure enough edges remain to seed every requested node.
      // Repeated midpoints approach depth 1. Beyond 53 splits the next
      // midpoint rounds to the output itself, making the genome unrestorable.
      pathLength = Math.min(53, Math.max(pathLength, remaining - (direct.length - 1) * maxDepth));
      direct[start] = direct[direct.length - 1];
      direct.pop();
      // Splitting the edge into the output extends this path by one hidden level.
      for (let level = 0; level < pathLength; level++)
        connection = this.splitConnection(genome, connection);
      remaining -= pathLength;
      pathLength = Math.min(remaining, 1 + Math.floor(this.random() * maxDepth));
    }

    const occupied = new Set(genome.connections.map(({ from, to }) => `${from}:${to}`));
    const connect = (from: Node, to: Node) => {
      occupied.add(`${from.id}:${to.id}`);
      genome.connections.push({
        innovation: this.innovation(from.id, to.id),
        from: from.id, to: to.id,
        weight: (this.random() * 2 - 1) * 0.5,
        enabled: true,
      });
    };
    for (const node of genome.nodes.slice(firstHidden)) {
      if (this.random() < 0.65) {
        const candidates = genome.nodes.filter((from) =>
          from.depth < node.depth && !occupied.has(`${from.id}:${node.id}`));
        const from = candidates[Math.floor(this.random() * candidates.length)];
        if (from) connect(from, node);
      }
      if (this.random() < 0.65) {
        const candidates = genome.nodes.filter((to) =>
          node.depth < to.depth && !occupied.has(`${node.id}:${to.id}`));
        const to = candidates[Math.floor(this.random() * candidates.length)];
        if (to) connect(node, to);
      }
    }
  }
  protected copy(genome: Genome): Genome {
    return {
      nodes: genome.nodes.map((node) => ({ ...node })),
      connections: genome.connections.map((connection) => ({ ...connection })),
      fitness: 0,
      wins: 0,
    };
  }
  assign(index: number) {
    if (this.spec.component === "evaluation") {
      this.assignGenome(index, index);
      return;
    }
    const candidate = this.trial(this.episode + 1).batch * this.spec.agents + index;
    this.assignGenome(index, candidate);
  }

  protected assignGenome(index: number, candidate: number) {
    this.previousActivations.delete(index);
    this.lastInputs.delete(index);
    if (candidate < this.genomes.length) this.assigned.set(index, candidate);
    else this.assigned.delete(index);
  }

  private compileNetwork(genome: Genome): CompiledNetwork {
    const ordered = genome.nodes.filter(({ depth }) => depth > 0).sort((a, b) => a.depth - b.depth);
    const slots = new Map(Array.from({ length: this.inputCount + 1 }, (_, id) => [id, id]));
    const nodes: CompiledNetwork["nodes"] = ordered.map(({ id }, index) => {
      const slot = this.inputCount + 1 + index;
      slots.set(id, slot);
      return { slot, incoming: [] };
    });
    let recurrent = false;
    for (const connection of genome.connections) {
      if (!connection.enabled) continue;
      const source = slots.get(connection.from);
      const target = slots.get(connection.to);
      if (source === undefined || target === undefined || target <= this.inputCount) continue;
      nodes[target - this.inputCount - 1].incoming.push({
        source,
        weight: connection.weight,
        recurrent: connection.recurrent,
      });
      recurrent ||= connection.recurrent === true;
    }
    return {
      size: slots.size,
      nodes,
      outputs: Array.from({ length: this.outputCount }, (_, index) => slots.get(this.inputCount + 1 + index)),
      recurrent,
    };
  }

  inspectInputs(index: number) {
    const last = this.lastInputs.get(index);
    if (!last) return undefined;
    return {
      tick: last.tick,
      names: last.names.map((name) => name === "yaw" ? "yaw_sin" : name),
      values: last.names.map((_, i) => last.values[i] ?? 0),
    };
  }

  protected activate(index: number, tick: number, names: string[], features: () => number[]) {
    const candidate = this.assigned.get(index);
    if (candidate === undefined) return undefined;
    const genome = this.genomes[candidate];
    let network = this.networks.get(genome);
    if (!network) {
      network = this.compileNetwork(genome);
      this.networks.set(genome, network);
    }
    const values = new Float64Array(network.size);
    const input = features();
    this.lastInputs.set(index, { tick, names, values: input });
    for (let slot = 0; slot < this.inputCount; slot++) values[slot] = input[slot] ?? 0;
    values[this.inputCount] = 1;
    const previous = network.recurrent ? this.previousActivations.get(index) : undefined;
    for (const { slot, incoming } of network.nodes) {
      let sum = 0;
      for (const edge of incoming)
        sum += (edge.recurrent ? previous?.[edge.source] ?? 0 : values[edge.source]) * edge.weight;
      values[slot] = Math.tanh(sum);
    }
    if (network.recurrent) this.previousActivations.set(index, values);
    return network.outputs.map((slot) => slot === undefined ? 0 : values[slot]);
  }

  observe(index: number, reward: number, won = false, behavior?: Behavior,
    exercise?:import("@mlcraft/core").Transition["skillExercise"]) {
    const candidate = this.assigned.get(index);
    if (candidate !== undefined) {
      this.trialRewards.set(
        candidate,
        (this.trialRewards.get(candidate) ?? 0) + reward,
      );
      if (exercise) this.exercises.set(candidate,exercise);
      if (won) this.trialWins.add(candidate);
      if (behavior) this.trialBehaviors.set(candidate, behavior);
    }
  }
  private distance(one: Map<number, number>, two: Map<number, number>) {
    const [smaller, larger] = one.size <= two.size ? [one, two] : [two, one];
    let shared = 0;
    let difference = 0;
    for (const [innovation, weight] of smaller) {
      const other = larger.get(innovation);
      if (other === undefined) continue;
      shared++;
      difference += Math.abs(weight - other);
    }
    const union = one.size + two.size - shared;
    return (union - shared) / Math.max(1, union) + (shared ? 0.4 * difference / shared : 0);
  }
  protected weightRate(genome: Genome) {
    return this.evolutionVersion === 3
      ? Math.min(this.weightMutationRate, 16 / Math.max(1, genome.connections.length))
      : this.weightMutationRate;
  }
  protected mutate(genome: Genome, structural = standardRates) {
    const weightRate = this.weightRate(genome);
    const v3 = this.evolutionVersion === 3;
    const rates = v3 ? { ...mutationRates, ...structural } : mutationRates;
    const active=this.activeOutputs && structural===standardRates
      ? actionPaths(genome,this.activeOutputs) : undefined;
    const ratesByPath=editRates(genome.connections.length,active?.size??0,weightRate);
    for (const connection of genome.connections) {
      const probability=active?.has(connection.innovation) ? ratesByPath.active : ratesByPath.other;
      if (this.random() >= probability) continue;
      connection.weight = this.random() < rates.weightReset
        ? this.random() * 2 - 1
        : clamp(connection.weight + (this.random() * 2 - 1) * rates.weightStep, -4, 4);
    }
    if (this.random() < rates.addConnection) this.addAvailableConnection(genome, false);
    if (this.random() < rates.addNode) this.addHiddenNode(genome);
    if (this.random() < rates.addFeedback) this.addAvailableConnection(genome, true);
    if (v3 && this.random() < .05) this.addHiddenNode(genome, 2 + Math.floor(this.random() * 2));
    if (v3 && this.random() < .03) this.duplicateBranch(genome);
    if (this.random() < rates.pruneConnection) this.pruneConnection(genome);
  }
  private addAvailableConnection(genome: Genome, recurrent: boolean) {
    const nodes = genome.nodes.filter(({ depth }) => depth > 0);
    const sources = recurrent ? nodes : genome.nodes.filter(({ depth }) => depth < 1);
    const occupied = new Set(genome.connections.map(({ from, to }) => `${from}:${to}`));
    const start = Math.floor(this.random() * sources.length);
    for (let offset = 0; offset < sources.length; offset++) {
      const from = sources[(start + offset) % sources.length];
      const candidates = nodes.filter((to) =>
        (recurrent ? from.depth >= to.depth : from.depth < to.depth) &&
        !occupied.has(`${from.id}:${to.id}`));
      if (!candidates.length) continue;
      const to = candidates[Math.floor(this.random() * candidates.length)];
      genome.connections.push({
        innovation: this.innovation(from.id, to.id),
        from: from.id,
        to: to.id,
        weight: (this.random() * 2 - 1) * (recurrent ? 0.5 : 1),
        enabled: true,
        ...(recurrent ? { recurrent: true } : {}),
      });
      return;
    }
  }
  private pruneConnection(genome: Genome) {
    if (!genome.connections.length) return;
    genome.connections.splice(Math.floor(this.random() * genome.connections.length), 1);
    const incoming = new Map<number, number[]>();
    for (const { from, to, enabled } of genome.connections) {
      if (!enabled) continue;
      const edges = incoming.get(to);
      if (edges) edges.push(from);
      else incoming.set(to, [from]);
    }
    const reachable = new Set(genome.nodes.filter(({ depth }) => depth === 1).map(({ id }) => id));
    for (const node of reachable) {
      for (const parent of incoming.get(node) ?? []) reachable.add(parent);
    }
    genome.nodes = genome.nodes.filter(({ id, depth }) => depth === 0 || reachable.has(id));
    const remaining = new Set(genome.nodes.map(({ id }) => id));
    genome.connections = genome.connections.filter(({ from, to }) => remaining.has(from) && remaining.has(to));
  }
  // Clone a hidden unit and an adjacent hidden unit when available, including
  // their incoming and outgoing edges. Share the old outgoing contribution.
  private duplicateBranch(genome: Genome) {
    const hidden = genome.nodes.filter(n => n.depth > 0 && n.depth < 1);
    if (!hidden.length) return;
    const first = hidden[Math.floor(this.random() * hidden.length)];
    const selected = [first];
    const adjacent = genome.connections.find(e => e.enabled && !e.recurrent &&
      e.from === first.id && hidden.some(n => n.id === e.to));
    if (adjacent) selected.push(hidden.find(n => n.id === adjacent.to)!);
    const copies = new Map<number, number>();
    for (const node of selected) {
      const id = this.nextNode++;
      copies.set(node.id, id);
      genome.nodes.push({ ...node, id });
    }
    for (const e of [...genome.connections]) {
      if (!e.enabled || !(copies.has(e.from) || copies.has(e.to))) continue;
      const from = copies.get(e.from) ?? e.from, to = copies.get(e.to) ?? e.to;
      if (copies.has(e.from) && !copies.has(e.to)) e.weight /= 2;
      genome.connections.push({ ...e, from, to, innovation: this.innovation(from, to) });
    }
  }
  private addHiddenNode(genome: Genome, count = 1) {
    const available = genome.connections.filter(
      (connection) =>
        connection.enabled && !connection.recurrent &&
        !genome.nodes.some(
          (node) => node.id === this.splitNodes.get(connection.innovation),
        ),
    );
    const longest = this.evolutionVersion === 3 && this.random() < .4 ? paths(genome).longest : undefined;
    const deep = longest && available.filter(e => longest.has(e.innovation));
    const active=this.activeOutputs && this.random()<.75 ? actionPaths(genome,this.activeOutputs) : undefined;
    const focused=active && available.filter(e=>active.has(e.innovation));
    const candidates = focused?.length ? focused : deep?.length ? deep : available;
    let edge = candidates[Math.floor(this.random() * candidates.length)];
    for (let i = 0; edge && i < count; i++) {
      const from = genome.nodes.find(n => n.id === edge.from)!.depth;
      const to = genome.nodes.find(n => n.id === edge.to)!.depth;
      const mid = (from + to) / 2;
      if (mid <= from || mid >= to || genome.nodes.some(n => n.id === this.splitNodes.get(edge.innovation))) break;
      edge = this.splitConnection(genome, edge);
    }
  }
  private splitConnection(genome: Genome, split: Connection): Connection {
    const from = genome.nodes.find((node) => node.id === split.from)!;
    const to = genome.nodes.find((node) => node.id === split.to)!;
    let id = this.splitNodes.get(split.innovation);
    if (id === undefined) {
      id = this.nextNode++;
      this.splitNodes.set(split.innovation, id);
    }
    split.enabled = false;
    genome.nodes.push({ id, depth: (from.depth + to.depth) / 2 });
    genome.connections.push({
      innovation: this.innovation(from.id, id),
      from: from.id,
      to: id,
      weight: 1,
      enabled: true,
    });
    const outgoing: Connection = {
      innovation: this.innovation(id, to.id),
      from: id,
      to: to.id,
      weight: split.weight,
      enabled: true,
    };
    genome.connections.push(outgoing);
    return outgoing;
  }
  private crossover(first: Genome, second: Genome): Genome {
    if (first === second) return this.copy(first);
    const fitnessOrder = compareGenomes(first, second);
    const stronger = fitnessOrder <= 0 ? first : second;
    const weaker = stronger === first ? second : first;
    const matching = new Map(weaker.connections.map((edge) => [edge.innovation, edge]));
    const connections: Connection[] = [];
    for (const edge of stronger.connections) {
      const other = matching.get(edge.innovation);
      if (other) {
        matching.delete(edge.innovation);
        const inherited = this.random() < 0.5 ? edge : other;
        const enabled = edge.enabled && other.enabled || this.random() >= 0.75;
        connections.push({ ...inherited, enabled });
      } else if (fitnessOrder !== 0 || this.random() < 0.5) {
        connections.push({ ...edge });
      }
    }
    if (fitnessOrder === 0) {
      for (const edge of matching.values()) {
        if (this.random() < 0.5) connections.push({ ...edge });
      }
    }
    const usedNodes = new Set(connections.flatMap(({ from, to }) => [from, to]));
    const nodes = new Map(stronger.nodes.map((node) => [node.id, node]));
    for (const node of weaker.nodes) {
      if (!nodes.has(node.id)) nodes.set(node.id, node);
    }
    return {
      nodes: [...nodes.values()].filter(({ id, depth }) => depth === 0 || depth === 1 || usedNodes.has(id))
        .map((node) => ({ ...node })),
      connections,
      fitness: 0,
      wins: 0,
    };
  }
  private evolve() {
    const ranked = [...this.genomes].sort(compareGenomes);
    const completedGeneration = this.generation + 1;
    this.generationBestFitness = ranked[0].fitness;
    this.generationMeanFitness = ranked.reduce((sum, genome) => sum + genome.fitness, 0) /
      ranked.length;
    this.generationBestWins = ranked[0].wins;
    // Slot zero preserves the incumbent unchanged and has just been evaluated
    // on this generation's trials. Historical scores may describe easier tasks.
    const incumbent = this.genomes[0];
    const replaced = !this.champion || compareGenomes(ranked[0], incumbent) < 0;
    const elite = replaced ? ranked[0] : incumbent;
    this.champion = { ...this.copy(elite), fitness: elite.fitness, wins: elite.wins };
    if (replaced) {
      this.lastGlobalImproved = completedGeneration;
    }
    const groupsById = new Map<number, SpeciesGroup>();
    const weightsOf = (genome: Genome) => new Map(genome.connections.map(({ innovation, weight }) => [innovation, weight]));
    const representatives = this.lineages.map((lineage) => ({
      lineage, weights: weightsOf(lineage.representative),
    }));
    const memberCap = this.evolutionVersion >= 2 ? Math.ceil(this.genomes.length / 4) : Infinity;
    for (const genome of ranked) {
      const weights = weightsOf(genome);
      let nearest: SpeciesLineage | undefined;
      let minimum = this.compatibilityThreshold;
      for (const entry of representatives) {
        const distance = this.distance(entry.weights, weights);
        const size = groupsById.get(entry.lineage.id)?.members.length ?? 0;
        // Keep identical genomes together. Distinct genomes can start a new
        // lineage when all compatible groups have reached the capacity.
        if (distance < minimum && (size < memberCap || distance === 0)) {
          nearest = entry.lineage;
          minimum = distance;
        }
      }
      const existing = nearest && groupsById.get(nearest.id);
      if (existing) existing.members.push(genome);
      else {
        const lineage = nearest ?? {
          id: this.nextSpeciesId++,
          representative: this.copy(genome),
          bestFitness: -Infinity,
          bestWins: -1,
          lastImproved: completedGeneration,
          ...(this.evolutionVersion === 3 ? { born: completedGeneration } : {}),
        };
        if (!nearest) representatives.push({ lineage, weights });
        groupsById.set(lineage.id, { ...lineage, members: [genome], offspring: 0 });
      }
    }
    const groups = [...groupsById.values()];
    for (const group of groups) {
      group.representative = this.copy(group.members[0]);
      if (betterResult(group.members[0].wins, group.members[0].fitness, group.bestWins, group.bestFitness)) {
        group.bestWins = group.members[0].wins;
        group.bestFitness = group.members[0].fitness;
        group.lastImproved = completedGeneration;
      }
    }
    if (this.evolutionVersion >= 2) {
      const target = this.evolutionVersion === 3 ? combatSpeciesTarget(this.genomes.length) : targetSpeciesRange(this.genomes.length);
      if (groups.length < target.low)
        this.compatibilityThreshold = Math.max(
          0.03,
          this.compatibilityThreshold * 0.95,
        );
      else if (groups.length > target.high)
        this.compatibilityThreshold = Math.min(
          1.2,
          this.compatibilityThreshold * 1.05,
        );
    }
    if (this.evolutionVersion === 3) {
      const result = reproduce(this.genomes, groups, this.lineages, elite, completedGeneration,
        this.diversity, (this.spec.skill ? (this.spec.skill.generalist?"general/":"")+this.spec.skill.network + "/" + (this.spec.skill.mixed?"mixed":this.spec.skill.step) : this.spec.combat ?? this.spec.locomotion ?? this.spec.interaction ?? this.spec.motor ?? this.spec.stage) + (this.spec.combatDuel ? " duel" : ""),
        {
          random: () => this.random(), copy: g => this.copy(g), fresh: () => this.initial(),
          compatible: (a,b) => this.distance(weightsOf(a),weightsOf(b)) <= this.compatibilityThreshold * 1.15,
          behavior: i => this.signature(this.trainingBehaviors.get(i) ?? []),
          recall: this.recall,
          actionKey: this.activeOutputs ? g=>actionIdentity(g,this.activeOutputs!) : undefined,
          rehearsal: this.activeOutputs ? rehearsalOrder(this.genomes,this.scores) : undefined,
          scores: this.activeOutputs && this.spec.skill ? this.scores : undefined,
          adaptiveCombat: this.spec.stage === "pvp" || this.spec.stage === "skill",
          breed: (a,b,rates) => {
            if (rates === standardRates && this.random() < 0.2) {
              const child = this.copy(a);
              const before = topology(child);
              this.addHiddenNode(child);
              if (before === topology(child)) this.addAvailableConnection(child, false);
              const structural = before !== topology(child);
              return { child, structural, structureOnly: structural };
            }
            const child = this.crossover(a,b);
            const before = topology(child);
            this.mutate(child, rates);
            // Exploration always attempts a structural change, even in the lowest tier.
            if (rates !== standardRates && before === topology(child)) this.addHiddenNode(child);
            return { child, structural: before !== topology(child) };
          },
          niche: i => this.behaviorNiche(this.trainingBehaviors.get(i) ?? []),
        }, SPECIES_STAGNATION_GENERATIONS);
      this.behaviorNiches = result.niches;
      this.behaviorPreserved = result.preserved;
      this.overflowImmigrants = 0;
      this.history.push({
        generation: completedGeneration, bestFitness: elite.fitness, bestWins: elite.wins,
        generationBestFitness: ranked[0].fitness, generationMeanFitness: this.generationMeanFitness,
        generationBestWins: ranked[0].wins, behaviorNiches: this.behaviorNiches,
        behaviorPreserved: this.behaviorPreserved, overflowImmigrants: 0,
        species: groups.map(group => ({
          id: group.id, size: group.members.length, bestFitness: group.members[0].fitness,
          bestWins: group.members[0].wins, offspring: group.offspring, stagnant: !result.active.has(group),
        })),
      });
      if (this.history.length > 256) this.history.shift();
      this.genomes = result.next;
      this.lineages = result.continuing.map(({id,representative,bestFitness,bestWins,lastImproved,born}) =>
        ({ id, representative, bestFitness, bestWins, lastImproved, ...(born !== undefined ? { born } : {}) }));
      this.species = this.lineages.length;
      this.evaluated.clear();
      this.trainingBehaviors.clear();
      this.scores.clear();
      this.generation++;
      return;
    }
    const championGroup = groups.find((group) =>
      group.members.includes(elite),
    )!;
    let eligible = groups.filter(
      (group) =>
        group === championGroup ||
        completedGeneration - group.lastImproved <
          SPECIES_STAGNATION_GENERATIONS,
    );
    if (
      completedGeneration - this.lastGlobalImproved >=
      GLOBAL_STAGNATION_GENERATIONS
    )
      eligible = [
        championGroup,
        ...[...groups]
          .filter((group) => group !== championGroup)
          .sort((a, b) => b.bestWins - a.bestWins || b.bestFitness - a.bestFitness)
          .slice(0, this.evolutionVersion === 2 ? 3 : 1),
      ];
    // Keep a representative of each distinct group when capacity allows.
    // Reserve at most half the population so selection still has room to breed.
    const preservedGroups = [
      championGroup,
      ...groups
        .filter((group) => group !== championGroup)
        .sort(
          (a, b) =>
            b.members[0].wins - a.members[0].wins ||
            b.members[0].fitness - a.members[0].fitness ||
            a.id - b.id,
        ),
    ].slice(0, Math.max(1, Math.floor(this.genomes.length / 2)));
    const ranks = new Map(ranked.map((genome, index) => [genome, ranked.length - index]));
    const weights = eligible.map(
      (group) =>
        group.members.reduce(
          (sum, member) => sum + (ranks.get(member) ?? 1) ** 2,
          0,
        ) / group.members.length,
    );
    const remaining = this.genomes.length - 1; // Preserve the global champion.
    const immigrantSlots =
      this.evolutionVersion === 2
        ? Math.max(1, Math.floor(this.genomes.length * 0.1))
        : 0;
    const unassigned = remaining - immigrantSlots - (preservedGroups.length - 1);
    const retained = new Set([elite, ...preservedGroups.map((group) => group.members[0])]);
    const nicheLeaders = new Map<string, Genome>();
    if (this.evolutionVersion === 2) {
      const indexes = new Map(this.genomes.map((genome, index) => [genome, index]));
      for (const genome of ranked) {
        const niche = this.behaviorNiche(this.trainingBehaviors.get(indexes.get(genome)!) ?? []);
        if (niche !== undefined && !nicheLeaders.has(niche)) nicheLeaders.set(niche, genome);
      }
    }
    const behaviorParents = [...nicheLeaders.values()].filter((genome) => !retained.has(genome))
      .slice(0, Math.min(unassigned, Math.floor(this.genomes.length * 0.1)));
    const behaviorSet = new Set(behaviorParents);
    this.behaviorNiches = nicheLeaders.size;
    this.behaviorPreserved = behaviorParents.length;
    const breedingSlots = unassigned - behaviorParents.length;
    this.overflowImmigrants = 0;
    if (this.evolutionVersion === 2) {
      const allocation = allocateNeatOffspring(weights, breedingSlots);
      this.overflowImmigrants = allocation.overflow;
      eligible.forEach((group, index) => { group.offspring = allocation.offspring[index]; });
    } else {
      const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
      const quotas = weights.map((weight) => breedingSlots * weight / totalWeight);
      eligible.forEach((group, index) => { group.offspring = Math.floor(quotas[index]); });
      const spare = breedingSlots - eligible.reduce((sum, group) => sum + group.offspring, 0);
      const remainders = eligible.map((group, index) => ({ group, fraction: quotas[index] % 1 }))
        .sort((a, b) => b.fraction - a.fraction || a.group.id - b.group.id);
      for (let index = 0; index < spare; index++) remainders[index].group.offspring++;
    }
    this.history.push({
      generation: completedGeneration,
      bestFitness: this.champion!.fitness,
      bestWins: this.champion!.wins,
      generationBestFitness: ranked[0].fitness,
      generationMeanFitness: this.generationMeanFitness,
      generationBestWins: ranked[0].wins,
      behaviorNiches: this.behaviorNiches,
      behaviorPreserved: this.behaviorPreserved,
      overflowImmigrants: this.overflowImmigrants,
      species: groups.map((group) => ({
        id: group.id,
        size: group.members.length,
        bestFitness: group.members[0].fitness,
        bestWins: group.members[0].wins,
        offspring: group.offspring + (preservedGroups.includes(group) ? 1 : 0) +
          group.members.filter((genome) => behaviorSet.has(genome)).length,
        stagnant: !eligible.includes(group),
      })),
    });
    if (this.history.length > 256) this.history.shift();
    const next = [this.copy(this.champion!)];
    for (const group of preservedGroups)
      if (group !== championGroup) next.push(this.copy(group.members[0]));
    for (const parent of behaviorParents) next.push(this.copy(parent));
    for (const group of eligible) {
      let slots = group.offspring;
      if (group.members.length > 5 && slots > 1 && group !== championGroup) {
        next.push(this.copy(group.members[0]));
        slots--;
      }
      const pool = group.members.slice(
        0,
        Math.max(1, Math.ceil(group.members.length / 2)),
      );
      for (let index = 0; index < slots; index++) {
        const a = pool[Math.floor(this.random() * pool.length)];
        const b = pool[Math.floor(this.random() * pool.length)];
        const child = this.crossover(a, b);
        this.mutate(child);
        next.push(child);
      }
    }
    for (let index = 0; index < immigrantSlots + this.overflowImmigrants; index++)
      next.push(this.initial());
    this.genomes = next;
    this.lineages = groups
      .filter((group) => preservedGroups.includes(group) || group.offspring > 0 ||
        group.members.some((genome) => behaviorSet.has(genome)))
      .map(({ id, representative, bestFitness, bestWins, lastImproved }) => ({
        id,
        representative,
        bestFitness,
        bestWins,
        lastImproved,
      }));
    this.species = this.lineages.length;
    this.evaluated.clear();
    this.trainingBehaviors.clear();
    this.generation++;
  }
  endEpisode() {
    this.previousActivations.clear();
    if (this.spec.component === "evaluation") {
      this.assigned.clear();
      this.trialRewards.clear();
      this.trialWins.clear();
      this.trialBehaviors.clear();
      this.episode++;
      return false;
    }
    const trial = this.trial(this.episode + 1);
    for (const candidate of this.assigned.values()) {
      if (trial.scenario === MOTOR_TRIALS_PER_EVOLUTION - 1)
        this.heldoutRewards.set(candidate, this.trialRewards.get(candidate) ?? 0);
      else {
        this.genomes[candidate].fitness +=
          (this.trialRewards.get(candidate) ?? 0) / (MOTOR_TRIALS_PER_EVOLUTION - 1);
        if (this.trialWins.has(candidate)) this.genomes[candidate].wins++;
        const exercise=this.exercises.get(candidate);
        if(this.activeOutputs && exercise) {
          const row=this.scores.get(candidate)??[];
          row[trial.scenario]={...exercise,won:this.trialWins.has(candidate),reward:this.trialRewards.get(candidate)??0};
          this.scores.set(candidate,row);
        }
        const behavior = this.trialBehaviors.get(candidate);
        if (behavior) {
          const earlier = this.trainingBehaviors.get(candidate) ?? [];
          this.trainingBehaviors.set(candidate, [...earlier, behavior]);
        }
      }
      const scenarios = this.evaluated.get(candidate) ?? new Set<number>();
      scenarios.add(trial.scenario);
      this.evaluated.set(candidate, scenarios);
    }
    this.assigned.clear();
    this.exercises.clear();
    this.trialRewards.clear();
    this.trialWins.clear();
    this.trialBehaviors.clear();
    this.episode++;
    if (
      this.evaluated.size < this.genomes.length ||
      [...this.evaluated.values()].some(
        (scenarios) => scenarios.size < MOTOR_TRIALS_PER_EVOLUTION,
      )
    )
      return false;
    this.heldoutPopulationMeanReward = [...this.heldoutRewards.values()].reduce((sum, value) => sum + value, 0) / Math.max(1, this.heldoutRewards.size);
    this.heldoutRewards.clear();
    this.evolve();
    return true;
  }
  report() {
    return {
      generation: this.generation,
      species: this.species,
      bestFitness: this.champion?.fitness ?? 0,
      bestWins: this.champion?.wins ?? 0,
      evaluated: [...this.evaluated.values()].filter(
        (scenarios) => scenarios.size === MOTOR_TRIALS_PER_EVOLUTION,
      ).length,
      trialEvaluations: [...this.evaluated.values()].reduce(
        (sum, scenarios) => sum + scenarios.size,
        0,
      ),
      generationBestFitness: this.generationBestFitness,
      generationMeanFitness: this.generationMeanFitness,
      generationBestWins: this.generationBestWins,
      behaviorNiches: this.behaviorNiches,
      behaviorPreserved: this.behaviorPreserved,
      overflowImmigrants: this.overflowImmigrants,
      compatibilityThreshold: this.compatibilityThreshold,
      evolutionVersion: this.evolutionVersion,
      trialsPerGenome: MOTOR_TRIALS_PER_EVOLUTION,
      episodesPerEvolution: this.trial(1).episodesPerEvolution,
      population: this.genomes.length,
      heldoutPopulationMeanReward: this.heldoutPopulationMeanReward,
    };
  }
  protected inspectTopology(
    genome: Genome,
    inputNames: readonly string[],
    outputNames: readonly string[],
  ) {
    const count = genome.connections.length;
    const reachable = this.activeOutputs ? actionPaths(genome, this.activeOutputs).size : 0;
    const rates = editRates(count, reachable, this.weightRate(genome));
    const expectedWeightEdits = reachable * rates.active + (count - reachable) * rates.other;
    const firstHiddenNode = this.inputCount + 1 + this.outputCount;
    const enabledConnections = genome.connections.filter((connection) => connection.enabled);
    // The transport also limits the serialized inspection to 128 KiB.
    const previewLimit = this.evolutionVersion === 3 ? 560 : MAX_INSPECTION_EDGES;
    const previewEdges = genome.connections.length <= previewLimit
      ? genome.connections
      : [
          ...enabledConnections.filter(({ from, to }) => from >= firstHiddenNode || to >= firstHiddenNode),
          ...enabledConnections.filter(({ from, to }) => from < firstHiddenNode && to < firstHiddenNode),
          ...genome.connections.filter((connection) => !connection.enabled),
        ].slice(0, previewLimit);
    const nodeId = (id: number) => `node-${id}`;
    const nodes: ModelInspection["nodes"] = genome.nodes.map(({ id, depth }) => ({
      id: nodeId(id),
      label: id < this.inputCount
        ? (inputNames[id] === "yaw" ? "yaw_sin" : inputNames[id])
        : id === this.inputCount
          ? "bias"
          : id < firstHiddenNode
            ? outputNames[id - this.inputCount - 1]
            : `hidden ${id}`,
      kind: depth === 0 ? (id === this.inputCount ? "bias" : "input") : depth === 1 ? "output" : "hidden",
      config: { depth },
    }));
    return {
      nodes,
      edges: previewEdges.map((connection) => ({
        from: nodeId(connection.from),
        to: nodeId(connection.to),
        label: `${connection.enabled ? "enabled" : "disabled"}${connection.recurrent ? " feedback" : ""} · weight ${connection.weight.toFixed(3)} · innovation ${connection.innovation}`,
      })),
      parameters: genome.connections.length,
      trainableParameters: enabledConnections.length,
      hyperparameters: {
        ...(previewEdges.length < genome.connections.length ? { displayedConnections: previewEdges.length } : {}),
        freshGenomeMaxHiddenNodes: seedTopology.maxHiddenNodes,
        freshGenomeMaxHiddenDepth: seedTopology.maxHiddenDepth,
        weightMutationRate: this.weightMutationRate,
        ...(this.evolutionVersion === 3 ? {
          effectiveWeightMutationRate: count ? expectedWeightEdits / count : this.weightRate(genome),
          expectedWeightEdits,
          ...(this.activeOutputs ? { activeActionConnections: reachable, activeWeightMutationRate: rates.active } : {}),
          structureOnlyChance: 0.2,
        } : {}),
        weightMutationStep: mutationRates.weightStep,
        weightResetChance: mutationRates.weightReset,
        addConnectionRate: mutationRates.addConnection,
        addHiddenNodeRate: mutationRates.addNode,
        addFeedbackRate: mutationRates.addFeedback,
        pruneConnectionRate: mutationRates.pruneConnection,
        ...(this.evolutionVersion === 3 ? {
          freshGenomeMaxHiddenNodes: 256, freshGenomeMaxHiddenDepth: 12,
          addConnectionRate: standardRates.addConnection, addHiddenNodeRate: standardRates.addNode,
          addFeedbackRate: standardRates.addFeedback, addChainRate: .05, duplicateBranchRate: .03,
          explorationRates: explorationRates(this.diversity.stale),
          longestPathBias: .4, crossSpeciesChance: .06,
        } : {}),
        recurrentConnections: enabledConnections.filter((connection) => connection.recurrent).length,
      },
    };
  }

  // Resume preserves partially scored generations. Transfers retain topology and
  // innovation identity but start scoring the new lesson at a generation boundary.
  protected restorePopulation(checkpoint: any, inputNames: readonly string[], outputNames: readonly string[], transfer: boolean) {
      const saved = checkpoint.resumeState;
      if (
        checkpoint.kind !== "neat-rl" || saved?.version !== 1 ||
        !Array.isArray(checkpoint.population) ||
        checkpoint.population.length !== this.trial(1).population ||
        JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames) ||
        JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames) ||
        !Number.isSafeInteger(checkpoint.episode) ||
        checkpoint.episode < 0 ||
        !Number.isSafeInteger(checkpoint.generation) ||
        checkpoint.generation < 0 ||
        !Number.isSafeInteger(checkpoint.species) ||
        checkpoint.species < 1 ||
        !Number.isFinite(checkpoint.generationBestFitness) ||
        !Number.isSafeInteger(saved.randomState) ||
        saved.randomState < 0 ||
        !Number.isSafeInteger(saved.nextInnovation) ||
        saved.nextInnovation < 1 ||
        !Number.isSafeInteger(saved.nextNode) ||
        saved.nextNode < 1 ||
        !Number.isSafeInteger(saved.nextSpeciesId) ||
        saved.nextSpeciesId < 1 ||
        !Number.isSafeInteger(saved.lastGlobalImproved) ||
        (saved.evolutionVersion !== undefined &&
          saved.evolutionVersion !== 1 &&
          saved.evolutionVersion !== 2 && saved.evolutionVersion !== 3) ||
        (saved.evolutionVersion >= 2 &&
          (!Number.isFinite(saved.compatibilityThreshold) ||
            saved.compatibilityThreshold < 0.03 ||
            saved.compatibilityThreshold > 1.2)) ||
        typeof saved.hasChampion !== "boolean" ||
        !Array.isArray(saved.innovations) ||
        !Array.isArray(saved.splitNodes) ||
        !Array.isArray(saved.evaluated) ||
        !Array.isArray(checkpoint.speciesLineages) ||
        !Array.isArray(checkpoint.speciesHistory) ||
        checkpoint.population.some(
          (genome: Genome) => !validGenome(genome),
        )
      ) throw new Error("Checkpoint cannot restore the complete NEAT state");
      this.state = saved.randomState;
      // Preserve the entire in-flight generation. Only reproduction changes at its boundary.
      if (saved.evolutionVersion === 3) {
        const d = saved.diversity;
        if (!d || !Array.isArray(d.archive) || !Array.isArray(d.history) ||
            !Array.isArray(d.origins) || !Number.isSafeInteger(d.stale) ||
            d.archive.some((a: { genome: Genome }) => !validGenome(a.genome)))
          throw new Error("Invalid NEAT diversity checkpoint");
        if (transfer) {
          this.diversity.history = d.history;
          this.diversity.origins = d.origins;
          this.diversity.cohorts = d.cohorts;
        } else this.diversity = d;
      }
      this.compatibilityThreshold =
        saved.evolutionVersion >= 2 &&
        Number.isFinite(saved.compatibilityThreshold)
          ? saved.compatibilityThreshold
          : COMPATIBILITY_THRESHOLD;
      this.innovations = new Map(saved.innovations);
      this.splitNodes = new Map(saved.splitNodes);
      this.nextInnovation = saved.nextInnovation;
      this.nextNode = saved.nextNode;
      this.genomes = structuredClone(checkpoint.population).map((genome: Genome) => ({
        ...genome,
        wins: Number.isSafeInteger(genome.wins) ? genome.wins : 0,
      }));
      this.evaluated = new Map(
        saved.evaluated.map(([index, scenarios]: [number, number[]]) => [
          index,
          new Set(scenarios),
        ]),
      );
      this.heldoutRewards = new Map(saved.heldoutRewards ?? []);
      this.trainingBehaviors = new Map(saved.trainingBehaviors ?? []);
      if (this.activeOutputs && !transfer) this.scores=new Map(saved.scoredExercises??[]);
      this.behaviorNiches = Number(checkpoint.behaviorNiches) || 0;
      this.behaviorPreserved = Number(checkpoint.behaviorPreserved) || 0;
      this.overflowImmigrants = Number(checkpoint.overflowImmigrants) || 0;
      this.heldoutPopulationMeanReward = Number(saved.heldoutPopulationMeanReward) || 0;
      this.trialWins = new Set(saved.trialWins ?? []);
      this.episode = checkpoint.episode;
      this.generation = checkpoint.generation;
      this.species = checkpoint.species;
      this.generationBestFitness = checkpoint.generationBestFitness;
      this.generationMeanFitness = Number(checkpoint.generationMeanFitness) || 0;
      this.generationBestWins = Number(checkpoint.generationBestWins) || 0;
      this.nextSpeciesId = saved.nextSpeciesId;
      this.lastGlobalImproved = saved.lastGlobalImproved;
      this.lineages = structuredClone(checkpoint.speciesLineages).map((lineage: SpeciesLineage) => ({
        ...lineage,
        bestWins: Number.isSafeInteger(lineage.bestWins) ? lineage.bestWins : -1,
        representative: { ...lineage.representative, wins: Number(lineage.representative.wins) || 0 },
      }));
      this.history = structuredClone(checkpoint.speciesHistory);
      this.champion =
        saved.hasChampion && checkpoint.champion
          ? { ...structuredClone(checkpoint.champion), wins: Number(checkpoint.champion.wins) || 0 }
          : undefined;
      // Historical fitness and archive records belong to the old reward
      // scale. Keep their history, genes, species IDs and random stream.
      if (this.activeOutputs && saved.neatRevision !== 2 && !transfer) {
        if (this.evaluated.size) throw Error("Upgrade NEAT only on a completed generation");
        this.diversity.record = undefined;
        this.diversity.stale = 0;
        this.diversity.archive = [];
        this.lastGlobalImproved = this.generation;
        for (const lineage of this.lineages) {
          lineage.bestFitness = 0;
          lineage.bestWins = -1;
          lineage.lastImproved = this.generation;
        }
      }
      if (transfer) {
        this.episode =
          this.generation * this.trial(1).episodesPerEvolution;
        this.evaluated.clear();
        this.trialWins.clear();
        this.heldoutRewards.clear();
        this.trainingBehaviors.clear();
        this.behaviorNiches = 0;
        this.behaviorPreserved = 0;
        this.overflowImmigrants = 0;
        this.heldoutPopulationMeanReward = 0;
        this.genomes.forEach((genome) => {
          genome.fitness = 0;
          genome.wins = 0;
        });
        this.champion = undefined;
        this.generationBestFitness = 0;
        this.generationMeanFitness = 0;
        this.generationBestWins = 0;
        this.lastGlobalImproved = this.generation;
        this.lineages.forEach((lineage) => {
          lineage.bestFitness = 0;
          lineage.bestWins = -1;
          lineage.lastImproved = this.generation;
        });
      }
  }
  protected restoreTeacher(prior: any, slot: number | undefined, inputs: readonly string[], outputs: readonly string[]) {
    const teacher = slot === undefined ? prior.champion : prior.population?.[slot];
    if (!validGenome(teacher) || JSON.stringify(prior.inputs) !== JSON.stringify(inputs) ||
        JSON.stringify(prior.outputs) !== JSON.stringify(outputs) ||
        !teacher.connections.every(e => this.innovations.get(e.from + ":" + e.to) === e.innovation))
      throw new Error("Incompatible recall lineage");
    this.recall = this.copy(teacher);
  }
  protected loadCandidate(checkpoint: any, slot: number | undefined, inputNames: readonly string[], outputNames: readonly string[]) {
      const legacyInputs =
        JSON.stringify(checkpoint.inputs) ===
        JSON.stringify(inputNames.slice(0, -1));
      if (
        checkpoint.kind !== "neat-rl" ||
        !validGenome(checkpoint.champion) ||
        (!legacyInputs &&
          JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames)) ||
        JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames)
      )
        throw new Error("NEAT source checkpoint is incompatible");
      const original: Genome = slot === undefined ? checkpoint.champion : checkpoint.population?.[slot];
      if (!validGenome(original)) throw new Error("Missing frozen candidate");
      const remap = (id: number) =>
        legacyInputs && id >= inputNames.length - 1 ? id + 1 : id;
      const source: Genome = legacyInputs
        ? {
            fitness: original.fitness,
            wins: Number(original.wins) || 0,
            nodes: [
              ...original.nodes.map((node) => ({
                ...node,
                id: remap(node.id),
              })),
              { id: inputNames.length - 1, depth: 0 },
            ],
            connections: original.connections.map((connection) => ({
              ...connection,
              from: remap(connection.from),
              to: remap(connection.to),
            })),
          }
        : original;
      for (const connection of source.connections) {
        this.innovations.set(
          `${connection.from}:${connection.to}`,
          connection.innovation,
        );
        this.nextInnovation = Math.max(
          this.nextInnovation,
          connection.innovation + 1,
        );
      }
      this.nextNode = Math.max(
        this.nextNode,
        ...source.nodes.map((node) => node.id + 1),
      );
      if (this.spec.component !== "evaluation")
        this.compatibilityThreshold = TRANSFER_COMPATIBILITY_THRESHOLD;
      const { population } = this.trial(1);
      this.genomes = Array.from({ length: population }, (_, index) => {
        if (
          this.spec.component !== "evaluation" &&
          index >= Math.ceil(population * 0.75)
        )
          return this.initial();
        const genome = this.copy(source);
        if (index && this.spec.component !== "evaluation") this.mutate(genome);
        return genome;
      });
      if (this.spec.component === "evaluation")
        this.champion = { ...this.copy(source), fitness: source.fitness, wins: Number(source.wins) || 0 };
  }
  protected restoreLegacyPopulation(checkpoint: any, session: string | undefined, inputNames: readonly string[], outputNames: readonly string[], population = this.trial(1).population, length = this.trial(1).episodesPerEvolution) {
    this.evolutionVersion = 3;
    this.compatibilityThreshold = COMPATIBILITY_THRESHOLD;
    const legacyInputs =
      JSON.stringify(checkpoint.inputs) ===
      JSON.stringify(inputNames.slice(0, -1));
    if (
      checkpoint.kind !== "neat-rl" ||
      checkpoint.session !== session ||
      checkpoint.seed !== this.spec.seed ||
      (!legacyInputs &&
        JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames)) ||
      JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames) ||
      !Number.isSafeInteger(checkpoint.generation) ||
      checkpoint.generation < 0 ||
      !Array.isArray(checkpoint.population) ||
      checkpoint.population.length !== population ||
      checkpoint.population.some(
        (genome: Genome) =>
          !Array.isArray(genome.nodes) || !Array.isArray(genome.connections),
      ) ||
      !Array.isArray(checkpoint.speciesLineages) ||
      !Array.isArray(checkpoint.speciesHistory)
    )
      throw new Error("Legacy checkpoint has no compatible full population");
    const remap = (id: number) =>
      legacyInputs && id >= inputNames.length - 1 ? id + 1 : id;
    const convert = (genome: Genome): Genome => ({
      fitness: 0,
      wins: 0,
      nodes: [
        ...genome.nodes.map((node) => ({ ...node, id: remap(node.id) })),
        ...(legacyInputs ? [{ id: inputNames.length - 1, depth: 0 }] : []),
      ],
      connections: genome.connections.map((connection) => ({
        ...connection,
        from: remap(connection.from),
        to: remap(connection.to),
      })),
    });
    this.genomes = checkpoint.population.map(convert);
    this.champion =
      checkpoint.generation > 0 && checkpoint.champion
        ? {
            ...convert(checkpoint.champion),
            fitness: checkpoint.champion.fitness,
            wins: Number(checkpoint.champion.wins) || 0,
          }
        : undefined;
    this.lineages = checkpoint.speciesLineages.map(
      (lineage: SpeciesLineage) => ({
        ...lineage,
        bestWins: -1,
        representative: convert(lineage.representative),
      }),
    );
    this.history = structuredClone(checkpoint.speciesHistory);
    this.generation = checkpoint.generation;
    this.episode =
      this.generation * length;
    this.species = Math.max(1, this.lineages.length);
    this.generationBestFitness = Number(checkpoint.generationBestFitness) || 0;
    this.generationMeanFitness = Number(checkpoint.generationMeanFitness) || 0;
    this.nextSpeciesId = Math.max(
      1,
      ...this.lineages.map((lineage) => lineage.id + 1),
      ...this.history.flatMap((entry) =>
        entry.species.map((species) => species.id + 1),
      ),
    );
    this.lastGlobalImproved = this.champion ? this.generation : 0;
    this.state =
      (this.spec.seed ^ Math.imul(this.generation + 1, 0x9e3779b9)) >>> 0;
    const graphs = [
      ...this.genomes,
      ...this.lineages.map((lineage) => lineage.representative),
      ...(this.champion ? [this.champion] : []),
    ];
    for (const genome of graphs) {
      for (const node of genome.nodes)
        this.nextNode = Math.max(this.nextNode, node.id + 1);
      for (const connection of genome.connections) {
        this.nextInnovation = Math.max(
          this.nextInnovation,
          connection.innovation + 1,
        );
        this.innovations.set(
          `${connection.from}:${connection.to}`,
          connection.innovation,
        );
      }
    }
    // Legacy checkpoints omitted the split registry. Recover splits still
    // represented in a genome; extinct splits receive new innovations later.
    for (const genome of graphs)
      for (const connection of genome.connections.filter(
        (edge) => !edge.enabled,
      )) {
        const split = genome.nodes.find(
          (node) =>
            node.id >= inputNames.length + 1 + outputNames.length &&
            genome.connections.some(
              (edge) => edge.from === connection.from && edge.to === node.id,
            ) &&
            genome.connections.some(
              (edge) => edge.from === node.id && edge.to === connection.to,
            ),
        );
        if (split) this.splitNodes.set(connection.innovation, split.id);
      }
  }
  protected checkpointState() {
    return {
      agents: this.spec.agents,
      episode: this.episode,
      ...this.report(),
      champion: this.champion ?? this.genomes[0],
      population: this.genomes,
      speciesHistory: this.history,
      speciesLineages: this.lineages,
      resumeState: {
        version: 1,
        evolutionVersion: this.evolutionVersion,
        ...(this.evolutionVersion === 3 ? { diversity: this.diversity } : {}),
        compatibilityThreshold: this.compatibilityThreshold,
        randomState: this.state,
        innovations: [...this.innovations],
        splitNodes: [...this.splitNodes],
        nextInnovation: this.nextInnovation,
        nextNode: this.nextNode,
        evaluated: [...this.evaluated].map(([index, scenarios]): [number, number[]] => [
          index,
          [...scenarios],
        ]),
        heldoutRewards: [...this.heldoutRewards],
        trainingBehaviors: [...this.trainingBehaviors],
        ...(this.activeOutputs ? {neatRevision:2,scoredExercises:[...this.scores]} : {}),
        heldoutPopulationMeanReward: this.heldoutPopulationMeanReward,
        nextSpeciesId: this.nextSpeciesId,
        lastGlobalImproved: this.lastGlobalImproved,
        hasChampion: !!this.champion,
      },
    };
  }
}
