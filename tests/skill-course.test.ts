import { test } from "node:test";
import assert from "node:assert/strict";
import {
  skillCourse,
  newCourse,
  currentVersions,
  skillAgentLimit,
} from "../packages/core/src/skill-course.js";
import { networkIds, skillGeneralistIds } from "../packages/core/src/phase3.js";
import { validLesson } from "../packages/core/src/generalist.js";
import {
  createSkillPlan,
  skillTask,
  finishTraining,
} from "../apps/control/src/skill-plan.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import {
  readLessonStats,
  lessonRuns,
} from "../apps/dashboard/lib/skill-lesson-stats.js";
import {
  mkdtempDisposable,
  writeFile,
  readFile,
  mkdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import type { Run, RunSpec } from "@mlcraft/core";

const settings = {
  step: 0,
  seed: 19,
  population: 16,
  agents: 8,
  tickMs: 100,
  ticksPerEpisode: 100,
  generations: 12,
};
test("every skill track shares the controller's lesson bounds, budgets, and frozen panel sizes", () => {
  for (const network of networkIds) {
    if (!skillGeneralistIds.includes(network)) {
      assert.throws(() => newCourse(network));
      assert.throws(() =>
        createSkillPlan("bad", { ...settings, network }, 0.8),
      );
      continue;
    }
    const course = newCourse(network);
    const generalist = true;
    assert.throws(() =>
      createSkillPlan("bad", { ...settings, network, generalist: false }, 0.8),
    );
    const track = { network, generalist, ...currentVersions(network) };
    assert.equal(validLesson({ ...track, step: course.final + 1 }), false);
    assert.equal(
      course.steps.length,
      course.modules.length ? course.modules.length * course.size : 4,
    );
    const limits = course.steps.map((_, i) => 1 + (i % 2));
    const p = createSkillPlan(
      "plan",
      { ...settings, network, generalist, lessonGenerations: limits },
      0.8,
    );
    for (const [step, label] of course.steps.entries()) {
      assert.ok(validLesson({ ...track, step }), network + " " + label);
      p.step = step;
      p.trained = 0;
      p.phase = "train";
      assert.equal(skillTask(p).generations, limits[step]);
      finishTraining(p, "train", [0], []);
      assert.equal(skillTask(p).generations, course.panelTrials(step) ?? 4);
      assert.ok(skillTask(p).generations <= course.evaluationLimit);
    }
  }
});
test("generalist modules, motor mastery and archived plans keep their labels and gates", () => {
  const course = newCourse("3G.1");
  assert.match(course.steps[24], /^D01 /);
  assert.equal(course.modules[3], "Smelting");
  assert.equal(course.examTrials(47), 42);
  assert.equal(course.gate(47, 0.8, 0.92), 0.92);
  assert.equal(newCourse("3C.1").gate(15), 0.85);
  assert.equal(newCourse("3C.1").gate(3), 0.8);
  assert.equal(newCourse("3A.1").gate(95, 0.8, 0.85), 0.9);
  assert.equal(newCourse("3B.1").examTrials(47), 42);
  assert.equal(skillAgentLimit("3K.1"), 64);
  for (const [network, count] of [
    ["3A.1", 9],
    ["3B.1", 11],
    ["3H.1", 8],
    ["3L.1", 4],
  ] as const) {
    const legacy = skillCourse({ network, generalist: true });
    assert.equal(legacy.steps.length, count);
    assert.equal(legacy.gate(count - 1), 0.85);
    assert.equal(legacy.gate(0), 0.8);
    assert.equal(legacy.examTrials(count - 1), undefined);
  }
});
test("scored practice rotates prior lessons without changing held-out or frozen exercises", () => {
  for (const network of skillGeneralistIds) {
    const p = createSkillPlan(
      "plan",
      { ...settings, network, generalist: true, step: 5 },
      0.8,
    );
    p.champions = [{ step: 1, rate: 0.8, runId: "prior", slot: 0 }];
    const task = skillTask(p);
    assert.deepEqual(task.rehearsal, [1]);
    const exercise = (episode: number, frozen = false) => {
      const f = skillFixture(
        task,
        settings.seed,
        episode,
        settings.agents,
        frozen,
      );
      return (
        f.motorTask?.lesson ??
        f.travel?.lesson ??
        f.mining?.lesson ??
        f.player?.lesson
      );
    };
    assert.equal(exercise(9), 1, network);
    assert.equal(exercise(10), 1, network);
    assert.equal(exercise(11), 5, network);
    assert.equal(exercise(4, true), 5, network);
    delete p.adaptivePractice;
    if (network !== "3A.1") assert.equal(skillTask(p).rehearsal, undefined);
  }
});
test("generalist cards exclude old individual task runs and PvP", () => {
  const stats = readLessonStats(
    '{"episode":1,"trials":4,"successes":3,"heldOut":true}',
    "",
  );
  assert.deepEqual(stats.heldOut, { wins: 3, trials: 4 });
  const runs = [
    { id: "pvp", spec: { component: "pipeline" } },
    {
      id: "general",
      spec: { component: "pipeline", skill: { step: 0, generalist: true } },
    },
    { id: "branch", spec: { component: "pipeline", skill: { step: 0 } } },
  ] as Run[];
  assert.deepEqual(
    lessonRuns(runs, undefined, 0).map((r) => r.id),
    ["general"],
  );
});

test("combat and skill checkpoints preserve partial batches and replay the same next generation", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "player-resume-"));
  for (const combat of [false, true]) {
    const id = combat ? "combat" : "skill";
    const spec: RunSpec = {
      stage: combat ? "pvp" : "skill",
      mode: "minecraft",
      component: "pipeline",
      agents: 3,
      seed: 43,
      episodes: 18,
      ticksPerEpisode: 120,
      tickMs: 100,
      ...(combat
        ? { combat: "C10", combatPopulation: 8 }
        : {
            skill: {
              network: "3G.1",
              generalist: true,
              skillVersion: 2,
              step: 0,
              population: 8,
            },
          }),
    };
    const create = (resume?: string) =>
      combat
        ? new CombatNeat({ ...spec, combatResume: resume }, dir.path)
        : new MotorNeat({ ...spec, motorResume: resume }, dir.path);
    const engine = create();
    function advance(population: typeof engine, start: number, end: number) {
      for (let i = start; i < end; i++) {
        for (let j = 0; j < 3; j++) {
          population.assign(j);
          population.observe(j, i + j, (i + j) % 3 === 0);
        }
        population.endEpisode();
      }
    }
    advance(engine, 0, 16);
    const before = engine.checkpoint();
    assert.equal(before.generation, 1);
    assert.ok(before.resumeState.evaluated.length > 0);
    const path = join(dir.path, id, "checkpoint.json");
    await mkdir(join(dir.path, id));
    const bytes = JSON.stringify({ ...before, seed: spec.seed });
    await writeFile(path, bytes);
    const resumed = create(id);
    assert.deepEqual(resumed.report(), engine.report());
    advance(resumed, 16, 18);
    advance(engine, 16, 18);
    assert.equal(resumed.report().generation, 2);
    const normalize = (population: typeof engine) =>
      JSON.parse(
        JSON.stringify({ ...population.checkpoint(), resumeRunId: undefined }),
      );
    assert.deepEqual(normalize(resumed), normalize(engine));
    assert.equal(await readFile(path, "utf8"), bytes);
  }
});
