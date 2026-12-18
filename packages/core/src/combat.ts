import {practiceIndex} from "./skill-sampling.ts";
import type { Action, AgentSetup, ArenaSpec, CombatFullRunStage, Observation } from "./index.js";
import { motorTrialPlan } from "./motor.ts";

export const MAX_COMBAT_POPULATION = 512;
export const DEFAULT_DUEL_GENERATIONS = 3;
export const COMBAT_CATALOG_MIN_WIN_RATE = 0.5;
export const COMBAT_DAMAGE_REWARD = 0.6;
export const COMBAT_DEFEAT_TRAINING_DAMAGE_REWARD = 1;
export const COMBAT_DEFEAT_TRAINING_ZERO_DAMAGE_TIMEOUT_PENALTY = 2;

export function combatTrialPlan(episode: number, agents: number, population?: number) {
  return motorTrialPlan(episode, agents, population);
}

export function combatRebatchEpisode(
  episode: number, generation: number, oldAgents: number, agents: number, population: number, requireGenerationBoundary = false,
) {
  const previous = combatTrialPlan(1, oldAgents, population);
  const next = combatTrialPlan(1, agents, population);
  const partial = episode - generation * previous.episodesPerEvolution;
  if (!Number.isSafeInteger(partial) || partial < 0 || partial >= previous.episodesPerEvolution)
    throw new Error("Combat checkpoint is outside its recorded generation");
  if (requireGenerationBoundary && partial)
    throw new Error("Change duel or mixed-combat batch size after the current generation completes");
  const scenarios = Math.floor(partial / previous.batches);
  const genomes = (partial % previous.batches) * oldAgents;
  if (genomes % agents !== 0)
    throw new Error("Wait until the scored genomes in the current scenario fill a whole new batch");
  return generation * next.episodesPerEvolution + scenarios * next.batches + genomes / agents;
}

