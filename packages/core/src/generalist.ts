// Compatibility exports for existing curriculum and fixture callers.
export {
  family,
  anchor,
  miningNames,
  miningCode,
  lessons,
  validLesson,
  examination,
} from "./skill-course.ts";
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
