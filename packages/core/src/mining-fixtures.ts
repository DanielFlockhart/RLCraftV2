import type { ArenaPoint, ArenaSpec, AgentSetup } from "./index.js";
import type { SkillFixture, SkillSession } from "./phase3.js";
import { miningExercise } from "./skill-sampling.ts";
import {
  deep,
  exotic,
  hard,
  harvesting,
  materials,
  ores,
  picks,
  rocks,
  soft,
  soil,
  woods,
} from "./generalist.js";

export function miningFixture(
  session: SkillSession,
  lesson: number,
  key: number,
  seq: number,
  frozen: boolean,
  sample: number,
  heightBit?: number,
): SkillFixture {
  let state = key;
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
  const choose = (xs: string[]) => xs[Math.floor(random() * xs.length)];
  const v = miningExercise(lesson, 0, sample);
  const aim = v < 16,
    extract = v >= 32;
  const group: Record<number, string[]> = {
    0: ["stone"],
    1: ["coal_ore"],
    2: ores,
    3: ["coal_ore"],
    7: deep,
    16: ["oak_log"],
    17: ["stone"],
    18: ["coal_ore"],
    19: ["iron_ore"],
    20: woods,
    21: soil,
    22: ["clay", "snow_block"],
    23: rocks,
    24: ores.slice(1, 4),
    25: ores.slice(4, 7),
    26: ["diamond_ore", ...deep],
    27: hard,
    28: exotic,
    29: soft,
    30: ["iron_ore"],
    32: ["oak_log"],
    33: ["stone"],
    34: ["coal_ore"],
    35: ["iron_ore"],
    39: woods,
    43: ["coal_ore", "iron_ore"],
    44: ["coal_ore"],
    46: ["diamond_ore", "emerald_ore"],
  };
  const pool = group[v] ?? (aim ? materials : [...ores, ...deep]);
  // Cycle the whole material group even with a short curriculum budget.
  const item = pool[(sample + v) % pool.length];
  const { tool: preferred, output } = harvesting(item);
  const tool = v === 16 ? "hand" : preferred;
  const point = (x: number, y: number, z: number) => ({ x, y, z });
  const regions: ArenaSpec["blueprint"]["regions"] = [];
  const put = (name: string, from: ArenaPoint, to = from) =>
    regions.push({ block: "minecraft:" + name, from, to });
  const spawn = point(7, 0, 12);
  const side = random() > 0.5 ? 1 : -1;
  const x =
    v === 0 || v === 1 || v === 16 || v === 17
      ? 7
      : 7 + side * (1 + Math.floor(random() * 2));
  const z =
    v === 4
      ? 4 + Math.floor(random() * 7)
      : [9, 11, 12, 13, 14, 40, 42, 43, 45].includes(v)
        ? 4
        : 9;
  const y =
    v === 0 || v === 1
      ? 1
      : v === 2
        ? 2 + (key % 2)
        : v === 10
          ? (heightBit ?? key % 2) * 4
          : 0;
  let targets = [point(x, y, z)];
  let environment = "quarry";
  const clearance: ArenaPoint[] = [];
  if ([6, 7, 8, 12, 13, 14].includes(v)) {
    for (let n = -2; n <= 2; n++)
      if (n)
        put(
          v === 7 ? "deepslate" : item === "stone" ? "granite" : "stone",
          point(x + n, 0, z),
        );
  }
  if (v === 8) put("stone_slab", point(x, 0, z + 1));
  if (v === 9 || v === 13) put("stone", point(5, 0, 8), point(9, 2, 8));
  if (v === 14) {
    // A matching decoy behind a sealed glass shell is not a valid target.
    const decoy = 7 - side * 3;
    put("glass", point(decoy - 1, 0, 5), point(decoy + 1, 2, 7));
    put(item, point(decoy, 1, 6));
  }
  if (v === 30 || extract) targets.push(point(x, 1, z));
  if (v === 36 || v === 46)
    targets = [-1, 0, 1].map((n) => point(x + n * (v === 46 ? 3 : 1), 0, z));
  if (v === 37 || v === 39) targets = [0, 1, 2, 3].map((n) => point(x, n, z));
  if (v === 38) targets.push(point(x + side, 1, z), point(x, 0, z - 1));
  if (v === 20 || v === 39 || v === 32) {
    environment = "forest";
    for (const col of [2, 12]) {
      put("birch_log", point(col, 0, 6), point(col, 3, 6));
      put("oak_leaves", point(col - 1, 4, 5), point(col + 1, 4, 7));
    }
  }
  if (v === 40) {
    environment = "cliff";
    put("stone", point(1, 0, z - 1), point(13, 5, z - 1));
    targets = [point(x, 2, z), point(x, 3, z)];
  }
  if (v === 41) {
    environment = "buried seam";
    clearance.push(point(x, 0, z + 1), point(x, 1, z + 1));
    put("dirt", clearance[0], clearance[1]);
    put("stone", point(x - 1, 0, z), point(x - 1, 1, z + 1));
    put("stone", point(x + 1, 0, z), point(x + 1, 1, z + 1));
    put("stone", point(x - 1, 2, z), point(x + 1, 2, z + 1));
    put("stone", point(x - 1, 0, z - 1), point(x + 1, 2, z - 1));
  }
  if (v === 42) {
    environment = "tunnel";
    for (const n of [-1, 1])
      put("stone", point(x + n, 0, 3), point(x + n, 2, 9));
    put("stone", point(x - 1, 2, 3), point(x + 1, 2, 9));
  }
  if (v === 43) {
    environment = "riverbed";
    put("water", point(0, 0, 0), point(14, 1, 6));
    put("stone", point(0, 0, 7), point(14, 1, 14));
    spawn.y = 2;
  }
  if (v === 44) {
    environment = "falling gravel";
    put("gravel", point(x, 2, z), point(x, 3, z));
  }
  if (v === 45) {
    environment = "ravine";
    put("stone", point(0, 0, 0), point(14, 1, 14));
    put("air", point(0, 0, 7), point(14, 1, 8));
    put("lava", point(0, 0, 7), point(14, 0, 8));
    put("stone", point(x - 1, 0, 7), point(x + 1, 1, 8));
    spawn.y = 2;
    targets = targets.map((t) => ({ ...t, y: t.y + 2 }));
  }
  if (v === 28 || v === 27)
    environment = ["end_stone", "purpur_block"].includes(item)
      ? "end"
      : "nether";
  for (const t of targets) put(item, t);
  const arena: ArenaSpec = {
    origin: point(27000, -61, 27000),
    layout: "individual",
    columns: 8,
    gap: 6,
    resetEachEpisode: true,
    blueprint: {
      width: 15,
      depth: 15,
      height: 8,
      floor:
        "minecraft:" +
        (environment === "nether"
          ? "netherrack"
          : environment === "end"
            ? "end_stone"
            : "stone"),
      walls: "minecraft:barrier",
      roof: "minecraft:barrier",
      spawn,
      regions,
      containers: [],
      entities: [],
    },
  };
  const tools =
    aim || tool === "hand"
      ? []
      : v < 19
        ? [tool]
        : v === 30
          ? [tool, "iron_pickaxe", "wooden_pickaxe"]
          : [
              ...new Set([
                tool,
                choose(picks.slice(0, 2)),
                "iron_axe",
                "iron_shovel",
                ...(v === 29 ? ["shears"] : []),
              ]),
            ];
  const slots = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const setup: AgentSetup = {
    clearInventory: true,
    resetVitals: true,
    health: 20,
    food: 20,
    experienceLevel: 0,
    heldSlot: 0,
    gamemode: "survival",
    applyEachEpisode: true,
    items: tools.map((t, j) => ({
      item: "minecraft:" + t,
      count: 1,
      ...(v === 30 && j === 0 ? { remainingUses: 1 } : {}),
      slot:
        v < 19 || (v === 30 && j === 0)
          ? slots.shift()!
          : slots.splice(Math.floor(random() * slots.length), 1)[0],
    })),
  };
  const lane =
    session.panel === "screen"
      ? 0
      : session.panel === "confirmA"
        ? 1
        : session.panel === "confirmB"
          ? 2
          : 3;
  const angle = frozen
    ? (((seq * 5) % 8) * 4 + lane + random()) / 32
    : random();
  const yaw =
    v === 3
      ? Math.PI
      : v === 0 || v === 16 || v === 17
        ? 0
        : (angle - 0.5) * (v >= 16 && v < 20 ? 0.6 : 2 * Math.PI);
  return {
    arena,
    setup,
    session,
    targets,
    yaw,
    item,
    output,
    quantity: aim ? 1 : targets.length,
    operations: aim ? [] : ["equip", "dig"],
    mining: {
      lesson,
      variant: v,
      search:
        (v >= 12 && v <= 15) || v === 9 || v === 41 || v === 42 || v === 46,
      environment,
      clearance,
      tool,
      replace: v === 30,
    },
  };
}