export const combatSessions = [
  {
    id: "C0",
    name: "Unarmed livestock",
    detail: "Learn aim and attack timing against a cow.",
    mob: "cow",
    weapon: undefined,
    armor: [],
  },
  {
    id: "C1",
    name: "Wooden sword basics",
    detail: "Fight a pig with a wooden sword.",
    mob: "pig",
    weapon: "wooden_sword",
    armor: [],
  },
  {
    id: "C2",
    name: "Stone axe timing",
    detail: "Fight a sheep using slower, heavier axe strikes.",
    mob: "sheep",
    weapon: "stone_axe",
    armor: [],
  },
  {
    id: "C3",
    name: "First hostile",
    detail: "Fight a zombie with a stone sword and leather armor.",
    mob: "zombie",
    weapon: "stone_sword",
    armor: [
      "leather_helmet",
      "leather_chestplate",
      "leather_leggings",
      "leather_boots",
    ],
  },
  {
    id: "C4",
    name: "Spider movement",
    detail: "Track and fight a fast spider with light gear.",
    mob: "spider",
    weapon: "stone_sword",
    armor: [
      "leather_helmet",
      "leather_chestplate",
      "leather_leggings",
      "leather_boots",
    ],
  },
  {
    id: "C5",
    name: "Ranged opponent",
    detail: "Close the gap to a skeleton with an iron sword.",
    mob: "skeleton",
    weapon: "iron_sword",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C6",
    name: "Shield-equipped skeleton fight",
    detail: "Defeat a skeleton with a stone axe and shield available.",
    mob: "skeleton",
    weapon: "stone_axe",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C7",
    name: "Under-equipped zombie",
    detail: "Survive and defeat a zombie with a wooden sword and no armor.",
    mob: "zombie",
    weapon: "wooden_sword",
    armor: [],
  },
  {
    id: "C8",
    name: "Two zombies",
    detail: "Manage two simultaneous melee threats with iron gear.",
    mob: "zombie",
    count: 2,
    weapon: "iron_sword",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C9",
    name: "Mixed melee threats",
    detail: "Fight a zombie and spider with mixed iron gear.",
    mob: "zombie",
    secondMob: "spider",
    weapon: "iron_axe",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C10",
    name: "Mixed ranged threats",
    detail: "Fight a skeleton and zombie while managing arrows.",
    mob: "skeleton",
    secondMob: "zombie",
    weapon: "iron_sword",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C11",
    name: "Mixed cover challenge",
    detail: "Fight a skeleton and spider around seeded arena cover.",
    mob: "skeleton",
    secondMob: "spider",
    weapon: "iron_sword",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C12",
    name: "Fast passive target",
    detail: "Track a chicken with a gold sword.",
    mob: "chicken",
    weapon: "golden_sword",
    armor: [],
  },
  {
    id: "C13",
    name: "Small evasive target",
    detail: "Track a rabbit with a diamond sword.",
    mob: "rabbit",
    weapon: "diamond_sword",
    armor: [],
  },
  {
    id: "C14",
    name: "Husk endurance",
    detail: "Fight a husk with a gold axe and leather armor.",
    mob: "husk",
    weapon: "golden_axe",
    armor: [
      "leather_helmet",
      "leather_chestplate",
      "leather_leggings",
      "leather_boots",
    ],
  },
  {
    id: "C15",
    name: "Drowned melee",
    detail: "Fight a drowned on land with a diamond axe.",
    mob: "drowned",
    weapon: "diamond_axe",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C16",
    name: "Stray arrows",
    detail: "Fight a stray with a netherite axe and shield.",
    mob: "stray",
    weapon: "netherite_axe",
    shield: true,
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C17",
    name: "Cave spider",
    detail: "Fight a small poisonous spider with an iron sword.",
    mob: "cave_spider",
    weapon: "iron_sword",
    difficulty: "normal",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C18",
    name: "Creeper encounter",
    detail: "Survive and defeat a creeper with a diamond sword.",
    mob: "creeper",
    weapon: "diamond_sword",
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C19",
    name: "Witch potions",
    detail: "Close the distance to a witch with a diamond axe.",
    mob: "witch",
    weapon: "diamond_axe",
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C20",
    name: "Pillager crossbow",
    detail: "Fight a pillager with a netherite sword and shield.",
    mob: "pillager",
    weapon: "netherite_sword",
    shield: true,
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C21",
    name: "Vindicator axe",
    detail: "Fight a vindicator with a netherite axe.",
    mob: "vindicator",
    weapon: "netherite_axe",
    shield: true,
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C22",
    name: "Ravager",
    detail: "Fight a large, fast melee opponent with netherite gear.",
    mob: "ravager",
    weapon: "netherite_sword",
    shield: true,
    armor: [
      "netherite_helmet",
      "netherite_chestplate",
      "netherite_leggings",
      "netherite_boots",
    ],
  },
  {
    id: "C23",
    name: "Slime hops",
    detail: "Fight a hopping slime with a stone axe.",
    mob: "slime",
    weapon: "stone_axe",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C24",
    name: "Magma cube",
    detail: "Defeat a jumping magma cube with a diamond axe.",
    mob: "magma_cube",
    weapon: "diamond_axe",
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C25",
    name: "Blaze fire",
    detail: "Fight a blaze with a netherite sword and shield.",
    mob: "blaze",
    weapon: "netherite_sword",
    shield: true,
    armor: [
      "netherite_helmet",
      "netherite_chestplate",
      "netherite_leggings",
      "netherite_boots",
    ],
  },
  {
    id: "C26",
    name: "Bow aim",
    detail: "Use a bow against a skeleton while managing draw time.",
    mob: "skeleton",
    weapon: "bow",
    ammo: "arrow",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C27",
    name: "Crossbow timing",
    detail: "Use a crossbow against a pillager.",
    mob: "pillager",
    weapon: "crossbow",
    ammo: "arrow",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C28",
    name: "Trident combat",
    detail: "Defeat a drowned using a trident at melee or throwing range.",
    mob: "drowned",
    weapon: "trident",
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C29",
    name: "Explosive mixed threat",
    detail: "Manage a creeper and zombie together with a diamond sword.",
    mob: "creeper",
    secondMob: "zombie",
    weapon: "diamond_sword",
    shield: true,
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C30",
    name: "Neutral opponent",
    detail: "Fight a wolf that becomes aggressive after being attacked.",
    mob: "wolf",
    weapon: "wooden_axe",
    armor: [
      "leather_helmet",
      "leather_chestplate",
      "leather_leggings",
      "leather_boots",
    ],
  },
  {
    id: "C31",
    name: "Wither skeleton",
    detail: "Fight a wither skeleton while managing its status effect.",
    mob: "wither_skeleton",
    weapon: "diamond_sword",
    shield: true,
    armor: [
      "diamond_helmet",
      "diamond_chestplate",
      "diamond_leggings",
      "diamond_boots",
    ],
  },
  {
    id: "C32",
    name: "Zombified piglin",
    detail: "Provoke and defeat a neutral zombified piglin.",
    mob: "zombified_piglin",
    weapon: "iron_axe",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C33",
    name: "Zoglin charge",
    detail: "Fight a fast, charging zoglin with a shield.",
    mob: "zoglin",
    weapon: "netherite_axe",
    shield: true,
    armor: [
      "netherite_helmet",
      "netherite_chestplate",
      "netherite_leggings",
      "netherite_boots",
    ],
  },
  {
    id: "C34",
    name: "Polar bear",
    detail: "Fight a large neutral polar bear with a stone sword.",
    mob: "polar_bear",
    weapon: "stone_sword",
    armor: ["iron_helmet", "iron_chestplate", "iron_leggings", "iron_boots"],
  },
  {
    id: "C35",
    name: "Llama spit",
    detail: "Fight a llama that retaliates at range after being attacked.",
    mob: "llama",
    weapon: "bow",
    ammo: "arrow",
    armor: [
      "leather_helmet",
      "leather_chestplate",
      "leather_leggings",
      "leather_boots",
    ],
  },
] as const;

