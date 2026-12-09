import test from "node:test";
import assert from "node:assert/strict";
import { arenaSpecSchema, validateArenaRun } from "../apps/control/src/arenas.js";
import {
  chooseMiningTool, interactionArena, interactionRequest,
  interactionSessions, interactionSetup, interactionTrialArena, skillAffordance,
} from "../packages/core/src/interaction.js";
import type { RunSpec } from "@mlcraft/core";
import { MinecraftEnvironment } from "../packages/agents/src/backends/mineflayer.js";
import { trainingPlugins } from "../packages/agents/src/registry.js";
import { Vec3 } from "vec3";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { EventEmitter } from "node:events";

test("learned mining only digs the viewed block without Mineflayer auto-aim", async () => {
  const environment = new MinecraftEnvironment("rl_test_0", {
    host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline",
  });
  const target = new Vec3(8, -60, 8);
  const viewed = { name: "stone", position: target };
  const digs: unknown[][] = [];
  let looks = 0;
  const client = new EventEmitter();
  Object.assign(environment, { bot: {
    _client: client,
    clearControlStates() {}, setControlState() {},
    inventory: { slots: [] },
    entity: { position: new Vec3(8.5, -60, 11.5), yaw: 0, pitch: 0, eyeHeight: 1.62 },
    blockAtCursor: () => viewed,
    blockAt: () => viewed,
    canDigBlock: () => true,
    look: async () => { looks++; },
    dig: async (...args: unknown[]) => {
      digs.push(args);
      client.emit("block_change", { location: { x: 8, y: -60, z: 8 }, type: 0 });
    },
  } });
  await environment.apply({ dig: true });
  assert.equal(looks, 0);
  assert.deepEqual(digs, [[viewed, "ignore"]]);
  const request = { skill: "MINE" as const,
    target: { block: "stone", position: { x: 8, y: -60, z: 8 } } };
  assert.deepEqual((await environment.inspectInteraction(request)).lastDigTarget, request.target.position);
  await environment.apply({});
  assert.equal((await environment.inspectInteraction(request)).lastDigTarget, undefined);
});

test("learned mining cancels when the player moves the target out of reach", async () => {
  const environment = new MinecraftEnvironment("rl_test_0", {
    host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline",
  });
  const block = { name: "stone", position: new Vec3(8, -60, 8) };
  let visible = true;
  let stopped = false;
  let rejectDig: (reason?: Error) => void = () => {};
  Object.assign(environment, { bot: {
    _client: new EventEmitter(),
    clearControlStates() {}, setControlState() {},
    inventory: { slots: [] },
    blockAtCursor: () => visible ? block : null,
    canDigBlock: () => true,
    dig: () => new Promise<void>((_, reject) => { rejectDig = reject; }),
    stopDigging: () => { stopped = true; rejectDig(new Error("Digging aborted")); },
  } });
  const moving = setTimeout(() => { visible = false; }, 70);
  try { await environment.apply({ dig: true }); }
  finally { clearTimeout(moving); }
  assert.equal(stopped, true);
  assert.equal((environment as unknown as { lastDigTarget?: unknown }).lastDigTarget, undefined);
});

test("learned mining does not credit a dig without a server block update", async () => {
  const environment = new MinecraftEnvironment("rl_test_0", {
    host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline",
  });
  const block = { name: "stone", position: new Vec3(8, -60, 8) };
  Object.assign(environment, { bot: {
    _client: new EventEmitter(),
    clearControlStates() {}, setControlState() {}, inventory: { slots: [] },
    blockAtCursor: () => block, canDigBlock: () => true,
    dig: async () => {},
  } });
  await environment.apply({ dig: true });
  assert.equal((environment as unknown as { lastDigTarget?: unknown }).lastDigTarget, undefined);
});

test("Phase 3C targeting and mining sessions have valid isolated scenarios", () => {
  assert.equal(interactionSessions.length, 8);
  for (const session of interactionSessions) {
    const arena = arenaSpecSchema.parse(interactionArena(session.id));
    const setup = interactionSetup(session.id);
    const spec = { stage: "interaction", interaction: session.id, mode: "minecraft", component: "pipeline", agents: 64, episodes: 3, ticksPerEpisode: 1, tickMs: 100, seed: 42, arena, setup } as RunSpec;
    assert.doesNotThrow(() => validateArenaRun(spec));
    assert.equal(arena.layout, "individual");
    for (const index of [0, 1, 63]) {
      const request = interactionRequest(session.id, arena, index, 1, 42);
      assert.equal(request.skill, session.skill);
      assert.ok(request.target.position);
    }
  }
});

