import {
  liveGoalInput,
  type AgentInputFrame,
  type AgentState,
} from "@mlcraft/core";
import {
  defaults,
  type AgentMemory,
  type Point,
  type Landmark,
  type Experience,
  type MemoryQuery,
  type SpatialMap,
} from "../../../packages/core/src/planning.js";
import { remember } from "./goal-validation.js";

export const distance = (a: Point, b: Point) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const coord = (p: Point) =>
  [Math.floor(p.x), Math.floor(p.y), Math.floor(p.z)].join(",");
const point = (p: any): p is Point =>
  !!p && [p.x, p.y, p.z].every(Number.isFinite);
export function emptyMemory(
  id: string,
  runId: string,
  username: string,
  world: string,
  profile: string,
): AgentMemory {
  return {
    id,
    version: 1,
    runId,
    username,
    world,
    profile,
    at: 0,
    episode: 0,
    objective: "stone-pick",
    amount: 1,
    inventory: {},
    known: false,
    map: { locations: [], cells: {}, edges: {}, frontiers: [] },
    events: [],
    recent: [],
    history: [],
    failures: {},
    plans: [],
    execution: { state: "proposed", since: 0 },
    pilot: false,
    watch: true,
    weights: [...defaults],
    retries: 2,
  };
}
export function event(m: AgentMemory, text: string) {
  m.events.unshift({ at: m.at || Date.now(), text });
  m.events.length = Math.min(128, m.events.length);
}
export const material = (name: string) =>
  (
    ({
      stone: "cobblestone",
      deepslate: "cobbled_deepslate",
      iron_ore: "raw_iron",
      coal_ore: "coal",
      diamond_ore: "diamond",
      gold_ore: "raw_gold",
    }) as Record<string, string>
  )[name.replace(/^deepslate_/, "")] ?? name;
const category = (name: string) =>
  /lava|magma_block|^fire$|cactus|campfire/.test(name)
    ? "hazard"
    : /chest|barrel|shulker_box/.test(name)
      ? "container"
      : /portal/.test(name)
        ? "portal"
        : /crafting_table|furnace/.test(name)
          ? "workstation"
          : /_log$|_stem$|_ore$|^(stone|cobblestone|deepslate|gravel|water)$/.test(
                name,
              )
            ? "resource"
            : "";
