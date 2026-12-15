import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  motorNames,
  motorGoals,
  motorCode,
  motorCourse,
  motorStep,
  type MotorTask,
} from "../packages/core/src/motor-lessons.js";
import {
  motorSensors,
  motorTracker,
  type MotorFrame,
} from "../packages/core/src/motor-feedback.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import {
  lessons,
  validLesson,
  examination,
} from "../packages/core/src/generalist.js";
import { arenaSpecSchema } from "../apps/control/src/arenas.js";
import {
  arenaBlockCount,
  ARENA_BLOCK_BUDGET,
} from "../packages/core/src/arenas.js";
import {
  createSkillPlan,
  nextSkillLesson,
  finishTraining,
  finishPanel,
  skillTask,
} from "../apps/control/src/skill-plan.js";
import { stageSchema } from "../packages/agents/src/skill-policy.js";

const settings = {
  network: "3A.1" as const,
  generalist: true,
  step: 0,
  population: 11,
  agents: 8,
  generations: 1,
  seed: 19,
  ticksPerEpisode: 300,
  tickMs: 100,
};
const practical = motorNames.map((_, i) => i).filter((i) => i % 12 !== 11);
test("96 motor fixtures share a stage schema and remain deterministic across partial batches", () => {
  assert.equal(motorNames.length, 96);
  assert.equal(motorGoals.length, 96);
  assert.equal(lessons("3A.1").length, 96);
  assert.equal(lessons("3B.1").length, 48);
  assert.equal(validLesson({ ...settings, step: 96 }), false);
  assert.equal(validLesson({ ...settings, motorVersion: 1, step: 9 }), false);
  assert.equal(stageSchema("3A.1", 2).outputs.length, 43);
  assert.deepEqual(stageSchema("3A.1", 2), stageSchema("3A.2", 2));
  assert.ok(!stageSchema("3B.1").inputs.includes("desired_speed"));
  for (let step = 0; step < 96; step++) {
    const s = { ...settings, step, motorVersion: 2 as const };
    assert.equal(examination(s.network, step), step % 12 === 11);
    for (const seed of [9, 47, 183, 4096]) {
      const f = skillFixture(s, seed, 1, 8);
      assert.deepEqual(f, skillFixture(s, seed, 2, 8));
      assert.deepEqual(
        skillFixture(s, seed, 5, 8),
        skillFixture(s, seed, 6, 8),
      );
      assert.ok(f.motorTask);
      const held = skillFixture(s, seed, 5, 8);
      const frozen = skillFixture(s, seed, 1, 8, true);
      assert.equal(
        new Set([f, held, frozen].map((item) => item.arena.blueprint.spawn.z))
          .size,
        3,
      );
      arenaSpecSchema.parse(f.arena);
      assert.ok(arenaBlockCount(f.arena, 64) <= ARENA_BLOCK_BUDGET);
    }
  }
  assert.deepEqual(
    new Set(Array.from({ length: 88 }, (_, i) => motorStep(95, i, 17))),
    new Set(practical),
  );
  for (let m = 0; m < 7; m++)
    assert.deepEqual(
      new Set(
        Array.from({ length: 11 }, (_, i) => motorStep(m * 12 + 11, i, 5)),
      ),
      new Set(practical.slice(m * 11, m * 11 + 11)),
    );
});
const zero = { x: 0, y: 0, z: 0 };
const idle: MotorFrame = {
  position: zero,
  ground: true,
  health: 20,
  controls: {},
  surface: "stone",
  water: false,
  ladder: false,
  yaw: 0,
  pitch: 0,
  clearance: 0,
  edge: 4,
  vy: 0,
};
// Feed independent physics samples. Passing the endpoint alone must not satisfy a multi-part task.
function trace(task: MotorTask) {
  const t = motorTracker(task, zero),
    code = motorCode(task.lesson);
  let p = zero,
    result = t.sample({ ...idle, yaw: task.startYaw }, true);
  for (const [i, c] of task.commands.entries()) {
    const start = p,
      m = c.mode;
    const jump = m === "jump" || m === "sprintJump",
      sprint = m === "sprint" || m === "sprintJump";
    const length = Math.hypot(c.x - p.x, c.z - p.z);
    const duration = jump
      ? 12
      : m === "pace"
        ? 20
        : Math.max(1, Math.round(length / (c.speed || 0.2)));
    for (let n = 1; n <= duration + c.hold + 20; n++) {
      const a = Math.min(1, n / duration);
      const x =
        m === "pace" ? task.sign * n * c.speed : start.x + (c.x - start.x) * a;
      const z = start.z + (c.z - start.z) * a;
      const y =
        jump && n < duration ? 1.24 * Math.sin(a * Math.PI) + a * c.y : c.y * a;
      const yaw = c.turn
        ? task.startYaw + c.turn * Math.min(1, n / 14)
        : m === "orbit" || m === "face"
          ? Math.atan2(x - task.sign * (m === "orbit" ? 3 : 4), z)
          : c.yaw;
      p = { x, y, z };
      t.disturb();
      result = t.sample({
        ...idle,
        position: p,
        yaw:
          yaw +
          (m === "track" || code === "H03" ? 0.45 * Math.sin(n * 0.1) : 0),
        pitch: c.pitch,
        controls: {
          forward: m !== "still",
          jump: jump && n === 1,
          sprint,
          sneak: m === "sneak",
        },
        ground: (!jump && m !== "drop") || n >= duration,
        vy: jump && n === 1 ? 0.32 : 0,
        water:
          m === "water"
            ? code !== "G06" || n < duration - 5
            : m === "wade" && a < 0.7,
        ladder: m === "ladder",
        surface:
          code === "G10" || (code === "H06" && a > 0.5) ? "soul_sand" : "ice",
      });
      assert.equal(result.motorFeedback.inputs.length, motorSensors.length);
      assert.ok(
        result.motorFeedback.inputs.every(
          (v) => Number.isFinite(v) && Math.abs(v) <= 1,
        ),
      );
      assert.ok(
        !result.motorFeedback.failure,
        code + " " + result.motorFeedback.failure,
      );
      if (result.done || result.progress >= (i + 1) / task.commands.length)
        break;
    }
    assert.ok(
      result.progress >= (i + 1) / task.commands.length,
      code + " stalled at " + i,
    );
  }
  assert.ok(result.done);
}
for (const lesson of practical)
  test(
    motorCode(lesson) +
      " " +
      motorNames[lesson] +
      " verifies completion and rejects failure",
    () => {
      for (const seed of [31, 51293]) {
        const task = motorCourse(lesson, seed).motorTask;
        trace(task);
        const fail = motorTracker(task, zero).sample({ ...idle, health: 0 });
        assert.equal(fail.done, false);
        assert.equal(fail.motorFeedback.failure, "DIED");
        const skip = motorTracker(task, zero);
        const last = task.commands.at(-1)!;
        assert.equal(
          skip.sample({
            ...idle,
            position: last,
            yaw: last.yaw,
            pitch: last.pitch,
          }).done,
          false,
        );
      }
    },
  );
