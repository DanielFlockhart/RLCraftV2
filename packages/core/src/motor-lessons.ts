import type { ArenaSpec } from "./index.js";
import type { SkillSession } from "./phase3.js";
import { moduleExercise, skillSample } from "./skill-sampling.ts";

export const motorModules = [
  "Fundamental movement",
  "Camera control",
  "Directional coordination",
  "Speed and momentum",
  "Jumping and landing",
  "Precision and sneaking",
  "Environmental movement",
  "Integrated motor mastery",
];
export const motorCode = (i: number) =>
  "ABCDEFGH"[Math.floor(i / 12)] + String((i % 12) + 1).padStart(2, "0");
export const motorNames = [
  "Remain stationary|First steps|Short walk|Extended walk|Walk backwards|Strafe left|Strafe right|Forward diagonal|Backward diagonal|Stop on command|Randomised movement|Movement examination",
  "Stable view|Small left turn|Small right turn|Quarter turn|Half turn|Large rotation|Look upwards|Look downwards|Combined rotation|Fine adjustment|Moving target|Camera examination",
  "Walk and look|Turn while walking|Face and approach|Face and retreat|Left tracking strafe|Right tracking strafe|Circle clockwise|Circle anticlockwise|Independent viewing|Reverse direction|Target switching|Coordination examination",
  "Initiate sprint|Maintain sprint|Cancel sprint|Sprint and stop|Short acceleration|Controlled approach|Reverse momentum|Sprint turning|Variable speed|Match target speed|Emergency stop|Momentum examination",
  "Stationary jump|Forward jump|Backward jump|Lateral jump|Step ascent|Barrier clearance|Sprint jump|Short gap|Extended gap|Controlled landing|Repeated jumps|Jumping examination",
  "Initiate sneak|Sneak movement|Small adjustment|Block centring|Edge approach|Edge holding|Backwards edging|Narrow platform|Precision turn|Precision landing|Alignment|Precision examination",
  "Shallow water|Deep water|Swim forward|Ascend in water|Descend in water|Exit water|Ladder ascent|Ladder descent|Ice movement|Soul sand movement|Controlled drop|Environmental examination",
  "Turn, approach and stop|Sprint, jump and stop|Strafe and track|Retreat and turn|Precision approach|Surface transition|Unexpected displacement|Orientation recovery|Interrupted movement|Random motor commands|Continuous mixed practice|Final examination",
].flatMap((s) => s.split("|"));
export const motorGoals = [
  "Hold still for 20 ticks|Walk 2 blocks|Walk 5 blocks|Walk 15 blocks|Back up without turning|Move left without turning|Move right without turning|Combine forward and strafe|Combine back and strafe|Brake on the stop signal|Follow a variable direction",
  "Hold yaw and pitch for 20 ticks|Turn 15° left|Turn 15° right|Rotate 90°|Rotate 180°|Turn 270° in the requested direction|Raise pitch|Lower pitch|Correct both angles|Hold within 2°|Track the moving sight for 20 ticks",
  "Maintain heading while walking|Turn without losing speed|Face the goal and approach|Back away facing the marker|Strafe left facing the marker|Strafe right facing the marker|Trace a clockwise circle facing its centre|Circle anticlockwise facing inwards|Travel sideways with an independent viewing angle|Reverse at the signal|Acquire both markers in order",
  "Reach sprint speed|Sustain sprint for 12 blocks|Return to walking speed|Brake after a sprint|Accelerate over 2 blocks|Slow before stopping|Reverse your momentum after a sprint|Sprint around a corner|Alternate walk, sprint and walk|Match the moving marker's speed|Brake after an unpredictable sprint signal",
  "Jump and land in place|Jump forwards|Jump backwards|Jump sideways|Land one block higher|Clear the wall in the air|Take off while sprinting|Clear one missing block|Clear two missing blocks|Land inside a quarter block|Complete three distinct jumps",
  "Hold sneak for 10 ticks|Walk while sneaking|Move half a block|Stop at block centre|Approach the edge safely|Hold the edge for 20 ticks|Back towards the edge sneaking|Stay on the narrow strip|Turn 90° without drifting|Land on the single block|Align with the block face",
  "Cross the shallows|Float at the surface for 20 ticks|Swim horizontally|Surface from depth|Dive to the lower marker|Return to dry ground|Climb the ladder|Descend the ladder|Brake after sliding on ice|Walk across soul sand|Drop safely without jumping",
  "Turn then approach and brake|Sprint jump then brake|Strafe while following a moving sight|Retreat then turn around|Approach diagonally and stop facing the block|Cross ice and soul sand|Recover from lateral displacement|Reorient after a forced turn|Stop and resume on cue|Execute three seeded commands|Combine sprint, jump, sneak and aim without reset",
].flatMap((s) => [...s.split("|"), "Pass a frozen review of this module"]);
motorGoals[95] = "Cover all 88 exercises, scoring at least 80% in every module";