export function nearbyRisk(m: AgentMemory, p: Point) {
  let risk = 0;
  for (const l of m.map.locations)
    if (l.risk && l.dimension === m.map.dimension && !l.depleted)
      risk = Math.max(
        risk,
        l.risk *
          Math.max(0, 1 - distance(l, p) / 8) *
          (l.kind === "hazard" ? 1 : Math.exp(-(m.at - l.at) / 60000)),
      );
  return risk;
}
export function observeMemory(
  m: AgentMemory,
  frame: AgentInputFrame,
  agent: AgentState,
  episode: number,
  milestones: string[],
) {
  if (frame.at <= m.at) return false;
  if (m.at && m.episode !== episode) {
    delete m.goal;
    delete m.recommendation;
    delete m.goalEstimate;
    delete m.goalScores;
    delete m.transferred;
    delete m.pilotSteps;
    delete m.embedding;
    delete m.learned;
    delete m.retrieved;
    const next = emptyMemory(m.id, m.runId, m.username, m.world, m.profile);
    Object.assign(m, next, {
      objective: m.objective,
      amount: m.amount,
      goalModel: m.goalModel,
      model: m.model,
      weights: m.weights,
      retries: m.retries,
    });
    event(m, "Episode reset");
  }
  const read = (k: string): any =>
    frame.channels[k]?.status === "ready" ? frame.channels[k].data : undefined;
  const pose = read("self.pose")?.position,
    dim = read("world.game")?.dimension;
  const before = m.health,
    previous = m.at;
  m.at = frame.at;
  m.episode = episode;
  m.health = read("self.vitals")?.health;
  m.food = read("self.vitals")?.food;
  const live = liveGoalInput(frame, agent);
  m.known = !!live;
  m.inventory = {};
  for (const s of live?.display.slots ?? []) {
    const k = s.item.replace(/^minecraft:/, "");
    m.inventory[k] = (m.inventory[k] ?? 0) + s.count;
  }
  m.goal = remember(frame, episode, milestones, m.goal);
  m.recent.push([
    frame.at,
    m.health ?? -1,
    m.food ?? -1,
    Object.values(m.inventory).reduce((a, b) => a + b, 0),
  ]);
  if (m.recent.length > 256) m.recent.shift();
  const map = m.map;
  map.cells = {};
  map.frontiers = [];
  if (!point(pose) || typeof dim !== "string") {
    delete map.position;
    delete map.dimension;
    delete map.last;
    return true;
  }
  map.dimension = dim;
  map.position = { x: pose.x, y: pose.y, z: pose.z };
  const entries = new Map(map.locations.map((l) => [l.id, l]));
  const put = (
    pos: Point,
    kind: string,
    item: string,
    risk = 0,
    block?: string,
    at = frame.at,
    quantity?: number,
  ) => {
    const id =
      dim +
      "/" +
      (block ? "block" : kind) +
      "/" +
      coord(pos) +
      (kind === "drop" ? "/" + item : "");
    const old = entries.get(id);
    if (!old || old.at <= at)
      entries.set(id, {
        id,
        dimension: dim,
        x: pos.x,
        y: pos.y,
        z: pos.z,
        kind,
        item,
        at,
        block,
        risk,
        quantity,
        confidence: 1,
        label: old?.label,
      });
    return id;
  };
  const blocks = read("world.blocks")?.blocks;
  const sample = frame.channels["world.blocks"]?.sampledAt ?? m.at;
  if (sample <= m.at && m.at - sample <= 1500 && Array.isArray(blocks))
    for (const b of blocks) {
      const p = b?.position;
      if (
        !point(p) ||
        b.loaded === false ||
        typeof b.name !== "string" ||
        Math.abs(p.x - Math.floor(pose.x)) > 16 ||
        Math.abs(p.z - Math.floor(pose.z)) > 16 ||
        Math.abs(p.y - Math.floor(pose.y)) > 8
      )
        continue;
      const name = b.name.replace(/^minecraft:/, ""),
        kind = category(name);
      if (Array.isArray(b.shapes))
        map.cells[coord(p)] = b.shapes.length ? 1 : 0;
      if (kind)
        put(
          p,
          kind,
          material(name),
          kind === "hazard" ? 1 : 0,
          name,
          sample,
          1,
        );
      else {
        const old = entries.get(dim + "/block/" + coord(p));
        if (old && sample > old.at) old.depleted = true;
      }
    }
  const entities = read("entities.visible")?.entities;
  if (Array.isArray(entities))
    for (const e of entities) {
      if (!point(e?.position)) continue;
      if (e.name === "item") put(e.position, "drop", e.item?.name ?? "unknown");
      if (e.kind === "Hostile mobs" || e.type === "hostile")
        put(e.position, "threat", e.name ?? "unknown", 0.8);
    }
  if (before !== undefined && m.health !== undefined && m.health < before)
    put(pose, m.health <= 0 ? "death" : "incident", "health loss", 1);
  const prev = entries.get(map.last ?? "");
  if (
    !prev ||
    prev.dimension !== dim ||
    distance(prev, pose) >= 2 ||
    previous + 3000 < m.at
  ) {
    const id = put(pose, "path", "waypoint");
    if (
      prev &&
      prev.dimension === dim &&
      distance(prev, pose) <= 6 &&
      id !== prev.id &&
      m.at - previous < 3000
    ) {
      const key = prev.id + ">" + id;
      const old = map.edges[key];
      map.edges[key] = {
        from: prev.id,
        to: id,
        distance: distance(prev, pose),
        ms: Math.max(1, m.at - prev.at),
        visits: (old?.visits ?? 0) + 1,
        failures: old?.failures ?? 0,
        at: m.at,
        mode: read("self.physics")?.isInWater
          ? "swim"
          : pose.y > prev.y
            ? "climb"
            : "walk",
      };
    }
    map.last = id;
  }
  map.locations = [...entries.values()]
    .sort((a, b) => Number(!!b.label) - Number(!!a.label) || b.at - a.at)
    .slice(0, 4096);
  const kept = new Set(map.locations.map((l) => l.id));
  for (const l of map.locations)
    l.confidence = l.depleted
      ? 0
      : Math.exp(-(m.at - l.at) / (l.kind === "drop" ? 60000 : 3600000));
  map.edges = Object.fromEntries(
    Object.entries(map.edges)
      .filter(([, e]) => kept.has(e.from) && kept.has(e.to))
      .sort((a, b) => b[1].at - a[1].at)
      .slice(0, 8192),
  );
  const explored = map.locations.filter(
    (l) => l.kind === "path" && l.dimension === dim,
  );
  for (const [dx, dz] of [
    [4, 0],
    [-4, 0],
    [0, 4],
    [0, -4],
  ]) {
    const p = {
      x: Math.floor(pose.x) + dx,
      y: Math.floor(pose.y),
      z: Math.floor(pose.z) + dz,
    };
    if (map.cells[coord(p)] === 1) continue;
    let unknown = 0;
    for (let x = -2; x <= 2; x++)
      for (let z = -2; z <= 2; z++)
        if (map.cells[coord({ ...p, x: p.x + x, z: p.z + z })] === undefined)
          unknown++;
    map.frontiers.push({
      ...p,
      score:
        unknown / 25 -
        nearbyRisk(m, p) -
        explored.filter((l) => distance(p, l) < 3).length * 0.25 -
        distance(p, pose) / 32,
    });
  }
  map.frontiers.sort((a, b) => b.score - a.score);
  return true;
}

