import type { ArenaPoint as Point, ArenaSpec, AgentSetup } from "./index.js";
import type { NetworkId, SkillSession, SkillFixture } from "./phase3.js";
import {
  playerExercise,
  playerStage,
  playerOperations,
} from "./player-lessons.js";
import { skillSample } from "./skill-sampling.ts";
export type Objective = {
  kind:
    | "craft"
    | "equip"
    | "place"
    | "retrieve"
    | "store"
    | "prime"
    | "smelt"
    | "consume"
    | "activate"
    | "fill"
    | "pour"
    | "walk"
    | "heal"
    | "pickup"
    | "focus"
    | "milk"
    | "shear"
    | "feed"
    | "lead"
    | "launch"
    | "mount"
    | "dismount"
    | "sail";
  at: Point;
  item: string;
  count: number;
  face?: Point;
  table?: boolean;
  fuel?: string;
  fuelFirst?: boolean;
  output?: string;
  animal?: string;
  close?: boolean;
  stop?: boolean;
  reverse?: boolean;
  water?: boolean;
  safe?: boolean;
  flow?: Point;
  portions?: boolean;
  minHeight?: number;
  submerged?: boolean;
  exact?: boolean;
  ordered?: boolean;
  animalStart?: Point;
  reacquire?: boolean;
  hidden?: boolean;
  separate?: boolean;
};
export type PlayerTask = {
  lesson: number;
  seed: number;
  partition: "train" | "held" | "frozen";
  branch: NetworkId;
  objectives: Objective[];
};
const point = (x: number, y: number, z: number) => ({ x, y, z });
export function playerFixture(
  session: SkillSession,
  seed: number,
  episode: number,
  agents: number,
  frozen: boolean,
): SkillFixture {
  const sample = skillSample(session, seed, episode, agents, frozen);
  const lesson = playerExercise(
    { ...session, step: sample.step },
    sample.ordinal,
    seed,
  );
  return buildPlayerFixture(
    session,
    lesson,
    sample.key(lesson),
    sample.partition,
    (seed + sample.ordinal) % 9,
  );
}

