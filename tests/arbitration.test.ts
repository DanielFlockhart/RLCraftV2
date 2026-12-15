import { curriculumSession } from "../packages/core/src/phase3.js";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  choices,
  decide,
  TaskStack,
  summarise,
  type ArbitrationObservation,
  type ArbitrationModel,
} from "../packages/core/src/arbitration.js";
import {
  arbitrationLessons,
  skillScenarios,
  lessons,
  type Assignment,
} from "../packages/core/src/curriculum.js";
import { buildScenario } from "../packages/core/src/curriculum-fixtures.js";
import { runArbitrated } from "../apps/control/src/arbitration-runner.js";
import { runSchema } from "../apps/control/src/app.js";
import { isTrainer } from "../apps/dashboard/lib/training-progress.js";
import { randomUUID } from "node:crypto";
const normal: ArbitrationObservation = {
  health: 20,
  food: 20,
  air: 20,
  burning: false,
  threat: false,
  bread: true,
  available: choices,
  goal: "log",
  active: "work",
  progress: 0.3,
  age: 2,
};
test("Emergency precedence, capability masks and fallback", () => {
  const pick = (opts: Partial<ArbitrationObservation>) =>
    decide({ ...normal, ...opts }).selected;
  assert.equal(pick({}), "work");
  assert.equal(pick({ food: 9 }), "eat");
  assert.equal(pick({ food: 9, threat: true }), "fight");
  assert.equal(pick({ food: 9, threat: true, health: 4 }), "flee");
  assert.equal(pick({ food: 9, threat: true, air: 6 }), "escape");
  assert.equal(pick({ burning: true, available: ["work", "wait"] }), "wait");
  assert.equal(pick({ food: 8, bread: false }), "wait");
  const model = {
    weights: [Array.from({ length: 21 }, (_, i) => Number(i === 19))],
    bias: [0],
    head: [[9], [0], [0], [0]],
    offset: [0, 0, 0, 0],
  } as ArbitrationModel;
  const learned = decide({ ...normal, threat: true }, model);
  assert.equal(learned.raw, "work");
  assert.ok(learned.override);
  assert.equal(learned.selected, "fight");
});
test("Nested tasks restore progress and clear stale frames", () => {
  const s = new TaskStack(),
    frame = { goal: "log", tick: 2, progress: 0.5 };
  assert.equal(s.transition({ ...frame, skill: "work" }, "eat"), "interrupt");
  s.transition({ ...frame, skill: "eat" }, "escape");
  assert.equal(s.frames[0].progress, 0.5);
  assert.equal(s.transition({ ...frame, skill: "escape" }, "eat"), "resume");
  assert.equal(s.transition({ ...frame, skill: "eat" }, "wait"), "stabilise");
  assert.equal(s.transition({ ...frame, skill: "wait" }, "work"), "resume");
  assert.equal(s.frames.length, 0);
});
function assignment(lesson: string): Assignment {
  return {
    lesson,
    heldOut: true,
    difficulty: 4,
    offset: 0,
    parent: randomUUID(),
    composition: {
      name: "agent",
      hashes: {},
      created: 0,
      id: randomUUID(),
      sources: Object.fromEntries(
        [...arbitrationLessons, ...lessons, ...skillScenarios]
          .flatMap((l) => l.networks)
          .map((k) => [k, randomUUID()]),
      ),
    },
  };
}
test("All arbitration fixtures support managed Mineflayer setups and disjoint held-out seeds", () => {
  assert.equal(arbitrationLessons.length, 19);
  assert.equal(lessons.filter((l) => !l.blocked).length, 42);
  for (const l of [
    ...arbitrationLessons,
    ...lessons.filter((l) => l.stage === "phase9g"),
  ]) {
    assert.ok(isTrainer(l.stage));
    const job = assignment(l.id);
    const a = buildScenario(job, 42, 1, 4);
    assert.deepEqual(a, buildScenario(job, 42, 1, 4));
    assert.notEqual(
      a.seed,
      buildScenario({ ...job, heldOut: false }, 42, 1, 4).seed,
    );
    assert.ok(a.events);
    const { curriculumDimension, ...arena } = a.arena;
    runSchema.parse({
      stage: "skill",
      component: "evaluation",
      skill: curriculumSession(a.steps[0].fixture.session),
      arena,
      setup: a.setup,
      mode: "minecraft",
      backend: "mineflayer",
      agents: 4,
      ticksPerEpisode: 300,
      tickMs: 100,
    });
  }
});
test("all physical 7B scenarios have valid managed arenas and cover all 12 skill networks", () => {
  assert.equal(new Set(skillScenarios.map((l) => l.id)).size, 45);
  assert.equal(
    new Set(skillScenarios.flatMap((l) => l.networks.map((n) => n.slice(0, 2))))
      .size,
    12,
  );
  for (const l of skillScenarios) {
    const job = {
      ...assignment(l.id),
      heldOut: false,
      difficulty: 2,
      fineTuneSelector: true,
    };
    const scenario = buildScenario(job, 42, 1, 1);
    const { curriculumDimension, ...arena } = scenario.arena;
    assert.equal(
      new Set(scenario.setup.items.map((i) => i.slot)).size,
      scenario.setup.items.length,
      l.name,
    );
    runSchema.parse({
      stage: "skill",
      component: "evaluation",
      skill: curriculumSession(scenario.steps[0].fixture.session),
      arena,
      setup: scenario.setup,
      mode: "minecraft",
      backend: "mineflayer",
      agents: 1,
      ticksPerEpisode: 300,
      tickMs: 100,
    });
    if (l.id === "4R.1")
      assert.ok(
        scenario.setup.items.some((i) => i.item === "minecraft:oak_log"),
      );
    if (l.id === "9A.3")
      assert.ok(
        !scenario.setup.items.some((i) => i.item === "minecraft:oak_log"),
      );
    if (l.id === "4R.5") assert.equal(arena.blueprint.entities[0].type, "cow");
    if (l.id === "4R.9")
      assert.ok(
        arena.blueprint.regions.some((r) => r.block === "minecraft:water"),
      );
  }
});

