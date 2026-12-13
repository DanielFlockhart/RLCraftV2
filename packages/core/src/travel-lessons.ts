import { moduleExercise } from "./skill-sampling.ts";
import type { ArenaPoint, ArenaSpec } from "./index.js";

export const travelModules = [
  "Coordinate navigation",
  "Routes and obstacles",
  "Elevation and terrain",
  "Precision and gaps",
  "Water and surfaces",
  "Survival navigation",
];
export const travelNames = [
  "Straight-line travel",
  "Random heading",
  "Short-distance travel",
  "Long-distance travel",
  "Diagonal travel",
  "Reverse direction",
  "Precision arrival",
  "Navigation examination",
  "Two waypoints",
  "Multiple waypoints",
  "Sharp corners",
  "Single wall",
  "Offset openings",
  "Staggered walls",
  "Dead ends",
  "Obstacle examination",
  "Single-block ascent",
  "Repeated ascent",
  "Controlled descent",
  "Uneven ground",
  "Staircases",
  "Hills",
  "Valleys and ridges",
  "Terrain examination",
  "Wide bridges",
  "Narrow bridges",
  "L-shaped ledges",
  "Single-block gaps",
  "Two-block gaps",
  "Platform landing",
  "Consecutive jumps",
  "Precision examination",
  "Shallow water",
  "Deep water",
  "Water entry",
  "Shore recovery",
  "Raised banks",
  "Water obstacles",
  "Slippery and slow surfaces",
  "Environmental examination",
  "Collision recovery",
  "Pit recovery",
  "Blocked destination",
  "Safe route selection",
  "Forest navigation",
  "Cave navigation",
  "Local exploration",
  "Final examination",
];
export const travelCode = (i: number) =>
  "ABCDEF"[Math.floor(i / 8)] + String((i % 8) + 1).padStart(2, "0");
export const practiceSteps = travelNames
  .map((_, i) => i)
  .filter((i) => i % 8 !== 7);
export function travelStep(
  step: number,
  ordinal: number,
  seed: number,
  mixed = false,
) {
  return moduleExercise(step, ordinal, seed, 8, travelModules.length, mixed);
}
export interface TravelTask {
  lesson: number;
  radius: number;
  precision: boolean;
  water: boolean;
  explore: boolean;
  safe: boolean;
}
// Reserve physical courses across all seeds. A different starting yaw alone
// must never make a training course eligible for a frozen evaluation.
export function reservedCourse(
  lesson: number,
  seed: number,
  partition: "train" | "held" | "frozen",
) {
  const bucket = { train: 0, held: 1, frozen: 2 }[partition];
  for (let attempt = 0; attempt < 256; attempt++) {
    const course = travelCourse(
      lesson,
      (seed + Math.imul(attempt, 0x9e3779b9)) >>> 0,
    );
    const key = JSON.stringify([course.arena.blueprint, course.targets]);
    let hash = 2166136261;
    for (let i = 0; i < key.length; i++)
      hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
    if ((hash >>> 0) % 3 === bucket) return course;
  }
  throw Error("No matching travel layout for " + travelCode(lesson));
}

