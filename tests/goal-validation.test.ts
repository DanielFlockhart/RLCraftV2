import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
  AgentInputFrame,
  AgentState,
  GoalPrediction,
  GoalValidation,
  Run,
} from "@mlcraft/core";
import { Store } from "../apps/control/src/store.js";
import {
  advance,
  remember,
  progressionInput,
  liveValidator,
} from "../apps/control/src/goal-validation.js";
import type { Scheduler } from "../apps/control/src/scheduler.js";
import type { GoalModelManager } from "../apps/control/src/goal-models.js";
import { isTrainer } from "../apps/dashboard/lib/training-progress.js";

const runId = randomUUID();
const agent = {
  id: runId + ":0",
  username: "rl_" + runId.slice(0, 6) + "_0",
  runId,
  status: "active",
  health: 20,
} as AgentState;
const modelId = randomUUID();
function frame(at: number, open = false, got = false): AgentInputFrame {
  const sample = (data: unknown) => ({
    status: "ready",
    sampledAt: at,
    source: "test",
    data,
  });
  return {
    at,
    sequence: at,
    tick: at,
    channels: {
      "self.inventory": sample({
        slots: got ? [{ slot: 36, item: { name: "oak_log", count: 1 } }] : [],
      }),
      "ui.window": sample(
        open
          ? {
              type: "minecraft:generic_9x1",
              inventoryStart: 9,
              slots: [
                { name: "coal", count: 4 },
                ...Array(8).fill(null),
                { name: "diamond", count: 1 },
              ],
            }
          : null,
      ),
      "world.blocks": sample({
        blocks: open
          ? [{ name: "birch_log", position: { x: 2, y: 0, z: 0 } }]
          : [],
      }),
    },
  } as unknown as AgentInputFrame;
}
test("observations retain storage but exclude player slots, stale access and unrelated agents", () => {
  const dir = mkdtempSync(join(tmpdir(), "goal-memory-"));
  const file = join(dir, "db.sqlite");
  let db = new Store(file);
  try {
    const memory = remember(frame(1, true), 1, ["wood"]);
    assert.equal(memory.storage[0].slots.length, 1);
    assert.equal(memory.storage[0].accessible, true);
    db.saveGoalMemory(agent, memory);
    db.close();
    db = new Store(file);
    assert.equal(db.goalMemory({ ...agent, id: runId + ":1" }), undefined);
    const closed = remember(frame(2), 1, ["wood"], db.goalMemory(agent));
    assert.equal(closed.storage[0].accessible, false);
    assert.equal(closed.storage[0].slots[0].count, 4);
    const input = progressionInput(
      frame(2),
      agent,
      "survival_complete",
      closed,
      [],
    );
    assert.equal(input.context["completed:wood"], true);
    assert.equal(input.context["source:birch_log"], undefined);
    assert.equal(remember(frame(3), 2, [], closed).storage.length, 0);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
test("two unconfirmed windows trigger bounded recovery and actual item gains clear failures", () => {
  const v = {
    episode: 1,
    at: 0,
    observed: 0,
    matched: 0,
    expired: 0,
    samples: 0,
    recovered: 0,
    repeats: 0,
    durationMs: 0,
    outcomes: [],
    recent: [],
  } as unknown as GoalValidation;
  const observe = (at: number, got = false) => {
    const f = frame(at, false, got);
    const memory = remember(f, 1, []);
    const input = progressionInput(f, agent, "wood", memory, v.outcomes);
    advance(
      v,
      input,
      memory,
    )({
      goal: "acquire:oak_log",
      teacher_goal: "acquire:oak_log",
    } as GoalPrediction);
  };
  for (let t = 0; t <= 30000; t += 5000) observe(t);
  assert.equal(v.outcomes[0].failures, 2);
  assert.equal(v.expired, 2);
  assert.equal(v.observed, 0);
  observe(31000, true);
  assert.equal(v.observed, 1);
  assert.equal(v.outcomes[0].failures, 0);
  observe(60000);
  assert.equal(v.outcomes.length, 0);
  assert.equal(v.expired, 2);
});
test("live review rejects simulations, counts only attributed live evidence and persists results", async () => {
  assert.equal(isTrainer("phase1e"), true);
  const db = new Store(":memory:");
  try {
    const run = {
      id: runId,
      status: "running",
      spec: { mode: "simulation" },
      episode: 1,
    } as unknown as Run;
    db.saveRun(run);
    db.saveAgents([agent]);
    let at = 1000;
    const scheduler = {
      observeAgent: async () => frame(at),
    } as unknown as Scheduler;
    const models = {
      get: () => ({ status: "completed", modelVersion: "progression-1.3.0" }),
      predict: async () => ({
        goal: "milestone:wood",
        teacher_goal: "milestone:wood",
      }),
    } as unknown as GoalModelManager;
    const validate = liveValidator(db, scheduler, models);
    const body = { runId, username: agent.username, objective: "wood" };
    await assert.rejects(validate(modelId, body), /active Minecraft/);
    run.spec.mode = "minecraft";
    db.saveRun(run);
    await validate(modelId, body);
    await assert.rejects(validate(modelId, body), /fresh observation/);
    for (const [milestoneId, origin] of [
      ["wood", "live"],
      ["sticks", "setup"],
    ] as const) {
      assert.ok(
        db.saveProgress({
          runId,
          agentId: agent.id,
          username: agent.username,
          episode: 1,
          minecraftVersion: "1.18.1",
          at: 1500,
          milestoneId,
          source: "inventory",
          gameMode: "survival",
          origin,
          detail: "test",
        }),
      );
    }
    at = 2000;
    const result = await validate(modelId, body);
    assert.equal(result.validation.observed, 1);
    assert.deepEqual(result.memory.milestones, ["wood"]);
    assert.deepEqual(db.goalValidations(modelId)[0].milestones, ["wood"]);
    assert.equal(db.goalValidations(randomUUID()).length, 0);
  } finally {
    db.close();
  }
});
