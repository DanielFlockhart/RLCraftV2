import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { AgentState, AgentInputFrame } from "@mlcraft/core";
import { Store } from "../apps/control/src/store.js";
import {
  emptyMemory,
  observeMemory,
  retrieve,
  route,
} from "../apps/control/src/spatial-memory.js";
import { generatePlans, simulate } from "../apps/control/src/planner.js";
import {
  benchmarks,
  memoryStages,
  type Experience,
} from "../packages/core/src/planning.js";

const agent = {
  status: "active",
  health: 20,
  food: 20,
  username: "agent",
} as AgentState;
function frame(
  at: number,
  x = 0,
  name = "oak_log",
  dimension = "overworld",
): AgentInputFrame {
  const ready = (data: any) => ({
    status: "ready",
    sampledAt: at,
    source: "test",
    data,
  });
  return {
    at,
    tick: at,
    sequence: at,
    channels: {
      "self.inventory": ready({ slots: [] }),
      "self.pose": ready({ position: { x, y: 64, z: 0 } }),
      "world.game": ready({ dimension }),
      "world.blocks": ready({
        blocks: [1, 2].map((z) => ({
          position: { x: 0, y: 64, z },
          loaded: true,
          name,
          shapes: [],
        })),
      }),
      "self.vitals": ready({ health: 20, food: 18 }),
    },
  } as unknown as AgentInputFrame;
}
const fresh = () =>
  emptyMemory(randomUUID(), "run", "agent", "world", "profile");

test("spatial memories distinguish sources, dimension, depletion and out of order samples", () => {
  const m = fresh();
  observeMemory(m, frame(1), agent, 1, []);
  assert.equal(m.map.locations.filter((l) => l.item === "oak_log").length, 2);
  observeMemory(m, frame(500, 3), agent, 1, []);
  assert.equal(Object.keys(m.map.edges).length, 1);
  assert.ok(route(m.map, { x: 3, y: 64, z: 1 }).length);
  observeMemory(m, frame(600, 3, "air"), agent, 1, []);
  assert.equal(m.map.locations.filter((l) => l.depleted).length, 2);
  assert.equal(observeMemory(m, frame(300), agent, 1, []), false);
  observeMemory(m, frame(700, 2, "oak_log", "nether"), agent, 1, []);
  assert.equal(m.map.locations.filter((l) => l.item === "oak_log").length, 4);
  m.embedding = [1];
  m.learned = {};
  m.recommendation = "old";
  observeMemory(m, frame(800), agent, 2, []);
  assert.equal(m.map.locations.filter((l) => l.item === "oak_log").length, 2);
  assert.equal(m.embedding, undefined);
  assert.equal(m.learned, undefined);
  assert.equal(m.recommendation, undefined);
  assert.equal(
    m.map.locations.some((l) => l.dimension === "nether"),
    false,
  );
});

test("plans allocate ingredients once, reserve workstations, respect batches and bound simulation", () => {
  const m = fresh();
  observeMemory(m, frame(100), agent, 1, []);
  m.inventory = { oak_log: 3, cobblestone: 3 };
  const [p] = generatePlans(m);
  assert.equal(p.steps.filter((s) => s.item === "stick").length, 1);
  assert.equal(p.steps.find((s) => s.item === "stick")?.quantity, 4);
  assert.equal(p.steps.at(-1)?.item, "stone_pickaxe");
  assert.equal(p.steps.filter((s) => s.skill === "EXPLORE").length, 0);
  assert.equal(p.status, "blocked");
  assert.ok(simulate(p.steps).steps <= 5);
  m.inventory = { stone_pickaxe: 1 };
  assert.equal(generatePlans(m)[0].status, "completed");
  m.inventory = {};
  m.objective = "survival_complete";
  const plans = generatePlans(m);
  assert.ok(plans.length <= 8 && plans.every((p) => p.expanded <= 2001));
  assert.ok(plans[0].steps.some((s) => s.item === "return-end"));
});
test("known locations can be tried independently and a missing observation cannot approve execution", () => {
  const m = fresh();
  observeMemory(m, frame(10), agent, 1, []);
  m.objective = "wood";
  const plans = generatePlans(m);
  assert.equal(plans[0].status, "ready");
  const first = plans[0].steps[0];
  m.failures["MINE|oak_log|" + first.target] = 2;
  assert.notEqual(generatePlans(m)[0].steps[0].target, first.target);
  m.known = false;
  assert.equal(generatePlans(m)[0].status, "blocked");
  assert.equal(Object.keys(memoryStages).length, 25);
});
test("all progression presets produce bounded plans and high risk stops simulation", () => {
  const m = fresh();
  observeMemory(m, frame(100), agent, 1, []);
  for (const [, objective] of benchmarks) {
    m.objective = objective;
    const [plan] = generatePlans(m);
    assert.ok(plan.steps.length > 0, objective);
    assert.ok(!plan.steps.some((s) => s.skill === "BLOCKED"), objective);
  }
  m.objective = "wood";
  const steps = generatePlans(m)[0].steps;
  steps[0].prediction.risk = 0.9;
  assert.equal(simulate(steps).stop, "Risk limit");
});
test("experience persistence, consolidation and isolation", () => {
  const db = new Store(":memory:"),
    m = fresh();
  try {
    const e: Experience = {
      id: randomUUID(),
      world: m.world,
      at: 1,
      episode: 0,
      item: "stone",
      objective: "wood",
      skill: "MINE",
      verified: true,
      result: {
        status: "SUCCESS",
        duration_ms: 45,
        state_delta: {},
        metrics: { actions: 1 },
      },
      before: {},
      after: {},
      features: [],
      progress: 1,
      source: m.runId,
    };
    db.saveMemory(m);
    db.experience(m.id, e);
    db.experience(m.id, e);
    assert.equal(db.memorySummary(m.id, 0)[0].count, 1);
    assert.equal(db.experiences(m.id, 1).length, 0);
    assert.equal(db.experiences("other", 0).length, 0);
    assert.equal(
      retrieve(db.experiences(m.id, 0), { objective: "wood" }, 10)[0].e.id,
      e.id,
    );
    assert.equal(db.memory(m.id)?.profile, "profile");
  } finally {
    db.close();
  }
});

