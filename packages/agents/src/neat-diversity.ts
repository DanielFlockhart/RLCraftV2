import type { Genome, SpeciesLineage } from "./neat-learning.js";
import type { ScoredTrial } from "./neat-selection.js";

type Group = SpeciesLineage & { members: Genome[]; offspring: number };
type Rates = { addNode: number; addConnection: number; addFeedback: number };
export function explorationRates(stale: number): Rates {
  const [addNode, addConnection, addFeedback] =
    stale > 50
      ? [0.6, 0.65, 0.25]
      : stale > 25
        ? [0.45, 0.5, 0.18]
        : stale > 10
          ? [0.3, 0.4, 0.12]
          : [0.2, 0.3, 0.08];
  return { addNode, addConnection, addFeedback };
}
export const standardRates = {
  addNode: 0.3,
  addConnection: 0.35,
  addFeedback: 0.12,
};
export const combatSpeciesTarget = (size: number) => ({
  low: Math.max(2, Math.floor((size * 24) / 256)),
  high: Math.max(4, Math.floor((size * 48) / 256)),
});
export function combatBudget(size: number) {
  const slots = (n: number) => Math.floor((size * n) / 256);
  return {
    elite: Math.max(1, slots(16)),
    species: slots(32),
    behavior: slots(24),
    archive: slots(24),
    explore: slots(24),
    fresh: slots(24),
  };
}

// Use only previous, completed training results. Partial generations and
// held-out trials must never change the mix or consume random numbers.
export function adaptiveCombatBudget(
  size: number,
  state: Diversity,
  stage: string,
) {
  const budget = combatBudget(size);
  const recent = state.history.slice(-3);
  if (
    budget.fresh < 2 ||
    state.stale >= 26 ||
    recent.length < 3 ||
    recent.some(
      (h) =>
        h.stage !== stage ||
        h.points.length !== size ||
        (h.functional ?? 0) < size / 3,
    )
  )
    return budget;
  const points = recent.flatMap((h) => h.points);
  const rate = (kind: string) => {
    const group = points.filter((p) => p.kind === kind);
    return group.length
      ? group.reduce((sum, p) => sum + p.wins, 0) / (2 * group.length)
      : undefined;
  };
  const fresh = rate("fresh"),
    explore = rate("explore");
  if (fresh !== undefined && explore !== undefined && explore - fresh >= 0.2) {
    const shift = Math.floor(budget.fresh / 2);
    budget.fresh -= shift;
    budget.explore += shift;
  }
  return budget;
}

export function seedFamily(random: () => number) {
  const roll = random();
  const [low, high, minDepth, maxDepth] =
    roll < 0.1
      ? [0, 8, 1, 2]
      : roll < 0.3
        ? [8, 32, 1, 4]
        : roll < 0.6
          ? [32, 64, 3, 7]
          : roll < 0.8
            ? [48, 128, 6, 12]
            : roll < 0.9
              ? [96, 256, 2, 5]
              : [32, 96, 3, 8];
  const between = (a: number, b: number) =>
    a + Math.floor(random() * (b - a + 1));
  const count = between(low, high);
  return {
    count,
    depth: Math.min(count, between(minDepth, maxDepth)),
    feedback: roll >= 0.9 ? between(4, 12) : 0,
  };
}