export function travelCourse(lesson: number, seed: number) {
  let state = seed >>> 0;
  const rand = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  };
  rand(1);
  const flip = rand(2),
    swap = rand(2),
    mirror = rand(2);
  const point = (x: number, y: number, z: number): ArenaPoint => {
    if (flip) x = 17 - x;
    if (mirror) z = 17 - z;
    return swap ? { x: z, y, z: x } : { x, y, z };
  };
  const regions: ArenaSpec["blueprint"]["regions"] = [];
  function box(
    x: number,
    y: number,
    z: number,
    X: number,
    Y: number,
    Z: number,
    block = "stone",
  ) {
    if (x > X || y > Y || z > Z) return;
    const a = point(x, y, z),
      b = point(X, Y, Z);
    regions.push({
      from: { x: Math.min(a.x, b.x), y, z: Math.min(a.z, b.z) },
      to: { x: Math.max(a.x, b.x), y: Y, z: Math.max(a.z, b.z) },
      block: "minecraft:" + block,
    });
  }
  const s = 1 + rand(2),
    t = 14 + rand(3),
    z = 5 + rand(7),
    mid = 7 + rand(3);
  const side = z < 9 ? 14 + rand(2) : 2 + rand(2);
  let spawn = point(s, 2, z),
    targets = [point(t, 2, z)];
  const floor = (a: number, b: number, h: number, block = "stone") =>
    box(a, 0, 0, b, h - 1, 17, block);
  const wall = (x: number, gap: number, width = 1) => {
    box(x, 2, 0, x, 5, gap - width - 1);
    box(x, 2, gap + width + 1, x, 5, 17);
  };
  const pad = (a: number, b: number, w = 1) => box(a, 0, z - w, b, 1, z + w);
  const precision = lesson === 6 || lesson === 29;
  const water = lesson >= 32 && lesson <= 37;
  const task: TravelTask = {
    lesson,
    precision,
    water,
    explore: lesson === 46,
    safe: lesson === 43 || lesson === 18,
    radius: precision ? 0.45 : lesson >= 24 && lesson < 31 ? 0.65 : 1.15,
  };
  floor(0, 17, 2);
  switch (lesson) {
    case 0:
    case 1:
    case 5:
      targets = [point(7 + rand(7), 2, z)];
      break;
    case 2:
      targets = [point(s + 2 + rand(3), 2, z + rand(3) - 1)];
      break;
    case 3:
      spawn = point(rand(2), 2, 1 + rand(4));
      targets = [point(16 + rand(2), 2, 13 + rand(4))];
      break;
    case 4:
      targets = [point(mid + 2, 2, side)];
      break;
    case 6:
      break;
    case 8:
      targets = [point(mid, 2, side), ...targets];
      break;
    case 9:
      targets = [
        point(4, 2, z),
        point(mid, 2, side),
        point(t, 2, side),
        ...targets,
      ];
      break;
    case 10:
      targets = [
        point(mid, 2, z),
        point(mid, 2, side),
        point(t, 2, side),
        ...targets,
      ];
      break;
    case 11:
      box(mid, 2, z - 3, mid, 5, z + 3);
      break;
    case 12:
      wall(mid, side, 0);
      break;
    case 13:
      wall(5, side);
      wall(11, z);
      break;
    case 14:
    case 40:
    case 42: {
      const x = lesson === 40 ? s + 1 : mid;
      box(x, 2, z - 2, x, 5, z + 2);
      if (lesson !== 40)
        for (const d of [-2, 2]) box(x - 4, 2, z + d, x, 5, z + d);
      if (lesson === 42) wall(12, side);
      break;
    }
    case 16:
      floor(mid, 17, 3);
      targets = [point(t, 3, z)];
      break;
    case 17:
    case 20: {
      const stride = lesson === 17 ? 2 : 1;
      for (let i = 0; i < 3; i++)
        floor(
          mid - 2 + i * stride,
          17,
          3 + i,
          lesson === 20 ? "oak_planks" : "stone",
        );
      targets = [point(t, 5, z)];
      break;
    }
    case 18:
      floor(0, mid, 3);
      floor(0, mid - 3, 4);
      spawn = point(s, 4, z);
      break;
    case 19:
      for (let x = 4; x < 14; x += 2) box(x, 2, rand(5), x, 2, 12 + rand(6));
      targets = [point(mid, mid % 2 === 0 ? 3 : 2, z), ...targets];
      break;
    case 21:
    case 22: {
      const h = lesson === 21 ? [3, 4, 5, 4, 3] : [3, 4, 3, 2, 3, 4, 3];
      h.forEach((v, i) => floor(3 + i, 3 + i, v));
      break;
    }
    case 24:
    case 25:
    case 26:
    case 27:
    case 28:
    case 29:
    case 30: {
      box(0, 0, 0, 17, 1, 17, "air");
      pad(0, 4);
      pad(t - 1, 17);
      if (lesson === 26) {
        pad(5, mid, 0);
        box(mid, 0, Math.min(z, side), mid, 1, Math.max(z, side));
        box(mid, 0, side, t, 1, side);
        targets = [point(mid, 2, z), point(mid, 2, side), point(t, 2, side)];
      } else if (lesson === 29) {
        pad(5, mid - 1);
        pad(mid + 1, mid + 1, 0);
        targets = [point(mid + 1, 2, z)];
      } else if (lesson === 30) {
        pad(6, 8);
        pad(10, 11);
        pad(13, t);
      } else if (lesson >= 27) {
        pad(5, mid - 1);
        pad(mid + (lesson === 28 ? 2 : 1), t);
      } else pad(5, t, lesson === 24 ? 1 : 0);
      break;
    }
    case 32:
    case 33:
    case 34:
    case 35:
    case 36:
    case 37: {
      const start = lesson === 35 ? 3 : 4 + rand(3),
        end = 11 + rand(2);
      box(start, lesson === 32 ? 1 : 0, 0, end, 1, 17, "water");
      if (lesson === 34) {
        floor(0, start - 1, 3);
        spawn = point(s, 3, z);
      }
      if (lesson === 35) {
        // Start on a small island with open water on every side.
        box(0, 0, 0, 2, 1, 17, "water");
        box(2, 0, z, 2, 1, z);
        spawn = point(2, 2, z);
      }
      if (lesson === 36) {
        // The high bank has a single low shelf leading to the raised landing.
        floor(end + 1, 17, 3);
        box(end + 1, 2, side - 1, end + 1, 2, side + 1, "air");
        targets = [point(t, 3, z)];
      }
      if (lesson === 37) box(mid, 0, z - 2, mid, 5, z + 2);
      break;
    }
    case 38:
      floor(4, mid, 2, "packed_ice");
      floor(mid + 1, 12, 2, "soul_sand");
      break;
    case 41: {
      spawn = point(s, 0, z);
      box(0, 0, z - 2, 5, 1, z + 2, "air");
      box(5, 0, z + 1, 5, 0, z + 1);
      break;
    }
    case 43:
      box(5, 0, 3, 12, 1, 14, "air");
      break;
    case 44:
      for (let x = 4; x <= 12; x += 2)
        for (let j = 0; j < 3; j++) {
          const a = j * 6 + rand(5);
          box(x, 2, a, x, 5, a, "oak_log");
        }
      break;
    case 45:
      box(0, 5, 0, 17, 5, 17);
      wall(5, side);
      wall(11, z);
      floor(7, 9, 3);
      break;
    case 46: {
      targets = [
        point(t, 2, 1 + rand(3)),
        point(t, 2, 14 + rand(3)),
        point(s, 2, 14 + rand(3)),
        point(s, 2, 1 + rand(3)),
      ];
      task.radius = 1.6;
      for (let x = 5; x <= 12; x++) {
        const a = 4 + rand(10);
        box(x, 2, a, x, 4, a);
      }
      break;
    }
    default:
      throw Error("Invalid locomotion exercise");
  }
  const arena: ArenaSpec = {
    origin: { x: 36000, y: -61, z: 36000 },
    layout: "individual",
    columns: 8,
    gap: 6,
    resetEachEpisode: true,
    blueprint: {
      width: 18,
      depth: 18,
      height: 8,
      floor: "minecraft:stone",
      walls: "minecraft:barrier",
      roof: "minecraft:air",
      spawn,
      regions,
      containers: [],
      entities: [],
    },
  };
  const forward = Math.atan2(spawn.x - targets[0].x, spawn.z - targets[0].z);
  const yaw =
    lesson === 0 || lesson === 40
      ? forward
      : lesson === 5
        ? forward + Math.PI
        : (rand(360) * Math.PI) / 180;
  return { arena, targets, yaw, travel: task };
}
