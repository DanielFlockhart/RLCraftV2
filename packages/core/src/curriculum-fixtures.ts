import { skillFixture } from "./skill-arenas.js";
import { lessons, operations, type Assignment, type Op } from "./curriculum.js";
import type { SkillFixture } from "./phase3.js";
import type { ArenaPoint } from "./index.js";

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
  const serial = episode + job.offset;
  const scenarioSeed =
    ((Math.imul(seed + serial * 7919, 2654435761) >>> 1) % 1000000000) +
    (job.heldOut ? 1000000000 : 0);
  const variant = job.difficulty === 1 ? 0 : scenarioSeed;
  const steps = lesson.steps.map((op, i) => {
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
    f.continuation = i > 0;
    return { op, fixture: f };
  });
  const { arena, setup } = structuredClone(steps[0].fixture);
  const board = arena.blueprint;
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
    } else if (["log", "stone", "iron", "coal"].includes(op)) {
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
  return { steps, setup, arena, seed: scenarioSeed };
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
      "smelt",
    ].includes(op)
  )
    return delta(f.output) >= f.quantity;
  if (["deposit", "storeIron", "table", "furnace", "eat"].includes(op))
    return delta(f.item) <= -f.quantity;
  if (op === "withdraw") return delta(f.item) >= f.quantity;
  return true;
}
