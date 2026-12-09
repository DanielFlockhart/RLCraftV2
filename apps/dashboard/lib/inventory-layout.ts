import type { InventoryStack } from "@mlcraft/core";

const food = new Set(
  "bread apple baked_potato cooked_beef cooked_porkchop cooked_chicken cooked_mutton cooked_cod cooked_salmon carrot potato sweet_berries glow_berries melon_slice beetroot mushroom_stew rabbit_stew beetroot_soup dried_kelp porkchop beef chicken mutton rabbit cooked_rabbit cod salmon tropical_fish pufferfish rotten_flesh spider_eye poisonous_potato cookie pumpkin_pie golden_carrot golden_apple enchanted_golden_apple suspicious_stew".split(
    " ",
  ),
);
const unsafeFood = new Set([
  "pufferfish",
  "rotten_flesh",
  "spider_eye",
  "poisonous_potato",
]);
const resources = new Set(
  "coal charcoal raw_iron raw_gold raw_copper iron_ingot gold_ingot copper_ingot diamond emerald netherite_ingot ancient_debris redstone lapis_lazuli quartz flint stick string feather leather bone blaze_rod blaze_powder ghast_tear shulker_shell paper book nether_wart".split(
    " ",
  ),
);
const blocks = new Set(
  "stone cobblestone cobbled_deepslate deepslate dirt grass_block gravel sand red_sand netherrack end_stone obsidian crying_obsidian blackstone basalt glass crafting_table furnace chest barrel pumpkin carved_pumpkin terracotta clay".split(
    " ",
  ),
);
const id = (stack: InventoryStack) => stack.item.replace(/^minecraft:/, "");
const building = (item: string) =>
  blocks.has(item) ||
  /_(log|wood|stem|planks|block|bricks|slab|stairs|wall|wool|concrete|terracotta|glass|ore)$/.test(
    item,
  );
const equipment = (item: string) =>
  /_(helmet|chestplate|leggings|boots)$/.test(item) ||
  ["shield", "elytra", "carved_pumpkin"].includes(item);
const tools = (item: string) =>
  /_(sword|pickaxe|axe|shovel|hoe)$/.test(item) ||
  ["bow", "crossbow", "trident", "shears", "fishing_rod"].includes(item);
const utility = (item: string) =>
  [
    "ender_pearl",
    "ender_eye",
    "flint_and_steel",
    "firework_rocket",
    "totem_of_undying",
    "compass",
    "clock",
  ].includes(item);

function category(item: string) {
  if (tools(item)) return 0;
  if (equipment(item)) return 1;
  if (food.has(item)) return 2;
  if (
    utility(item) ||
    item.endsWith("_bucket") ||
    item === "bucket" ||
    item.includes("torch")
  )
    return 3;
  if (resources.has(item) || /_(nugget|ingot|dye)$/.test(item)) return 4;
  if (building(item)) return 5;
  return 6;
}

function compare(a: InventoryStack, b: InventoryStack) {
  const left = id(a),
    right = id(b);
  const tier = (item: string) =>
    ["netherite", "diamond", "iron", "stone", "golden", "wooden"].findIndex(
      (prefix) => item.startsWith(prefix + "_"),
    );
  return (
    category(left) - category(right) ||
    (tools(left) && tools(right) ? tier(left) - tier(right) : 0) ||
    Number(unsafeFood.has(left)) - Number(unsafeFood.has(right)) ||
    left.localeCompare(right) ||
    b.count - a.count ||
    a.slot - b.slot
  );
}

/** Display position -> original stack. Equipment and all source data stay intact. */
export function inventoryDisplaySlots(
  slots: InventoryStack[],
  organized: boolean,
  player = false,
) {
  if (!organized) return new Map(slots.map((stack) => [stack.slot, stack]));
  const result = new Map<number, InventoryStack>();
  const remaining = slots
    .filter((stack) => !player || stack.slot < 36)
    .slice()
    .sort(compare);
  if (player) {
    for (const stack of slots)
      if (stack.slot >= 36) result.set(stack.slot, stack);
    const hotbar = [
      (item: string) => item.endsWith("_sword") || item === "trident",
      (item: string) => item.endsWith("_pickaxe"),
      (item: string) => item.endsWith("_axe"),
      (item: string) =>
        item.endsWith("_shovel") || ["bow", "crossbow"].includes(item),
      (item: string) => food.has(item) && !unsafeFood.has(item),
      (item: string) => item === "torch" || item === "soul_torch",
      (item: string) =>
        building(item) &&
        !["furnace", "crafting_table", "chest", "barrel"].includes(item),
      (item: string) =>
        ["water_bucket", "lava_bucket", "bucket"].includes(item),
      (item: string) => utility(item),
    ];
    hotbar.forEach((matches, position) => {
      const index = remaining.findIndex((stack) => matches(id(stack)));
      if (index !== -1) result.set(position, remaining.splice(index, 1)[0]);
    });
    for (let position = 9; position < 36 && remaining.length; position++)
      result.set(position, remaining.shift()!);
    // Crowded inventories use spare hotbar spaces after the main inventory.
    for (let position = 0; position < 9 && remaining.length; position++)
      if (!result.has(position)) result.set(position, remaining.shift()!);
  } else {
    remaining.forEach((stack, position) => result.set(position, stack));
  }
  return result;
}
