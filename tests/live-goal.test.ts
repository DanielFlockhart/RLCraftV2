import assert from "node:assert/strict";
import { test } from "node:test";
import type { AgentInputFrame, AgentState } from "@mlcraft/core";
import {
  liveGoalInput,
  progressionWorldContext,
} from "../apps/dashboard/lib/live-goal.js";

test("live goal input maps player slots, retains unknown items in the display, and uses observed context", () => {
  const agent: AgentState = {
    id: "agent",
    runId: "run",
    username: "agent",
    status: "active",
    ticks: 0,
    reward: 0,
    health: 19,
    food: 18,
  };
  const frame = {
    schemaVersion: 1,
    at: 1,
    tick: 0,
    sequence: 1,
    diagnostics: { droppedEvents: 0, droppedBytes: 0, eventBytes: 0 },
    channels: {
      "self.inventory": {
        status: "ready",
        sampledAt: 1,
        source: "client",
        data: {
          quickBarSlot: 2,
          slots: [
            { slot: 9, item: { name: "oak_planks", count: 4 } },
            { slot: 36, item: { name: "oak_log", count: 2 } },
            { slot: 45, item: { name: "diamond", count: 1 } },
            { slot: 5, item: { name: "iron_helmet", count: 1 } },
          ],
        },
      },
      "self.vitals": {
        status: "ready",
        sampledAt: 1,
        source: "client",
        data: { health: 17, food: 14 },
      },
      "world.blocks": {
        status: "ready",
        sampledAt: 1,
        source: "client",
        data: { blocks: [{ name: "oak_log" }, { name: "iron_ore" }] },
      },
      "world.time": {
        status: "ready",
        sampledAt: 1,
        source: "client",
        data: { isDay: false },
      },
    },
  } as AgentInputFrame;
  const value = liveGoalInput(frame, agent)!;
  assert.deepEqual(
    value.display.slots.map((stack) => stack.slot),
    [9, 0, 40, 39],
  );
  assert.deepEqual(
    value.input.inventory.slots.map((stack) => stack.slot),
    [9, 0],
  );
  assert.equal(value.omitted, 2);
  assert.equal(value.input.context.wood_accessible, true);
  assert.equal(value.input.context.iron_known, true);
  assert.equal(value.input.context.health, 17);
  assert.equal(value.input.context.daytime, false);
});

test("world input uses observed dimensions, portals and hazards while preserving unknown accessibility and global counts", () => {
  const sample = (data: unknown) => ({
    status: "ready",
    sampledAt: 1,
    source: "client",
    data,
  });
  const frame = {
    channels: {
      "world.game": sample({ dimension: "minecraft:overworld" }),
      "world.blocks": sample({
        blocks: [{ name: "nether_portal" }, { name: "end_portal_frame" }],
      }),
      "self.physics": sample({ isInWater: true }),
      "self.vitals": sample({ oxygen: 25 }),
      "self.effects": sample({ metadata: [1] }),
      "self.inventory": sample({
        slots: [{ slot: 8, item: { name: "golden_boots" } }],
      }),
    },
  } as unknown as AgentInputFrame;
  const context = progressionWorldContext(frame);
  assert.equal(context.dimension_overworld, true);
  assert.equal(context.dimension_end, false);
  assert.equal(context.nether_portal_active, true);
  assert.equal(context.nether_portal_accessible, undefined);
  assert.equal(context.end_portal_frames_remaining, undefined);
  assert.equal(context.end_portal_active, undefined);
  assert.equal(context.on_fire, true);
  assert.equal(context.air, 25);
  assert.equal(context.gold_armor_equipped, true);
  frame.channels["world.blocks"] = sample({
    blocks: [],
  }) as AgentInputFrame["channels"][string];
  assert.equal(progressionWorldContext(frame).nether_portal_active, undefined);
  frame.channels["world.game"] = sample({
    dimension: "the_end",
  }) as AgentInputFrame["channels"][string];
  frame.channels["world.blocks"] = sample({
    blocks: [{ name: "end_portal" }],
  }) as AgentInputFrame["channels"][string];
  const end = progressionWorldContext(frame);
  assert.equal(end.end_exit_portal_active, true);
  assert.equal(end.end_portal_active, undefined);
});