// A depth coordinate is only a topological ordering. Measure actual enabled paths
// and expose all eligible edges on longest paths, including parallel ties.
export function paths(genome: Genome) {
  const order = [...genome.nodes].sort((a, b) => a.depth - b.depth);
  const outgoing = new Map<number, Genome["connections"]>();
  for (const edge of genome.connections) {
    if (!edge.enabled || edge.recurrent) continue;
    const edges = outgoing.get(edge.from) ?? [];
    edges.push(edge);
    outgoing.set(edge.from, edges);
  }
  const start = new Map<number, number>(),
    end = new Map<number, number>();
  let max = 0;
  for (const { id, depth } of order) {
    if (depth === 0) start.set(id, 0);
    const len = start.get(id);
    if (len === undefined) continue;
    if (depth === 1) max = Math.max(max, len);
    for (const { to } of outgoing.get(id) ?? [])
      start.set(to, Math.max(start.get(to) ?? 0, len + 1));
  }
  const longest = new Set<number>();
  for (const { id, depth } of order.reverse()) {
    if (depth === 1) end.set(id, 0);
    for (const { to, innovation } of outgoing.get(id) ?? []) {
      const rest = end.get(to);
      if (rest === undefined) continue;
      end.set(id, Math.max(end.get(id) ?? 0, rest + 1));
      if ((start.get(id) ?? -Infinity) + 1 + rest === max)
        longest.add(innovation);
    }
  }
  return { depth: Math.max(0, max - 1), longest };
}
export const topology = (genome: Genome) =>
  genome.connections
    .filter((e) => e.enabled)
    .map((e) => e.innovation)
    .sort((a, b) => a - b)
    .join(",");
const identity = (genome: Genome) =>
  genome.connections
    .filter((e) => e.enabled)
    .sort((a, b) => a.innovation - b.innovation)
    .map((e) => e.innovation + "=" + e.weight)
    .join(",");
const compare = (a: Genome, b: Genome) =>
  b.wins - a.wins || b.fitness - a.fitness;