// Keep projectile, spell, thrown-weapon and skeleton encounters out of the
// temporary melee curriculum. The complete catalog remains available for later.
const rangedCombatMobs = new Set([
  "skeleton", "stray", "wither_skeleton", "pillager", "witch", "blaze",
  "llama", "drowned",
]);
const rangedCombatWeapons = new Set(["bow", "crossbow", "trident"]);
export const combatMeleeSessions = combatSessions.filter((session) =>
  !rangedCombatMobs.has(session.mob) &&
  !("secondMob" in session && rangedCombatMobs.has(session.secondMob)) &&
  !("weapon" in session && session.weapon && rangedCombatWeapons.has(session.weapon)),
);
export const combatMeleeContinuationSessions = combatMeleeSessions.filter((session) =>
  Number(session.id.slice(1)) > 4,
);

export const combatMobTypes = [
  ...new Set(
    combatSessions.flatMap((session) => [
      session.mob,
      ...("secondMob" in session ? [session.secondMob] : []),
    ]),
  ),
];
export const combatMobTemperament: Record<
  string,
  "passive" | "neutral" | "hostile"
> = {
  cow: "passive",
  pig: "passive",
  sheep: "passive",
  chicken: "passive",
  rabbit: "passive",
  wolf: "neutral",
  zombified_piglin: "neutral",
  polar_bear: "neutral",
  llama: "neutral",
  spider: "hostile",
  cave_spider: "hostile",
  slime: "hostile",
  magma_cube: "hostile",
  zombie: "hostile",
  skeleton: "hostile",
  husk: "hostile",
  drowned: "hostile",
  stray: "hostile",
  creeper: "hostile",
  witch: "hostile",
  pillager: "hostile",
  vindicator: "hostile",
  ravager: "hostile",
  blaze: "hostile",
  wither_skeleton: "hostile",
  zoglin: "hostile",
};

export type CombatSession = (typeof combatSessions)[number]["id"];
export const combatSession = (id: CombatSession) =>
  combatSessions.find((entry) => entry.id === id)!;

export function combatCatalogAfter(session?: CombatSession) {
  const index = combatSessions.findIndex((entry) => entry.id === session);
  return combatSessions.slice(index + 1);
}

// Preserve the number of generations scheduled on either side of an agent
// count change. A partial generation cannot be silently rounded away.
export function resizeCombatStages(stages: CombatFullRunStage[], agents: number) {
  return stages.map(entry => {
    const before = combatTrialPlan(1, entry.agents, entry.population);
    const population = before.population;
    if (!Number.isInteger(agents) || agents < 1 || agents > population ||
        entry.duel && (agents < 2 || agents % 2 || population % agents))
      throw Error("Batch size must fit the population and divide it into even duel batches");
    const next = combatTrialPlan(1, agents, population);
    const scale = (count: number) => count / before.episodesPerEvolution * next.episodesPerEvolution;
    const episodes = scale(entry.episodes);
    const startEpisode = entry.startEpisode === undefined ? undefined : scale(entry.startEpisode);
    if (!Number.isSafeInteger(episodes) || startEpisode !== undefined && !Number.isSafeInteger(startEpisode))
      throw Error("Resizing requires whole-generation stage budgets");
    return { ...entry, agents, population, episodes, startEpisode };
  });
}

