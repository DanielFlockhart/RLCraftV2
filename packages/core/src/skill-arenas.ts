import type { ArenaPoint, ArenaSpec, AgentSetup } from "./index.js";
import type { SkillFixture, SkillSession } from "./phase3.js";
import { networkOperations } from "./phase3.js";
import {playerStage} from "./player-lessons.js";
import {playerFixture} from "./player-fixtures.js";
import { family, lessons, validLesson } from "./generalist.js";
import { miningFixture } from "./mining-fixtures.js";
import { motorTrialPlan, motorArena, motorTarget, motorSessions } from "./motor.js";
import { arenaCellOrigin } from "./arenas.js";
import { locomotionScenario, locomotionSessions } from "./locomotion.js";
import { reservedCourse, travelStep } from "./travel-lessons.js";
import {motorSample} from "./motor-lessons.js";
import { skillSample } from "./skill-sampling.js";

export function skillFixture(
  session: SkillSession,
  seed: number,
  episode: number,
  agents: number,
  frozen = false,
): SkillFixture {
  // Mixed practice normally cycles all lessons. Only an explicit corrective
  // assignment may replace a scored layout, never a held-out or frozen one.
  if (session.mixed && session.revisionStart !== undefined && session.rehearsal?.length && !frozen) {
    const sample = skillSample(session, seed, episode, agents, frozen);
    if (!sample.held && sample.ordinal === session.revisionStart)
      return skillFixture(
        { ...session, mixed: false, step: session.rehearsal[0], rehearsal: undefined },
        seed, episode, agents, frozen,
      );
  }
  if(playerStage(session.network)&&(session.skillVersion===2||session.generalist&&session.skillVersion!==1)){
    if(!validLesson(session))throw Error("Invalid player lesson");
    return playerFixture(session,seed,episode,agents,frozen)
  }
  if(session.network.startsWith("3A") && session.motorVersion!==1 && session.generalist){
    if(!validLesson(session))throw Error("Invalid motor lesson");
    const base=skillFixture({network:"3A.1",step:0,population:session.population},seed,episode,agents,frozen);
    return {...base,session,...motorSample(session,seed,episode,agents,frozen)};
  }
  if (session.network.startsWith("3B") && session.travelVersion !== 1 &&
      session.generalist) {
    if(!validLesson(session))throw Error("Invalid travel lesson");
    const sample=skillSample(session,seed,episode,agents,frozen);
    const lesson=travelStep(sample.step,sample.ordinal,seed,session.mixed);
    const base=skillFixture({network:"3B.1",step:0,population:session.population},seed,episode,agents,frozen);
    return {...base,session,route:"locomotion",...reservedCourse(lesson,sample.key(lesson),sample.partition)};
  }
  if (session.generalist) {
    if (!validLesson(session)) throw Error("Invalid generalist lesson");
    const { trial, ordinal, held:heldOut, step:practice } = skillSample(session,seed,episode,agents,frozen);
    const seq = frozen ? episode - 1 : trial.evolution * 3 + trial.scenario;
    const key =
      (seed + Math.imul(seq + 1, 2654435761) + (frozen ? 1000003 : 0)) >>> 0;
    // Independent cycles keep every lesson in both the training and held-out pools.
    const size = session.motorVersion===1 ? motorSessions.length : session.travelVersion===1 ? locomotionSessions.length : lessons(session.network,session.skillVersion).length;
    const step = session.mixed
      ? (seed + ordinal + (heldOut ? Math.ceil(size / 2) : 0)) % size
      : practice;
    if (session.network.startsWith("3C")) {
      const lesson = step;
      const sample = session.mixed ? Math.floor(ordinal / size) : ordinal;
      // The paired T11 scenario always has even seq. Balance both heights in
      // both scenario positions without changing material, yaw or frozen seeds.
      const pairedHeight = session.neatRevision===2 && !session.mixed && !frozen &&
        !heldOut && session.step===10 && lesson===10 && session.rehearsal?.includes(9)
          ? (Math.floor(trial.evolution/2)+seed)%2 : undefined;
      return miningFixture(
        session,
        lesson,
        key,
        seq,
        frozen,
        seed + sample + (heldOut ? 7 : 0),
        pairedHeight,
      );
    }
    if (session.network === "3A.1" || session.network === "3B.1") {
      const base = skillFixture(
        { ...session, generalist: false, mixed: false, step: 0 },
        seed,
        episode,
        agents,
        frozen,
      );
      if (session.network === "3B.1") {
        const course = locomotionScenario(
          locomotionSessions[step].id,
          key,
          seq + 1,
          1,
        );
        return {
          ...base,
          route: "locomotion",
          arena: course.arena,
          targets: course.points,
          yaw: course.yaw,
        };
      }
      const id = motorSessions[step].id;
      const arena = motorArena(id, key);
      arena.resetEachEpisode = true;
      const origin = arenaCellOrigin(arena, 0),
        t = motorTarget(arena, id, 0, seq + 1, key);
      return {
        ...base,
        route: "motor",
        arena,
        yaw: -Math.PI / 2,
        targets: [
          {
            x: t.x - origin.x - 1.5,
            y: t.y - origin.y - 1,
            z: t.z - origin.z - 1.5,
          },
        ],
      };
    }
    const network = family(session.network)[Math.floor(step / 4)];
    return skillFixture(
      { ...session, network, generalist: false, mixed: false, step: step % 4 },
      seed,
      episode,
      agents,
      frozen,
    );
  }
  const { network: id, step: k, population } = session;
  if (id.startsWith("3D") || !Number.isInteger(k) || k < 0 || k > 3)
    throw new Error("Invalid individual skill fixture");
  const { scenario, evolution } = motorTrialPlan(episode, agents, population);
  // Everyone in a scenario gets identical geometry, including the last partial batch.
  const bank = frozen ? 3 : scenario;
  const hash =
    Math.imul(
      seed + 101 * (frozen ? episode : evolution) + 10007 * bank + k * 31,
      2654435761,
    ) >>> 0;
  const random = (hash >>> 8) / 16777216;
  const dx = [0, 1, -1, random < 0.5 ? 2 : -2][bank],
    x = 7 + dx;
  const point = (x: number, y: number, z: number) => ({ x, y, z });
  const spawn = point(7, 0, 11);
  const arena: ArenaSpec = {
    origin: point(27000, -61, 27000),
    layout: "individual",
    columns: 8,
    gap: 6,
    resetEachEpisode: true,
    blueprint: {
      width: 15,
      depth: 15,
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
  const put = (item: string, count = 1, slot = setup.items.length) =>
    setup.items.push({ slot, item: "minecraft:" + item, count });
  const block = (block: string, from: ArenaPoint, to = from) =>
    arena.blueprint.regions.push({ block: "minecraft:" + block, from, to });
  const mark = point(x, 0, 8);
  let targets = [mark],
    item = "",
    output = "",
    quantity = 1;
  // Interleave four disjoint sets of camera starts across the same difficulty range.
  // Reference and regression deliberately share a set for paired comparisons.
  const lane =
    session.panel === "screen"
      ? 0
      : session.panel === "confirmA"
        ? 1
        : session.panel === "confirmB"
          ? 2
          : 3;
  const start =
    frozen && session.panel
      ? ((((episode - 1) * 5) % 8) * 4 + lane + random) / 32
      : random;
  let yaw = (start - 0.5) * (0.15 + k * 0.7);
  const travel = (z = 3, y = 0) => {
    targets = [point(x, y, z)];
  };
  const line = (n: number, vertical = false) =>
    Array.from({ length: n }, (_, i) =>
      point(x, vertical ? i : 0, 9 - (vertical ? 0 : i)),
    );
  switch (id) {
    case "3A.1":
      travel([8, 6, 2, 3][k]);
      if (k === 1) yaw += Math.PI;
      if (k === 3) block("stone", point(0, 0, 7), point(14, 0, 7));
      break;
    case "3A.2":
    case "3C.1":
      mark.y = k >= 2 ? 2 : 1;
      block("coal_ore", mark);
      if (k === 0) yaw += 0.35;
      if (k === 3) yaw += Math.PI;
      if (id === "3C.1" && k > 0)
        for (const off of [-1, 1]) block("stone", point(x + off, mark.y, 8));
      break;
    case "3B.1":
      travel();
      if (k === 1 || k === 3) block("stone", point(0, 0, 7), point(14, 0, 7));
      if (k === 2) block("stone", point(4, 0, 7), point(10, 2, 7));
      if (k === 3) block("stone", point(3, 0, 4), point(9, 0, 5));
      break;
    case "3B.2":
    case "3I.1": {
      const survival = id === "3I.1",
        depth = survival ? 1 : [1, 2, 3, 3][k];
      travel(3, depth);
      spawn.y = depth;
      block("stone", point(0, 0, 0), point(14, depth - 1, 4));
      block("stone", point(0, 0, 11), point(14, depth - 1, 14));
      if (!survival || k === 0)
        block("water", point(0, 0, 5), point(14, depth - 1, 10));
      if (survival && k === 1) {
        spawn.y = 0;
        spawn.z = 9;
        block("stone", point(0, 0, 5), point(14, 0, 6));
      }
      if (survival && k >= 2) {
        block("magma_block", point(4, 0, 8), point(10, 0, 8));
        if (k === 3) block("stone", point(4, 3, 1), point(10, 3, 4));
      }
      if (!survival && k === 3) {
        block("stone", point(0, depth, 0), point(14, depth, 4));
        targets[0].y++;
      }
      break;
    }
    case "3B.3":
      spawn.y = 2;
      travel(3, 2);
      block("stone", point(6, 1, 10), point(8, 1, 12));
      block("stone", point(7, 1, k === 3 ? 5 : 3), point(7, 1, 9));
      if (k === 2) block("air", point(7, 1, 7));
      if (k === 0) block("stone", point(4, 1, 2), point(10, 1, 9));
      if (k !== 3) targets[0].x = 7;
      if (k === 3) {
        targets[0].x = 7 + Math.sign(dx);
        block("stone", point(targets[0].x, 1, 3));
      }
      break;
    case "3C.2":
    case "3C.3":
      item = ["oak_log", "stone", "coal_ore", "iron_ore"][k];
      output = ["oak_log", "cobblestone", "coal", "raw_iron"][k];
      quantity = id === "3C.3" ? 2 : 1;
      targets = line(quantity, true);
      for (const t of targets) block(item, t);
      if (k) put("wooden_pickaxe");
      if (k === 3) put("stone_pickaxe");
      break;
    case "3E.1":
      item = k === 0 ? "oak_log" : "oak_planks";
      output = ["oak_planks", "stick", "wooden_pickaxe", "stone_pickaxe"][k];
      quantity = k < 2 ? 4 : 1;
      put(k === 3 ? "cobblestone" : item, [1, 2, 3, 3][k]);
      if (k >= 2) {
        put("stick", 2);
        block("crafting_table", mark);
      }
      break;
    case "3F.1":
    case "3F.2":
      item =
        id === "3F.1"
          ? ["cobblestone", "crafting_table", "furnace", "oak_planks"][k]
          : "cobblestone";
      if (id === "3F.1" && k === 3) {
        block("stone", { ...mark });
        mark.y = 1;
      }
      if (id === "3F.2") {
        targets =
          k === 2
            ? [...line(2), ...line(2).map((p) => ({ ...p, y: 1 }))]
            : line([2, 3, 4, 5][k], k === 1);
        if (k === 3) {
          spawn.y = 1;
          block("stone", point(5, 0, 10), point(9, 0, 12));
          targets = targets.map((p) => ({ ...p, y: 0 }));
        }
      }
      quantity = targets.length;
      put(item, quantity);
      break;
    case "3G.1":
      item = k ? "oak_log" : "stone_pickaxe";
      quantity = [1, 4, 4, 2][k];
      if (!k) put(item, 1, 4);
      else {
        if (k === 2) put(item, 4);
        arena.blueprint.containers.push({
          position: mark,
          block: "minecraft:barrel",
          items:
            k === 2
              ? []
              : [{ slot: hash % 27, item: "minecraft:" + item, count: 4 }],
        });
      }
      break;
    case "3G.2":
      block("furnace", mark);
      item = k === 1 ? "beef" : "raw_iron";
      output = k === 1 ? "cooked_beef" : "iron_ingot";
      quantity = k === 3 ? 2 : 1;
      put(item, quantity);
      put(k === 2 ? "charcoal" : "coal");
      break;
    case "3H.1":
      item = ["apple", "oak_fence_gate", "lever", "crafting_table"][k];
      if (!k) {
        setup.food = 12;
        put(item);
      } else {
        // A default north-facing wall lever needs a solid block to its south.
        if (k === 2) {
          spawn.z = 5;
          yaw += Math.PI;
          block("stone", { ...mark, z: mark.z + 1 });
        }
        block(item, mark);
      }
      break;
    case "3H.2":
      item = k % 2 ? "water_bucket" : "bucket";
      put(item);
      if (k === 2) mark.z = 6;
      if (!(k % 2)) block("water", mark);
      break;
    case "3I.2":
      item = "bread";
      setup.health = k === 3 ? 12 : 20;
      setup.food = [12, 12, 8, 15][k];
      quantity = k === 2 ? 2 : 1;
      put(item, quantity, k ? 4 : 0);
      break;
    case "3J.1":
      item = "apple";
      put(item);
      mark.z = k === 0 ? 9 : 6;
      if (k === 2) block("stone", point(6, 0, 9), point(8, 1, 9));
      if (k === 3) yaw += Math.PI;
      break;
    case "3K.1":
      item = k < 2 ? "bucket" : "shears";
      output = k < 2 ? "milk_bucket" : "white_wool";
      put(item);
      mark.z = k % 2 ? 4 : 9;
      arena.blueprint.entities.push({
        type: k < 2 ? "cow" : "sheep",
        position: mark,
        count: 1,
      });
      break;
    case "3L.1":
      item = "oak_boat";
      put(item);
      spawn.y = 1;
      block("stone", point(0, 0, 11), point(14, 0, 14));
      block("water", point(0, 0, 0), point(14, 0, 10));
      break;
  }
  return {
    arena,
    setup,
    session,
    targets,
    item,
    output,
    quantity,
    operations: networkOperations[id] ?? [],
    yaw,
  };
}
