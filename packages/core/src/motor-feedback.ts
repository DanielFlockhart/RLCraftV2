import { motorCode, type MotorTask } from "./motor-lessons.js";
import type { ArenaPoint } from "./index.js";
export const motorKeys = [
  "forward",
  "back",
  "left",
  "right",
  "jump",
  "sprint",
  "sneak",
] as const;
const modes = [
  "still",
  "walk",
  "stop",
  "aim",
  "track",
  "face",
  "orbit",
  "sprint",
  "pace",
  "jump",
  "sprintJump",
  "sneak",
  "wade",
  "water",
  "ladder",
  "drop",
  "recover",
];
export const motorSensors = [
  "desired_forward",
  "desired_right",
  "desired_speed",
  "heading_error",
  "elevation_error",
  "rotation_remaining",
  "stop_radius",
  "speed_limit",
  "acceleration",
  "turn_rate",
  "pitch_rate",
  "edge_distance",
  "ground_clearance",
  "ice",
  "soul_sand",
  "ladder",
  "since_jump",
  "since_landing",
  "command_changed",
  "command_progress",
  ...motorKeys.map((k) => "previous_" + k),
  ...modes.map((k) => "objective_" + k),
];
export type MotorFailure =
  | "FELL"
  | "DRIFT"
  | "UNSTABLE"
  | "WRONG_DIRECTION"
  | "LOST_SPEED"
  | "OFF_CIRCLE"
  | "MISSED_LANDING"
  | "LATE_STOP"
  | "UNREQUESTED_JUMP"
  | "DIED";