/** A review updates the score and champion. Navigation alone changes stages. */
export function extendReviewedStage(stage: CombatFullRunStage, episode: number) {
  const start = stage.startEpisode ?? 0;
  const { episodesPerEvolution: length } = combatTrialPlan(1, stage.agents, stage.population);
  const interval = !stage.duel && stage.session === "C5" ? 5 : 1;
  const target = (Math.floor(episode / length) + interval) * length;
  combatFullRunTargetEpisodes(target - start, episode, start, Number.MAX_SAFE_INTEGER);
  stage.episodes = target - start;
  if (stage.duelProgress) stage.duelProgress.stopped = false;
}

/** Stage duration is anchored to its first episode, even after retries. */
export function combatFullRunTargetEpisodes(
  stageEpisodes: number,
  checkpointEpisode: number,
  stageStartEpisode: number,
  maximum = 100_000,
) {
  const target = stageStartEpisode + stageEpisodes;
  if (!Number.isSafeInteger(stageStartEpisode) || stageStartEpisode < 0 || !Number.isSafeInteger(target) || target <= checkpointEpisode || target > maximum)
    throw new Error("Combat Full Run episode limit reached or checkpoint already reached the stage target");
  return target;
}

export function combatSetup(id: CombatSession): AgentSetup {
  const session = combatSession(id);
  const items: AgentSetup["items"] = [];
  if (session.weapon)
    items.push({ slot: 0, item: `minecraft:${session.weapon}`, count: 1 });
  if ("ammo" in session)
    items.push({ slot: 1, item: `minecraft:${session.ammo}`, count: 64 });
  session.armor.forEach((item, index) =>
    items.push({ slot: 39 - index, item: `minecraft:${item}`, count: 1 }),
  );
  if ("shield" in session && session.shield)
    items.push({ slot: 40, item: "minecraft:shield", count: 1 });
  return {
    items,
    clearInventory: true,
    resetVitals: true,
    health: 20,
    food: 20,
    experienceLevel: 0,
    heldSlot: 0,
    gamemode: "survival",
    applyEachEpisode: true,
  };
}

export function combatArena(id: CombatSession, seed: number): ArenaSpec {
  const session = combatSession(id);
  // Use the same deterministic scenario for every genome in a trial batch.
  const variant = Math.abs(seed) % 8;
  const offsetX = [-3, -2, -1, 0, 1, 2, 3, 0][variant];
  const offsetZ = [0, 1, -1, 2, -2, 1, -1, 0][variant];
  const mobs: ArenaSpec["blueprint"]["entities"] = [
    {
      position: { x: 9 + offsetX, y: 0, z: 5 + offsetZ },
      type: session.mob,
      count: "count" in session ? session.count : 1,
    },
  ];
  if ("secondMob" in session)
    mobs.push({
      position: { x: 5 - Math.sign(offsetX), y: 0, z: 7 - Math.sign(offsetZ) },
      type: session.secondMob,
      count: 1,
    });
  const regions: ArenaSpec["blueprint"]["regions"] = [];
  if (id === "C11") {
    const x = 4 + (seed % 3);
    regions.push({
      from: { x, y: 0, z: 9 },
      to: { x, y: 1, z: 10 },
      block: "minecraft:stone",
    });
  }
  return {
    blueprint: {
      width: 18,
      depth: 18,
      height: 5,
      floor: "minecraft:stone",
      walls: "minecraft:barrier",
      roof: "minecraft:barrier",
      spawn: { x: 9 - Math.sign(offsetX), y: 0, z: 14 - Math.sign(offsetZ) },
      regions,
      containers: [],
      entities: mobs,
    },
    origin: { x: 18000, y: -61, z: 18000 },
    layout: "individual",
    columns: 4,
    gap: 8,
    resetEachEpisode: true,
  };
}

