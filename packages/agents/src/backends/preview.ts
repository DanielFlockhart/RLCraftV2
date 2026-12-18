import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import type { PreviewRequest } from "../../../core/src/preview.js";
import type {
  SkillRequest,
  SkillResult,
} from "../../../core/src/interaction.js";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const air = (name?: string) =>
  !!name && ["air", "cave_air", "void_air"].includes(name);
const hazard = /lava|fire|magma|cactus|powder_snow|campfire|berry_bush/;
const directions = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
// Move a single observed cell, then hand control back to the observer.
function nextCell(bot: Bot, target: Vec3) {
  const origin = bot.entity.position.floored();
  return directions
    .map(([x, z]) => origin.offset(x, 0, z))
    .filter((p) => {
      const floor = bot.blockAt(p.offset(0, -1, 0));
      return (
        floor?.boundingBox === "block" &&
        !hazard.test(floor.name) &&
        air(bot.blockAt(p)?.name) &&
        air(bot.blockAt(p.offset(0, 1, 0))?.name) &&
        p.distanceTo(target) < origin.distanceTo(target)
      );
    })
    .sort((a, b) => a.distanceTo(target) - b.distanceTo(target))[0];
}
export async function runPreview(
  bot: Bot,
  r: PreviewRequest,
  mine: (r: SkillRequest) => Promise<SkillResult>,
): Promise<SkillResult> {
  const start = Date.now(),
    pos = r.target.position,
    item = r.target.item ?? "",
    n = r.parameters?.quantity ?? 1;
  const point = pos && new Vec3(pos.x, pos.y, pos.z);
  const inventory = () => {
    const counts: Record<string, number> = {};
    for (const stack of bot.inventory.items())
      counts[stack.name] = (counts[stack.name] ?? 0) + stack.count;
    return counts;
  };
  const before = inventory();
  let actions = 0;
  const result = (
    status: SkillResult["status"],
    reason?: SkillResult["reason"],
  ): SkillResult => {
    const after = inventory(),
      delta: Record<string, number> = {};
    for (const key of new Set([
      ...Object.keys(before),
      ...Object.keys(after),
    ])) {
      const v = (after[key] ?? 0) - (before[key] ?? 0);
      if (v) delta[key] = v;
    }
    return {
      status,
      reason,
      duration_ms: Date.now() - start,
      metrics: { actions },
      state_delta: { inventory: delta },
    };
  };
  const fail = (reason: SkillResult["reason"] = "INTERACTION_FAILED") =>
    result("FAILURE", reason);
  if (
    !r.until ||
    start > r.until ||
    !r.dimension ||
    String(bot.game.dimension).replace(/^minecraft:/, "") !==
      r.dimension.replace(/^minecraft:/, "") ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > 4096
  )
    return fail("TARGET_LOST");
  if (r.skill === "MINE") return mine({ ...r, skill: "MINE" });
  if (
    Object.entries(r.needs ?? {}).some(
      ([key, count]) => (before[key] ?? 0) < count,
    )
  )
    return fail("MISSING_INGREDIENT");
  const block = point ? bot.blockAt(point) : null;
  const id = (name: string) => bot.registry.itemsByName[name]?.id;
  const reachable = (p: Vec3) =>
    bot.entity.position
      .offset(0, 1.62, 0)
      .distanceTo(p.offset(0.5, 0.5, 0.5)) <= 4.4;
  if (
    point &&
    !["TRAVEL", "EXPLORE"].includes(r.skill) &&
    (!reachable(point) ||
      !block ||
      (r.target.block && r.target.block !== block.name))
  )
    return fail("TARGET_LOST");
  switch (r.skill) {
    case "TRAVEL":
    case "EXPLORE": {
      if (!point) return fail("TARGET_LOST");
      const next = nextCell(bot, point.floored());
      if (!next) return fail("TARGET_UNREACHABLE");
      await bot.lookAt(next.offset(0.5, 1.62, 0.5), true);
      try {
        bot.setControlState("forward", true);
        actions++;
        for (let i = 0; i < 12; i++) {
          await sleep(50);
          if (bot.entity.position.floored().equals(next))
            return result("SUCCESS");
        }
        return result("TIMEOUT", "TIMEOUT");
      } finally {
        bot.setControlState("forward", false);
      }
    }
    case "INSPECT":
      if (!point || !block) return fail("TARGET_LOST");
      await bot.lookAt(point.offset(0.5, 0.5, 0.5), true);
      actions++;
      break;
    case "PLACE": {
      if (!["crafting_table", "furnace"].includes(item)) return fail();
      const stack = bot.inventory.items().find((s) => s.name === item);
      if (!stack) return fail("MISSING_INGREDIENT");
      const p = bot.entity.position.floored();
      for (const [x, z] of directions) {
        const dest = p.offset(x, 0, z),
          floor = bot.blockAt(dest.offset(0, -1, 0));
        if (
          !floor ||
          floor.boundingBox !== "block" ||
          hazard.test(floor.name) ||
          !air(bot.blockAt(dest)?.name)
        )
          continue;
        await bot.equip(stack, "hand");
        await bot.placeBlock(floor, new Vec3(0, 1, 0));
        actions++;
        if (bot.blockAt(dest)?.name !== item) return fail();
        const res = result("SUCCESS");
        res.state_delta.targetPlaced = true;
        return res;
      }
      return fail("TARGET_UNREACHABLE");
    }
    case "CRAFT": {
      if (r.station && block?.name !== r.station)
        return fail("MISSING_WORKSTATION");
      const recipe = bot
        .recipesFor(id(item), null, 1, block ?? null)
        .find((v) => v.result.id === id(item));
      if (!recipe) return fail("MISSING_INGREDIENT");
      await bot.craft(recipe, 1, block ?? undefined);
      actions++;
      break;
    }
    case "OPEN":
    case "STORE":
    case "RETRIEVE": {
      if (
        !block ||
        !["chest", "barrel", "trapped_chest", "shulker_box"].includes(
          block.name,
        )
      )
        return fail("CONTAINER_UNAVAILABLE");
      const box = await bot.openContainer(block);
      try {
        if (r.skill === "STORE") await box.deposit(id(item), null, n);
        if (r.skill === "RETRIEVE") await box.withdraw(id(item), null, n);
        actions++;
      } finally {
        box.close();
      }
      break;
    }
    case "SMELT": {
      if (block?.name !== "furnace" || item !== "iron_ingot")
        return fail("MISSING_WORKSTATION");
      const furnace = await bot.openFurnace(block);
      try {
        if (furnace.inputItem() || furnace.outputItem() || furnace.fuelItem())
          return fail("BLOCKED");
        const fuel = before.coal ? "coal" : "charcoal";
        const batch = Math.min(8, n);
        if ((before.raw_iron ?? 0) < batch || !before[fuel])
          return fail("MISSING_INGREDIENT");
        await furnace.putInput(id("raw_iron"), null, batch);
        actions++;
        await furnace.putFuel(id(fuel), null, 1);
        for (let i = 0; i < batch * 55 + 16; i++) {
          if (
            furnace.outputItem()?.name === "iron_ingot" &&
            furnace.outputItem().count === batch
          ) {
            await furnace.takeOutput();
            return result("SUCCESS");
          }
          await sleep(200);
        }
        return result("TIMEOUT", "TIMEOUT");
      } finally {
        furnace.close();
      }
    }
    default:
      return fail();
  }
  return result("SUCCESS");
}