test("new A0 rebuilds a reachable target each generation and reserves held-out placements", () => {
  const base = interactionArena("A0");
  const seen = new Set<string>();
  for (const episode of [1, 2, 3, 4, 7, 10]) {
    const arena = interactionTrialArena("A0", base, episode, 8, 42);
    assert.doesNotThrow(() => arenaSpecSchema.parse(arena));
    const target = arena.blueprint.regions[0].from;
    const request = interactionRequest("A0", arena, 0, episode, 42);
    const position = request.target.position!;
    assert.deepEqual(position, {
      x: arena.origin.x + 1 + target.x,
      y: arena.origin.y + 1 + target.y,
      z: arena.origin.z + 1 + target.z,
    });
    assert.ok(Math.hypot(target.x - 8, target.y - 1.12, target.z - 11) < 4.4);
    assert.deepEqual(request.parameters, { startYaw: 0, startPitch: 0 });
    assert.deepEqual(interactionTrialArena("A0", base, episode, 8, 42), arena);
    assert.deepEqual(interactionRequest("A0", arena, 1, episode, 42).target.position, {
      x: arena.origin.x + 1 + arena.blueprint.width + 2 + arena.gap + target.x,
      y: position.y,
      z: position.z,
    });
    const key = JSON.stringify(target);
    assert.ok(!seen.has(key), `episode ${episode} repeats a target placement`);
    seen.add(key);
  }
  const training = new Set<string>();
  const heldOut = new Set<string>();
  let previous = "";
  for (let generation = 0; generation < 12; generation++) {
    const train = JSON.stringify(interactionTrialArena("A0", base, generation * 3 + 1, 8, 42).blueprint.regions[0].from);
    const evaluation = JSON.stringify(interactionTrialArena("A0", base, generation * 3 + 3, 8, 42).blueprint.regions[0].from);
    assert.notEqual(train, previous);
    previous = train;
    training.add(train);
    heldOut.add(evaluation);
  }
  assert.equal([...training].filter((position) => heldOut.has(position)).length, 0);
  assert.deepEqual(base, interactionArena("A0"));
});

test("new A1 varies orientation while saved aiming runs keep their original scenarios", () => {
  const newA1 = interactionTrialArena("A1", interactionArena("A1"), 4, 8, 42);
  assert.notDeepEqual(newA1.blueprint.regions[0].from,
    interactionTrialArena("A1", interactionArena("A1"), 1, 8, 42).blueprint.regions[0].from);
  assert.ok(interactionRequest("A1", newA1, 0, 4, 42).parameters?.startYaw !== undefined);
  const oldA0 = interactionArena("A0", true);
  const oldA1 = interactionArena("A1", true);
  assert.equal(interactionTrialArena("A0", oldA0, 4, 8, 42), oldA0);
  assert.equal(interactionTrialArena("A1", oldA1, 4, 8, 42), oldA1);
  assert.equal(interactionRequest("A0", oldA0, 0, 4, 42).target.block, "stone");
  assert.equal(interactionRequest("A0", oldA0, 0, 4, 42).parameters, undefined);
  assert.equal(interactionRequest("A1", oldA1, 0, 4, 42).target.block, "stone");
  const oldA3 = interactionArena("A3", true);
  assert.notDeepEqual(interactionTrialArena("A3", oldA3, 4, 8, 42), oldA3);
});

