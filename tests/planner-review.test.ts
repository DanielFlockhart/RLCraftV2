import { test } from "node:test";
import assert from "node:assert/strict";
import type { RunSpec } from "@mlcraft/core";
import { emptyMemory } from "../apps/control/src/spatial-memory.js";
import {
  generatePlans,
  simulate,
  projectedInputs,
  predictionKey,
} from "../apps/control/src/planner.js";
import { curriculumPlan } from "../apps/control/src/curriculum-inference.js";
import { previewAllowed } from "../packages/core/src/preview.js";
import {
  requestFor,
  verifyStep,
  recentOutcomes,
  choosePreview,
} from "../apps/control/src/preview-planning.js";
import type { Experience } from "../packages/core/src/planning.js";
import { runPreview } from "../packages/agents/src/backends/preview.js";
import { generalistIds } from "../packages/core/src/phase3.js";
import {
  selectorSchema,
  contextWidth,
  type SelectorModel,
} from "../packages/core/src/skill-selector.js";
import { selectedEnvironment } from "../packages/agents/src/backends/selected.js";
import type { Environment } from "@mlcraft/core";
import { Vec3 } from "vec3";
const now = Date.now();
const position = { x: 0, y: 64, z: 0 };
function state(
  objective = "item:oak_log",
  inventory: Record<string, number> = {},
  amount = 1,
) {
  const m = emptyMemory("s", "r", "u", "w", "profile");
  Object.assign(m, {
    known: true,
    at: now,
    inventory,
    amount,
    objective,
    health: 20,
    food: 20,
  });
  Object.assign(m.map, { position, dimension: "overworld" });
  return m;
}
function site(
  m: ReturnType<typeof state>,
  item = "oak_log",
  x = 1,
  kind = "resource",
) {
  m.map.locations.push({
    x,
    y: 64,
    z: 0,
    dimension: "overworld",
    confidence: 1,
    risk: 0,
    at: now,
    item,
    block: item,
    kind,
    id: item + x,
  });
}
test("explicit objectives keep their item identity and named plank recipes", () => {
  for (const [item, alternative] of [
    ["oak_log", "birch_log"],
    ["oak_planks", "birch_planks"],
    ["coal", "charcoal"],
    ["cobblestone", "cobbled_deepslate"],
  ]) {
    const m = state("item:" + item, { [alternative]: 1 });
    site(m, alternative);
    assert.notEqual(generatePlans(m)[0].status, "completed");
  }
  assert.equal(
    generatePlans(state("wood", { birch_log: 1 }))[0].status,
    "completed",
  );
  const m = state("item:oak_planks", { birch_log: 1 });
  const plan = generatePlans(m)[0];
  assert.equal(plan.steps[0].item, "oak_log");
  assert.deepEqual(plan.steps.at(-1)?.needs, { oak_log: 1 });
  const generic = generatePlans(state("item:stick", { birch_log: 1 }))[0];
  assert.equal(generic.steps[0].item, "birch_planks");
  assert.deepEqual(generic.steps[1].needs, { birch_planks: 2 });
});
test("allocate one coal per eight ingots, reserve station once", () => {
  const m = state("item:iron_ingot", { coal: 1, raw_iron: 8, furnace: 1 }, 8);
  const p = generatePlans(m)[0];
  assert.deepEqual(
    p.steps.map((s) => s.skill),
    ["PLACE", "SMELT"],
  );
  assert.deepEqual(p.steps[1].needs, { raw_iron: 8, coal: 1 });
});
test("candidate completeness takes precedence and operation match changes score", () => {
  const m = state("item:oak_log", {}, 2);
  site(m);
  site(m, "oak_log", 2);
  const plans = generatePlans(m);
  assert.equal(plans[0].status, "ready");
  assert.ok(plans.some((p) => p.status === "partial"));
  m.recommendation = "retrieve:oak_log";
  assert.equal(generatePlans(m)[0].score, plans[0].score);
  m.recommendation = "acquire:oak_log";
  assert.ok(generatePlans(m)[0].score > plans[0].score);
  const s = plans[0].steps[0];
  assert.notEqual(predictionKey(s), predictionKey({ ...s, quantity: 5 }));
});
test("curriculum requires a transfer or newly crafted output", () => {
  const m = state("wood", { oak_log: 4, oak_planks: 1 });
  const f = { item: "oak_log", quantity: 4, output: "" };
  assert.equal(curriculumPlan(m, "deposit", f).steps[0].skill, "STORE");
  assert.equal(curriculumPlan(m, "withdraw", f).steps[0].skill, "RETRIEVE");
  const craft = curriculumPlan(m, "planks", { ...f, output: "oak_planks" });
  assert.equal(craft.steps[0].skill, "CRAFT");
  assert.equal(craft.steps[0].quantity, 4);
});
test("rollouts consume ingredients, stop on missing inputs, and bound horizon and risk", () => {
  const m = state("item:stick", { oak_log: 1 });
  const steps = generatePlans(m)[0].steps.map((s) => ({
    ...s,
    blocked: undefined,
    prediction: {
      ...s.prediction,
      risk: 0,
      success: 0.9,
      uncertainty: 0.1,
      health: -1,
      food: -1,
    },
  }));
  const sim = simulate(steps, m);
  assert.equal(sim.health, 18);
  assert.equal(sim.food, 18);
  assert.equal(sim.inventoryDelta.stick, 4);
  assert.equal(sim.inventoryDelta.oak_planks, 2);
  assert.equal(
    simulate([...steps, steps[0]], m).stop,
    "Missing simulated prerequisite",
  );
  const projected = projectedInputs(m, steps);
  assert.equal(projected[1].context.inventory.oak_log, 0);
  assert.equal(projected[1].context.inventory.oak_planks, 4);
  assert.deepEqual(m.inventory, { oak_log: 1 });
  assert.equal(simulate(Array(6).fill(steps[0])).steps, 5);
  assert.equal(
    simulate(steps, { ...m, health: 2 }).stop,
    "Predicted health loss",
  );
});
test("preview boundary rejects evaluation, training, stale observations and implicit expanded actions", () => {
  const spec = {
    preview: true,
    stage: "movement",
    component: "environment",
    backend: "mineflayer",
    mode: "minecraft",
  } as RunSpec;
  assert.equal(previewAllowed(spec), true);
  for (const changes of [
    { preview: false },
    { stage: "skill" },
    { component: "pipeline" },
    { component: "evaluation" },
    { backend: "fabric" },
    { simulation: true },
  ]) {
    assert.equal(previewAllowed({ ...spec, ...changes } as RunSpec), false);
  }
  const m = state();
  site(m);
  m.plans = generatePlans(m);
  assert.ok(choosePreview(m, undefined, [], now));
  assert.equal(choosePreview(m, undefined, [], now + 2000), undefined);
  const craft = state("item:oak_planks", { oak_log: 1 });
  assert.equal(
    requestFor(craft, generatePlans(craft)[0].steps[0], now),
    undefined,
  );
  craft.previewMode = "skills";
  assert.ok(requestFor(craft, generatePlans(craft)[0].steps[0], now));
});
test("transfers require a matching inventory change and avoid repeated dispatch", () => {
  const m = state("item:oak_log", { oak_log: 5 }, 4);
  site(m, "barrel", 1, "container");
  m.previewMode = "skills";
  m.operation = "STORE";
  const s = generatePlans(m)[0].steps[0],
    req = requestFor(m, s, now)!;
  const result = {
    status: "SUCCESS" as const,
    state_delta: {},
    duration_ms: 1,
    metrics: { actions: 1 },
  };
  assert.equal(verifyStep(m, s, { oak_log: 5 }, position, req, result), false);
  m.inventory.oak_log = 1;
  assert.equal(verifyStep(m, s, { oak_log: 5 }, position, req, result), true);
  m.transferred = 4;
  assert.equal(generatePlans(m)[0].status, "completed");
});
test("outcome feedback includes only recent verified attempts in the same run and objective", () => {
  const m = state("wood");
  const event = {
    verified: true,
    episode: 0,
    at: now,
    source: "r",
    objective: "wood",
    skill: "MINE",
    item: "oak_log",
    result: { status: "FAILURE" },
  } as Experience;
  const history = [
    event,
    event,
    { ...event, verified: false },
    { ...event, at: now - 31000 },
    { ...event, source: "another" },
  ];
  assert.deepEqual(recentOutcomes(m, history), [
    { goal: "acquire:oak_log", failures: 2, succeeded: false, at: now },
  ]);
});
test("selector ranks only executable candidates and rejects an exhausted action", () => {
  const m = state();
  m.previewMode = "skills";
  site(m);
  site(m, "barrel", 2, "container");
  m.goal = {
    at: now,
    episode: 0,
    milestones: [],
    sources: [],
    storage: [
      {
        id: "overworld/2/64/0",
        size: 27,
        seenAt: now,
        accessible: true,
        slots: [{ slot: 0, item: "oak_log", count: 1 }],
      },
    ],
  };
  m.plans = generatePlans(m);
  const model: SelectorModel = {
    version: 2,
    schema: selectorSchema,
    hashes: {},
    loss: [],
    samples: 1,
    vocabulary: ["acquire:oak_log"],
    catalogue: generalistIds,
    bias: Array(64).fill(0),
    hidden: Array(64).fill(Array(contextWidth + 1).fill(0)),
    head: generalistIds.map(() => Array(64).fill(0)),
    offset: generalistIds.map((id) => (id === "3G.1" ? 9 : 0)),
  };
  assert.equal(
    choosePreview(m, model, Array(125).fill(0), now)?.steps[0].skill,
    "RETRIEVE",
  );
  m.failures["RETRIEVE|oak_log|barrel2"] = m.retries;
  m.plans = generatePlans(m);
  assert.equal(
    choosePreview(m, model, Array(125).fill(0), now)?.steps[0].skill,
    "MINE",
  );
});
test("the selected environment forwards preview requests without exposing unsupported backends", async () => {
  const env = {
    executePreview: async () => ({
      status: "SUCCESS",
      state_delta: {},
      metrics: { actions: 1 },
      duration_ms: 1,
    }),
  } as unknown as Environment;
  const wrapped = selectedEnvironment(env, {} as never);
  assert.equal(
    (await wrapped.executePreview!({ skill: "EXPLORE", target: {} })).status,
    "SUCCESS",
  );
  assert.equal(
    selectedEnvironment({} as Environment, {} as never).executePreview,
    undefined,
  );
});
test("mocked preview uses a real container delta and closes the window", async () => {
  let count = 4,
    closed = false;
  const bot = {
    game: { dimension: "overworld" },
    entity: { position: new Vec3(0, 64, 0) },
    inventory: { items: () => [{ name: "oak_log", count }] },
    registry: { itemsByName: { oak_log: { id: 5 } } },
    blockAt: () => ({ name: "barrel" }),
    openContainer: async () => ({
      deposit: async (_id: number, _meta: unknown, n: number) => {
        count -= n;
      },
      close: () => {
        closed = true;
      },
    }),
  };
  const result = await runPreview(
    bot as never,
    {
      skill: "STORE",
      dimension: "overworld",
      until: Date.now() + 2000,
      target: {
        position: { x: 1, y: 64, z: 0 },
        item: "oak_log",
        block: "barrel",
      },
      parameters: { quantity: 4 },
    },
    async () => {
      throw Error("Unexpected mining");
    },
  );
  assert.equal(result.state_delta.inventory?.oak_log, -4);
  assert.equal(closed, true);
});
