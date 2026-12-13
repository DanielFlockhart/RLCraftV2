import { curriculumSession } from "../packages/core/src/phase3.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import {
  curriculum,
  curriculumVersion,
  fullCurriculumQueue,
  lessons,
  evaluate,
  qualification,
  type Episode,
  type CurriculumRun,
  type Assignment,
} from "../packages/core/src/curriculum.js";
import {
  buildScenario,
  verifyDelta,
} from "../packages/core/src/curriculum-fixtures.js";
import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";
import { agentSetupSchema } from "../apps/control/src/agent-setup.js";
import { runSchema } from "../apps/control/src/app.js";
import { frozenInference } from "../apps/control/src/curriculum-inference.js";
import { arenaSpawn, arenaCellOrigin } from "../packages/core/src/arenas.js";
import type { AgentState, Observation } from "@mlcraft/core";
import { Store } from "../apps/control/src/store.js";
import { registerCurriculum } from "../apps/control/src/curriculum-control.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";

import { isTrainer } from "../apps/dashboard/lib/training-progress.js";
import type { Run, RunSpec } from "@mlcraft/core";
const assignment = (key: string): Assignment => ({
  parent: randomUUID(),
  lesson: key,
  composition: {
    name: "test",
    created: 1,
    id: randomUUID(),
    hashes: {},
    sources: Object.fromEntries(
      lessons.flatMap((l) => l.networks).map((n) => [n, randomUUID()]),
    ),
  },
  heldOut: true,
  offset: 0,
  difficulty: 4,
});
test("Phase 9 routes, lesson capabilities and reproducible arenas", () => {
  assert.equal(curriculum.length, 14);
  assert.equal(new Set(lessons.map((l) => l.id)).size, 56);
  for (const l of lessons) {
    assert.ok(isTrainer(l.stage));
    const job = assignment(l.id);
    if (l.blocked) {
      assert.throws(() => buildScenario(job, 42, 1, 1));
      continue;
    }
    for (const difficulty of [1, 2, 3, 4]) {
      job.difficulty = difficulty;
      const fixture = buildScenario(job, 42, 1, 8);
      assert.deepEqual(fixture, buildScenario(job, 42, 1, 8));
      assert.notEqual(
        fixture.seed,
        buildScenario({ ...job, heldOut: false }, 42, 1, 8).seed,
      );
      const { curriculumDimension, ...arena } = fixture.arena;
      if (["Nether", "End"].includes(l.dimension))
        assert.equal(curriculumDimension, l.dimension.toLowerCase());
      const spec = runSchema.parse({
        stage: "skill",
        skill: curriculumSession(fixture.steps[0].fixture.session),
        backend: "mineflayer",
        mode: "minecraft",
        component: "evaluation",
        agents: 8,
        ticksPerEpisode: 300,
        tickMs: 100,
        arena: arenaSpecSchema.parse(arena),
        setup: agentSetupSchema.parse(fixture.setup),
      });
      validateArenaRun(spec);
    }
  }
});
test("the full run checks earlier skills and ends with the four exams", () => {
  const queue = fullCurriculumQueue();
  assert.deepEqual(
    queue.slice(0, 8),
    lessons.slice(0, 8).map((l) => l.id),
  );
  assert.equal(queue[8], "9A.1");
  assert.deepEqual(
    queue.slice(-56),
    lessons.map((l) => l.id),
  );
});
test("a single setup excludes intermediate outputs and evidence must be new", () => {
  const f = buildScenario(assignment("9E.4"), 42, 1, 1);
  const job = { ...assignment("9C.4"), heldOut: false };
  const retry = buildScenario({ ...job, offset: 3 }, 2147483647, 3, 1);
  assert.deepEqual(buildScenario(job, retry.replaySeed, 1, 1), retry);
  assert.equal(f.steps.length, 3);
  assert.ok(f.steps[1].fixture.continuation);
  assert.ok(
    !f.setup.items.some((s) => /raw_iron|iron_ingot|oak_log/.test(s.item)),
  );
  assert.equal(
    verifyDelta(
      "smelt",
      f.steps[1].fixture,
      { iron_ingot: 1 },
      { iron_ingot: 1 },
    ),
    false,
  );
  assert.equal(
    verifyDelta("smelt", f.steps[1].fixture, {}, { iron_ingot: 1 }),
    true,
  );
});
test("recall depends on a landmark observed before leaving the spawn", async () => {
  const job = assignment("9H.2");
  const { arena, steps } = buildScenario(job, 42, 1, 2);
  const index = 1;
  const origin = arenaCellOrigin(arena, index);
  const spawn = arenaSpawn(arena, index);
  const target = steps[2].fixture.targets[0];
  const block = {
    name: "oak_log",
    position: {
      x: origin.x + 1 + target.x,
      y: origin.y + 1 + target.y,
      z: origin.z + 1 + target.z,
    },
  };
  const inference = frozenInference(job);
  for (const seen of [true, false]) {
    const inspect = inference.episode(
      { id: "A", username: "a", runId: "test" } as AgentState,
      1,
      index,
    );
    for (const [i, { op, fixture }] of steps.entries()) {
      const at = 1000 * (i + 1);
      const ready = (data: unknown) => ({
        status: "ready",
        sampledAt: at,
        data,
      });
      const input = {
        inputs: {
          at,
          tick: i,
          channels: {
            "self.pose": ready({
              position: i === 1 ? { ...spawn, z: spawn.z - 7 } : spawn,
            }),
            "self.inventory": ready({ slots: [] }),
            "self.vitals": ready({ health: 20, food: 20 }),
            "world.game": ready({ dimension: "overworld" }),
            "world.blocks": ready({
              blocks: (i === 0 && seen) || i === 2 ? [block] : [],
            }),
          },
        },
      } as unknown as Observation;
      const context = await inspect(input, op, fixture);
      if (op === "back") assert.deepEqual(context.recalled, fixture.targets);
      if (op === "log")
        assert.deepEqual(context.recalled, seen ? fixture.targets : undefined);
    }
  }
  inference.close();
});
test("qualification excludes assisted results and other configurations, detects regressions", () => {
  const rows = Array.from(
    { length: 40 },
    (_, i) =>
      ({
        lesson: "9A.1",
        composition: "a",
        success: i < 34,
        survived: i < 36,
        ms: 3000,
        failure: i < 34 ? undefined : "3C.1",
        score: 80,
      }) as Episode,
  );
  const result = evaluate(rows, 85, 90, 5, 90);
  assert.equal(result.passed, true);
  assert.equal(result.meanMs, 3000);
  assert.deepEqual(result.failures, { "3C.1": 6 });
  assert.equal(evaluate(rows, 85, 90, 5, 91).regression, true);
  const r = {
    version: curriculumVersion,
    results: [result],
    mode: "Evaluation",
    trials: 40,
    regression: 5,
    difficulty: 4,
  } as CurriculumRun;
  assert.deepEqual(qualification([r], "a").passed, ["9A.1"]);
  assert.deepEqual(qualification([r], "b").passed, []);
  assert.deepEqual(
    qualification(
      [
        { ...r, difficulty: 2 },
        { ...r, regression: 10 },
        { ...r, version: 0 },
        { ...r, mode: "Practice" },
      ],
      "a",
    ).passed,
    [],
  );
});
test("control validates a real frozen champion and collects worker evidence without Minecraft", async () => {
  const app = Fastify(),
    store = new Store(":memory:"),
    dir = mkdtempSync(join(tmpdir(), "curriculum-test-"));
  const spec: RunSpec = {
    stage: "skill",
    component: "pipeline",
    agents: 8,
    seed: 41,
    episodes: 3,
    tickMs: 100,
    ticksPerEpisode: 50,
    mode: "minecraft",
    skill: { network: "3C.1",generalist:true, step: 0, population: 8 },
  };
  const model = new MotorNeat(spec, dir),
    id = randomUUID();
  for (let n = 0; n < 3; n++) {
    for (let i = 0; i < 8; i++) {
      model.assign(i);
      model.observe(i, i, i === 1);
    }
    model.endEpisode();
  }
  mkdirSync(join(dir, id));
  writeFileSync(
    join(dir, id, "checkpoint.json"),
    JSON.stringify(model.checkpoint()),
  );
  store.saveRun({ id, status: "completed", spec } as Run);
  const close = registerCurriculum(
    app,
    store,
    {} as never,
    dir,
    async (job) => {
      const child = randomUUID();
      mkdirSync(join(dir, child));
      const run = {
        id: child,
        status: "completed",
        spec: { ...spec, curriculum: job },
      } as Run;
      store.saveRun(run);
      writeFileSync(
        join(dir, child, "curriculum.jsonl"),
        JSON.stringify({
          child,
          lesson: job.lesson,
          composition: job.composition.id,
          episode: 1,
          agent: "Test",
          ms: 1000,
          heldOut: true,
          survived: true,
          success: true,
          score: 100,
        }) + "\n",
      );
      return run;
    },
    async () => ({ ready: true, reason: "" }),
  );
  try {
    const c = await app.inject({
      method: "POST",
      url: "/curriculum/compositions",
      payload: { name: "Agent", sources: { "3C.1": id } },
    });
    assert.equal(c.statusCode, 200, c.body);
    assert.equal(c.json().sources["3C.3"],id);
    const inventory=await app.inject({url:"/curriculum/components"});
    assert.deepEqual(inventory.json().choices.map((c:{network:string})=>c.network),["3C.1"]);
    const incompatible=await app.inject({method:"POST",url:"/curriculum/compositions/validate",payload:{name:"Bad",sources:{"3C.3":id}}});
    assert.ok(incompatible.statusCode>=400);
    assert.equal(c.json().hashes["3C.3"],c.json().hashes["3C.1"]);
    const r = await app.inject({
      method: "POST",
      url: "/curriculum/runs",
      payload: {
        composition: c.json().id,
        lesson: "9A.1",
        mode: "Evaluation",
        difficulty: 4,
        trials: 1,
        ticks: 50,
        seed: 41,
        agents: 1,
      },
    });
    assert.equal(r.statusCode, 200, r.body);
    const url = "/curriculum/runs/" + r.json().id;
    for (
      let i = 0;
      i < 40 && (await app.inject({ url })).json().status === "running";
      i++
    )
      await new Promise((resolve) => setTimeout(resolve, 100));
    const report = (await app.inject({ url: url + "/report" })).json();
    assert.equal(report.run.status, "completed", report.run.reason);
    assert.equal(report.run.results[0].success, 100);
    assert.equal(report.qualification.passed.length, 0);
    assert.ok(
      (await app.inject({ url: url + "/decisions?practice=1" })).statusCode >=
        400,
    );
  } finally {
    close();
    await app.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
