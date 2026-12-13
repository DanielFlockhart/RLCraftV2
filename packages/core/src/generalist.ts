import {
  networkIds,
  phase3Networks,
  type NetworkId,
  type SkillSession,
} from "./phase3.ts";
import { motorSessions } from "./motor-sessions.ts";
import { travelCode, travelNames } from "./travel-lessons.js";
export const family = (id: NetworkId) =>
  networkIds.filter((n) => n.slice(0, 2) === id.slice(0, 2));
export const anchor = (id: NetworkId) => family(id)[0];
export const miningNames = [
  "Stationary target",
  "Random heading",
  "Elevation and pitch",
  "Turn and reacquire",
  "Variable distance",
  "Aim while moving",
  "Distractor blocks",
  "Similar materials",
  "Partial obstruction",
  "Around corners",
  "Ceiling and floor",
  "Approach from distance",
  "Local resource search",
  "Lost sight",
  "Choose a reachable target",
  "Targeting examination",
  "Hand gather logs",
  "Wooden pickaxe",
  "Coal",
  "Choose a tool for iron",
  "Wood and axes",
  "Loose terrain",
  "Clay and snow",
  "Stone variants",
  "Copper, iron and lapis",
  "Gold, redstone and emerald",
  "Diamond and deep ores",
  "Obsidian and ancient debris",
  "Nether and End",
  "Leaves, wool, webs and hay",
  "Tool loss and replacement",
  "Mining examination",
  "Two logs",
  "Cobblestone",
  "Coal drops",
  "Raw iron",
  "Horizontal veins",
  "Vertical veins",
  "Irregular veins",
  "Fell a tree",
  "Cliff deposits",
  "Buried resources",
  "Confined tunnel",
  "Underwater deposits",
  "Falling material",
  "Lava and ledges",
  "Scattered drops",
  "Extraction examination",
] as const;
export const miningCode = (step: number) =>
  "TME"[Math.floor(step / 16)] + String((step % 16) + 1).padStart(2, "0");
export function lessons(id: NetworkId): string[] {
  switch (id.slice(0, 2)) {
    case "3A":
      return motorSessions.map((s) => s.id + " " + s.name);
    case "3B":
      return travelNames.map((name, i) => travelCode(i) + " " + name);
    case "3C":
      return miningNames.map((s, i) => miningCode(i) + " " + s);
    default:
      return family(id).flatMap((n) =>
        phase3Networks[n].slice(1).map((s) => phase3Networks[n][0] + " / " + s),
      );
  }
}
export function validLesson(
  s: Pick<
    SkillSession,
    "generalist" | "network" | "step" | "mixed" | "travelVersion"
  >,
) {
  if (!Number.isInteger(s.step) || s.step < 0) return false;
  if (s.travelVersion && !s.network.startsWith("3B")) return false;
  if (s.travelVersion === 1 && s.generalist)
    return s.network === "3B.1" && s.step <= 10 && (!s.mixed || s.step === 10);
  return s.generalist
    ? !s.network.startsWith("3D") &&
        anchor(s.network) === s.network &&
        s.step < lessons(s.network).length &&
        (!s.mixed || s.step === lessons(s.network).length - 1)
    : !s.mixed && s.step < 4;
}
export function examination(id: NetworkId, step: number) {
  return (
    (id === "3B.1" && step % 8 === 7) ||
    step === lessons(id).length - 1 ||
    (id === "3C.1" && step % 16 === 15)
  );
}
export type MiningTask = {
  lesson: number;
  variant: number;
  search: boolean;
  environment: string;
  clearance: { x: number; y: number; z: number }[];
  replace: boolean;
  tool: string;
};
export const woods = [
  "oak_log",
  "spruce_log",
  "birch_log",
  "jungle_log",
  "acacia_log",
  "dark_oak_log",
  "crimson_stem",
  "warped_stem",
];
export const soil = [
  "dirt",
  "grass_block",
  "sand",
  "red_sand",
  "gravel",
  "soul_sand",
  "soul_soil",
];
export const rocks = [
  "stone",
  "cobblestone",
  "granite",
  "diorite",
  "andesite",
  "deepslate",
  "tuff",
  "calcite",
  "sandstone",
  "blackstone",
  "basalt",
];
export const ores = [
  "coal",
  "copper",
  "iron",
  "lapis",
  "gold",
  "redstone",
  "emerald",
  "diamond",
].map((n) => n + "_ore");
export const deep = ores.map((n) => "deepslate_" + n);
export const exotic = [
  "netherrack",
  "nether_quartz_ore",
  "nether_gold_ore",
  "blackstone",
  "basalt",
  "end_stone",
  "purpur_block",
  "glowstone",
];
export const hard = ["obsidian", "crying_obsidian", "ancient_debris"];
export const soft = [
  "oak_leaves",
  "birch_leaves",
  "white_wool",
  "red_wool",
  "cobweb",
  "hay_block",
];
export const materials = [
  ...new Set([
    ...woods,
    ...soil,
    "clay",
    "snow_block",
    ...rocks,
    ...ores,
    ...deep,
    ...exotic,
    ...hard,
    ...soft,
  ]),
];
export const picks = [
  "wooden_pickaxe",
  "stone_pickaxe",
  "iron_pickaxe",
  "diamond_pickaxe",
];
export function harvesting(block: string) {
  const n = block.replace(/^deepslate_/, "");
  const tier = hard.includes(n)
    ? 4
    : ores.slice(4).includes(n)
      ? 3
      : ores.slice(1, 4).includes(n)
        ? 2
        : rocks.includes(n) ||
            ores.includes(n) ||
            (exotic.includes(n) && n !== "glowstone")
          ? 1
          : 0;
  const tool = tier
    ? picks[tier - 1]
    : woods.includes(n)
      ? "iron_axe"
      : n === "hay_block"
        ? "iron_hoe"
        : soft.includes(n)
          ? "shears"
          : n === "glowstone"
            ? "hand"
            : "iron_shovel";
  const drop: Record<string, string> = {
    stone: "cobblestone",
    deepslate: "cobbled_deepslate",
    grass_block: "dirt",
    coal_ore: "coal",
    copper_ore: "raw_copper",
    iron_ore: "raw_iron",
    gold_ore: "raw_gold",
    lapis_ore: "lapis_lazuli",
    diamond_ore: "diamond",
    emerald_ore: "emerald",
    redstone_ore: "redstone",
    nether_quartz_ore: "quartz",
    nether_gold_ore: "gold_nugget",
    snow_block: "snowball",
    clay: "clay_ball",
    glowstone: "glowstone_dust",
  };
  return { tier, tool, output: drop[n] ?? n };
}
