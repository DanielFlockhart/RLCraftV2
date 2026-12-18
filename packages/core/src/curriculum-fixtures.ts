import { buildExpedition } from "./expeditions.js";
import { skillFixture } from "./skill-arenas.js";
import {
  allLessons as lessons,
  operations,
  type Assignment,
  type Op,
} from "./curriculum.js";
import type { SkillFixture } from "./phase3.js";
import type { ArenaPoint } from "./index.js";

export function scenarioSeeds(seed: number, serial: number, heldOut: boolean) {
  const replaySeed = (seed + ((serial - 1) % 2147483648) * 7919) % 2147483648;
  const scenarioSeed =
    ((Math.imul(replaySeed + 7919, 2654435761) >>> 1) % 1000000000) +
    (heldOut ? 1000000000 : 0);
  return { replaySeed, scenarioSeed };
}

// Assemble one blueprint for the whole chain. Setup is applied once per episode.
export function buildScenario(
  job: Assignment,
  seed: number,
  episode: number,
  agents: number,
) {
  const lesson = lessons.find((l) => l.id === job.lesson);
  if (!lesson || lesson.blocked || !lesson.steps.length)
    throw Error(lesson?.blocked ?? "Unknown scenario");
  const { replaySeed, scenarioSeed } = scenarioSeeds(
    seed,
    episode + job.offset,
    job.heldOut,
  );
  const variant = job.difficulty === 1 ? 0 : scenarioSeed;
  const expedition=buildExpedition(lesson,job,variant,agents);
  if(expedition)return {...expedition,events:undefined,seed:scenarioSeed,replaySeed};
  const dynamicSurvival =
    !!job.composition.arbitration && ["9F.3", "9F.4"].includes(job.lesson);
  const steps = (dynamicSurvival ? lesson.steps.slice(1) : lesson.steps).map(
    (op, i) => {
      const [network, step] = operations[op];
      const source = job.composition.sources[network];
      if (!source) throw Error("Missing champion " + network);
      const f = skillFixture(
        { network, step, population: Math.max(8, agents), source },
        variant,
        1,
        agents,
        job.difficulty >= 3,
      );
      if (op === "diamond" || op === "quartz") {
        f.item = op === "diamond" ? "diamond_ore" : "nether_quartz_ore";
        f.output = op;
        f.tool = op === "diamond" ? "iron_pickaxe" : "wooden_pickaxe";
        f.setup.items = [{ item: "minecraft:" + f.tool, slot: 0, count: 1 }];
      }
      if (op === "ironPick") {
        f.output = "iron_pickaxe";
        f.setup.items[0].item = "minecraft:iron_ingot";
      }
      if (op === "equipIron") {
        f.item = "iron_pickaxe";
        f.setup.items = [];
      }
      if (op === "eyes") {
        f.output = "ender_eye";
        f.quantity = 1;
        f.setup.items = ["ender_pearl", "blaze_powder"].map((item, slot) => ({
          item: "minecraft:" + item,
          slot,
          count: 1,
        }));
      }
      f.continuation = i > 0;
      return { op, fixture: f };
    },
  );
  const { arena, setup } = structuredClone(steps[0].fixture);
  const board = arena.blueprint;
  if (lesson.dimension === "Nether" || lesson.dimension === "End") {
    arena.curriculumDimension = lesson.dimension === "End" ? "end" : "nether";
    arena.origin.y = 80;
    board.floor =
      lesson.dimension === "End"
        ? "minecraft:end_stone"
        : "minecraft:netherrack";
  }
  board.regions = [];
  board.containers = [];
  setup.items = [];
  const generated = new Set<string>();
  const places = new Map<string, ArenaPoint>();
  let site = 0;
  const sign = job.difficulty > 1 && variant % 2 ? 1 : -1;
  const point = () => ({ x: 7 + sign * [0, 2, -2, 3, -3][site++], y: 0, z: 8 });
  for (const { op, fixture: f } of steps) {
    const k = f.session.network;
    if (op === "back") {
      f.targets = [{ ...board.spawn }];
    } else if (
      ["log", "stone", "iron", "coal", "quartz", "diamond"].includes(op)
    ) {
      const p = point();
      f.targets = [p, { ...p, y: 1 }];
      board.regions.push({
        block: "minecraft:" + f.item,
        from: p,
        to: f.targets[1],
      });
    } else if (
      (k === "3E.1" && f.session.step >= 2) ||
      op === "table" ||
      op === "smelt" ||
      op === "furnace"
    ) {
      const key =
        op === "smelt" || op === "furnace" ? "furnace" : "crafting_table";
      const p = places.get(key) ?? point();
      f.targets = [p];
      if (!places.has(key) && k !== "3F.1")
        board.regions.push({ block: "minecraft:" + key, from: p, to: p });
      places.set(key, p);
    } else if (op === "deposit" || op === "withdraw" || op === "storeIron") {
      const p = places.get("barrel") ?? point();
      f.targets = [p];
      if (!places.has("barrel"))
        board.containers.push({
          position: p,
          block: "minecraft:barrel",
          items: [],
        });
      places.set("barrel", p);
      if (op === "storeIron") {
        f.item = "iron_ingot";
        f.quantity = 1;
        f.setup.items = [];
      }
    } else board.regions.push(...f.arena.blueprint.regions);
    for (const stack of f.setup.items) {
      if (
        generated.has(stack.item) ||
        setup.items.some((s) => s.item === stack.item)
      )
        continue;
      setup.items.push({
        ...stack,
        slot: op === "equip" ? 4 : setup.items.length,
      });
    }
    if (f.output) generated.add("minecraft:" + f.output);
    if (op === "deposit") generated.add("minecraft:oak_log");
    f.arena = arena;
  }
  if (job.difficulty >= 2)
    board.spawn.x +=
      sign * (job.difficulty === 2 ? 1 : 1 + ((variant >> 2) % 2));
  if (job.difficulty === 4) board.spawn.z += 1;
  const back = steps.find((s) => s.op === "back");
  if (back) back.fixture.targets = [{ ...board.spawn }];
  const events = (dynamicSurvival ? ["hunger" as const] : lesson.events)?.map(
    (e) =>
      e === "fire" && lesson.id === "4A.3" && scenarioSeed % 2 === 1
        ? "water"
        : e,
  );
  if (events?.includes("hunger") && lesson.id !== "4A.6")
    setup.items.push({ item: "minecraft:bread", slot: 4, count: 1 });
  if (events?.includes("hostile"))
    setup.items.push({ item: "minecraft:iron_sword", slot: 6, count: 1 });
  return { steps, setup, arena, events, seed: scenarioSeed, replaySeed };
}
export function verifyDelta(
  op: Op,
  f: SkillFixture,
  before: Record<string, number>,
  after: Record<string, number>,
) {
  const delta = (item: string) => (after[item] ?? 0) - (before[item] ?? 0);
  if (
    [
      "log",
      "stone",
      "coal",
      "iron",
      "planks",
      "sticks",
      "woodPick",
      "stonePick",
      "ironPick",
      "eyes",
      "diamond",
      "quartz",
      "smelt",
    ].includes(op)
  )
    return delta(f.output) >= f.quantity;
  if (["deposit", "storeIron", "table", "furnace", "eat"].includes(op))
    return delta(f.item) <= -f.quantity;
  if (op === "withdraw") return delta(f.item) >= f.quantity;
  return true;
}