export function combatDuelArena(id: CombatSession, seed: number, heldOut = false): ArenaSpec {
  const arena = combatArena(id, seed);
  const variant = Math.abs(seed) % 6;
  arena.layout = "paired";
  arena.blueprint.entities = [];
  arena.blueprint.spawn = { x: 7 + variant % 4, y: 0, z: heldOut ? 15 + variant % 2 : 12 + variant % 3 };
  // Leave the centre open and provide the same cover on both sides.
  arena.blueprint.regions = Number(id.slice(1)) >= 10 && variant % 2 === 0 ? [
    { from: { x: 4, y: 0, z: 7 }, to: { x: 4, y: 1, z: 10 }, block: "minecraft:stone" },
    { from: { x: 13, y: 0, z: 7 }, to: { x: 13, y: 1, z: 10 }, block: "minecraft:stone" },
  ] : [];
  return arena;
}

export function mirroredDuelArena(id: CombatSession, seed: number) {
  const arena = combatDuelArena(id, seed);
  const {spawn} = arena.blueprint;
  spawn.x = arena.blueprint.width - 1 - spawn.x;
  return arena;
}

// Cumulative, once-per-trial milestones. Sequential hits require distinct
// server damage updates. Oscillating across a boundary never adds credit.
export function combatSkillBonus(t: {
  alignedSteps: number; trackedStreak: number; closingDistance: number;
  closeSteps: number; hits: number; lateralSteps: number;
}) {
  return (t.trackedStreak >= 5 && t.closingDistance >= 0.8 ? 0.25 : 0)
    + (t.alignedSteps >= 3 && t.closeSteps >= 3 ? 0.4 : 0)
    + (t.hits >= 1 ? 0.6 : 0)
    + (t.hits >= 2 ? 1.2 : 0)
    + (t.hits >= 2 && t.lateralSteps >= 4 ? 0.5 : 0)
    + (t.hits >= 3 ? 1.5 : 0);
}

export function insertCombatDuels(stages: CombatFullRunStage[], fromIndex: number, generations: number) {
  return stages.flatMap((stage, index) => {
    const next = stages[index + 1];
    if (index < fromIndex || !next || stage.duel || next.duel || stage.continuous || next.continuous)
      return [stage];
    const trial = combatTrialPlan(1, stage.agents, stage.population);
    if (stage.agents < 2 || stage.agents % 2 || trial.population % stage.agents)
      throw new Error("Duels need an even agent batch size that divides the full population");
    return [stage, {
      session: stage.session, duel: true, agents: stage.agents, population: stage.population,
      episodes: generations * trial.episodesPerEvolution,
      ticksPerEpisode: stage.ticksPerEpisode, tickMs: stage.tickMs, seed: stage.seed, runIds: [],
    }];
  });
}

/** Legacy seating for a scenario that began before population-wide matchmaking. */
export function combatDuelGenomeSlot(slot: number, agents: number, scenario: number, evolution: number) {
  const side = (slot % 2 + evolution + scenario) % 2;
  const seat = Math.floor(slot / 2);
  const index = side === 0 ? seat : agents - 1 - seat;
  return index === 0 ? 0 : 1 + (index - 1 + evolution * 3 + scenario) % (agents - 1);
}