import Fastify from "fastify";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerPlanning } from "../apps/control/src/planning-control.js";
import type { Scheduler } from "../apps/control/src/scheduler.js";
import type { GoalModelManager } from "../apps/control/src/goal-models.js";
import type { Run } from "@mlcraft/core";

for (const chained of [false, true])
  test(
    chained
      ? "one opt-in dispatches mining then crafting using fresh inventory evidence"
      : "observer runs independently, only an opted-in preview may dispatch, and rechecks collection",
    async () => {
      const db = new Store(":memory:"),
        app = Fastify(),
        root = mkdtempSync(join(tmpdir(), "planner-"));
      const runId = randomUUID(),
        user = "rl_" + runId.slice(0, 6) + "_0";
      const run = {
        id: runId,
        spec: {
          mode: "minecraft",
          backend: "mineflayer",
          preview: false,
          component: "environment",
          stage: "movement",
        },
        episode: 1,
        status: "running",
        world: { generationId: "earth" },
      } as Run;
      db.saveRun(run);
      db.saveAgents([{ ...agent, id: runId + ":0", username: user, runId }]);
      mkdirSync(join(root, runId));
      const actions: string[] = [];
      let calls = 0,
        checks = 0,
        at = 0;
      const scheduler = {
        observeAgent: async () => {
          const f = frame((at = Math.max(at + 1, Date.now())));
          if (calls && ++checks >= 2)
            f.channels["self.inventory"].data = {
              slots: [
                {
                  slot: 36,
                  item:
                    calls === 2
                      ? { name: "oak_planks", count: 4 }
                      : { name: "oak_log", count: 1 },
                },
              ],
            };
          return f;
        },
        pilot: async (
          _id: string,
          _user: string,
          request: { skill: string },
        ) => {
          actions.push(request.skill);
          calls++;
          return {
            status: "SUCCESS",
            state_delta: { targetRemoved: true },
            metrics: { actions: 2 },
            duration_ms: 20,
          };
        },
      } as unknown as Scheduler;
      const stop = registerPlanning(
        app,
        db,
        scheduler,
        {} as GoalModelManager,
        process.cwd(),
        root,
        "python",
      );
      try {
        const response = await app.inject({
          method: "POST",
          url: "/planning/watch",
          payload: {
            runId,
            username: user,
            ...(chained
              ? {
                  objective: "item:oak_planks",
                  previewMode: "skills",
                  amount: 4,
                }
              : { objective: "wood" }),
          },
        });
        assert.equal(response.statusCode, 200, response.body);
        const id = response.json().id,
          url = "/planning/" + id;
        assert.equal(
          (await app.inject({ url: "/planning" })).json().sessions[0].id,
          id,
        );
        const command = (action: string) =>
          app.inject({
            method: "POST",
            url: url + "/action",
            payload: { action },
          });
        assert.ok((await command("start")).statusCode >= 400);
        assert.equal(calls, 0);
        run.spec.preview = true;
        run.spec.component = "evaluation";
        db.saveRun(run);
        assert.ok((await command("start")).statusCode >= 400);
        run.spec.component = "environment";
        db.saveRun(run);
        assert.equal((await command("start")).statusCode, 200);
        assert.equal((await command("pause")).statusCode, 200);
        await new Promise((resolve) => setTimeout(resolve, 550));
        assert.equal(calls, 0);
        assert.equal((await command("start")).statusCode, 200);
        for (let i = 0; i < 30 && !db.experiences(id, 0).length; i++)
          await new Promise((r) => setTimeout(r, 100));
        if (chained) {
          for (let i = 0; i < 35 && db.experiences(id, 0).length < 2; i++)
            await new Promise((r) => setTimeout(r, 100));
          assert.deepEqual(actions, ["MINE", "CRAFT"]);
          assert.ok(db.experiences(id, 0).every((e) => e.verified));
          const view = (await app.inject({ url })).json();
          assert.equal(view.plans[0].status, "completed");
          assert.equal(view.pilot, false);
          return;
        }
        assert.equal(calls, 1);
        assert.ok(checks >= 2);
        assert.equal(db.experiences(id, 0)[0]?.verified, true);
        assert.equal(db.experiences(id, 0)[0].context?.item, "oak_log");
        assert.equal(db.experiences(id, 0)[0].goalLabel, "acquire:oak_log");
        assert.equal(db.experiences(id, 0)[0].progress, 1);
        const view = (await app.inject({ url })).json();
        assert.equal(view.plans[0].status, "completed");
        await command("unwatch");
        assert.equal((await app.inject({ url })).json().watch, false);
      } finally {
        await stop();
        db.close();
        await app.close();
        rmSync(root, { recursive: true, force: true });
      }
    },
  );
