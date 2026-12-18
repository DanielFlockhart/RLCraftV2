import { skillFixture } from "./skill-arenas.js";
import {
  expeditionStarts,
  operations,
  type CurriculumLesson,
  type Op,
  type Assignment,
} from "./curriculum.js";
import type { SkillFixture } from "./phase3.js";
import type { ArenaPoint } from "./index.js";

export type Challenge = {
  op: Op;
  side: number;
  dimension: "overworld" | "nether" | "end";
  before?: string;
  after?: string;
};

// Every transition uses the same player. Only the initial setup may supply items.
export function buildExpedition(
  lesson: CurriculumLesson,
  job: Assignment,
  variant: number,
  agents: number,
) {
  if (!expeditionStarts.has(lesson.steps[0])) return;
  const side = (variant >>> 3) & 1,
    sign = side ? 1 : -1;
  const point = (x: number, z: number, y = 0): ArenaPoint => ({ x, y, z });
  const initial = skillFixture(
    { network: "3B.1", step: 0, population: Math.max(8, agents) },
    variant,
    1,
    agents,
    true,
  );
  const { arena, setup } = initial;
  arena.origin = { x: 27000, y: 96, z: 27000 };
  arena.gap = 12;
  const board = arena.blueprint;
  Object.assign(board, {
    width: 21,
    depth: 21,
    height: 10,
    spawn: point(10 + (variant % 3) - 1, 16),
  });
  let dimension: Challenge["dimension"] =
    lesson.dimension === "End"
      ? "end"
      : lesson.dimension === "Nether"
        ? "nether"
        : "overworld";
  if (dimension !== "overworld") arena.curriculumDimension = dimension;
  const give = (item: string, count = 1) =>
    setup.items.push({
      item: "minecraft:" + item,
      slot: setup.items.length,
      count,
    });
  if (lesson.steps.includes("frame")) {
    give("obsidian");
    give("flint_and_steel");
  }
  const eyes = lesson.steps.filter(
    (op) => op === "castEye" || op === "insertEye",
  ).length;
  if (eyes) give("ender_eye", eyes);
  if (lesson.steps.includes("dragon")) give("diamond_sword");
  if (lesson.steps.includes("survey")) {
    board.regions.push({
      block: "minecraft:oak_log",
      from: point(10, 13),
      to: point(10, 13, 1),
    });
  }
  if (lesson.steps.includes("shortcut")) {
    const gaps = [10 + 2 * sign, 10 - 7 * sign].sort((a, b) => a - b);
    for (const [left, right] of [
      [0, gaps[0] - 1],
      [gaps[0] + 1, gaps[1] - 1],
      [gaps[1] + 1, 20],
    ])
      board.regions.push({
        block: "minecraft:stone",
        from: point(left, 10),
        to: point(right, 10, 3),
      });
  }
  const steps = lesson.steps.map((op, i) => {
    const [network, step] = operations[op],
      source = job.composition.sources[network];
    if (!source) throw Error("Missing champion " + network);
    const session = { network, step, source, population: Math.max(8, agents) };
    const f: SkillFixture = skillFixture(
      network === "3D.1" ? { ...session, network: "3B.1" } : session,
      variant,
      1,
      agents,
      true,
    );
    Object.assign(f, { arena, setup, session, continuation: i > 0 });
    const c: Challenge = { op, side, dimension };
    f.expedition = c;
    switch (op) {
      case "survey":
        f.targets = [point(10, 10)];
        c.after = lesson.id === "9H.4" ? "deplete" : "obstruct";
        break;
      case "log":
        f.targets = [point(10 + sign * 3, 9), point(10 + sign * 3, 9, 1)];
        break;
      case "planks":
        break;
      case "shortcut":
        f.targets = [point(10, 4)];
        break;
      case "finishRoute":
        f.targets = [point(10, 2)];
        break;
      case "approach":
        c.before = "frame";
        f.targets = [point(10, 13)];
        break;
      case "frame":
        f.item = "obsidian";
        f.targets = [point(10, 10)];
        break;
      case "light":
        f.item = "flint_and_steel";
        f.targets = [point(10, 10)];
        break;
      case "enterNether":
        f.targets = [point(10, 10, 1)];
        c.after = "nether";
        dimension = "nether";
        break;
      case "fortress":
        c.before = "fortress";
        f.targets = [point(10 + sign * 5, 5)];
        break;
      case "returnNether":
        f.targets = [point(10, 10, 1)];
        c.after = "return";
        dimension = "overworld";
        break;
      case "castEye":
        c.before = "stronghold";
        f.item = "ender_eye";
        f.targets = [point(10 + sign * 5, 13)];
        c.after = "eye";
        break;
      case "stronghold":
        if (!i) c.before = "stronghold";
        f.targets = [point(10 + sign * 5, 13)];
        break;
      case "room":
        if (!i) c.before = "stronghold";
        f.targets = [point(10, 13)];
        break;
      case "insertEye":
        f.item = "ender_eye";
        f.targets = [point(10, 11)];
        break;
      case "enterEnd":
        f.targets = [point(10, 9)];
        c.after = "end";
        dimension = "end";
        break;
      case "island":
        c.before = lesson.steps.includes("dragon") ? "dragon" : "fountain";
        f.targets = [point(10, 12)];
        break;
      case "dragon":
        f.item = "diamond_sword";
        f.targets = [point(10, 9, 1)];
        c.after = "kill";
        break;
      case "exitEnd":
        f.targets = [point(10, 6)];
        c.after = "exit";
        dimension = "overworld";
        break;
      default:
        throw Error("Unsupported expedition step " + op);
    }
    return { op, fixture: f };
  });
  return { arena, setup, steps };
}