function shuffleDuelOrder(length: number, seed: number) {
  let state = seed >>> 0;
  const order = Array.from({ length }, (_, index) => index);
  for (let i = order.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const j = Math.floor(state / 4294967296 * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Adjacent entries are opponents. Batch boundaries only divide complete pairs. */
export function combatDuelPopulationOrder(population: number, scenario: number, evolution: number, seed: number) {
  if (!Number.isSafeInteger(population) || population < 2 || population % 2 !== 0)
    throw new Error("Duel matchmaking requires an even population");
  const generationSeed = seed ^ Math.imul(evolution + 1, 0x9e3779b9);
  const genomes = shuffleDuelOrder(population, generationSeed);
  const pairs = population / 2;
  // Rotate one half for distinct opponents in each scenario, then shuffle
  // complete pairs so their batches change between scenarios.
  const order = shuffleDuelOrder(pairs, generationSeed ^ Math.imul(scenario + 1, 0x85ebca6b));
  return order.flatMap((index) => {
    const first = genomes[index];
    const second = genomes[pairs + (index + scenario) % pairs];
    return (evolution + scenario) % 2 === 0 ? [first, second] : [second, first];
  });
}

/** Final curriculum samples the full opponent and equipment catalog, then
 * varies group size, floor, cover and placement for each trial. */
export function combatRehearsal(spec: import("./index.js").RunSpec, episode: number) {
  const practice = spec.combatPractice;
  if (!practice || spec.stage !== "pvp" || spec.combatDuel || spec.component !== "pipeline") return;
  const trial = combatTrialPlan(episode, spec.agents, spec.combatPopulation);
  // Second scored layout every fourth generation, including all its batches.
  if (practiceIndex(trial,false,{period:8,priority:1,start:practice.fromGeneration})===undefined) return;
  const scenarioSeed = spec.seed + trial.evolution*17 + 7;
  const session = practice.session;
  return {session, scenarioSeed, arena:combatArena(session,scenarioSeed), setup:combatSetup(session)};
}

export function combatContinuousScenario(episode: number, agents: number, seed: number, population?: number) {
  const trial = combatTrialPlan(episode, agents, population);
  let state = (seed ^ Math.imul(trial.evolution + 1, 0x9e3779b9) ^
    Math.imul(trial.scenario + 1, 0x85ebca6b)) >>> 0;
  const next = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const selected = combatSessions[Math.floor(next() * combatSessions.length)];
  const scenarioSeed = Math.floor(next() * 2147483647);
  const arena = combatArena(selected.id, scenarioSeed);
  arena.blueprint.floor = ["minecraft:stone", "minecraft:grass_block", "minecraft:sand"][
    Math.floor(next() * 3)];
  const otherMobs = arena.blueprint.entities.slice(1).reduce((sum, entity) => sum + entity.count, 0);
  const available = Math.max(1, Math.min(3, Math.floor(128 / agents) - otherMobs));
  arena.blueprint.entities[0].count = 1 + Math.floor(next() * available);
  if (next() < 0.55) {
    const x = 4 + Math.floor(next() * 10);
    arena.blueprint.regions.push({ from: { x, y: 0, z: 9 },
      to: { x, y: 1, z: 10 }, block: "minecraft:stone" });
  }
  return { session: selected.id, scenarioSeed, arena, setup: combatSetup(selected.id) };
}

export function combatValidationArena(id: CombatSession, seed: number, frozen = false): ArenaSpec {
  const arena = combatArena(id, seed);
  const { blueprint } = arena;
  // Training spawns never use row 16. Rotate the encounter laterally across
  // this row so validation cannot repeat a training spawn layout.
  blueprint.spawn = { x: 4 + Math.abs(seed) % 10, y: 0, z: frozen ? 17 : 16 };
  return arena;
}

// Only the training tie-break changes. Draws still count as zero wins.
export function duelDrawCredit(health:number, opponentHealth:number) {
  if(!(health>0 && opponentHealth>0))return 0;
  return Math.max(-2,Math.min(2,(health-opponentHealth)/5));
}

export function combatReward(
  before: Observation,
  after: Observation,
  action: Action,
  verifiedKills = 0,
  verifiedDamage?: number,
  duel = false,
  damageReward = COMBAT_DAMAGE_REWARD,
  focusId?: number,
) {
  const prior = before.combat?.targets ?? [];
  const next = after.combat?.targets ?? [];
  const kills = Math.max(0, verifiedKills);
  const healthLoss = Math.max(0, before.health - after.health);
  const target = focusId !== undefined ? prior.find(t => t.id === focusId)
    : before.combat?.cues ? prior.find(t => t.sight?.visible) : prior[0];
  const oldDistance = target
    ? Math.hypot(
        target.position.x - before.position.x,
        target.position.z - before.position.z,
      )
    : 0;
  const newDistance = target
    ? Math.hypot(
        target.position.x - after.position.x,
        target.position.z - after.position.z,
      )
    : 0;
  const approach =
    target && oldDistance > 3.2
      ? Math.max(-0.03, Math.min(0.03, (oldDistance - newDistance) * 0.05))
      : 0;
  const damage = prior.reduce((total, previous) => {
    const current = next.find((entry) => entry.id === previous.id);
    return (
      total +
      (current && previous.health !== undefined && current.health !== undefined
        ? Math.max(0, previous.health - current.health)
        : 0)
    );
  }, 0);
  const confirmedHits = Math.max(
    0,
    (after.combat?.confirmedHits ?? 0) - (before.combat?.confirmedHits ?? 0),
  );
  return (
    kills * 20 +
    (verifiedDamage === undefined
      ? damage > 0 ? damage * damageReward : confirmedHits * 2
      : verifiedDamage * damageReward) -
    healthLoss * (duel ? 0.6 : 1.5) +
    approach -
    (action.attack && !target ? 0.03 : 0) -
    0.002
  );
}