test("mining executor aims, equips the valid tool, digs and verifies the block changed", async () => {
  const target = new Vec3(8, -60, 8);
  let exists = true;
  let aimed = false;
  let equipped = "";
  const block = { name: "iron_ore", position: target };
  const items = [
    { name: "wooden_pickaxe", count: 1 },
    { name: "stone_pickaxe", count: 1 },
  ];
  const bot = {
    entity: { position: new Vec3(8.5, -60, 11.5) },
    inventory: { items: () => items },
    blockAt: () => exists ? block : { name: "air", position: target },
    blockAtCursor: () => aimed && exists ? block : null,
    lookAt: async () => { aimed = true; },
    equip: async (item: { name: string }) => { equipped = item.name; },
    canDigBlock: () => true,
    dig: async () => { exists = false; },
  };
  const environment = new MinecraftEnvironment("test", { host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline" });
  (environment as unknown as { bot: typeof bot }).bot = bot;
  const result = await environment.executeSkill({ skill: "MINE", target: { block: "iron_ore", position: { x: 8, y: -60, z: 8 } } });
  assert.equal(result.status, "SUCCESS");
  assert.equal(result.state_delta.targetRemoved, true);
  assert.equal(result.metrics.toolCorrect, true);
  assert.equal(equipped, "stone_pickaxe");
  assert.equal(result.metrics.actions, 3);
});

test("interaction target feedback measures Mineflayer yaw and pitch correctly", async () => {
  const target = new Vec3(8, -60, 8);
  const position = new Vec3(8.5, -61, 11.5);
  const pitch = Math.atan2(-0.12, 3);
  const bot = {
    entity: { position, eyeHeight: 1.62, yaw: 0, pitch },
    blockAt: () => ({ name: "stone", position: target }),
    blockAtCursor: () => ({ name: "stone", position: target }),
    heldItem: undefined,
  };
  const environment = new MinecraftEnvironment("test", { host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline" });
  (environment as unknown as { bot: typeof bot }).bot = bot;
  const state = await environment.inspectInteraction({ skill: "AIM", target: {
    block: "stone", position: { x: 8, y: -60, z: 8 },
  } });
  assert.equal(state.aimed, true);
  assert.equal(state.targetExists, true);
  assert.ok(state.aimErrorDegrees < 0.01);
});

test("interaction preparation tolerates a target chunk arriving after five seconds", async () => {
  let loaded = false;
  const bot = {
    blockAt: () => loaded ? { name: "stone" } : null,
    entity: { yaw: 0, pitch: 0 },
    lookAt: async () => {},
    look: async () => {},
  };
  const environment = new MinecraftEnvironment("test", { host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline" });
  (environment as unknown as { bot: typeof bot }).bot = bot;
  const timer = setTimeout(() => { loaded = true; }, 5200);
  try {
    await environment.prepareInteraction({ skill: "MINE", target: {
      block: "stone", position: { x: 8, y: -60, z: 8 },
    } });
  } finally {
    clearTimeout(timer);
  }
});

test("interaction preparation requests arena restoration when the target stays air", async () => {
  let restored = false;
  let repairCalls = 0;
  const bot = {
    blockAt: () => ({ name: restored ? "stone" : "air" }),
    entity: { yaw: 0, pitch: 0 },
    lookAt: async () => {},
    look: async () => {},
  };
  const environment = new MinecraftEnvironment("test", {
    host: "127.0.0.1", port: 25565, version: "1.18.1", auth: "offline",
  }, undefined, async () => { repairCalls++; restored = true; });
  Object.assign(environment, { bot });
  await environment.prepareInteraction({ skill: "MINE", target: {
    block: "stone", position: { x: 8, y: -60, z: 8 },
  } });
  assert.equal(repairCalls, 1);
});

test("Phase 3C affordances choose a valid tool and report missing requirements", () => {
  assert.equal(chooseMiningTool("iron_ore", { wooden_pickaxe: 1, stone_pickaxe: 1 }), "stone_pickaxe");
  assert.equal(chooseMiningTool("iron_ore", { wooden_pickaxe: 1 }), undefined);
  const mine = interactionRequest("M4", interactionArena("M4"), 0, 1, 42);
  assert.deepEqual(skillAffordance(mine, { inventory: { wooden_pickaxe: 1 } }), { executable: false, reason: "MISSING_TOOL" });
  assert.deepEqual(skillAffordance(mine, { inventory: { stone_pickaxe: 1 }, targetExists: false }), { executable: false, reason: "TARGET_LOST" });
  assert.deepEqual(skillAffordance(mine, { inventory: { stone_pickaxe: 1 }, distance: 8 }), { executable: false, reason: "TARGET_UNREACHABLE" });
  assert.equal(skillAffordance(mine, { inventory: { stone_pickaxe: 1 }, distance: 3 }).executable, true);
  assert.deepEqual(skillAffordance({ skill: "MINE", target: { block: "stone" } }, { inventory: { wooden_pickaxe: 1 } }), {
    executable: false, reason: "INTERACTION_FAILED",
  });
  assert.deepEqual(skillAffordance({ skill: "EAT", target: { item: "bread" }, parameters: { quantity: 2 } }, { inventory: { bread: 1 } }), {
    executable: false, reason: "MISSING_INGREDIENT", missing: [{ item: "bread", count: 1 }],
  });
  assert.deepEqual(skillAffordance({ skill: "CRAFT", target: { recipe: "iron_pickaxe" } }, {
    inventory: { iron_ingot: 1, stick: 2 }, workstations: ["crafting_table"],
  }), { executable: false, reason: "MISSING_INGREDIENT", missing: [{ item: "iron_ingot", count: 2 }] });
  assert.deepEqual(skillAffordance({ skill: "CRAFT", target: { recipe: "iron_pickaxe" } }, {
    inventory: { iron_ingot: 3, stick: 2 }, workstations: [],
  }), { executable: false, reason: "MISSING_WORKSTATION" });
  assert.deepEqual(skillAffordance({ skill: "RETRIEVE", target: { item: "iron_ingot", container: { x: 1, y: 2, z: 3 } }, parameters: { quantity: 3 } }, {
    inventory: {}, containerAvailable: true, containerInventory: { iron_ingot: 1 },
  }), { executable: false, reason: "MISSING_INGREDIENT", missing: [{ item: "iron_ingot", count: 2 }] });
});

test("interaction architecture exposes the learned NEAT population and full checkpoint", async () => {
  const spec = { stage: "interaction", interaction: "M4", mode: "minecraft", component: "pipeline",
    agents: 2, episodes: 12, ticksPerEpisode: 60, tickMs: 100, seed: 42 } as RunSpec;
  const trainer = trainingPlugins.interaction.createTrainer(spec);
  const policy = trainingPlugins.interaction.createPolicy("rl_test_0", spec);
  await policy.reset(42);
  const inspection = await policy.inspectModel!();
  assert.equal(inspection.status, "ready");
  assert.equal(inspection.implementation, "InteractionNeatPolicy");
  assert.ok((inspection.trainableParameters ?? 0) > 0);
  assert.equal(inspection.hyperparameters.session, "M4");
  assert.ok(inspection.nodes.some((node) => node.label === "dig"));
  assert.ok(inspection.nodes.some((node) => node.label === "select stronger tool"));
  const checkpoint = await trainer.checkpoint();
  assert.equal(checkpoint.kind, "neat-rl");
  assert.equal((checkpoint.population as unknown[]).length, 8);
  assert.ok(checkpoint.resumeState);
});

test("interaction Full Run transfers a complete evolved population to the next session", () => {
  const directory = mkdtempSync(resolve(tmpdir(), "interaction-neat-"));
  try {
    const sourceId = "00000000-0000-4000-8000-000000000321";
    const base = { stage: "interaction", interaction: "A0", mode: "minecraft", component: "pipeline",
      agents: 8, episodes: 3, ticksPerEpisode: 60, tickMs: 100, seed: 42 } as RunSpec;
    const source = new MotorNeat(base, directory);
    for (let episode = 0; episode < 3; episode++) {
      for (let index = 0; index < 8; index++) {
        source.assign(index);
        source.observe(index, 1, true);
      }
      source.endEpisode();
    }
    const checkpoint = { ...source.checkpoint(), seed: 42 };
    assert.equal(checkpoint.generation, 1);
    mkdirSync(resolve(directory, sourceId));
    writeFileSync(resolve(directory, sourceId, "checkpoint.json"), JSON.stringify(checkpoint));
    const target = new MotorNeat({ ...base, interaction: "A1", interactionResume: sourceId,
      interactionTransfer: true, episodes: 6 }, directory);
    const transferred = target.checkpoint();
    assert.equal(transferred.session, "A1");
    assert.equal(transferred.episode, 3);
    assert.equal(transferred.generation, 1);
    assert.equal((transferred.population as unknown[]).length, 8);
    assert.equal((transferred.resumeState as { evaluated: unknown[] }).evaluated.length, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
