import assert from "node:assert/strict";
import test from "node:test";
import { createHash, randomUUID } from "node:crypto";
import {
  curriculumVersion,
  type CurriculumRun,
} from "../packages/core/src/curriculum.js";
import { mkdtemp, rm, readFile, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import Fastify from "fastify";
import { registerCurriculum } from "../apps/control/src/curriculum-control.js";
import { training } from "../apps/control/src/arbitration-training.js";
import { Store } from "../apps/control/src/store.js";
import { selectorCurriculum } from "../apps/control/src/selector-curriculum.js";
import { generalistIds } from "../packages/core/src/phase3.js";
import {
  encodeSkillState,
  baseState,
  classifySkill,
  contextWidth,
  contextLessons,
  legacySchema,
  legacyWidth,
  inputRanges,
  validateSelector,
  selectorLessons,
  type SelectorModel,
} from "../packages/core/src/skill-selector.js";
import { readSelector } from "../apps/control/src/arbitration-runner.js";
import { defaults } from "../packages/core/src/arbitration.js";
import { routeSkill } from "../apps/control/src/skill-router.js";
import {
  sections,
  trainingGroups,
} from "../apps/dashboard/lib/training-stages.js";

test("Phase 10 enforces selector training at admission while ordinary practice stays separate", async (t) => {
  const app = Fastify();
  const store = new Store(":memory:");
  const close = registerCurriculum(
    app,
    store,
    {} as never,
    "",
    async () => {
      throw Error("No launches expected");
    },
    async () => ({ ready: true, reason: "" }),
  );
  t.after(async () => {
    close();
    await app.close();
    store.close();
  });
  const model = randomUUID(),
    composition = randomUUID();
  const selector = { id: model, status: "completed", kind: "skill-selector" };
  const agent = {
    id: composition,
    arbitration: { model },
    sources: { "3C.1": "wood", "3C.3": "wood", "3E.1": "planks" },
  };
  store.saveCurriculum("selector", selector);
  store.saveCurriculum("composition", agent);
  const start = (mode: string, fineTuneSelector?: boolean) =>
    app.inject({
      method: "POST",
      url: "/curriculum/runs",
      payload: {
        composition,
        mode,
        fineTuneSelector,
        lesson: "9A.3",
        trials: 2,
        ticks: 100,
        seed: 42,
        agents: 1,
        difficulty: 2,
      },
    });
  assert.match(
    (await start("End-to-end", false)).body,
    /requires selector reinforcement/,
  );
  const batch = await start("End-to-end");
  assert.equal(batch.statusCode, 200, batch.body);
  assert.equal(batch.json().fineTuneSelector, true);
  const cancel = await app.inject({
    method: "POST",
    url: "/curriculum/runs/" + batch.json().id + "/cancel",
  });
  assert.equal(cancel.statusCode, 200, cancel.body);
  const course = (scenarios: string[]) =>
    app.inject({
      method: "POST",
      url: "/curriculum/runs",
      payload: {
        mode: "Skill scenarios",
        composition,
        lesson: scenarios[0],
        scenarios,
        trials: 2,
        ticks: 100,
        seed: 42,
        agents: 1,
        difficulty: 2,
      },
    });
  assert.match((await course(["4R.5"])).body, /compatible Phase 7B/);
  assert.match((await course(["4R.1", "4R.1"])).body, /compatible Phase 7B/);
  const physical = await course(["4R.1", "9A.3"]);
  assert.equal(physical.statusCode, 200, physical.body);
  assert.deepEqual(physical.json().queue, ["4R.1", "9A.3"]);
  assert.equal(physical.json().fineTuneSelector, true);
  await app.inject({
    method: "POST",
    url: "/curriculum/runs/" + physical.json().id + "/cancel",
  });
  const practice = await start("Practice");
  assert.equal(practice.statusCode, 200, practice.body);
  assert.ok(!practice.json().fineTuneSelector);
});

test("one Phase 7 classifier has training and held-out examples for every skill", () => {
  const group = trainingGroups.find((g) => g.section === sections.arbitration)!;
  assert.deepEqual(
    group.stages.map((s) => s.code),
    ["7A", "7B"],
  );
  const data = selectorCurriculum();
  assert.equal(data.catalogue.length, 12);
  assert.ok(data.lessons >= 200);
  assert.ok(data.samples.length > 20000);
  const split = new Map<string, boolean>();
  for (const row of data.samples) {
    const hash = createHash("sha256")
      .update(new Float32Array(row.features))
      .update(JSON.stringify(row.goals ?? {}))
      .digest("hex");
    if (split.has(hash))
      assert.equal(
        split.get(hash),
        row.heldOut,
        "training and validation inputs must be disjoint",
      );
    split.set(hash, row.heldOut);
  }
  for (const [name, [start, end]] of Object.entries(inputRanges)) {
    if (name.includes("encoder")) continue;
    for (const heldOut of [true, false])
      assert.ok(
        data.samples.some(
          (s) =>
            s.heldOut === heldOut && s.features.slice(start, end).some(Boolean),
        ),
        name,
      );
  }
  assert.equal(legacyWidth, 358);
  const recorded = encodeSkillState({
    ...baseState,
    perception: Array(32).fill(0.2),
    memory: Array(128).fill(0.3),
    seen: { boat: 2 },
  });
  assert.deepEqual(
    recorded.features.slice(0, legacyWidth),
    encodeSkillState(
      {
        ...baseState,
        perception: Array(32).fill(0.2),
        memory: Array(128).fill(0.3),
      },
      legacySchema,
    ).features,
  );
  assert.throws(() =>
    encodeSkillState({ ...baseState, recentPlans: [[0, 1]] }),
  );
  for (const id of generalistIds) {
    for (const heldOut of [true, false])
      assert.ok(
        data.samples.some((s) => s.target === id && s.heldOut === heldOut),
      );
  }
  const plain = encodeSkillState(baseState);
  assert.equal(plain.features.length, contextWidth);
  for (const key of ["memory", "perception", "localMap"] as const) {
    const observed = encodeSkillState({
      ...baseState,
      [key]: Array({ memory: 128, perception: 32, localMap: 125 }[key]).fill(0),
    });
    assert.notDeepEqual(plain.features, observed.features);
  }
  assert.throws(() => encodeSkillState({ ...baseState, memory: [1] }));
});

test("the control API trains an export that TypeScript can run with a changing inventory and availability mask", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "skill-selector-"));
  const app = Fastify();
  const store = new Store(":memory:");
  const batches: CurriculumRun[] = [];
  const trainer = training(app, store, dir, () => batches);
  t.after(async () => {
    trainer.close();
    await app.close();
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const request = await app.inject({
    method: "POST",
    url: "/arbitration/models",
    payload: { kind: "skill-selector", runs: [] },
  });
  assert.equal(request.statusCode, 200, request.body);
  let job = request.json();
  for (let n = 0; n < 600 && job.status === "running"; n++) {
    await delay(150);
    job = (await app.inject("/arbitration/models")).json()[0];
  }
  assert.equal(job.status, "completed", job.error);
  assert.equal(job.practiceRows, 0);
  assert.ok(job.validation > 0 && job.accuracy > 0.8);
  const model: SelectorModel = JSON.parse(
    await readFile(join(dir, "arbitration", job.id, "model.json"), "utf8"),
  );
  validateSelector(model);
  assert.equal(job.inputs["Goal vocabulary"], model.vocabulary.length);
  assert.equal(job.inputs["Perception encoder"], 0);
  assert.equal(job.inputs["Memory encoder"], 0);
  for (const [group, rate] of Object.entries(job.contextAccuracy))
    assert.ok(Number(rate) > 0.8, group);
  for (const lesson of contextLessons) {
    for (const [step, expected] of lesson.steps) {
      const x = encodeSkillState({ ...baseState, ...step });
      assert.equal(classifySkill(model, x).selected, expected, lesson.name);
    }
  }
  const legacy = {
    ...model,
    schema: legacySchema,
    hidden: model.hidden.map((row) => [
      ...row.slice(0, legacyWidth),
      ...row.slice(contextWidth),
    ]),
  };
  validateSelector(legacy);
  assert.equal(
    classifySkill(
      legacy,
      encodeSkillState({ ...baseState, objective: "wood" }, legacySchema),
    ).selected,
    "3C.1",
  );
  const agent = {
    id: "a",
    name: "trial",
    created: 1,
    hashes: { selector: job.hash },
    sources: {},
    arbitration: { model: job.id, version: 1 as const, rules: defaults },
  };
  assert.equal((await readSelector(agent, dir))?.version, 2);
  await assert.rejects(
    readSelector({ ...agent, hashes: { selector: "changed" } }, dir),
    /changed/,
  );

  assert.throws(() =>
    validateSelector({ ...model, catalogue: [...model.catalogue].reverse() }),
  );
  const lesson = selectorLessons.find((l) => l.name === "Prepare planks")!;
  for (const [s, target] of lesson.steps) {
    const input = encodeSkillState({ ...baseState, ...s });
    const result = classifySkill(model, input);
    assert.equal(result.selected, target);
    assert.ok(
      Math.abs(result.ranking.reduce((n, r) => n + r.probability, 0) - 1) <
        1e-6,
    );
    assert.equal(classifySkill(model, input, []).selected, undefined);
    assert.equal(classifySkill(model, input, ["3J.1"]).selected, "3J.1");
  }
  const sources = Object.fromEntries(generalistIds.map((n) => [n, "frozen"]));
  const raw = {
    health: 20,
    food: 20,
    inventory: { bread: 1 },
    tick: 1,
    position: { x: 0, y: 0, z: 0 },
  };
  const normal = { air: 20, threat: false, burning: false, progress: 0 };
  for (const [x, expected] of [
    [18, "3B.1"],
    [1, "3J.1"],
  ] as const) {
    const sensed = routeSkill(
      model,
      sources,
      "pickup",
      {
        ...raw,
        inventory: {},
        inputs: {
          schemaVersion: 1,
          sequence: 1,
          tick: 1,
          at: 1,
          diagnostics: { droppedEvents: 0, droppedBytes: 0, eventBytes: 0 },
          channels: {
            "entities.visible": {
              status: "ready",
              sampledAt: 1,
              source: "test",
              data: {
                entities: [{ name: "item", position: { x, y: 0, z: 0 } }],
              },
            },
          },
        },
      },
      { goals: { "acquire:oak_log": 1 } },
      normal,
      undefined,
    );
    assert.equal(sensed.selection?.selected, expected);
  }
  const a = routeSkill(model, sources, "log", raw, {}, normal, "3C.1");
  const b = routeSkill(model, sources, "log", raw, {}, normal, "3G.1");
  assert.deepEqual(
    a.selection,
    b.selection,
    "the teaching target must never affect inference",
  );
  assert.equal(a.selection?.selected, "3C.1");
  assert.equal(a.selection?.behaviorProbability, undefined);

  // A genuine TS rollout sampled under the parent policy. Flip only the episode
  // outcome and ensure the same action gets opposite policy-gradient updates.
  const subset = { "3C.1": "one", "3E.1": "two" };
  const rollout = routeSkill(
    model,
    subset,
    "log",
    raw,
    {},
    normal,
    "3E.1",
    0.999999999,
  );
  assert.equal(rollout.selection?.selected, "3E.1");
  assert.ok(rollout.selection!.behaviorProbability! > 0);
  const probability = (m: SelectorModel) =>
    classifySkill(m, rollout.selectorInput, ["3C.1", "3E.1"], 0.999999999)
      .behaviorProbability!;
  const original = probability(model);
  for (const success of [true, false]) {
    const child = randomUUID(),
      id = randomUUID();
    const batch: CurriculumRun = {
      id,
      created: 0,
      updated: 1,
      difficulty: 2,
      seed: 42,
      ticks: 300,
      cursor: 1,
      results: [],
      attempt: 0,
      threshold: 85,
      survival: 90,
      regression: 5,
      version: curriculumVersion,
      status: "completed",
      mode: "Practice",
      queue: ["9A.3"],
      children: [child],
      trials: 1,
      agents: 1,
      compositions: [
        { ...agent, sources: subset, hashes: { ...agent.hashes, ...subset } },
      ],
    };
    batches.push(batch);
    await assert.rejects(trainer.fineTune(id), /compatible completed practice/);
    batch.fineTuneSelector = true;
    batch.mode = "Evaluation";
    await assert.rejects(trainer.fineTune(id), /compatible completed practice/);
    batch.mode = "End-to-end";
    batch.status = "running";
    batch.cursor = 0;
    await assert.rejects(trainer.fineTune(id), /compatible completed practice/);
    batch.cursor = 1;
    const row = {
      child,
      agent: "alice",
      episode: 1,
      composition: agent.id,
      lesson: "9A.3",
      heldOut: false,
    };
    await mkdir(join(dir, child));
    await writeFile(
      join(dir, child, "curriculum.jsonl"),
      JSON.stringify({ ...row, success, survived: true }),
    );
    await writeFile(
      join(dir, child, "decisions.jsonl"),
      JSON.stringify({ ...row, ...rollout, selectorTarget: "3C.1" }),
    );
    if (success) {
      batch.mode = "Skill scenarios";
      const next = randomUUID();
      batch.queue.push("4R.1");
      batch.cursor = 2;
      batch.children.push(randomUUID(), next);
      batch.rollouts = [child, next];
      await mkdir(join(dir, next));
      const second = { ...row, child: next, lesson: "4R.1" };
      await writeFile(
        join(dir, next, "curriculum.jsonl"),
        JSON.stringify({ ...second, success, survived: true }),
      );
      await writeFile(
        join(dir, next, "decisions.jsonl"),
        JSON.stringify({ ...second, ...rollout }),
      );
    }
    if (!success) {
      const attempt = await trainer.fineTune(id);
      const cancel = await app.inject({
        method: "POST",
        url: "/arbitration/models/" + attempt.id + "/cancel",
      });
      assert.equal(cancel.statusCode, 200, cancel.body);
      assert.equal(batch.status, "cancelled");
    }
    const update = await trainer.fineTune(id);
    assert.equal(batch.status, "running");
    assert.equal(batch.selectorUpdate, update.id);
    for (let n = 0; n < 400 && trainer.list()[0].status === "running"; n++)
      await delay(150);
    const candidate = trainer.list()[0];
    assert.equal(candidate.status, "completed", candidate.error);
    assert.equal(batch.status, "completed");
    await assert.rejects(trainer.fineTune(id), /already has a checkpoint/);
    assert.equal(candidate.stage, success ? "7B" : "10");
    assert.equal(candidate.episodes, success ? 2 : 1);
    assert.equal(candidate.parentHash, job.hash);
    assert.equal(candidate.meanReward, success ? 0.995 : -0.605);
    const exported = JSON.parse(
      await readFile(join(dir, "arbitration", update.id, "model.json"), "utf8"),
    );
    validateSelector(exported);
    assert.ok(
      success
        ? probability(exported) > original
        : probability(exported) < original,
    );
    assert.deepEqual(await readSelector(agent, dir), model);
  }
  // Exercise the controller-to-Python speed manifest with a sampled action.
  const child = randomUUID(),
    id = randomUUID(),
    ms = 1800000;
  const row = {
    child,
    agent: "alice",
    episode: 1,
    composition: agent.id,
    lesson: "12.speedrun",
    heldOut: false,
    seed: 43,
  };
  const timed: CurriculumRun = {
    ...batches.at(-1)!,
    id,
    speedrun: true,
    fullGame: true,
    speedBaseline: 0.5,
    ticks: 100000,
    status: "running",
    selectorUpdate: undefined,
    children: [child],
    rollouts: [child],
    queue: [row.lesson],
    results: [
      {
        lesson: row.lesson,
        composition: agent.id,
        failures: {},
        meanMs: ms,
        trials: 1,
        success: 100,
        survival: 100,
        score: 100,
        passed: true,
        regression: false,
        timing: {
          id: child,
          generation: "speed",
          startedAt: 1,
          status: "completed",
          speedrun: true,
          splits: { "enter-end": 800, "kill-dragon": 900, credits: ms },
        },
      },
    ],
  };
  batches.push(timed);
  await mkdir(join(dir, child));
  await writeFile(
    join(dir, child, "decisions.jsonl"),
    JSON.stringify({ ...row, ...rollout, tick: 0 }),
  );
  await writeFile(
    join(dir, child, "curriculum.jsonl"),
    JSON.stringify({ ...row, ms, steps: 1, success: true, survived: true }),
  );
  await writeFile(
    join(dir, child, "survival.json"),
    JSON.stringify({
      child,
      agent: agent.id,
      steps: 10,
      seed: 43,
      deaths: 0,
      generation: "speed",
      ms,
      endMs: 800,
      dragonMs: 900,
      creditsMs: ms,
      success: true,
    }),
  );
  const speed = await trainer.fineTune(id);
  for (let i = 0; i < 400 && trainer.list()[0].status === "running"; i++)
    await delay(150);
  const result = trainer.list()[0];
  assert.equal(result.status, "completed", result.error);
  assert.equal(result.stage, "12");
  assert.equal(result.meanReward, 2 / 3);
  const candidate = JSON.parse(
    await readFile(join(dir, "arbitration", speed.id, "model.json"), "utf8"),
  );
  assert.ok(probability(candidate) > original);
  assert.deepEqual(await readSelector(agent, dir), model);
  assert.equal(
    routeSkill(model, sources, "log", { ...raw, food: 5 }, {}, normal, "3C.1")
      .selection?.selected,
    "3I.1",
  );
});