export function buildPlayerFixture(
  session: SkillSession,
  lesson: number,
  seed: number,
  partition: PlayerTask["partition"],
  slot = seed % 9,
): SkillFixture {
  const stage = playerStage(session.network)!;
  const m = Math.floor(lesson / 8),
    i = lesson % 8;
  if (!stage || i === 7 || lesson < 0 || lesson >= 48)
    throw Error("Invalid player exercise");
  let state = seed;
  function rand(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  rand(1);
  // Disjoint spawn lanes reserve physical layouts across seeds, including hand-only tasks.
  const x = 5 + { train: 0, held: 1, frozen: 2 }[partition] + rand(3) * 3,
    z = 13 + rand(3);
  const dir = x > 9 ? -1 : 1;
  const p = (a = 0, b = 3, h = 0) => point(x + dir * a, h, z - b);
  const spawn = p(0, 0);
  const arena: ArenaSpec = {
    origin: point(27000, -61, 27000),
    layout: "individual",
    columns: 8,
    gap: 6,
    resetEachEpisode: true,
    blueprint: {
      playerPractice: true,
      width: 18,
      depth: 18,
      height: 8,
      floor: "minecraft:stone",
      walls: "minecraft:barrier",
      roof: "minecraft:barrier",
      spawn,
      regions: [],
      containers: [],
      entities: [],
    },
  };
  const bp = arena.blueprint;
  const setup: AgentSetup = {
    items: [],
    clearInventory: true,
    resetVitals: true,
    health: 20,
    food: 20,
    experienceLevel: 0,
    heldSlot: 0,
    gamemode: "survival",
    applyEachEpisode: true,
  };
  function put(item: string, count = 1, slot?: number) {
    let index = slot ?? 0;
    while (setup.items.some((a) => a.slot === index)) index++;
    setup.items.push({ item: "minecraft:" + item, slot: index, count });
  }
  function block(name: string, a: Point, b = a) {
    const from = point(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.min(a.z, b.z),
      ),
      to = point(Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z));
    bp.regions.push({ block: "minecraft:" + name, from, to });
  }
  const stone = (a: Point, b = a) => block("stone", a, b);
  const screen = (d = 3) => stone(p(-1, d), p(1, d, 2));
  const objectives: Objective[] = [];
  function goal(
    kind: Objective["kind"],
    at: Point,
    item = "",
    count = 1,
    extra: Partial<Objective> = {},
  ) {
    objectives.push({ kind, at, item, count, ...extra });
  }
  let yaw = ((rand(61) - 30) * Math.PI) / 180;
  const side = rand(3) - 1,
    near = p(side, 3),
    far = p(side, 7 + rand(3));
  const box = (at: Point, item = "", count = 0, chest = false) => {
    const items = count
      ? [{ slot: rand(27), item: "minecraft:" + item, count }]
      : [];
    bp.containers.push({
      position: at,
      block: chest ? "minecraft:chest" : "minecraft:barrel",
      items,
    });
    return items;
  };
  const place = (at: Point, item: string, face = point(0, 1, 0)) =>
    goal("place", at, item, 1, { face });
  const walk = (at: Point, safe = false, water = false) =>
    goal("walk", at, "", 1, { safe, water });
  if (stage === "3E") {
    const wood = ["oak", "spruce", "birch", "jungle", "dark_oak", "acacia"][
        rand(6)
      ],
      log = wood + "_log",
      planks = wood + "_planks";
    const station =
      m === 1 && (i === 1 || i === 2)
        ? far
        : m === 1 && i === 3
          ? p(3, 0)
          : near;
    if (m === 1 && i === 2) screen();
    const craft = (out: string, n = 1, table = true) =>
      goal("craft", station, out, n, { table });
    const recipes: [string, number, Record<string, number>][] = [
      ["bowl", 4, { oak_planks: 3 }],
      ["ladder", 3, { stick: 7 }],
      ["oak_boat", 1, { oak_planks: 5 }],
      ["stone_shovel", 1, { cobblestone: 1, stick: 2 }],
      ["furnace", 1, { cobblestone: 8 }],
      ["chest", 1, { oak_planks: 8 }],
      ["barrel", 1, { oak_planks: 6, oak_slab: 2 }],
      ["wooden_pickaxe", 1, { oak_planks: 3, stick: 2 }],
      ["stone_pickaxe", 1, { cobblestone: 3, stick: 2 }],
      ["iron_pickaxe", 1, { iron_ingot: 3, stick: 2 }],
      ["stone_axe", 1, { cobblestone: 3, stick: 2 }],
      ["iron_shovel", 1, { iron_ingot: 1, stick: 2 }],
      ["bucket", 1, { iron_ingot: 3 }],
      ["shears", 1, { iron_ingot: 2 }],
      ["bread", 1, { wheat: 3 }],
      ["ladder", 3, { stick: 7 }],
      ["oak_boat", 1, { oak_planks: 5 }],
      ["campfire", 1, { stick: 3, oak_log: 3, coal: 1 }],
      ["oak_fence", 3, { oak_planks: 4, stick: 2 }],
      ["oak_fence_gate", 1, { oak_planks: 2, stick: 4 }],
      ["glass_bottle", 3, { glass: 3 }],
    ];
    if (m === 0) {
      if (i === 0 || i === 1 || i === 6) {
        put(i === 0 ? "oak_log" : log, i === 6 ? 2 : 1);
        craft(i === 0 ? "oak_planks" : planks, i === 6 ? 8 : 4, false);
      } else if (i === 4) {
        put("coal");
        put("stick");
        craft("torch", 4, false);
      } else {
        put(planks, i === 2 ? 2 : i === 3 ? 4 : 1);
        craft(
          i === 2 ? "stick" : i === 3 ? "crafting_table" : wood + "_button",
          i === 2 ? 4 : 1,
          false,
        );
      }
    } else if (m <= 3) {
      const [out, n, stock] = recipes[(m - 1) * 7 + i];
      for (const [name, count] of Object.entries(stock)) put(name, count);
      craft(out, n, out !== "shears");
    } else if (m === 4) {
      if (i === 2) {
        put("charcoal");
        put("stick");
        craft("torch", 4, false);
      } else if (i === 5) {
        put("cobblestone", 16);
        craft("furnace", 2);
      } else {
        if (i === 0) {
          put("stick", 3);
          put("cobblestone", 3);
        }
        if (i === 3) {
          put("dirt", 8);
          put("gravel", 3);
        }
        put(planks, [2, 7, 0, 4, 4, 0, 8][i]);
        craft(
          i === 6 ? "chest" : i === 3 ? "crafting_table" : "stick",
          i === 4 ? 8 : i === 3 || i === 6 ? 1 : 4,
          i === 6,
        );
      }
    } else if (i === 4) {
      put("wheat", 9);
      craft("hay_block");
      craft("wheat", 9, false);
      craft("bread", 3);
    } else if (i === 6) {
      put("iron_ingot", 4);
      put("stick", 2);
      craft("bucket");
      craft("iron_shovel");
    } else {
      put("oak_log", 2);
      craft("oak_planks", 8, false);
      if (i === 1) {
        craft("crafting_table", 1, false);
        place(station, "crafting_table");
        craft("bowl", 4);
      } else if (i === 3) craft("chest");
      else if (i === 5) {
        put("coal");
        craft("oak_boat");
        craft("stick", 4, false);
        craft("torch", 4, false);
      } else {
        if (i === 2) {
          put("wooden_axe");
          setup.items.at(-1)!.remainingUses = 1;
        }
        craft("stick", 4, false);
        craft(i === 2 ? "wooden_axe" : "wooden_pickaxe");
        if (i === 2) goal("equip", spawn, "wooden_axe");
      }
    }
    if (
      objectives.some((a) => a.table) &&
      !objectives.some((a) => a.kind === "place")
    )
      block("crafting_table", station);
  }
  if (stage === "3F") {
    const material = ["cobblestone", "oak_planks", "bricks", "stone"][rand(4)];
    const up = point(0, 1, 0),
      forward = point(0, 0, -1);
    const build = (a: number, b: number, h = 0, item = material, face = up) =>
      place(p(a, b, h), item, face);
    if (m === 0) {
      if (i === 1) stone(near);
      if (i === 2) stone(p(side + 1, 3));
      if (i === 5) yaw = Math.PI;
      if (i === 6) screen();
      place(
        i === 1
          ? { ...near, y: 1 }
          : i === 3
            ? p(0, 2)
            : i === 4 || i === 6
              ? far
              : near,
        [
          "cobblestone",
          "oak_planks",
          "glass",
          material,
          material,
          material,
          material,
        ][i],
      );
    } else if (m === 1) {
      if (i === 0) {
        stone(p(0, 3, 1));
        build(1, 3, 1, material, point(dir, 0, 0));
      }
      if (i === 1) {
        stone(p(0, 2, 4));
        build(0, 2, 3, material, point(0, -1, 0));
      }
      if (i === 2) {
        stone(p(-1, 3));
        stone(p(0, 4));
        build(0, 3);
      }
      if (i === 3) {
        stone(p(0, 3), p(0, 3, 1));
        build(0, 4, 1, material, forward);
      }
      if (i === 4) {
        stone(p(-1, 2, 2), p(1, 4, 2));
        build(0, 3);
      }
      if (i === 5) {
        build(side, 3);
        build(side + 1, 3);
      }
      if (i === 6) {
        stone(p(0, 2), p(0, 2, 2));
        build(0, 4);
      }
    } else if (m === 2) {
      if (i === 4) {
        stone(p(0, 4), p(0, 4, 2));
        build(0, 3, 1, "ladder", point(0, 0, 1));
      } else {
        if (i === 6) {
          block("oak_fence", p(-1, 3));
          block("oak_fence", p(1, 3));
        }
        build(
          0,
          3,
          0,
          [
            "crafting_table",
            "furnace",
            "chest",
            "torch",
            "",
            "oak_fence",
            "oak_fence_gate",
          ][i],
        );
      }
    } else if (m === 3) {
      for (let h = 0; h < [1, 3, 2, 1, 1, 3, 1][i]; h++) {
        if (i === 1) build(0, 3, h);
        else if (i === 5) {
          for (let b = 3 + h; b <= 5; b++) build(0, b, h);
        } else {
          for (let a = -1; a <= 1; a++) build(a, 4, h);
          if (i === 3 || i === 6) {
            build(-1, 3);
            build(-1, 2);
          }
          if (i === 4) for (let a = -1; a <= 1; a++) build(a, 3);
          if (i === 6) {
            build(1, 3);
            build(1, 2);
            build(-1, 1);
            build(1, 1);
          }
        }
      }
    } else if (m === 4) {
      spawn.y = 2;
      stone(p(-3, -1), p(3, 2, 1));
      stone(p(-3, 7), p(3, 9, i === 6 || i === 3 ? 2 : 1));
      if (i === 1) block("water", p(-3, 3), p(3, 6));
      if (i === 2) {
        stone(p(-2, 3), p(-1, 6));
        stone(p(2, 3), p(3, 6));
      }
      if (i === 5) stone(p(0, 3, 1));
      for (let b = i === 5 ? 4 : 3; b <= 6; b++) {
        build(0, b, 1, material, forward);
        if (i === 2 || i === 0) build(1, b, 1, material, point(dir, 0, 0));
        if ((i === 3 && b >= 5) || (i === 6 && b === 6)) build(0, b, 2);
        if (i === 2) build(1, b, 2, "oak_fence");
      }
      walk(p(0, 2, 2));
      for (const b of [4, 6, 8]) {
        const height = (i === 3 && b >= 5) || (i === 6 && b >= 6) ? 3 : 2;
        goal("walk", p(0, b, height), "", 1, { safe: true, minHeight: 2 });
      }
    } else {
      if (i === 0) {
        stone(p(-2, 3), p(2, 3, 1));
        block("air", p(0, 3, 1));
        build(0, 3, 1);
      }
      if (i === 1) {
        stone(p(-1, 4), p(1, 4));
        for (let a = -1; a <= 1; a++) build(a, 3);
      }
      if (i === 2) {
        stone(p(0, 3), p(0, 3, 2));
        build(-1, 3);
        build(0, 4);
        build(1, 3);
      }
      if (i === 3) {
        // Build the back first, then the two sides. Leave a two-high doorway
        // and extend the roof towards the player from the back wall.
        for (let b = 5; b >= 3; b--) {
          for (let h = 0; h < 3; h++) {
            build(-1, b, h);
            if (b === 5) build(0, b, h);
            build(1, b, h);
          }
          if (b !== 5) build(0, b, 2, material, point(0, 0, 1));
        }
        walk(p(0, 4), true);
      }
      if (i === 4 || i === 5)
        for (let a = -2; a <= 2; a++)
          build(a, 3, 0, i === 5 ? (a % 2 ? "glass" : "bricks") : material);
      if (i === 6) {
        build(-1, 3, 0, "crafting_table");
        build(0, 3, 0, "furnace");
        build(1, 3, 0, "chest");
      }
    }
    for (const name of new Set(
      objectives.filter((o) => o.kind === "place").map((a) => a.item),
    ))
      put(
        name,
        objectives.filter((a) => a.item === name).length +
          (m === 5 && i !== 4 ? 2 : 0),
      );
  }

  if (stage === "3G") {
    const item = ["oak_log", "cobblestone", "carrot", "raw_iron"][rand(4)],
      second = p(3, 3);
    if (m === 0) {
      const tool = [
        "stone_pickaxe",
        "iron_axe",
        "iron_pickaxe",
        "bread",
        "stone_shovel",
        "iron_axe",
        "stone_axe",
      ][i];
      if (i === 2) {
        put("wooden_pickaxe");
        setup.items[0].remainingUses = 1;
      }
      if (i === 5) {
        put("stone_axe");
        put("iron_pickaxe");
      }
      put(tool, 1, i === 0 ? slot : i === 1 ? 9 + rand(27) : 3 + rand(6));
      if (i === 0 && partition !== "train")
        put("stone_axe", 1, (slot + 1 + rand(8)) % 9);
      goal("equip", spawn, tool);
      if (i === 6) {
        put("iron_pickaxe", 1, 12);
        goal("equip", spawn, "iron_pickaxe");
      }
    } else if (m === 1) {
      const n = [3, 5, 2, 64, 4, 3, 2][i],
        at = i === 5 ? far : near;
      const stock = box(at, item, i === 2 ? 8 : n, i === 0);
      if (i === 4)
        stock.push({
          slot: (stock[0].slot + 1) % 27,
          item: "minecraft:dirt",
          count: 10,
        });
      goal("retrieve", at, item, n);
      if (i === 6) {
        box(second, item, 3);
        goal("retrieve", second, item, 3);
      }
    } else if (m === 2) {
      const n = [4, 2, 6, 3, 5, 4, 2][i];
      const stock = box(near, i === 5 ? item : "", i === 5 ? n : 0);
      if (i === 4)
        for (let slot = 0; slot < 26; slot++)
          stock.push({ slot, item: "minecraft:dirt", count: 64 });
      if (i === 5) {
        goal("retrieve", near, item, n);
        box(second);
      } else put(item, n + (i === 1 ? 2 : i === 2 ? 1 : 0));
      goal("store", i === 5 ? second : near, item, n);
      if (i === 3) {
        box(second);
        put("sand", 2);
        goal("store", second, "sand", 2);
      }
      if (i === 6) goal("retrieve", near, item, 1);
    } else {
      const recipes = [
        ["raw_iron", "iron_ingot"],
        ["raw_copper", "copper_ingot"],
        ["raw_gold", "gold_ingot"],
        ["beef", "cooked_beef"],
        ["sand", "glass"],
        ["cobblestone", "stone"],
        ["oak_log", "charcoal"],
      ];
      const [raw, out] =
        recipes[
          m === 3 ? i : m === 4 ? (i === 3 ? 3 : 0) : [0, 1, 3, 0, 2, 5, 4][i]
        ];
      const n =
        m === 4
          ? [1, 1, 3, 2, 2, 2, 1][i]
          : m === 5 && [4, 6].includes(i)
            ? 2
            : 1;
      const fuel =
        m === 4 && i === 0
          ? "charcoal"
          : (m === 4 && i === 4) || (m === 5 && i === 4)
            ? "oak_planks"
            : "coal";
      block("furnace", near);
      if (m === 5 && [0, 2, 6].includes(i)) {
        box(second, raw, n);
        goal("retrieve", second, raw, n);
      } else put(raw, n);
      const two = (m === 4 && i === 6) || (m === 5 && i === 3);
      if (m === 5 && i === 5) {
        goal("prime", near, raw);
        box(second, fuel, 1);
        goal("retrieve", second, fuel);
      } else put(fuel, two || fuel === "oak_planks" ? 2 : 1);
      goal("smelt", near, raw, n, {
        fuel,
        output: out,
        fuelFirst: m === 4 && i === 1,
        portions: m === 4 && i === 5,
      });
      if (two) {
        block("furnace", second);
        if (m === 4) {
          put("raw_iron", 1, 4);
          goal("smelt", second, "raw_iron", 1, { fuel, output: "iron_ingot" });
        } else {
          put("raw_gold");
          goal("smelt", second, "raw_gold", 1, { fuel, output: "gold_ingot" });
        }
      }
      if (m === 5 && [1, 6].includes(i)) {
        const end = p(-3, 3);
        box(end);
        goal("store", end, out, n);
      }
    }
  }
  const activate = (at: Point, item: string, close = false) => {
    if (item === "barrel") box(at);
    else {
      if (item === "lever" || item === "stone_button")
        stone(p(at.x === x ? 0 : (at.x - x) * dir, z - at.z - 1));
      block(item, at);
      if (item === "oak_door") block(item, { ...at, y: 1 });
    }
    goal("activate", at, item, 1, { close });
  };
  if (stage === "3H") {
    if (m === 0) {
      setup.food = [12, 8, 10, 8, 12, 19, 3][i];
      const n = i === 1 ? 2 : i === 6 ? 3 : 1,
        item = [
          "apple",
          "bread",
          "bread",
          "apple",
          "carrot",
          "baked_potato",
          "bread",
        ][i];
      if (i === 2) put("stick");
      put(item, n + (i === 4 ? 3 : 0));
      goal("consume", spawn, item, n);
      if (i === 3) {
        put("bread");
        goal("consume", spawn, "bread");
      }
    } else if (m === 1 || m === 2) {
      if (m === 1)
        activate(
          i === 3 || i === 4 ? p(0, 4) : near,
          [
            "oak_door",
            "oak_fence_gate",
            "oak_trapdoor",
            "lever",
            "stone_button",
            "crafting_table",
            "barrel",
          ][i],
        );
      else {
        if (i === 0) block("oak_fence_gate", p(3, 3));
        if (i === 1) screen();
        activate(
          [1, 4].includes(i) ? far : i === 5 ? p(3, 0) : near,
          i === 4 ? "stone_button" : i === 3 ? "lever" : "oak_fence_gate",
        );
        if (i === 2)
          goal("activate", near, "oak_fence_gate", 1, { close: true });
        if (i === 3 || i === 6) activate(p(3, 4), "lever");
      }
    } else {
      const at =
        m === 3 && i === 1
          ? far
          : (m === 3 && i === 3) || (m === 4 && i === 2)
            ? p(0, 3, 1)
            : p(0, 3);
      const dest = p(4, 5);
      const basin = (a: Point) => {
        stone({ ...a, x: a.x - 1 }, { ...a, x: a.x + 1 });
        stone({ ...a, z: a.z - 1 }, { ...a, z: a.z + 1 });
        block("air", a);
      };
      const fill = (a: Point) => goal("fill", a, "bucket");
      const pour = (a: Point, flow?: Point) =>
        goal("pour", a, "water_bucket", 1, { flow });
      if (at.y) stone(p(0, 3));
      if (m === 3) {
        if (i === 2 || i === 5) basin(at);
        if (i === 5) stone(p(-1, 3), p(-1, 3, 2));
        if (i === 4) {
          // A real pour creates a flowing decoy. Isolate the requested source.
          stone(p(-1, -1), p(1, 0));
          spawn.y = 1;
          for (const a of [-1, 1]) stone(p(a, 1), p(a, 6));
          put("water_bucket");
          pour(p(0, 3), p(0, 5));
          Object.assign(at, p(-3, 0, 1));
          stone(p(-3, 0));
        }
        block("water", at);
        if (i !== 4) put("bucket", 1, i === 6 ? 4 : 0);
        fill(at);
      } else if (m === 4) {
        put("water_bucket");
        if (i === 1 || i === 3) {
          stone(p(-1, 3), p(-1, 6));
          stone(p(1, 3), p(1, 6));
        }
        if (i === 4) block("fire", p(0, 4));
        if (i === 5) {
          block("magma_block", p(0, 4));
          stone({ ...at });
          at.y = 1;
        }
        if (i === 6) {
          spawn.y = 3;
          stone(p(-2, -1), p(2, 2, 2));
          pour(p(0, 2, 3), p(0, 3));
          walk(p(0, 6), false, true);
        } else
          pour(
            at,
            i === 1
              ? p(0, 6)
              : i === 3
                ? p(0, 5)
                : i === 4
                  ? p(0, 4)
                  : i === 5
                    ? p(0, 4, 1)
                    : undefined,
          );
      } else {
        if (i === 1 || i === 2 || i === 5) {
          if (i === 1) {
            at.z = z - 1;
            basin(at);
            spawn.y = 1;
          }
          put("water_bucket");
          if (i === 5) block("fire", p(0, 4));
          pour(at, i === 5 ? p(0, 4) : undefined);
          if (i === 2) {
            block("water", dest);
            fill(dest);
          } else fill(at);
        } else {
          put("bucket", i === 3 ? 2 : 1);
          basin(at);
          block("water", at);
          if (i === 4) {
            block("water", p(-3, 5), p(3, 6));
            stone(p(-3, 7), p(3, 8));
            // Isolate the source beyond the channel from the crossing itself.
            const pool = p(0, 10);
            basin(pool);
            block("water", pool);
            walk(p(0, 8, 1), true, true);
            fill(pool);
          } else {
            fill(at);
            if (i === 3) {
              block("water", dest);
              fill(dest);
            } else {
              pour(dest);
              if (i === 6) fill(dest);
            }
          }
        }
      }
    }
  }
  if (stage === "3I") {
    const water = m === 0 || (m === 5 && (i === 1 || i === 6));
    if (water) {
      const depth = m === 0 && i === 0 ? 1 : 3;
      spawn.y = depth;
      stone(p(-4, -1), p(4, 1, depth - 1));
      block("water", p(-4, 2), p(4, 8, depth - 1));
      stone(p(-4, 9), p(4, 11, depth - 1));
      if (i === 2 || i === 5)
        stone(p(-4, 4, depth), p(4, i === 5 ? 7 : 5, depth));
      if (i === 4) {
        stone(p(-4, 8), p(0, 8, depth + 1));
        stone(p(2, 8), p(4, 8, depth + 1));
      }
      if (i === 6) stone(p(-4, 6), p(0, 6, depth + 1));
      const raised = i === 3 || i === 6;
      if (raised) stone(p(-4, 10, depth), p(4, 11, depth));
      if (m === 0 && (i === 2 || i === 5)) {
        goal("walk", p(0, i === 2 ? 4 : 6, depth - 2), "", 1, {
          safe: true,
          submerged: true,
        });
      }
      walk(p(side, 10, depth + Number(raised)), true, true);
      if (raised) objectives.at(-1)!.minHeight = depth + 1;
    } else if (m === 1 || (m === 4 && i === 3)) {
      if (i === 0 || m === 4) {
        stone(p(-2, -2), p(2, -2, 1));
        for (const a of [-2, 2]) stone(p(a, -1), p(a, 2, 1));
        stone(p(-2, 2), p(2, 6));
        stone(p(-2, 2, 1), p(-1, 2, 1));
        stone(p(1, 2, 1), p(2, 2, 1));
        walk(p(0, 5, 1), true);
        objectives.at(-1)!.minHeight = 0;
      } else if (i === 1 || i === 5) {
        screen();
        stone(p(-2, 0), p(-2, 3, 2));
        if (i === 5) stone(p(1, 5), p(3, 5, 1));
        walk(far);
      } else if (i === 2 || i === 6) {
        spawn.y = 2;
        stone(p(-2, -1), p(2, 2, 1));
        if (i === 6) {
          stone(p(-2, 6), p(2, 9));
          walk(p(0, 8, 1));
        } else walk(far);
      } else {
        stone(p(0, 2), p(0, 7));
        if (i === 4) stone(p(-1, 4, 1), p(1, 4, 1));
        walk(p(0, 7, 1));
      }
    } else if (m === 2 || m === 5) {
      if (i === 4 && m === 5) {
        setup.food = 5;
        put("bread", 2);
        goal("consume", spawn, "bread");
      }
      if (m === 2 && i === 4) {
        spawn.y = 1;
        stone(p(-2, -1), p(2, 3));
        stone(p(-2, 6), p(2, 10));
        walk(p(0, 8, 1), true);
        objectives.at(-1)!.minHeight = 1;
      } else {
        const hazard =
          m === 2
            ? [
                "magma_block",
                "fire",
                "lava",
                "cactus",
                "",
                "magma_block",
                "magma_block",
              ][i]
            : "magma_block";
        if (hazard === "cactus") {
          block("sand", p(0, 4));
          block(hazard, p(0, 4, 1));
        } else block(hazard, p(-2, 4), p(1, 4));
        if (i === 5) block("fire", p(1, 6), p(3, 6));
        if (m === 5 && i === 2) block("magma_block", p(0, 6), p(3, 6));
        if (i === 6 || (m === 5 && i === 3)) stone(p(-2, 7, 3), p(2, 10, 3));
        if (m === 5 && i === 3) screen(5);
        walk(far, true);
      }
    }
    if (m >= 3) {
      const item =
        m === 3
          ? [
              "apple",
              "cooked_beef",
              "bread",
              "baked_potato",
              "bread",
              "carrot",
              "bread",
            ][i]
          : "bread";
      const n =
        (m === 3 && i === 4) || (m === 4 && i === 2) || (m === 5 && i === 6)
          ? 2
          : 1;
      if (m !== 5 || i !== 4)
        setup.food =
          m === 3 ? [17, 10, 12, 13, 8, 17, 15][i] : n === 2 ? 10 : 15;
      if (m === 3 && i === 1) put("melon_slice");
      if (m === 4 || (m === 5 && [1, 6].includes(i)))
        setup.health = m === 4 && i === 0 ? 18 : 10;
      if (m === 4 && i === 4) {
        setup.food = 20;
        stone(p(-1, -1, 3), p(1, 1, 3));
      } else {
        if (m !== 5 || i !== 4)
          put(
            item,
            n + (i === 6 ? 2 : 0),
            m === 3 && i === 2
              ? 2 + rand(7)
              : m === 3 && i === 3
                ? 10 + rand(24)
                : 0,
          );
        goal("consume", spawn, item, n);
      }
      if (setup.health < 20)
        goal("heal", spawn, "", i === 5 ? 6 : i === 1 ? 3 : 1);
    }
  }

  if (stage === "3J") {
    const item =
      m === 3
        ? "raw_iron"
        : ["apple", "oak_log", "coal", "bread", "iron_ingot"][rand(5)];
    const drop = (at: Point, name: string, n = 1) => {
      (bp.drops ??= []).push({
        position: at,
        item: "minecraft:" + name,
        count: n,
      });
    };
    let at = m === 0 && i === 0 ? p(0, 2) : m === 0 && i === 2 ? p(4, 0) : far;
    const n =
      m === 0 && i === 6
        ? 8
        : m === 3 && i === 4
          ? 5
          : m === 4 && i === 6
            ? 3
            : 1;
    if (m === 0) {
      if (i === 1) at = p(0, 11);
      if (i === 3) yaw = Math.PI;
      if (i === 4) yaw = (rand(360) * Math.PI) / 180;
      if (i === 5) at = p(3, 4);
    }
    if (m === 1 || m === 2) {
      if (m === 1) yaw = Math.PI * (1 + rand(6) / 10);
      if ((i === 0 && m === 2) || i === 3 || (m === 1 && i === 2)) screen();
      if (i === 3) {
        stone(p(2, 3), p(4, 3, 2));
        stone(p(-2, 3), p(-2, 6, 2));
      }
      if (i === 1) {
        stone(p(-4, 4), p(-1, 4, 2));
        if (m === 2) stone(p(1, 4), p(4, 4, 2));
        else block("stone_slab", p(0, 4));
        at = p(0, 8);
      }
      if (i === 2) {
        stone(p(2, 2), p(2, 7, 2));
        if (m === 2) stone(p(-2, 2), p(-2, 7, 2));
      }
      if (i === 4) {
        stone(at);
        at = { ...at, y: 1 };
      }
      if (i === 5) {
        spawn.y = 1;
        stone(p(-3, -1), p(3, 5));
        if (m === 2) {
          stone(p(-2, 10), p(2, 11));
          for (const a of [-2, 2]) stone(p(a, 6), p(a, 9));
          at = p(0, 8);
        }
      }
      if (i === 6) {
        stone(p(-3, 3), p(0, 3, 2));
        stone(p(0, 6), p(3, 6, 2));
      }
    }
    if (m === 3) {
      drop(p(2, 3), i === 1 ? "raw_copper" : "dirt", i === 3 ? 7 : 1);
      if (i >= 2) drop(p(-2, 4), "coal");
    }
    if (m === 4) {
      if (i === 0) block("water", p(-2, 4), p(2, 10));
      if (i === 1 || i === 2) {
        stone(p(side, 6), p(side, 10));
        at = { ...at, y: 1 };
        if (i === 1) stone(p(-2, 5), p(2, 6));
      }
      if (i === 3) stone(p(-2, 2, 2), p(2, 9, 2));
      if (i === 4) block("oak_leaves", p(-1, 4), p(1, 4, 1));
      if (i === 5) block("magma_block", p(-1, 4), p(1, 4));
      if (i === 6) at = p(4, 8);
    }
    if (m === 5 && i <= 1) {
      yaw = i === 0 ? Math.PI : Math.PI / 2;
      at = i === 0 ? p(0, 5) : p(3, 7);
    }
    if (m === 5 && i === 2) {
      at = p(side, 7);
      block("water", p(side, 9, 1));
    }
    if (m === 5 && i === 4) {
      // First see an item through a gap, then reach it from behind a barrier.
      stone(p(-3, 4), p(-1, 4, 2));
      stone(p(1, 4), p(3, 4, 2));
      at = p(0, 8);
    }
    if (m === 5 && i === 5) stone(p(-2, 1), p(-2, 6, 2));
    drop(at, item, n);
    if (m === 3 && i === 4) drop(p(-4, 2), item, 2);
    goal("pickup", at, item, n, {
      safe: m === 4 && i === 5,
      exact: m === 3 && i === 4,
      reacquire: m === 5 && i === 4,
    });
    if ((m === 3 && i >= 5) || (m === 5 && i >= 3)) {
      const name = i === 5 && m === 3 ? item : "diamond";
      drop(p(-4, 3), name);
      goal("pickup", p(-4, 3), name, 1, { ordered: m === 5 && i === 5 });
      if (i === 6 && m === 5) {
        drop(p(4, 4), "stick", 2);
        goal("pickup", p(4, 4), "stick", 2);
      }
    }
  }
  if (stage === "3K") {
    const animal =
      m === 2
        ? "sheep"
        : m === 3
          ? ["cow", "cow", "sheep", "pig", "chicken", "pig", "cow"][i]
          : m === 4
            ? ["cow", "cow", "sheep", "cow", "pig", "cow", "sheep"][i]
            : (m === 5 && i === 1) || (m === 0 && i === 1)
              ? "sheep"
              : "cow";
    const pen =
      (m === 4 && (i === 0 || i === 3)) ||
      (m === 1 && i === 4) ||
      (m === 5 && i === 4);
    const at = pen
      ? p(0, 7)
      : m === 0 && i === 4
        ? p(0, 6, 1)
        : i === 0 || (i === 2 && m !== 4)
          ? near
          : far;
    if (at.y) stone(p(0, 6));
    if ((m === 0 && i === 5) || (m === 5 && i === 0)) screen(2);
    if (m === 2 && i === 3) stone(p(-1, 5), p(1, 5, 1));
    if (m === 2 && i === 4) {
      stone(p(-2, 5), p(-2, 9));
      stone(p(2, 5), p(2, 9));
    }
    if (m === 5 && i === 1) screen(4);
    if (m === 0 && (i === 1 || i === 6)) yaw = Math.PI;
    if (pen) {
      block("oak_fence", p(-2, 5), p(-2, 9));
      block("oak_fence", p(2, 5), p(2, 9));
      block("oak_fence", p(-2, 9), p(2, 9));
      block("oak_fence", p(-2, 5), p(2, 5));
      activate(p(0, 5), "oak_fence_gate");
    }
    const mob = (type: string, position: Point) =>
      bp.entities.push({ type, position, count: 1 });
    mob(animal, at);
    const milk = () => goal("milk", at, "bucket", 1, { animal: "cow" });
    const shear = () => goal("shear", at, "shears", 1, { animal: "sheep" });
    const feed = () =>
      goal(
        "feed",
        at,
        animal === "chicken"
          ? "wheat_seeds"
          : animal === "pig"
            ? "carrot"
            : "wheat",
        1,
        { animal },
      );
    if (m === 0)
      goal("focus", at, "", i === 2 ? 5 : 2, {
        animal,
        hidden: i === 5 || i === 6,
        reacquire: i === 6,
      });
    if (m === 1) {
      milk();
      if (i === 6) milk();
      if (i === 3 || i === 5) mob(i === 3 ? "cow" : "pig", p(-3, 6));
    }
    if (m === 2) {
      shear();
      if (i >= 5) {
        mob("sheep", p(-3, 6));
        if (i === 5) goal("equip", spawn, "wheat");
        shear();
      }
    }
    if (m === 3) {
      feed();
      if (i === 5 || i === 6) mob(i === 5 ? "cow" : animal, p(3, 6));
      if (i === 6) feed();
    }
    if (m === 4) {
      if (i === 6) screen(4);
      if (i === 4 || i === 5) mob("sheep", p(3, 6));
      if (i === 5) block("oak_fence", p(2, 3), p(2, 10));
      if ([1, 2, 5].includes(i))
        goal("lead", p(0, 1), animal === "pig" ? "carrot" : "wheat", 1, {
          animal,
          animalStart: at,
          separate: i === 5,
        });
      else feed();
    }
    if (m === 5) {
      if (i === 1) shear();
      else {
        if (i === 6 || i === 4) feed();
        milk();
        if (i === 2 || i === 3) {
          if (i === 2) {
            mob("chicken", p(-2, 5));
            goal("feed", p(-2, 5), "wheat_seeds", 1, { animal: "chicken" });
          } else feed();
        }
        if (i >= 5) {
          mob("sheep", p(-3, 6));
          shear();
        }
      }
    }
    if (m === 1 && i === 3) objectives[0].animalStart = at;
    if (m === 5 && i === 0) objectives[0].hidden = true;
    const stock = objectives.filter((o) => o.animal && o.item);
    if (m === 3 && i === 0) put("carrot");
    if (m === 2 && i === 5) put("wheat");
    for (const name of new Set(stock.map((a) => a.item)))
      put(
        name,
        name === "shears" ? 1 : stock.filter((a) => a.item === name).length,
        i === 0 ? 5 : undefined,
      );
  }
  if (stage === "3L") {
    const deep = i === 3 || m > 1 ? 2 : 1;
    spawn.y = deep;
    stone(point(0, 0, z - 1), point(17, deep - 1, 17));
    block("water", point(0, 0, z - 10), point(17, deep - 1, z - 2));
    stone(point(0, 0, 0), point(17, deep - 1, z - 11));
    const boat = ["oak_boat", "spruce_boat", "birch_boat", "jungle_boat"][
      i === 0 ? 0 : rand(4)
    ];
    put(boat);
    if (m === 0 && i === 5) yaw = Math.PI;
    if (m === 0 && i === 1) {
      stone(p(-1, 2), p(1, 2));
      spawn.z--;
    }
    if (m === 0 && i === 2) stone(p(-3, 6), p(3, 6));
    if (m === 0 && i === 6) stone(p(-1, 2, deep), p(0, 2, deep + 1));
    const launch = p(
      m === 0 && i === 6
        ? 3
        : m === 1 && i === 4
          ? 2
          : (m === 1 && i === 5) || i === 4
            ? 1
            : side,
      m === 1 && i === 1 ? 4 : 3,
      deep - 1,
    );
    goal("launch", launch, boat);
    if (m === 1 && i === 3) walk(p(0, 1, deep));
    if (m === 1 && i === 2) walk(p(0, 2, deep - 1), false, true);
    if (m > 0) goal("mount", launch);
    const pier = (a: number, b: number, c: number, d: number) =>
      stone(p(a, b, deep - 1), p(c, d, deep));
    if ((m === 0 && i === 4) || (m === 1 && i === 5)) {
      pier(-3, 2, -1, 4);
      pier(3, 2, 4, 4);
      if (m === 1) {
        // Block direct boarding, never the launch water or the hull.
        stone(p(0, 1, deep), p(0, 1, deep + 1));
      }
    }
    const sail = (a: number, b: number, stop = false, reverse = false) =>
      goal("sail", p(a, b, deep), "", 1, { stop, reverse });
    const leave = () => goal("dismount", launch);
    if (m === 1 && i === 6) {
      leave();
      goal("mount", launch);
    }
    if (m === 2) {
      if (i === 4) {
        sail(0, 7);
        sail(0, 4, false, true);
      } else {
        if (i === 6) sail(2, 5);
        sail(
          i === 3 ? -3 * dir : i === 5 ? 3 : 0,
          [5, 6, 9, 6, 4, 8, 9][i],
          i === 1,
        );
      }
    }
    if (m === 3) {
      if (i === 0 || i === 4) {
        pier(-4, 5, -2, i === 0 ? 8 : 5);
        pier(2, 5, 4, i === 0 ? 8 : 5);
      }
      if (i === 1 || i === 2 || i === 3) {
        pier(i === 2 ? -1 : -4, 6, 0, i === 3 ? 8 : 6);
        sail(2, 6);
      }
      if (i === 5) {
        pier(-4, 5, 0, 5);
        pier(0, 8, 4, 8);
        sail(2, 5);
        sail(-2, 8);
      }
      sail(0, 10);
    }
    if (m >= 4) {
      if (m === 4 && i === 2) sail(side, 7);
      if (m === 5 && i === 0) sail(-2, 6);
      if (m === 5 && i === 6) {
        pier(-1, 5, 1, 5);
        sail(-3, 6);
      }
      if ((i === 1 && m === 4) || (i === 4 && m === 5)) {
        pier(-4, 8, -2, 10);
        pier(2, 8, 4, 10);
      }
      if (m === 5 && i === 2) {
        pier(-1, 6, 1, 6);
        sail(3, 6);
      }
      if (m === 4 && i === 5) sail(3, 7);
      if (m === 5 && (i === 3 || i === 5)) {
        sail(-2, 6, true);
        if (i === 5) {
          leave();
          goal("mount", launch);
        }
      }
      sail(0, 10, i === 1 || i === 3);
      const back = i === 6 || (m === 5 && i === 1);
      if ((m === 4 && i === 4) || (m === 5 && i === 3)) {
        leave();
        goal("mount", launch);
        sail(0, 2);
      } else if (back) {
        if (m === 5 && i === 6) sail(3, 5);
        sail(0, 2);
      }
      leave();
      const home = back || (m === 4 && i === 4) || (m === 5 && i === 3);
      if (m === 4 && i === 3) stone(p(-2, 12, deep), p(2, 12, deep));
      walk(p(0, home ? 0 : 12, deep + Number(m === 4 && i === 3)));
      if (m === 4 && i === 3) objectives.at(-1)!.minHeight = deep + 1;
    }
  }
  const branch = (stage +
    "." +
    ("FGHI".includes(stage[1]) && m >= 3 ? 2 : 1)) as NetworkId;
  const first = objectives[0];
  if (!first) throw Error("Empty player exercise");
  return {
    session,
    arena,
    setup,
    targets: objectives.map((o) => o.at),
    item: first.item,
    output: first.item,
    quantity: first.count,
    yaw,
    operations: playerOperations[stage],
    player: { lesson, seed, partition, objectives, branch },
  };
}
