import type { ArenaPoint, ArenaSpec, Observation } from "./index.js";
import { arenaCellOrigin } from "./arenas.ts";
import { motorTrialPlan } from "./motor.ts";

export const locomotionSessions = [
  {
    id: "L0",
    name: "Coordinate travel",
    detail: "Reach changing coordinate targets on clear ground.",
    ticks: 180,
  },
  {
    id: "L1",
    name: "Heading and distance",
    detail: "Travel from a random starting heading to near and far targets.",
    ticks: 240,
  },
  {
    id: "L2",
    name: "Waypoint routes",
    detail: "Reach three ordered waypoints, including turns and return travel.",
    ticks: 360,
  },
  {
    id: "L3",
    name: "Obstacle detours",
    detail: "Find a route around walls with changing openings.",
    ticks: 360,
  },
  {
    id: "L4",
    name: "Elevation changes",
    detail: "Climb full-block steps and descend onto a lower target.",
    ticks: 360,
  },
  {
    id: "L5",
    name: "Gaps and ledges",
    detail: "Cross short gaps or take the supported route around them.",
    ticks: 360,
  },
  {
    id: "L6",
    name: "Water crossing",
    detail: "Cross shallow water and reach dry land using normal movement.",
    ticks: 360,
  },
  {
    id: "L7",
    name: "Safe mixed terrain",
    detail: "Reach targets through walls, drops, raised ground and water.",
    ticks: 480,
  },
  {
    id: "L8",
    name: "Explore unfamiliar terrain",
    detail:
      "Visit four distinct frontier regions in a changing obstacle field.",
    ticks: 600,
  },
  {
    id: "L9",
    name: "Held-out generalisation",
    detail:
      "Evaluate a frozen champion on unseen layouts across the curriculum.",
    ticks: 600,
  },
  {
    id: "L10",
    name: "Continuous locomotion",
    detail:
      "Keep evolving the population on changing travel and exploration tasks until stopped.",
    ticks: 600,
  },
] as const;
export type LocomotionSession = (typeof locomotionSessions)[number]["id"];
export const LOCOMOTION_WORLD = "MLCraft Locomotion Superflat";
export const LOCOMOTION_RADIUS = 1.25;
export interface LocomotionFullRun {
  id: string;
  sourceRunId?: string;
  navigationSourceRunId?: string;
  pendingStageIndex?: number;
  status: "running" | "paused" | "completed" | "cancelled";
  stageIndex: number;
  stages: Array<{
    session: LocomotionSession;
    generations: number;
    ticksPerEpisode?: number;
    runIds: string[];
    runStartIndex?: number;
  }>;
  agents: number;
  seed: number;
  tickMs: number;
  minSuccessRate: number;
  maxAttempts: number;
  attempts: number;
  retryRequested?: boolean;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

function random(seed: number) {
  let state = seed >>> 0;
  return () =>
    (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** Every genome sees the same layout within a trial; scenario 2 is held out.
 * Evaluation uses a separate seed family and never updates the population. */
export function locomotionScenario(
  session: LocomotionSession,
  seed: number,
  episode: number,
  agents: number,
) {
  const trial = motorTrialPlan(episode, agents);
  const scenarioSeed =
    (seed ^
      Math.imul(trial.evolution + 1, 0x9e3779b9) ^
      Math.imul(trial.scenario + 1, 0x85ebca6b) ^
      (session === "L9" ? 0x51ed270b : 0)) >>>
    0;
  const rng = random(scenarioSeed);
  const course = session === "L9"
    ? locomotionSessions[(trial.evolution * 3 + trial.scenario) % 9].id
    : session === "L10" ? locomotionSessions[Math.floor(rng() * 9)].id : session;
  const regions: ArenaSpec["blueprint"]["regions"] = [];
  const add = (
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number,
    block = "stone",
  ) =>
    regions.push({
      from: { x: x1, y: y1, z: z1 },
      to: { x: x2, y: y2, z: z2 },
      block: `minecraft:${block}`,
    });
  // Raised floor permits real drops and short gaps, with a solid recovery floor.
  add(0, 0, 0, 23, 1, 23);
  const spawn = { x: 3, y: 2, z: 12 };
  let points: ArenaPoint[] = [
    { x: 18 + Math.floor(rng() * 3), y: 2, z: 5 + Math.floor(rng() * 14) },
  ];
  if (course === "L2")
    points = [
      { x: 18, y: 2, z: 12 },
      { x: 18, y: 2, z: 4 },
      { x: 4, y: 2, z: 4 },
    ];
  if (course === "L3" || course === "L7") {
    const opening = rng() < 0.5 ? 4 : 18;
    add(11, 2, 0, 11, 4, opening - 2);
    add(11, 2, opening + 2, 11, 4, 23);
    points = [{ x: 20, y: 2, z: 12 }];
  }
  if (course === "L4") {
    for (let x = 9; x <= 16; x++) add(x, 2, 0, x, x < 11 || x > 14 ? 2 : 3, 23);
    points = [
      { x: 12, y: 4, z: 12 },
      { x: 20, y: 2, z: 12 },
    ];
  }
  if (course === "L5") {
    add(10, 0, 3, 11, 1, 20, "air");
    // One-block exit steps allow recovery if a jump falls short.
    add(11, 0, 3, 11, 0, 20);
    points = [{ x: 20, y: 2, z: 12 }];
  }
  if (course === "L6") {
    add(9, 1, 1, 14, 1, 22, "water");
    points = [{ x: 20, y: 2, z: 12 }];
  }
  if (course === "L7") {
    add(15, 1, 3, 17, 1, 9, "water");
    add(16, 2, 16, 18, 2, 20);
    add(6, 1, 4, 8, 1, 8, "air");
  }
  if (course === "L8") {
    for (let i = 0; i < 12; i++) {
      const x = 7 + Math.floor(rng() * 10),
        z = 6 + Math.floor(rng() * 12);
      if (x <= 7 && Math.abs(z - 12) < 3) continue;
      add(x, 2, z, x, rng() < 0.5 ? 2 : 3, z);
    }
    const corners = [
      { x: 20, y: 2, z: 3 },
      { x: 20, y: 2, z: 20 },
      { x: 3, y: 2, z: 20 },
      { x: 3, y: 2, z: 3 },
    ];
    const offset = Math.floor(rng() * corners.length);
    points = corners.slice(offset).concat(corners.slice(0, offset));
  }
  const arena: ArenaSpec = {
    blueprint: {
      width: 24,
      depth: 24,
      height: 6,
      floor: "minecraft:stone",
      walls: "minecraft:barrier",
      roof: "minecraft:air",
      spawn,
      regions,
      containers: [],
      entities: [],
    },
    origin: { x: 36000, y: -61, z: 36000 },
    layout: "individual",
    columns: 4,
    gap: 8,
    resetEachEpisode: true,
  };
  const yaw = course === "L0" ? -Math.PI / 2 : rng() * Math.PI * 2;
  return {
    arena,
    points,
    yaw,
    course,
    seed: scenarioSeed,
    heldOut: trial.scenario === 2 || session === "L9",
  };
}

export function locomotionTargets(
  arena: ArenaSpec,
  points: ArenaPoint[],
  index: number,
) {
  const origin = arenaCellOrigin(arena, index);
  return points.map((point) => ({
    x: origin.x + 1.5 + point.x,
    y: origin.y + 1 + point.y,
    z: origin.z + 1.5 + point.z,
  }));
}
export function locomotionReached(
  observation: Observation,
  target: ArenaPoint,
) {
  const pose = observation.inputs?.channels["self.pose"]?.data as
    { onGround?: boolean } | undefined;
  return (
    observation.health > 0 &&
    pose?.onGround !== false &&
    Math.hypot(
      target.x - observation.position.x,
      target.z - observation.position.z,
    ) <= LOCOMOTION_RADIUS &&
    Math.abs(target.y - observation.position.y) <= 0.75
  );
}
export type LocomotionTrace = {
  pathLength: number;
  collisions: number;
  falls: number;
  damage: number;
  falling?: boolean;
  lastGroundY?: number;
  visited: Set<string>;
  waypointsReached: number;
};
export function newLocomotionTrace(): LocomotionTrace {
  return {
    pathLength: 0,
    collisions: 0,
    falls: 0,
    damage: 0,
    visited: new Set(),
    waypointsReached: 0,
  };
}
export function locomotionReward(
  before: Observation,
  after: Observation,
  target: ArenaPoint,
  trace: LocomotionTrace,
  explore: boolean,
) {
  const distance = (o: Observation) =>
    Math.hypot(
      target.x - o.position.x,
      target.y - o.position.y,
      target.z - o.position.z,
    );
  const moved = Math.hypot(
    after.position.x - before.position.x,
    after.position.y - before.position.y,
    after.position.z - before.position.z,
  );
  const physics = after.inputs?.channels["self.physics"]?.data as
    { isCollidedHorizontally?: boolean } | undefined;
  const collision = physics?.isCollidedHorizontally === true;
  const beforePose = before.inputs?.channels["self.pose"]?.data as
    { onGround?: boolean } | undefined;
  if (beforePose?.onGround) trace.lastGroundY = before.position.y;
  const afterPose = after.inputs?.channels["self.pose"]?.data as
    { onGround?: boolean; velocity?: ArenaPoint } | undefined;
  const water = (
    after.inputs?.channels["self.physics"]?.data as
      { isInWater?: boolean } | undefined
  )?.isInWater;
  const descending =
    !water &&
    !afterPose?.onGround &&
    (afterPose?.velocity?.y ?? 0) < -0.4 &&
    after.position.y < (trace.lastGroundY ?? before.position.y) - 0.75;
  const fall = descending && !trace.falling;
  trace.falling = descending;
  const damage = Math.max(0, before.health - after.health);
  trace.pathLength += moved;
  trace.collisions += Number(collision);
  trace.falls += Number(fall);
  trace.damage += damage;
  const key = `${Math.floor(after.position.x / 3)},${Math.floor(after.position.z / 3)}`;
  const fresh = !trace.visited.has(key);
  trace.visited.add(key);
  return (
    (distance(before) - distance(after)) * 2 -
    0.02 -
    moved * 0.01 -
    Number(collision) * 0.03 -
    Number(fall) * 0.5 -
    damage * 0.5 +
    (explore && fresh ? 0.15 : 0) +
    (locomotionReached(after, target) ? 8 : 0) -
    (after.health <= 0 ? 5 : 0)
  );
}