export function motorStep(
  step: number,
  n: number,
  seed: number,
  mixed = false,
) {
  return moduleExercise(step, n, seed, 12, motorModules.length, mixed);
}
export function motorSample(
  s: SkillSession,
  seed: number,
  episode: number,
  agents: number,
  frozen: boolean,
) {
  const sample = skillSample(s, seed, episode, agents, frozen);
  const step = sample.step;
  const lesson = motorStep(step, sample.ordinal, seed, s.mixed);
  const paired =
    !s.mixed &&
    s.step === 1 &&
    sample.partition === "train" &&
    s.rehearsal?.includes(0);
  // Reserve a distinct strip of each cell for each evaluation partition.
  return motorCourse(
    lesson,
    paired
      ? (seed ^ Math.imul(sample.trial.evolution + 1, 0x9e3779b9)) >>> 0
      : sample.key(lesson),
    frozen ? 2 : sample.held ? 1 : 0,
  );
}

export type Command = {
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  mode: string;
  hold: number;
  radius: number;
  speed: number;
  turn?: number;
};
export type MotorTask = {
  lesson: number;
  commands: Command[];
  sign: number;
  startYaw: number;
  delay: number;
};
export function motorCourse(
  lesson: number,
  key: number,
  partition?: 0 | 1 | 2,
) {
  const code = motorCode(lesson);
  if (!motorNames[lesson] || lesson % 12 === 11)
    throw Error("Expected a practical motor lesson");
  const rand = (n: number) => {
    key = (Math.imul(key, 1664525) + 1013904223) >>> 0;
    return Math.floor((key / 4294967296) * n);
  };
  const sign = rand(2) ? 1 : -1,
    side = rand(2) ? 1 : -1,
    delay = 6 + rand(6);

  const origin = sign === 1 ? 8 : 23,
    mid = 7 + (partition ?? rand(3));
  const regions: ArenaSpec["blueprint"]["regions"] = [];
  const point = (x: number, y: number, z: number) => ({
    x: origin + x * sign,
    y,
    z: mid + z * sign,
  });
  function box(
    a: number,
    b: number,
    y: number,
    h: number,
    block = "stone",
    l = -4,
    r = 4,
  ) {
    const p = point(a, y, l),
      q = point(b, h, r);
    regions.push({
      from: { x: Math.min(p.x, q.x), y, z: Math.min(p.z, q.z) },
      to: { x: Math.max(p.x, q.x), y: h, z: Math.max(p.z, q.z) },
      block: "minecraft:" + block,
    });
  }
  let level = 2,
    startYaw = (-sign * Math.PI) / 2;
  const commands: Command[] = [];
  function go(
    x: number,
    z = 0,
    mode = "walk",
    yaw = 0,
    y = 0,
    pitch = 0,
    hold = 1,
    radius = 0.6,
    speed = 0.215,
  ) {
    commands.push({
      x: x * sign,
      z: z * sign,
      mode,
      yaw: (-sign * Math.PI) / 2 + yaw,
      y,
      pitch,
      hold,
      radius,
      speed,
    });
  }
  const stop = (x: number, z = 0, yaw = 0) =>
    go(x, z, "stop", yaw, 0, 0, 5, 0.25, 0);
  const turn = (angle: number, pitch = 0, x = 0, z = 0) =>
    go(x, z, "aim", angle, 0, pitch, 5, 0.2, 0);
  const sprint = (x: number, z = 0, a = 0) =>
    go(x, z, "sprint", a, 0, 0, 1, 0.55, 0.28);
  const j = (x: number, y = 0, z = 0, mode = "jump") =>
    go(x, z, mode, 0, y, 0, 1, 0.55, mode === "sprintJump" ? 0.28 : 0.215);
  const d = 4 + rand(3),
    pi = Math.PI;
  box(-8, 8, 0, 1, "stone", -7, 7);
  if (
    !code.startsWith("F") ||
    !["F05", "F06", "F07", "F08", "F10"].includes(code)
  )
    box(8, 16, 0, 1, "stone", -7, 7);
  switch (code) {
    case "A01":
      go(0, 0, "still", 0, 0, 0, 20, 0.05, 0);
      break;
    case "A02":
      go(2);
      break;
    case "A03":
      go(5);
      break;
    case "A04":
      go(15);
      break;
    case "A05":
      go(-d);
      break;
    case "A06":
      go(0, -d);
      break;
    case "A07":
      go(0, d);
      break;
    case "A08":
      go(4, 4 * side);
      break;
    case "A09":
      go(-4, 4 * side);
      break;
    case "A10":
    case "D11":
    case "H09":
      if (code === "D11") sprint(2 + rand(4));
      else go(2 + rand(4));
      stop(commands[0].x * sign + 0.45);
      if (code === "H09") go(9);
      break;
    case "A11":
      go(side * d, rand(3) * 3 - 3);
      break;
    case "B01":
      go(0, 0, "aim", 0, 0, 0, 20, 0.1, 0);
      break;
    case "B02":
      turn(pi / 12);
      break;
    case "B03":
      turn(-pi / 12);
      break;
    case "B04":
      turn((side * pi) / 2);
      break;
    case "B05":
      turn(pi);
      break;
    case "B06":
      turn(side * 1.5 * pi);
      commands[0].turn = side * 1.5 * pi;
      break;
    case "B07":
      turn(0, 0.4 + rand(6) * 0.1);
      break;
    case "B08":
      turn(0, -0.4 - rand(6) * 0.1);
      break;
    case "B09":
      turn(side * 1.3, 0.55);
      break;
    case "B10":
      turn(side * (0.07 + 0.01 * rand(7)), 0.06);
      break;
    case "B11":
      go(0, 0, "track", 0, 0, 0, 20, 0.2, 0);
      break;
    case "C01":
      go(d);
      break;
    case "C02":
    case "D08": {
      const m = code === "D08" ? sprint : go;
      m(4);
      if (code === "D08") sprint(7, 3 * side, (-side * pi) / 4);
      else go(7, 3 * side, "walk", (-side * pi) / 4);
      break;
    }
    case "C03":
    case "H01":
      startYaw += side * (1 + rand(5) * 0.35);
      turn(0);
      go(d);
      if (code === "H01") stop(d + 0.45);
      break;
    case "C04":
      go(-d, 0, "face");
      break;
    case "C05":
    case "C06":
    case "H03":
      go(0, code === "C05" ? -d : d, "face");
      break;
    case "C07":
    case "C08":
      for (let i = 1; i <= 16; i++) {
        const a = ((i * pi) / 8) * (code === "C07" ? 1 : -1);
        go(3 - 3 * Math.cos(a), -3 * Math.sin(a), "orbit");
      }
      break;
    case "C09":
      go(0, d * side, "walk", (side * pi) / 6);
      break;
    case "C10":
    case "D07":
      if (code === "D07") sprint(d);
      else go(d);
      go(-2);
      break;
    case "C11":
      turn(0.65);
      turn(-0.75);
      break;
    case "D01":
      sprint(3);
      break;
    case "D02":
      sprint(12);
      break;
    case "D03":
      sprint(4);
      go(8);
      break;
    case "D04":
      sprint(d);
      stop(d + 0.6);
      break;
    case "D05":
      sprint(2);
      break;
    case "D06":
      sprint(4);
      go(7);
      stop(8);
      break;
    case "D09":
      go(3);
      sprint(7);
      go(11);
      break;
    case "D10":
      go(0, 0, "pace", 0, 0, 0, 20, 0.6, 0.15 + rand(3) * 0.03);
      break;
    case "E01":
      j(0);
      break;
    case "E02":
      j(3);
      break;
    case "E03":
      j(-3);
      break;
    case "E04":
      j(0, 0, side * 3);
      break;
    case "E05":
      box(2, 6, 2, 2);
      j(3, 1);
      break;
    case "E06":
      box(3, 3, 2, 2, "stone", -7, 7);
      j(5);
      break;
    case "E07":
    case "H02":
      j(5, 0, 0, "sprintJump");
      if (code === "H02") stop(5.5);
      break;
    case "E08":
    case "E09":
      box(2, code === "E08" ? 2 : 3, 0, 1, "air", -7, 7);
      j(code === "E08" ? 3 : 4);
      break;
    case "E10":
      j(3);
      commands[0].radius = 0.25;
      break;
    case "E11":
      j(3);
      j(6);
      j(9);
      break;
    case "F01":
    case "F02":
      go(
        code === "F01" ? 0 : 3,
        0,
        "sneak",
        0,
        0,
        0,
        code === "F01" ? 10 : 2,
        0.25,
        0.065,
      );
      break;
    case "F03":
      stop(0.5);
      commands[0].radius = 0.1;
      break;
    case "F04":
      stop(d);
      break;
    case "F05":
    case "F06":
    case "F07": {
      const dir = code === "F07" ? -1 : 1;
      box(dir > 0 ? 4 : -8, dir > 0 ? 8 : -4, 0, 1, "air", -7, 7);
      go(dir * 3.42, 0, "sneak", 0, 0, 0, code === "F06" ? 20 : 5, 0.15, 0.065);
      break;
    }
    case "F08":
      box(-8, 8, 0, 1, "air", -7, 7);
      box(-1, 8, 0, 1, "stone", 0, 0);
      go(7);
      break;
    case "F09":
      box(-1, 1, 0, 1, "air", -1, 1);
      box(0, 0, 0, 1, "stone", 0, 0);
      turn((side * pi) / 2);
      break;
    case "F10":
      box(2, 8, 0, 1, "air", -7, 7);
      box(4, 4, 0, 1, "stone", 0, 0);
      j(4);
      commands[0].radius = 0.25;
      break;
    case "F11":
    case "H05":
      {
        const z = code === "H05" ? side * 2 : 0;
        box(d + 1, d + 1, 2, 3, "stone", z, z);
        stop(d, z);
      }
      break;
    case "G01":
      box(2, 5, 2, 2, "water");
      go(7, 0, "wade");
      break;
    case "G02":
    case "G03":
    case "G04":
    case "G05":
    case "G06": {
      box(1, 7, 0, 3, "water");
      if (code === "G04") {
        level = 0;
        box(0, 0, 0, 1, "air", 0, 0);
      }
      const y = code === "G05" ? -1.5 : code === "G06" ? 0 : 2.5 - level;
      go(
        code === "G06" ? 9 : code === "G03" ? 6 : 3,
        0,
        "water",
        0,
        y,
        0,
        code === "G02" ? 20 : 2,
        0.85,
      );
      break;
    }
    case "G07":
    case "G08": {
      const down = code === "G08";
      level = down ? 5 : 2;
      const z = 1;
      regions.push(
        {
          from: { x: origin - 1, y: 2, z: mid + z + 1 },
          to: { x: origin + 1, y: 6, z: mid + z + 1 },
          block: "minecraft:stone",
        },
        {
          from: { x: origin, y: 2, z: mid + z },
          to: { x: origin, y: 6, z: mid + z },
          block: "minecraft:ladder",
        },
      );
      if (down) box(-1, 1, 2, 4, "stone", 0, 0);
      startYaw = pi;
      go(0, z * sign, "ladder", startYaw + (sign * pi) / 2, down ? -3 : 3);
      break;
    }
    case "G09":
    case "G10":
    case "H06":
      box(1, 5, 1, 1, code === "G10" ? "soul_sand" : "ice");
      if (code === "H06") box(6, 9, 1, 1, "soul_sand");
      stop(code === "H06" ? 11 : 7);
      break;
    case "G11":
      box(2, 8, 0, 1, "air");
      go(4, 0, "drop", 0, -2);
      break;
    case "H04":
      go(-3);
      turn(pi, 0, -3);
      break;
    case "H07":
    case "H08":
      go(6, 0, "recover");
      stop(6);
      break;
    case "H10":
      go(d);
      go(d, 3 * side);
      turn((side * pi) / 2, 0, d, 3 * side);
      break;
    case "H11":
      sprint(3);
      j(6);
      go(8, 0, "sneak", 0, 0, 0, 3, 0.25, 0.065);
      turn(side * 0.75, 0, 8);
      break;
    default:
      throw Error("Missing exercise " + code);
  }
  // Flat movement exercises rotate the entire coordinate frame, while
  // terrain lessons keep obstacles axis-aligned with the cell.
  if (code.startsWith("A") && code !== "A04") {
    const offset = (rand(201) - 100) / 300;
    startYaw += offset;
    for (const c of commands) {
      const { x, z } = c;
      c.x = x * Math.cos(offset) + z * Math.sin(offset);
      c.z = z * Math.cos(offset) - x * Math.sin(offset);
      c.yaw += offset;
    }
  }
  if (code.startsWith("B")) {
    const offset = (rand(360) * Math.PI) / 180;
    startYaw += offset;
    for (const c of commands) c.yaw += offset;
  }
  const arena: ArenaSpec = {
    origin: { x: 27000, y: -60, z: 27000 },
    layout: "individual",
    columns: 8,
    gap: 6,
    resetEachEpisode: true,
    blueprint: {
      width: 32,
      depth: 17,
      height: 8,
      spawn: point(0, level, 0),
      floor: "minecraft:stone",
      walls: "minecraft:barrier",
      roof: "minecraft:barrier",
      regions,
      containers: [],
      entities: [],
    },
  };
  const motorTask: MotorTask = { lesson, commands, sign, startYaw, delay };
  return {
    arena,
    motorTask,
    yaw: startYaw,
    targets: commands.map((c) => ({
      x: origin + c.x,
      y: level + c.y,
      z: mid + c.z,
    })),
  };
}
