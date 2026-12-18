import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import type { Observation, ProgressEvidence } from "@mlcraft/core";
import { MinecraftProgress } from "../packages/agents/src/progression.js";
import {
  gameRewards,
  verifyRewards,
} from "../apps/control/src/game-rewards.js";
import schedule from "../packages/core/src/game-rewards.json" with { type: "json" };
import type { SimulationTrial } from "../packages/core/src/simulation.js";
import { lessons, skillScenarios } from "../packages/core/src/curriculum.js";

function observe(inventory: Record<string, number>, gameMode = "survival") {
  return {
    inventory,
    inputs: {
      channels: { "world.game": { status: "ready", data: { gameMode } } },
    },
  } as unknown as Observation;
}
test("7B shares 21 exercises with the 56-lesson curriculum", () => {
  const overlap = skillScenarios.filter((s) =>
    lessons.some((l) => l.id === s.id),
  );
  assert.equal(skillScenarios.length, 45);
  assert.equal(lessons.length, 56);
  assert.equal(overlap.length, 21);
});
test("six full-game rewards follow live inventory, dimension and advancement evidence", () => {
  const ledger = gameRewards();
  const client = new EventEmitter();
  const bot = Object.assign(new EventEmitter(), {
    _client: client,
    version: "1.18.1",
    game: { gameMode: "survival", dimension: "overworld" },
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { slots: [] },
    blockAt: () => null,
  });
  const milestones: Record<string, number> = {};
  let time = 0;
  const tracker = new MinecraftProgress(bot as unknown as Bot, (e) => {
    if (e.origin === "live") milestones[e.milestoneId] ??= time;
    ledger.progress(e, time);
  });
  const advance = (packet: unknown) =>
    client.emit("packet", packet, { state: "play", name: "advancements" });
  try {
    advance({ reset: true });
    tracker.setOrigin("live");
    ledger.inventory(observe({}));
    ledger.select(0);
    ledger.inventory(
      observe({ stone_axe: 1, stone_pickaxe: 1, iron_ingot: 5 }),
    );
    ledger.select(20);
    ledger.inventory(observe({ iron_helmet: 1 }));
    ledger.inventory(observe({}));
    ledger.inventory(observe({ iron_pickaxe: 1, stone_sword: 2 }));
    time = 50;
    bot.game.dimension = "the_nether";
    tracker.sample();
    bot.game.dimension = "overworld";
    tracker.sample();
    bot.game.dimension = "the_nether";
    tracker.sample();
    ledger.select(40);
    ledger.inventory(observe({ blaze_rod: 6 }));
    ledger.inventory(observe({ blaze_rod: 1 }));
    time = 60;
    const key = "minecraft:story/follow_ender_eye";
    advance({
      advancementMapping: [{ key, value: { requirements: [["enter"]] } }],
      progressMapping: [
        {
          key,
          value: [{ criterionIdentifier: "enter", criterionProgress: 1 }],
        },
      ],
    });
    tracker.sample();
    time = 80;
    ledger.select(60);
    bot.game.dimension = "the_end";
    tracker.sample();
    const trial = {
      steps: 80,
      ms: 100,
      progress: ledger.events,
      milestones,
      netherMs: 50,
      endMs: 80,
    } as SimulationTrial;
    assert.deepEqual(
      verifyRewards(trial).map((r) => [r.id, r.tick]),
      [
        ["stone", 0],
        ["iron", 20],
        ["nether", 20],
        ["rod", 40],
        ["stronghold", 40],
        ["end", 60],
      ],
    );
    assert.equal(
      ledger.events.reduce(
        (n, r) => n + Math.round(schedule[r.id].bonus * 100),
        0,
      ),
      60,
    );
    assert.throws(() => verifyRewards({ ...trial, endMs: 88 }));
    assert.throws(() =>
      verifyRewards({
        ...trial,
        progress: [...ledger.events, ledger.events[5]],
      }),
    );
    assert.throws(() =>
      verifyRewards({
        ...trial,
        progress: [{ ...ledger.events[0], evidence: "dirt" }],
      }),
    );
    assert.throws(() =>
      verifyRewards({
        ...trial,
        progress: [{ ...ledger.events[0], tick: 80 }],
      }),
    );
  } finally {
    tracker.close();
  }
});
test("setup, non-survival, invalid and repeated evidence cannot farm bonuses", () => {
  const ledger = gameRewards();
  ledger.inventory(observe({ stone_pickaxe: 1 }));
  ledger.select(0);
  ledger.inventory(observe({ iron_sword: 1 }, "creative"));
  ledger.inventory(observe({}));
  ledger.inventory(
    observe({
      stone_pickaxe: 1,
      iron_sword: 1,
      iron_ingot: 64,
      blaze_powder: 1,
    }),
  );
  const event: ProgressEvidence = {
    at: 100,
    milestoneId: "stronghold",
    source: "advancement",
    origin: "live",
    gameMode: "survival",
    detail: "Completed minecraft:story/follow_ender_eye",
  };
  for (const origin of ["setup", "existing"] as const)
    ledger.progress({ ...event, origin }, 100);
  ledger.progress({ ...event, gameMode: "spectator" }, 100);
  ledger.progress(
    { ...event, detail: "Completed minecraft:story/enter_the_end" },
    100,
  );
  ledger.progress({ ...event, milestoneId: "enter-nether" }, 100);
  ledger.progress(event, -1);
  assert.equal(ledger.events.length, 0);
  ledger.progress(event, 200);
  ledger.select(20);
  ledger.progress(event, 250);
  assert.deepEqual(
    ledger.events.map((r) => r.tick),
    [0],
  );
});