export function route(map: SpatialMap, destination: Point): Point[] {
  const nodes = new Map(
    map.locations
      .filter((l) => l.dimension === map.dimension && l.kind === "path")
      .map((l) => [l.id, l]),
  );
  if (!map.last || !nodes.has(map.last)) return [];
  const queue = [map.last],
    cost = new Map([[map.last, 0]]),
    prev = new Map<string, string>();
  const links = new Map<string, (typeof map.edges)[string][]>();
  for (const e of Object.values(map.edges)) {
    const list = links.get(e.from) ?? [];
    list.push(e);
    links.set(e.from, list);
  }
  while (queue.length) {
    queue.sort((a, b) => cost.get(b)! - cost.get(a)!);
    const id = queue.pop()!,
      p = nodes.get(id)!;
    if (distance(p, destination) <= 3) {
      const steps: Point[] = [destination];
      let key: string | undefined = id;
      while (key) {
        steps.unshift(nodes.get(key)!);
        key = prev.get(key);
      }
      return steps;
    }
    for (const e of links.get(id) ?? []) {
      if (!nodes.has(e.to)) continue;
      const risk = map.locations.some(
        (l) =>
          l.dimension === map.dimension &&
          l.risk &&
          !l.depleted &&
          distance(l, nodes.get(e.to)!) < 2,
      );
      const next =
        cost.get(id)! +
        e.distance +
        e.ms / 1000 +
        e.failures * 5 +
        (risk ? 20 : 0);
      if (next < (cost.get(e.to) ?? Infinity)) {
        cost.set(e.to, next);
        prev.set(e.to, id);
        queue.push(e.to);
      }
    }
  }
  return [];
}
export function retrieve(
  records: Experience[],
  query: MemoryQuery,
  now: number,
) {
  return records
    .map((e) => ({
      e,
      score:
        4 * Number(e.objective === query.objective) +
        3 * Number(e.item === query.item) +
        2 * Number(e.skill === query.skill) +
        Number(!!query.target && e.target === query.target) +
        Number(e.verified) +
        Math.exp(-Math.max(0, now - e.at) / 3600000),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}