type Parent = { generation: number; slot: number };
type Origin = {
  kind: string;
  parents: Parent[];
  structural: boolean;
  structureOnly?: boolean;
  retest?: boolean;
};
type Point = Origin & {
  trials?: ScoredTrial[];
  hidden: number;
  depth: number;
  feedback: number;
  fitness: number;
  wins: number;
  species: number;
  cell: string;
};
type Entry = Parent & { cell: string; genome: Genome };
export type GenerationStats = {
  generation: number;
  stage: string;
  unique: number;
  functional?: number;
  measured?: number;
  structureOnly?: number;
  retested?: number;
  persistence?: { age: number; retained: number; total: number }[];
  unchanged: number;
  created: number;
  extinct: number;
  mutants: number;
  survived: number;
  stale: number;
  points: Point[];
  distributions: Record<"hidden" | "depth" | "feedback", number[]>;
  allocations: Record<string, number>;
};
export type Diversity = {
  archive: Entry[];
  finalistSlots?: number[];
  cohorts?: { generation: number; ids: number[]; total: number }[];
  history: GenerationStats[];
  origins: Origin[];
  record?: { fitness: number; wins: number };
  stale: number;
};
export function emptyDiversity(): Diversity {
  return { archive: [], history: [], origins: [], stale: 0 };
}
type Hooks = {
  actionKey?: (genome:Genome)=>string;
  rehearsal?: {joint:Genome[];current:Genome[]};
  scores?: Map<number,ScoredTrial[]>;
  adaptiveCombat?: boolean;
  random: () => number;
  copy: (g: Genome) => Genome;
  fresh: () => Genome;
  compatible: (a: Genome, b: Genome) => boolean;
  breed: (
    a: Genome,
    b: Genome,
    rates: Rates,
  ) => { child: Genome; structural: boolean; structureOnly?: boolean };
  niche: (index: number) => string | undefined;
  behavior?: (index: number) => string | undefined;
  recall?: Genome;
};
export function reproduce(
  pop: Genome[],
  groups: Group[],
  old: SpeciesLineage[],
  elite: Genome,
  generation: number,
  state: Diversity,
  stage: string,
  hooks: Hooks,
  stagnation: number,
) {
  const size = pop.length,
    budget = hooks.adaptiveCombat
      ? adaptiveCombatBudget(size, state, stage)
      : combatBudget(size);
  const ranks = [...pop].sort(compare);
  const slotOf = new Map(pop.map((g, i) => [g, i]));
  const groupOf = new Map(
    groups.flatMap((group) => group.members.map((g) => [g, group] as const)),
  );
  const current = (g: Genome) => ({ generation, slot: slotOf.get(g)! });
  const bucket = (v: number, limits: number[]) =>
    limits.filter((x) => v > x).length;
  const points: Point[] = pop.map((g, i) => {
    const hidden = g.nodes.filter((n) => n.depth > 0 && n.depth < 1).length;
    const depth = paths(g).depth;
    return {
      ...(state.origins[i] ?? { kind: "seed", parents: [], structural: false }),
      species: groupOf.get(g)!.id,
      ...(hooks.scores?.has(i) ? {trials:hooks.scores.get(i)} : {}),
      fitness: g.fitness,
      wins: g.wins,
      hidden,
      depth,
      feedback: g.connections.filter((e) => e.enabled && e.recurrent).length,
      cell:
        bucket(hidden, [16, 32, 64, 128, 256]) +
        "-" +
        bucket(depth, [2, 5, 9, 15]),
    };
  });
  // Behaviour cells compete only on the current matched scored pair.
  const archive = new Map(state.archive.filter(e=>!e.cell.startsWith("pair/")).map((entry) => [entry.cell, entry]));
  // Refresh the incumbent's score on the same scenarios as its challengers.
  let retested = 0;
  for (const [i, g] of pop.entries()) {
    if (points[i].kind !== "retest" && !points[i].retest) continue;
    const cell = points[i].cell;
    const prior = archive.get(cell);
    if (prior && identity(prior.genome) === identity(g)) {
      archive.set(cell, { cell, ...current(g), genome: g });
      retested++;
    }
  }
  for (const g of ranks) {
    const cell = points[slotOf.get(g)!].cell,
      prior = archive.get(cell);
    if (!prior || compare(g, prior.genome) < 0)
      archive.set(cell, { cell, ...current(g), genome: g });
  }
  if(hooks.rehearsal) for(const g of hooks.rehearsal.joint) {
    const trials=points[slotOf.get(g)!].trials!;
    const cell="pair/"+Number(trials.find(t=>t.current)!.won)+Number(trials.find(t=>!t.current)!.won);
    if(!archive.has(cell)) archive.set(cell,{cell,...current(g),genome:g});
  }
  state.archive = [...archive.values()];
  const record = state.record;
  if (
    !record ||
    elite.wins > record.wins ||
    (elite.wins === record.wins && elite.fitness > record.fitness)
  ) {
    state.record = { fitness: elite.fitness, wins: elite.wins };
    state.stale = 0;
  } else state.stale++;

  const previous = new Set(old.map((g) => g.id));
  const champion = groupOf.get(elite)!;
  const eligible = groups.filter(
    (g) => g === champion || generation - g.lastImproved < stagnation,
  );
  const active = new Set(eligible);
  const next: Genome[] = [],
    origins: Origin[] = [];
  const allocations: Record<string, number> = {};
  const hashes = new Map(pop.map((g) => [g, identity(g)]));
  const oldIds = new Set(hashes.values()),
    retained = new Set<string>();
  function put(
    genome: Genome,
    kind: string,
    parents: Parent[],
    structural = false,
  ) {
    next.push(genome);
    origins.push({ kind, parents, structural });
    allocations[kind] = (allocations[kind] ?? 0) + 1;
  }
  function keep(g: Genome, kind: string, source = current(g)) {
    const key = hashes.get(g) ?? identity(g);
    if (next.length >= size || retained.has(key)) return false;
    retained.add(key);
    put(hooks.copy(g), kind, kind === "recall" ? [] : [source]);
    const group = groupOf.get(g);
    if (group) group.offspring++;
    return true;
  }
  keep(elite, "elite");
  if (hooks.recall && size >= 8) keep(hooks.recall, "recall");
  const young = (g: Group) => generation - (g.born ?? -Infinity) < 12;
  // Rotate the protected subset if more young species exist than slots.
  const priority = eligible.filter((g) => g !== champion);
  const rotate = (n: number) => (n ? generation % n : 0);
  const ordered = priority
    .slice(rotate(priority.length))
    .concat(priority.slice(0, rotate(priority.length)))
    .sort(
      (a, b) =>
        Number(young(b)) - Number(young(a)) ||
        (young(a) ? 0 : compare(a.members[0], b.members[0])),
    );
  for (const g of ordered) {
    if ((allocations.species ?? 0) >= budget.species) break;
    keep(g.members[0], "species");
  }
  const niches = new Map<string, Genome>();
  for (const g of ranks) {
    const key = hooks.niche(slotOf.get(g)!);
    if (key !== undefined && !niches.has(key)) niches.set(key, g);
  }
  for (const g of niches.values()) {
    if ((allocations.behavior ?? 0) >= budget.behavior) break;
    keep(g, "behavior");
  }
  for (const g of ranks) {
    if (allocations.elite >= budget.elite) break;
    if (active.has(groupOf.get(g)!)) keep(g, "elite");
  }
  // Select the highest ranked distinct retained policies after niche protection.
  const slots = new Map(next.map((g, i) => [identity(g), i]));
  state.finalistSlots = [0];
  const keys=new Set([hooks.actionKey?.(elite) ?? hashes.get(elite)!]);
  const nichesSeen=new Set([hooks.behavior?.(slotOf.get(elite)!)]);
  function nominate(order:Genome[], distinctBehavior=false) {
    for(const g of order) {
      if(state.finalistSlots!.length>=Math.min(3,size)) return;
      const signature=hooks.behavior?.(slotOf.get(g)!);
      if(distinctBehavior && nichesSeen.has(signature))continue;
      const key=hashes.get(g)!;
      const actionKey=hooks.actionKey?.(g)??key;
      if(keys.has(actionKey))continue;
      let slot=slots.get(key);
      if(slot===undefined && active.has(groupOf.get(g)!) && keep(g,"elite")) {
        slot=next.length-1;
        slots.set(key,slot);
      }
      if(slot===undefined)continue;
      state.finalistSlots!.push(slot);
      keys.add(actionKey);
      nichesSeen.add(signature);
      return;
    }
  }
  if(hooks.rehearsal) {
    nominate(hooks.rehearsal.joint);
    nominate(hooks.rehearsal.current);
  } else if(hooks.actionKey) {
    nominate(ranks);
    nominate(ranks.filter(g=>g.wins===elite.wins),true);
  }
  nominate(ranks);
  nominate(ranks);
  const cells = state.archive;
  // Cycle even expired cells through actual trials. An identical elite already
  // in the population can double as the retest without occupying a second slot.
  if (hooks.behavior && size >= 8 && cells.length) {
    const oldest = cells.reduce((a, b) =>
      a.generation <= b.generation ? a : b,
    );
    if (oldest.generation < generation) {
      if (
        !keep(oldest.genome, "retest", {
          generation: oldest.generation,
          slot: oldest.slot,
        })
      ) {
        const idx = next.findIndex(
          (g) => identity(g) === identity(oldest.genome),
        );
        if (idx >= 0) origins[idx].retest = true;
      }
    }
  }
  for (
    let i = 0;
    i < cells.length && (allocations.archive ?? 0) < budget.archive;
    i++
  ) {
    const {
      genome,
      generation: gen,
      slot,
    } = cells[(i + generation) % cells.length];
    if (gen === generation || generation - gen <= 12)
      keep(genome, "archive", { generation: gen, slot });
  }
  const pick = <T>(items: T[]) =>
    items[Math.floor(hooks.random() * items.length)];
  const parent = (group: Group) =>
    pick(group.members.slice(0, Math.ceil(group.members.length / 2)));
  const rank = new Map(ranks.map((g, i) => [g, size - i]));
  const weights = eligible.map(
    (group) =>
      group.members.reduce((sum, g) => sum + rank.get(g)! ** 2, 0) /
      group.members.length,
  );
  const quota = eligible.map(() => 0);
  const standard = size - next.length - budget.fresh - budget.explore;
  // Give young species a breeding opportunity even when preservation is full.
  const starters = ordered.filter(young).slice(0, Math.ceil(standard / 3));
  for (let i = 0; i < standard; i++) {
    let k = starters[i] ? eligible.indexOf(starters[i]) : 0;
    if (!starters[i]) {
      let best = -Infinity;
      weights.forEach((w, j) => {
        const cap = Math.ceil(standard * Math.max(0.3, 1 / eligible.length));
        const value = quota[j] >= cap ? -Infinity : w / (quota[j] + 1);
        if (value > best) {
          k = j;
          best = value;
        }
      });
    }
    quota[k]++;
    const group = eligible[k],
      a = parent(group);
    let b = parent(group);
    if (eligible.length > 1 && hooks.random() < 0.06) {
      const other = pick(eligible.filter((x) => x !== group));
      const candidate = parent(other);
      if (hooks.compatible(a, candidate)) b = candidate;
    }
    const { child, structural, structureOnly } = hooks.breed(
      a,
      b,
      standardRates,
    );
    put(
      child,
      "standard",
      a === b || structureOnly ? [current(a)] : [current(a), current(b)],
      structural,
    );
    if (structureOnly) origins.at(-1)!.structureOnly = true;
    group.offspring++;
  }
  for (let i = 0; i < budget.explore; i++) {
    const entry = cells[(generation * budget.explore + i) % cells.length];
    const { child, structural } = hooks.breed(
      entry.genome,
      entry.genome,
      explorationRates(state.stale),
    );
    put(
      child,
      "explore",
      [{ generation: entry.generation, slot: entry.slot }],
      structural,
    );
    const group = groupOf.get(entry.genome);
    if (group) group.offspring++;
  }
  while (next.length < size) put(hooks.fresh(), "fresh", []);
  const continuing = groups.filter((g) => g.offspring > 0 && active.has(g));
  const continuingIds = new Set(continuing.map((g) => g.id));
  const selected = new Set(
    origins.flatMap((o) =>
      o.parents.filter((p) => p.generation === generation).map((p) => p.slot),
    ),
  );
  const histogram = (
    key: "hidden" | "depth" | "feedback",
    limits: number[],
  ) => {
    const values = Array(limits.length + 1).fill(0);
    for (const p of points) values[bucket(p[key], limits)]++;
    return values;
  };
  // Track uninterrupted presence of new enabled innovations, excluding fresh
  // seeds and archive reintroductions. Reappearance cannot revive a cohort.
  const innovations = (g: Genome) =>
    g.connections.filter((e) => e.enabled).map((e) => e.innovation);
  const present = new Set(pop.flatMap(innovations));
  const cohorts = (state.cohorts ?? []).filter(
    (c) => generation - c.generation <= 10,
  );
  for (const c of cohorts) c.ids = c.ids.filter((id) => present.has(id));
  const persistence = cohorts
    .filter((c) => [3, 10].includes(generation - c.generation))
    .map((c) => ({
      age: generation - c.generation,
      retained: c.ids.length,
      total: c.total,
    }));
  for (const cell of cells)
    for (const id of innovations(cell.genome)) present.add(id);
  const ids = [
    ...new Set(
      next.flatMap((g, i) => (origins[i].structural ? innovations(g) : [])),
    ),
  ].filter((id) => !present.has(id));
  cohorts.push({ generation: generation + 1, ids, total: ids.length });
  state.cohorts = cohorts;
  const signatures = pop
    .map((_, i) => hooks.behavior?.(i))
    .filter((key) => key !== undefined);
  state.history.push({
    functional: new Set(signatures).size,
    measured: signatures.length,
    persistence,
    retested,
    structureOnly: origins.filter((o) => o.structureOnly).length,
    generation,
    stage,
    points,
    allocations,
    stale: state.stale,
    unique: new Set(pop.map(topology)).size,
    unchanged: next.filter((g) => oldIds.has(identity(g))).length,
    created: continuing.filter((g) => !previous.has(g.id)).length,
    extinct: old.filter((g) => !continuingIds.has(g.id)).length,
    mutants: points.filter((p) => p.structural).length,
    survived: points.filter((p, i) => p.structural && selected.has(i)).length,
    distributions: {
      hidden: histogram("hidden", [16, 32, 64, 128, 256]),
      depth: histogram("depth", [2, 5, 9, 15]),
      feedback: histogram("feedback", [0, 2, 5, 10]),
    },
  });
  state.history = state.history.slice(-64);
  if (state.history.length > 12) state.history.at(-13)!.points = [];
  state.origins = origins;
  return {
    next,
    continuing,
    active,
    niches: niches.size,
    preserved: allocations.behavior ?? 0,
  };
}
