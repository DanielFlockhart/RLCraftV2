import type { ArenaPoint } from "./index.js";
import type { TravelTask } from "./travel-lessons.js";

export type TravelSample = {
  position: ArenaPoint;
  ground: boolean;
  water: boolean;
  collision: boolean;
  velocity: ArenaPoint;
  health: number;
  oxygen: number;
};
export type TravelFailure = "DROWNING" | "DEATH" | "MISSED_LANDING" | "FALL";
export type TravelFeedback = {
  arrival?: number[];
  reward: number;
  stats: Record<string, number>;
  failure?: TravelFailure;
  blocked: boolean;
};
const distance = (a: ArenaPoint, b: ArenaPoint) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export function travelTracker(
  task: TravelTask,
  spawn: ArenaPoint,
  targets: ArenaPoint[],
) {
  let waypoint = 0,
    previous: TravelSample | undefined,
    stuck = 0,
    airborne = false,
    jumping = false;
  let groundY = spawn.y,
    entered = false,
    anchor = spawn,
    stable = 0;
  const visited = new Set<string>();
  let direct = 0,
    lastTarget = spawn,
    elapsed = 0;
  const remaining = new Set(targets);
  let goal = targets[0];
  const stats = {
    waypoints: 0,
    targets: targets.length,
    collisions: 0,
    stuckTicks: 0,
    recoveries: 0,
    recoveryTicks: 0,
    jumps: 0,
    landings: 0,
    falls: 0,
    damage: 0,
    waterCrossings: 0,
    waterTrials: Number(task.water),
    oxygen: 20,
    cells: 0,
    path: 0,
    efficiency: 0,
    deaths: 0,
  };
  return (sample: TravelSample) => {
    const {
      position: p,
      ground,
      water,
      collision,
      velocity: v,
      health,
      oxygen,
    } = sample;

    const moving = Math.hypot(v.x, v.z);
    const before = previous?.position ?? p;
    const damage = Math.max(0, (previous?.health ?? health) - health);
    stats.damage += damage;
    stats.path += distance(before, p);
    stats.oxygen = oxygen;
    stats.deaths = Number(health <= 0);
    stats.collisions += Number(collision);
    entered ||= water;
    const cell =
      Math.floor((p.x - spawn.x) / 3) + "," + Math.floor((p.z - spawn.z) / 3);
    const fresh = !visited.has(cell);
    visited.add(cell);
    stats.cells = visited.size;
    const fall = ground && airborne && p.y < groundY - 1.25;
    if (fall) stats.falls++;
    if (!ground && !water) {
      airborne = true;
      if (!jumping && v.y > 0) {
        stats.jumps++;
        jumping = true;
      }
    } else {
      if (jumping && ground && !fall) stats.landings++;
      groundY = p.y;
      airborne = false;
      jumping = false;
    }
    const blocked = collision && distance(before, p) < 0.12;
    if (blocked) {
      if (!stuck) {
        anchor = { ...p };
        elapsed = 0;
      }
      stuck++;
      stats.stuckTicks++;
    } else if (stuck < 4) stuck = 0;
    if (stuck) elapsed++;
    const recovered =
      stuck >= 4 &&
      !collision &&
      distance(anchor, p) > 1 &&
      distance(p, goal) < distance(anchor, goal);
    if (recovered) {
      stats.recoveries++;
      stats.recoveryTicks += elapsed;
      stuck = 0;
    }
    const inside = (t: ArenaPoint) =>
      Math.hypot(t.x - p.x, t.z - p.z) <= task.radius &&
      Math.abs(t.y - p.y) <= 0.75;
    const destination = task.explore ? [...remaining].find(inside) : goal;
    const reached =
      !!destination &&
      health > 0 &&
      ground &&
      !water &&
      inside(destination) &&
      (!task.precision || moving < 0.06) &&
      (!task.water || entered) &&
      (task.lesson !== 40 || stats.recoveries > 0);
    stable = reached ? stable + 1 : 0;
    const hit = stable >= (task.precision ? 2 : 1) && waypoint < targets.length;
    if (hit && destination) {
      waypoint++;
      stable = 0;
      direct += distance(lastTarget, destination);
      lastTarget = destination;
      remaining.delete(destination);
    }
    stats.waypoints = waypoint;
    const missed =
      task.lesson >= 24 && task.lesson <= 30 && ground && p.y < spawn.y - 1;
    const unsafe = task.safe && (stats.damage > 0 || stats.falls > 0);
    const failure =
      health <= 0
        ? oxygen <= 0 && water
          ? "DROWNING"
          : "DEATH"
        : missed
          ? "MISSED_LANDING"
          : unsafe
            ? "FALL"
            : undefined;
    const done = !failure && waypoint === targets.length;
    stats.waterCrossings = Number(done && task.water);
    stats.efficiency = done
      ? Math.min(1, direct / Math.max(0.001, stats.path))
      : 0;
    // Compare distances to the same goal before exposing the next waypoint.
    const reward =
      (distance(before, goal) - distance(p, goal)) * 0.12 +
      (done ? 5 : hit && !failure ? 2 : 0) +
      (recovered && stats.recoveries === 1 ? 1 : 0) +
      (task.explore && previous && fresh ? 0.15 : 0) -
      0.003 -
      (blocked ? 0.03 : 0) -
      (fall ? 0.5 : 0) -
      damage * 0.5 -
      (health <= 0 ? 5 : 0);
    previous = { ...sample, position: { ...p } };
    if (hit && remaining.size) {
      goal = task.explore
        ? [...remaining].reduce((a, b) =>
            distance(a, p) < distance(b, p) ? a : b,
          )
        : targets[waypoint];
    }
    const travel: TravelFeedback = {
      reward,
      stats: { ...stats },
      failure,
      blocked: stuck >= 4,
    };
    return {
      target: goal,
      done,
      progress: waypoint / targets.length,
      inRange: reached,
      travel,
    };
  };
}