test("frozen review and retention survive persistence and enforce a module floor", () => {
  for (const weak of [true, false]) {
    let p = createSkillPlan(
      "test",
      {
        ...settings,
        continueMixed: true,
        lessonGenerations: Array(96).fill(1),
      },
      0.8,
    );
    for (let step = 0; step < 96; step++) {
      assert.equal(p.step, step);
      finishTraining(p, "run" + step, [0], [0]);
      while (p.phase !== "train" && p.status === "running") {
        const task = skillTask(p);
        p = JSON.parse(JSON.stringify(p));
        assert.deepEqual(task, skillTask(p));
        const n = task.generations * settings.agents;
        if (task.step === 95) assert.equal(task.generations, 88);
        const modules = Array.from({ length: 8 }, (_, m) => ({
          wins: weak && m === 6 ? 60 : 88,
          trials: 88,
        }));
        finishPanel(p, {
          runId: "panel",
          panel: task.panel!,
          wins: weak && task.step === 95 ? n - 28 : n,
          trials: n,
          slot: 0,
          modules,
        });
      }
      assert.equal(p.step, step);
      if (p.champions.at(-1)?.step === step) nextSkillLesson(p);
    }
    assert.equal(!!p.mixed, !weak);
    assert.equal(p.status, "running");
    if (weak) assert.equal(skillTask(p).generations, 1);
    assert.equal(
      p.history[83].scores.filter((s) => s.panel === "regression").length,
      7,
    );
  }
});
test("motor rehearsal uses two older scenarios and one weak scenario per ten scored starts", () => {
  const s = {
    ...settings,
    step: 50,
    rehearsal: [1, 4, 6],
    motorVersion: 2 as const,
  };
  const seq = Array.from(
    { length: 10 },
    (_, n) =>
      skillFixture(s, 19, 6 * Math.floor(n / 2) + 2 * (n % 2) + 1, 8).motorTask!
        .lesson,
  );
  assert.equal(seq.filter((l) => l === 50).length, 7);
  assert.equal(seq[9], 1);
  assert.equal(skillFixture(s, 19, 29, 8).motorTask!.lesson, 50);
  const p = createSkillPlan(
    "retry",
    { ...settings, step: 11, generations: 6 },
    0.8,
  );
  finishTraining(p, "run", [0], [0]);
  finishPanel(p, {
    panel: "screen",
    slot: 0,
    runId: "panel",
    trials: 88,
    wins: 60,
    exercises: { 1: { wins: 1, trials: 8 }, 2: { wins: 6, trials: 8 } },
  });
  assert.equal(skillTask(p).rehearsal?.[0], 1);
  assert.equal(p.phase, "train");
});