export type MotorFrame = {
  position: ArenaPoint;
  yaw: number;
  pitch: number;
  ground: boolean;
  water: boolean;
  surface: string;
  ladder: boolean;
  clearance: number;
  edge: number;
  controls: Partial<Record<(typeof motorKeys)[number], boolean>>;
  vy: number;
  health: number;
};
const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
const clamp = (x: number) => Math.min(1, Math.max(-1, x));
export function motorTracker(task: MotorTask, spawn: ArenaPoint, revised = true) {
  const { lesson, commands, sign } = task,
    code = motorCode(lesson);
  let tick = 0,
    index = 0,
    age = 0,
    stable = 0,
    path = 0,
    rotation = 0,
    lastJump = -100,
    lastLand = -100,
    ground = true;
  let previous = { ...spawn },
    yaw = task.startYaw,
    pitch = 0,
    speed = 0,
    lastError = Infinity;
  let failure: MotorFailure | undefined,
    done = false,
    ice = false,
    soul = false,
    wet = false,
    climbed = false,
    air = false,
    sprintAir = false,
    takeoff = 0,
    peak = 0,
    over = false;
  let sprintTicks = 0,
    sneakTicks = 0,
    walkTicks = 0,
    reaction = 0,
    landingError = 0,
    alignedTicks = 0,
    moving = 0;
  let disturbed = false;
  let previousAlignment = 0;
  let bestDistance = Infinity,
    priorTurn = 0,
    approachTicks = 0;
  function sample(f: MotorFrame, initial = false) {
    const c = commands[index],
      m = c.mode,
      p = f.position,
      k = f.controls;
    const x = p.x - spawn.x,
      z = p.z - spawn.z,
      y = p.y - spawn.y;
    const dx = p.x - previous.x,
      dz = p.z - previous.z,
      v = Math.hypot(dx, dz),
      dyaw = wrap(f.yaw - yaw);

    if (!initial) {
      tick++;
      age++;
      rotation += dyaw;
      path += v;
    }
    const tx = c.x + (m === "pace" ? sign * age * c.speed : 0),
      tz = c.z;
    const distance = Math.hypot(x - tx, z - tz),
      height = Math.abs(y - c.y);
    const desired =
      m === "face" || m === "orbit"
        ? Math.atan2(x - sign * (m === "orbit" ? 3 : 4), z)
        : c.yaw;
    const angle = wrap(
      desired +
        (m === "track" || code === "H03" ? 0.45 * Math.sin(age * 0.1) : 0) -
        f.yaw,
    );
    const tilt = c.pitch - f.pitch;
    const error = Math.hypot(angle, tilt),
      aligned = error <= ((code === "B10" ? 2 : 5) * Math.PI) / 180;
    const jump = m === "jump" || m === "sprintJump",
      camera = m === "aim" || m === "track";
    const near =
      distance <= c.radius && height <= (m === "water" ? 0.95 : 0.32);
    const sprint = !!k.sprint && !!k.forward && v > 0.235;
    const sneaking = !!k.sneak && v < 0.105;
    const landing = !ground && f.ground;
    if (!initial && !done && !failure) {
      if (y < -0.6 && !["water", "ladder", "drop"].includes(m))
        failure = "FELL";
      if ((camera || m === "still") && distance > (index ? 0.9 : c.radius))
        failure = "DRIFT";
      if (
        (code === "B01" && !aligned) ||
        (m === "still" && (v > 0.01 || motorKeys.some((key) => k[key])))
      )
        failure = "UNSTABLE";
      if (c.turn && rotation * Math.sign(c.turn) < -0.15)
        failure = "WRONG_DIRECTION";
      if ((code === "C02" || code === "D08") && index && v < 0.08)
        failure = "LOST_SPEED";
      if (m === "orbit" && Math.abs(Math.hypot(x - 3 * sign, z) - 3) > 0.65)
        failure = "OFF_CIRCLE";
      if (ground && !f.ground && f.vy > 0.15 && k.jump) {
        lastJump = tick;
        air = true;
        sprintAir = sprint || sprintTicks > 0;
        takeoff = x * sign;
        peak = y;
        over = false;
      }
      if (!f.ground && air) {
        peak = Math.max(peak, y);
        if (x * sign >= 2.5 && x * sign <= 3.5 && y >= 0.99) over = true;
      }
      if (landing) {
        lastLand = tick;
        landingError = distance;
      }
      if (
        !reaction &&
        (v > 0.025 || Math.abs(dyaw) + Math.abs(f.pitch - pitch) > 0.01)
      )
        reaction = tick;
      wet ||= f.water;
      climbed ||= f.ladder;
      ice ||= f.surface === "ice";
      soul ||= f.surface === "soul_sand";
      sprintTicks = sprint ? sprintTicks + 1 : 0;
      sneakTicks = sneaking ? sneakTicks + 1 : 0;
      walkTicks = v > 0.08 && !k.sprint && !k.sneak ? walkTicks + 1 : 0;
      if (v > 0.04) {
        moving++;
        if (aligned) alignedTicks++;
      }
      if (m === "sneak" && v > 0.02 && sneaking) approachTicks++;
      let valid = near && f.ground;
      switch (m) {
        case "aim":
        case "track":
          valid &&= aligned && (!c.turn || Math.abs(rotation - c.turn) < 0.09);
          break;
        case "still":
          valid &&= v < 0.01;
          break;
        case "walk":
          valid &&= walkTicks >= 2 && aligned && alignedTicks >= 0.75 * moving;
          break;
        case "face":
        case "orbit":
          valid &&= moving >= 2 && aligned && alignedTicks >= 0.65 * moving;
          break;
        case "sprint":
          valid &&= sprintTicks >= (code === "D02" ? 34 : 3) && aligned;
          break;
        case "pace":
          valid &&= Math.abs(v - c.speed) < 0.045;
          break;
        case "stop":
          valid &&= v < 0.05 && aligned;
          break;
        case "sneak":
          valid &&=
            sneakTicks >= Math.min(3, c.hold) &&
            aligned &&
            (code === "F01" || approachTicks >= moving * 0.7);
          break;
        case "jump":
        case "sprintJump":
          valid &&=
            air && landing && (m !== "sprintJump" || sprintAir) && peak > 0.8;
          if (code === "E06") valid &&= takeoff < 2.5 && over;
          if (["E08", "E09", "F10"].includes(code)) valid &&= takeoff < 1.85;
          if (landing && !valid) failure = "MISSED_LANDING";
          break;
        case "wade":
          valid &&= wet && !f.water;
          break;
        case "water":
          valid =
            near && wet && (code === "G06" ? f.ground && !f.water : f.water);
          if (code === "G02" || code === "G04")
            valid &&= Math.abs(y - c.y) < 0.45;
          break;
        case "ladder":
          valid = near && climbed;
          break;
        case "drop":
          valid &&= lastJump < 0 && lastLand > 0 && f.health >= 20;
          break;
        case "recover":
          valid &&= disturbed && aligned;
          break;
      }
      if (code === "G09" || code === "H06") valid &&= ice;
      if (code === "G10" || code === "H06") valid &&= soul;
      if (code === "G05" && y > 0) wet = false;
      if ((code === "D11" || code === "A10") && index && age > 20)
        failure = "LATE_STOP";
      if (!jump && air && !["water", "wade", "ladder", "recover"].includes(m))
        failure = "UNREQUESTED_JUMP";
      if (f.health <= 0) failure = "DIED";
      if (landing) air = false;
      stable = valid && !failure ? stable + 1 : 0;
    }
    // Only reward changes in error so oscillating between two poses cannot farm progress.
    const metric =
      (camera ? 0 : Math.hypot(distance, height)) +
      (jump ? 0 : c.turn ? Math.abs(c.turn - rotation) : error);
    const oscillation =
      dyaw * priorTurn < -0.002 || (k.forward && k.back) || (k.left && k.right);
    const overshoot =
      m === "stop" && bestDistance < c.radius && distance > bestDistance + 0.05;
    const complete = stable >= c.hold;
    // A bounded potential, so circling or waiting cannot farm alignment.
    const alignment = revised && m==="walk" && moving ?
      Math.min(1,moving/8) * alignedTicks/moving : 0;
    const alignmentGain=alignment-previousAlignment;
    previousAlignment=complete ? 0 : alignment;
    const reward = initial
      ? 0
      : failure
        ? -3
        : (complete ? (index + 1 === commands.length ? 5 : 1) : 0) +
          (isFinite(lastError) ? clamp(lastError - metric) * 0.4 : 0) +
          alignmentGain * 0.5 +
          (stable ? 0.03 : 0) -
          (oscillation ? 0.02 : 0) -
          (overshoot ? 0.025 : 0) -
          (k.jump && !jump && !f.water && !f.ladder ? 0.03 : 0) -
          (m === "stop" && distance < c.radius && v > 0.05 ? 0.03 : 0) -
          0.003;
    const inputs = [
      -(tx - x) * Math.sin(f.yaw) - (tz - z) * Math.cos(f.yaw),
      (tz - z) * Math.sin(-f.yaw) + (revised ? tx-x : x-tx) * Math.cos(f.yaw),
      c.speed / 0.3,
      angle / Math.PI,
      tilt / Math.PI,
      ((c.turn ?? 0) - rotation) / (2 * Math.PI),
      c.radius,
      m === "stop" ? 0.05 / 0.3 : 1,
      (v - speed) * 5,
      dyaw / Math.PI,
      (f.pitch - pitch) / Math.PI,
      f.edge / 4,
      f.clearance / 4,
      +(f.surface === "ice"),
      +(f.surface === "soul_sand"),
      +f.ladder,
      (tick - lastJump) / 20,
      (tick - lastLand) / 20,
      +(age <= 2),
      (index + stable / c.hold) / commands.length,
      ...motorKeys.map((key) => Number(!!k[key])),
      ...modes.map((mode) => Number(m === mode)),
    ].map(clamp);
    if (!initial) {
      bestDistance = Math.min(bestDistance, distance);
      priorTurn = dyaw;
      previous = { ...p };
      speed = v;
      ground = f.ground;
      yaw = f.yaw;
      pitch = f.pitch;
      lastError = metric;
      if (complete && !failure) {
        if (index === commands.length - 1) done = true;
        else {
          index++;
          age =
            stable =
            rotation =
            alignedTicks =
            moving =
            sprintTicks =
            sneakTicks =
            walkTicks =
            approachTicks =
              0;
          lastError = bestDistance = Infinity;
        }
      }
    }
    return {
      target: { x: spawn.x + tx, y: spawn.y + c.y, z: spawn.z + tz },
      progress: done ? 1 : (index + stable / c.hold) / commands.length,
      done,
      aligned,
      inRange: near,
      motorFeedback: {
        ...(revised ? {legacyRight:clamp((tz-z)*Math.sin(-f.yaw)+(x-tx)*Math.cos(f.yaw))} : {}),
        reward,
        inputs,
        failure,
        stats: {
          ...(revised ? {movingTicks:moving,alignedMovingTicks:alignedTicks,distance,approachSpeed:v} : {}),
          stoppingError: m === "stop" ? distance : 0,
          stops: +(m === "stop"),
          angularError: (error * 180) / Math.PI,
          landingError,
          landings: +(lastLand > 0),
          reaction: reaction || tick,
          efficiency: path ? Math.min(1, Math.hypot(x, z) / path) : 0,
          ...Object.fromEntries(
            motorKeys.map((key) => [key, Number(!!k[key])]),
          ),
        },
      },
    };
  }
  return {
    sample,
    disturb() {
      if (
        !disturbed &&
        tick >= task.delay &&
        (code === "H07" || code === "H08")
      ) {
        disturbed = true;
        return code;
      }
    },
  };
}
export type MotorFeedback = ReturnType<
  ReturnType<typeof motorTracker>["sample"]
>["motorFeedback"];