test("Live loop preserves partial gathering through a nested hunger and fire event", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "arbitration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const job = assignment("4C.5"),
    scenario = buildScenario(job, 42, 1, 1);
  let food = 20,
    fire = false,
    progress = 0,
    applies = 0;
  const env = {
    survival: () => ({ air: 20, burning: fire }),
    observe: () => ({
      position: { x: 1, y: 1, z: 1 },
      health: 20,
      food,
      inventory: { bread: 1, oak_log: progress === 1 ? 2 : 0 },
    }),
    interrupt() {},
    async apply() {},
    async createSkillTrial(f: { session: { network: string } }) {
      const network = f.session.network;
      return {
        inspect: () => ({
          progress,
          done: progress === 1,
          target: { x: 1, y: 1, z: 1 },
        }),
        async apply() {
          if (network === "3C.3") {
            progress += 0.5;
            applies++;
          }
          if (network === "3I.2" && fire === false && applies === 1) {
            if (++eats >= 2) food = 18;
          }
          if (network === "3I.1") fire = false;
        },
        async close() {},
      };
    },
  };
  let eats = 0;
  const context = {
    dir,
    job,
    scenario,
    index: 0,
    child: randomUUID(),
    episode: 1,
    spec: { tickMs: 2, ticksPerEpisode: 40, agents: 1, seed: 42 },
    member: { state: { username: "a", ticks: 0 }, env },
    policy: async () => ({ reset: async () => {}, act: async () => ({}) }),
    inspect: async () => ({}),
    stop: () => false,
    report() {},
    observe: () => ({}),
    status: async (key: string) => {
      if (key.endsWith("hunger")) food = 10;
      if (key.endsWith("fire")) fire = true;
      return { serverTick: 4 };
    },
  };
  const row = await runArbitrated(
    context as unknown as Parameters<typeof runArbitrated>[0],
  );
  assert.equal(row.success, true, row.failure);
  assert.equal(applies, 2);
  assert.equal(summarise([row.arbitration!]).resumption, 100);
  const traces = (await readFile(join(dir, "decisions.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line).arbitration);
  assert.ok(traces.some((a) => a.stack.length === 2));
  assert.ok(
    traces.some((a) => a.transition === "resume" && a.executed === "work"),
  );
});

import Fastify from "fastify";
import { Store } from "../apps/control/src/store.js";
import { registerCurriculum } from "../apps/control/src/curriculum-control.js";
import { curriculumVersion } from "../packages/core/src/curriculum.js";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { readSelector } from "../apps/control/src/arbitration-runner.js";
test("Control trains from practice and loads a hash-locked selector", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "selector-"));
  const store = new Store(":memory:"),
    app = Fastify();
  const close = registerCurriculum(
    app,
    store,
    {} as never,
    dir,
    async () => {
      throw Error("unexpected launch");
    },
    async () => ({ ready: true, reason: "" }),
  );
  t.after(async () => {
    close();
    await app.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const catalog = await app.inject("/arbitration/catalog");
  assert.equal(catalog.json().stages.length, 3);
  assert.equal(
    (await app.inject("/arbitration/readiness")).json().world.ready,
    true,
  );
  const agent = assignment("4A.1").composition,
    child = randomUUID();
  const source = {
    id: randomUUID(),
    mode: "Evaluation",
    queue: ["4A.1"],
    children: [child],
    compositions: [agent],
    version: curriculumVersion,
    status: "completed",
  };
  store.saveCurriculum("run", source);
  const train = () =>
    app.inject({
      method: "POST",
      url: "/arbitration/models",
      payload: { runs: [source.id] },
    });
  assert.match((await train()).body, /practice runs/);
  source.mode = "Practice";
  store.saveCurriculum("run", source);
  await mkdir(join(dir, child));
  const common = {
    child,
    episode: 1,
    heldOut: false,
    agent: "agent",
    composition: agent.id,
  };
  await writeFile(
    join(dir, child, "curriculum.jsonl"),
    JSON.stringify({ ...common, success: true, survived: true, ms: 500 }) +
      "\n",
  );
  await writeFile(
    join(dir, child, "decisions.jsonl"),
    JSON.stringify({
      ...common,
      ms: 0,
      arbitration: { decision: decide(normal) },
    }) + "\n",
  );
  const response = await train();
  assert.equal(response.statusCode, 200, response.body);
  let model = response.json();
  for (let i = 0; i < 300 && model.status === "running"; i++) {
    await sleep(200);
    model = (await app.inject("/arbitration/models")).json()[0];
  }
  assert.equal(model.status, "completed", model.error);
  agent.arbitration = {
    version: 1,
    model: model.id,
    rules: {
      criticalHealth: 8,
      hunger: 12,
      air: 12,
      stableTicks: 3,
      commit: 5,
    },
  };
  agent.hashes.selector = model.hash;
  const selector = await readSelector(agent, dir);
  assert.equal(selector?.samples, 1);
  assert.equal(decide({ ...normal, age: 10 }, selector).selected, "work");
  agent.hashes.selector = "invalid";
  await assert.rejects(readSelector(agent, dir), /changed/);
});

test("9G.4 requires server confirmation, perception, a response and restored progress", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "encounter-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const job = assignment("9G.4"),
    scenario = buildScenario(job, 42, 1, 1);
  let visible = false,
    logs = 0,
    planks = 0,
    responses = 0,
    stage = "log";
  const env = {
    survival: () => ({ air: 20, burning: false }),
    observe: () => ({
      position: { x: 1, y: 1, z: 1 },
      health: 20,
      food: 20,
      inventory: { oak_log: logs, oak_planks: planks },
      combat: { targets: visible ? [{ sight: { visible: true } }] : [] },
    }),
    interrupt() {},
    async apply(a: { attack?: boolean }) {
      if (a.attack) responses++;
    },
    async createSkillTrial(f: { session: { network: string } }) {
      if (f.session.network === "3E.1") stage = "planks";
      return {
        inspect: () => ({
          progress: stage === "log" ? logs / 2 : planks / 4,
          done: stage === "log" ? logs === 2 : planks === 4,
          target: { x: 1, y: 1, z: 1 },
        }),
        async apply() {
          assert.ok(!visible);
          if (stage === "log") logs++;
          else planks += 4;
        },
        async close() {},
      };
    },
  };
  const context = {
    dir,
    job,
    scenario,
    index: 0,
    child: randomUUID(),
    episode: 1,
    spec: { tickMs: 5, ticksPerEpisode: 30, agents: 1, seed: 42 },
    member: { state: { username: "a", ticks: 0 }, env },
    policy: async () => ({
      reset: async () => {},
      act: async () => ({ attack: true }),
    }),
    inspect: async () => ({}),
    stop: () => false,
    report() {},
    observe: () => ({ combat: {} }),
    status: async (key: string) => {
      if (key.endsWith("hostile")) visible = true;
      if (key.endsWith("safe")) {
        assert.ok(responses > 0);
        visible = false;
      }
      return {
        serverTick: 4,
        cells: [{ alive: Number(visible), kills: Number(!visible), damage: 0 }],
      };
    },
  };
  const row = await runArbitrated(
    context as unknown as Parameters<typeof runArbitrated>[0],
  );
  assert.equal(row.success, true, row.failure);
  assert.equal(logs, 2);
  assert.equal(planks, 4);
  assert.equal(row.arbitration?.resumed, 1);
});