test("recovery preserves 3A v2 and 3B starts independently, refusing 3A weights", () => {
  const root = mkdtempSync(join(tmpdir(), "phase3a-lineage-"));
  try {
    const spec = {
      stage: "skill" as const,
      mode: "minecraft" as const,
      component: "pipeline" as const,
      seed: 42,
      agents: 8,
      episodes: 6,
      tickMs: 100,
      ticksPerEpisode: 50,
      skill: {
        generalist: true,
        motorVersion: 2 as const,
        network: "3A.1" as const,
        population: 8,
        step: 95,
        rehearsal: [63, 26],
      },
    };
    const population = new MotorNeat(spec, root);
    function advance(n: MotorNeat) {
      for (let agent = 0; agent < 8; agent++) {
        n.assign(agent);
        n.observe(agent, agent / 8, agent === 5);
      }
      n.endEpisode();
    }
    const save = (id: string) => {
      mkdirSync(join(root, id));
      writeFileSync(
        join(root, id, "checkpoint.json"),
        JSON.stringify({ ...population.checkpoint(), seed: 42 }),
      );
    };
    advance(population);
    save("partial");
    const resumed = new MotorNeat({ ...spec, motorResume: "partial" }, root);
    for (let i = 0; i < 2; i++) {
      advance(resumed);
      advance(population);
    }
    assert.deepEqual(
      resumed.checkpoint().population,
      population.checkpoint().population,
    );
    assert.equal(population.checkpoint().motorVersion, 2);
    save("parent");
    assert.throws(
      () =>
        new MotorNeat(
          {
            ...spec,
            motorResume: "parent",
            motorTransfer: true,
            skill: {
              ...spec.skill,
              network: "3A.2",
              generalist: false,
              step: 0,
              foundationRunId: "parent",
            },
          },
          root,
        ),
    );
    const travel = {
      ...spec,
      skill: {
        network: "3B.1" as const,
        generalist: true,
        population: 8,
        travelVersion: 2 as const,
        step: 0,
      },
    };
    assert.equal(new MotorNeat(travel, root).checkpoint().generation, 0);
    assert.throws(
      () =>
        new MotorNeat(
          { ...travel, motorResume: "parent", motorTransfer: true },
          root,
        ),
      /Wrong skill/,
    );
    assert.throws(
      () =>
        new MotorNeat(
          { ...travel, component: "evaluation", motorSource: "parent" },
          root,
        ),
      /Wrong skill/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
test("motor exercises reject bypasses, fly-through stops, wrong-way turns and false sprint signals", () => {
  const tracker = (lesson: number) => {
    const task = motorCourse(lesson, 142).motorTask;
    return { task, t: motorTracker(task, zero) };
  };
  const { task, t } = tracker(63);
  const goal = task.commands[0];
  for (let i = 0; i < 20; i++) {
    const hit = t.sample({
      ...idle,
      yaw: goal.yaw,
      position: { ...goal, x: goal.x + (i % 2 ? 0.15 : -0.15) },
    });
    assert.equal(hit.done, false);
  }
  for (let i = 0; i < 5; i++)
    assert.equal(
      t.sample({ ...idle, position: goal, yaw: goal.yaw }).done,
      false,
    );
  assert.ok(t.sample({ ...idle, position: goal, yaw: goal.yaw }).done);
  const cam = tracker(17);
  assert.equal(
    cam.t.sample({
      ...idle,
      yaw: cam.task.startYaw - Math.sign(cam.task.commands[0].turn!) * 0.4,
    }).motorFeedback.failure,
    "WRONG_DIRECTION",
  );
  for (const id of [36, 53, 74, 78]) {
    const { task, t } = tracker(id);
    for (let i = 0; i < 30; i++) {
      const p = task.commands[0];
      const result = t.sample({
        ...idle,
        controls: { forward: true, sprint: true },
        position: { ...p, x: p.x * Math.min(1, i / 20) },
        yaw: p.yaw,
      });
      assert.ok(!result.done, motorCode(id));
    }
  }
});
