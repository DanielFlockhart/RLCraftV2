import { DEFAULT_AGENT_SETUP, type AgentSetup } from "@mlcraft/core";

export const families = [
  "forest",
  "desert",
  "mountain",
  "ocean",
  "village",
  "cave",
  "lighting",
  "steps",
  "cliff",
  "tunnel",
  "hazards",
  "ores",
  "passive",
  "hostile",
  "crowd",
  "drops",
  "inventory",
  "crafting",
  "vitals",
  "containers",
  "gather",
  "moving",
  "falling",
  "nether",
  "end",
] as const;

export type Scene = {
  family: (typeof families)[number];
  commands: string[];
  setup: AgentSetup;
  yaw: number;
  pitch: number;
  direction: number;
  moving: boolean;
};

// Fixed command vocabulary for private, disposable observation worlds only.
export function sceneFor(seed: number, index: number): Scene {
  let state = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  const random = () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 0x100000000;
  const n = (max: number) => Math.floor(random() * max);
  const pick = <T>(values: readonly T[]) => values[n(values.length)];
  const family = families[(index + (seed % families.length)) % families.length];
  const x = n(3) - 1;
  const z = -2 - n(5);
  const items = pick([
    ["oak_log", "apple", "stick"],
    ["iron_ingot", "bread", "coal"],
    ["ender_pearl", "blaze_rod", "obsidian"],
  ]);
  const setup: AgentSetup = {
    ...DEFAULT_AGENT_SETUP,
    spawn: { x: 0.5, y: 96, z: 0.5 },
    gamemode: "survival",
    health: family === "vitals" ? 4 + n(16) : 20,
    food: family === "vitals" ? 4 + n(15) : 20,
    items: items.map((name, i) => ({
      slot: i,
      item: "minecraft:" + name,
      count: 1 + n(12),
    })),
  };
  const floor =
    (
      {
        desert: "sandstone",
        mountain: "stone",
        ocean: "prismarine",
        nether: "netherrack",
        end: "end_stone",
        cave: "deepslate",
      } as Record<string, string>
    )[family] ?? "grass_block";
  const commands = [
    "gamerule doMobSpawning false",
    "gamerule doDaylightCycle false",
    "gamerule doWeatherCycle false",
    "gamerule doFireTick false",
    "gamerule mobGriefing false",
    "gamerule doEntityDrops false",
    "kill @e[type=!player,distance=0..]",
    "fill -12 92 -12 12 107 12 air",
    "fill -12 94 -12 12 95 12 " + floor,
    "time set " +
      (family === "lighting" ? pick([13000, 18000, 23000]) : n(12000)),
    "weather " + pick(["clear", "clear", "clear", "rain", "thunder"]),
  ];
  const block = (dx: number, dy: number, dz: number, b: string) =>
    commands.push(`setblock ${dx} ${96 + dy} ${dz} ${b}`);
  const fill = (pos: string, b: string) =>
    commands.push("fill " + pos + " " + b);
  const mob = (name: string, dx: number, dz: number, options = "") =>
    commands.push(
      `summon minecraft:${name} ${dx + 0.5} 96 ${dz + 0.5} {PersistenceRequired:1b,Silent:1b${options}}`,
    );
  const tree = (dx: number, dz: number) => {
    fill(
      `${dx - 2} 99 ${dz - 2} ${dx + 2} 101 ${dz + 2}`,
      "oak_leaves[persistent=true]",
    );
    fill(`${dx} 96 ${dz} ${dx} 100 ${dz}`, "oak_log");
  };
  switch (family) {
    case "forest":
    case "lighting":
      tree(x, z);
      tree(-4, -7);
      tree(5, -5);
      break;
    case "gather":
      tree(0, -2);
      tree(-4, -7);
      tree(5, -5);
      setup.items = [{ slot: 0, item: "minecraft:iron_axe", count: 1 }];
      break;
    case "desert":
      fill("-9 95 -10 9 95 -1", "sand");
      block(x, 0, z, "cactus");
      block(x, 1, z, "cactus");
      break;
    case "mountain":
    case "steps":
      for (let i = 0; i < 5; i++)
        fill(
          `-3 96 ${-i - 2} 3 ${96 + i} ${-i - 2}`,
          family === "steps" ? "cobblestone" : "snow_block",
        );
      break;
    case "ocean":
      fill("-11 95 -10 11 95 -2", "water");
      block(x, -1, z, "sea_lantern");
      break;
    case "village":
    case "containers":
      fill("-4 96 -7 4 100 -3", "stone_bricks hollow");
      fill("-1 96 -3 1 98 -3", "air");
      block(x, 0, -2, "chest[facing=south]");
      mob("villager", 2, -2);
      break;
    case "tunnel":
    case "cave":
      fill("-5 96 -10 5 101 3", "stone");
      fill("-1 96 -9 1 98 2", "air");
      block(1, 0, -4, "torch");
      block(0, 0, -9, "diamond_ore");
      break;
    case "cliff":
      fill("-10 94 -12 10 95 -2", "air");
      break;
    case "hazards":
      block(
        pick([-1, 0, 1]),
        -1,
        -1,
        pick(["lava", "magma_block", "campfire"]),
      );
      break;
    case "ores":
      for (let i = -3; i <= 3; i++)
        block(
          i,
          0,
          z,
          pick([
            "coal_ore",
            "iron_ore",
            "gold_ore",
            "diamond_ore",
            "deepslate_redstone_ore",
          ]),
        );
      break;
    case "passive":
    case "moving":
    case "crowd":
      for (let i = 0; i < (family === "crowd" ? 10 : 3); i++)
        mob(
          pick(["cow", "sheep", "pig", "chicken"]),
          x + (i % 4) - 1,
          z - Math.floor(i / 4),
        );
      if (family === "crowd") {
        mob("zombie", -2, z, ",NoAI:1b");
        mob("boat", 3, z);
        mob("iron_golem", 1, -2, ",NoAI:1b");
      }
      break;
    case "hostile":
      mob(pick(["zombie", "skeleton", "creeper", "spider"]), x, z, ",NoAI:1b");
      commands.push("time set midnight");
      break;
    case "drops":
      for (let i = 0; i < 3; i++)
        commands.push(
          `summon item 0.5 96 -${i + 1}.5 {Item:{id:"minecraft:${items[i]}",Count:2b},PickupDelay:${10 + i * 12}s}`,
        );
      break;
    case "falling":
      for (let i = -2; i <= 2; i++)
        commands.push(
          `summon item ${i} 102 ${z} {Item:{id:"minecraft:${pick(items)}",Count:2b},PickupDelay:100s}`,
        );
      break;
    case "inventory":
    case "crafting":
      setup.items = [
        { slot: 0, item: "minecraft:oak_planks", count: 2 + n(5) },
        { slot: 2, item: "minecraft:stick", count: 1 + n(4) },
        { slot: 9, item: "minecraft:cobblestone", count: 1 + n(6) },
      ];
      block(0, 0, -2, "crafting_table");
      block(1, 0, -2, "furnace");
      break;
    case "vitals":
      block(x, 0, z, "hay_block");
      break;
    case "nether":
      fill("-4 96 -6 4 99 -6", "nether_bricks");
      block(0, -1, -1, "lava");
      mob("piglin", x, z, ",NoAI:1b");
      break;
    case "end":
      fill("2 96 -6 3 107 -5", "obsidian");
      block(0, 0, -3, "end_portal_frame");
      mob("enderman", -1, -4, ",NoAI:1b");
      break;
  }
  return {
    family,
    commands,
    setup,
    yaw: (random() - 0.5) * 0.48,
    pitch: -0.14 - random() * 0.37,
    direction: random() < 0.5 ? -1 : 1,
    moving: !["hazards", "cliff", "nether", "falling"].includes(family),
  };
}
