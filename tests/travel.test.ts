import test from "node:test";
import assert from "node:assert/strict";
import { lessons, examination } from "../packages/core/src/generalist.js";
import {
  travelCourse,
  practiceSteps,
  travelStep,
} from "../packages/core/src/travel-lessons.js";
import { travelTracker } from "../packages/core/src/travel-feedback.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import {
  arenaSpecSchema,
  validateArenaRun,
} from "../apps/control/src/arenas.js";
import {
  createSkillPlan,
  nextSkillLesson,
  skillTask,
  finishTraining,
  finishPanel,
} from "../apps/control/src/skill-plan.js";

const settings = {
  network: "3B.1" as const,
  generalist: true,
  step: 0,
  agents: 8,
  population: 8,
  seed: 42,
  ticksPerEpisode: 300,
  tickMs: 100,
  generations: 1,
};
test("48 travel lessons have varied, deterministic courses with traversable routes", () => {
  assert.equal(lessons("3B.1").length, 48);
  for (let step = 0; step < 48; step++) {
    const variants = new Set<string>();
    for (let seed = 0; seed < 100; seed++) {
      const session = { ...settings, step };
      const f = skillFixture(session, seed, 1, 8);
      assert.deepEqual(f, skillFixture(session, seed, 1, 8));
      const { blueprint: b } = arenaSpecSchema.parse(f.arena);
      validateArenaRun({
        stage: "skill",
        mode: "minecraft",
        component: "pipeline",
        agents: 128,
        arena: f.arena,
        episodes: 1,
        seed,
        ticksPerEpisode: 300,
        tickMs: 100,
      });
      variants.add(JSON.stringify([b, f.targets]));
      const heights = new Int8Array(324);
      const blocks = Array<string>(324 * 8).fill("air");
      for (const { from, to, block } of b.regions)
        for (let x = from.x; x <= to.x; x++)
          for (let z = from.z; z <= to.z; z++)
            for (let y = from.y; y <= to.y; y++)
              blocks[(x * 18 + z) * 8 + y] = block.slice(10);
      const index = ({ x, z }: { x: number; z: number }) => x * 18 + z;
      for (let i = 0; i < 324; i++) {
        let y = 0;
        while (y < 8 && blocks[i * 8 + y] !== "air") y++;
        heights[i] = blocks[i * 8 + y + 1] === "air" ? y : 99;
      }
      const origin = index(b.spawn);
      // Rotations must preserve the intended obstruction on the direct line.
      const end = index(f.targets.at(-1)!);
      const stride =
        Math.sign(end - origin) * (Math.abs(end - origin) >= 18 ? 18 : 1);
      const lesson = f.travel!.lesson;
      if (
        [
          11, 12, 13, 14, 27, 28, 30, 32, 33, 34, 35, 36, 37, 40, 42, 43,
        ].includes(lesson)
      ) {
        const line = Array.from(
          { length: Math.abs((end - origin) / stride) + 1 },
          (_, i) => origin + i * stride,
        );
        if (lesson >= 32 && lesson <= 37) {
          assert.ok(line.some((i) => blocks[8 * i + 1] === "water"));
        } else if ([27, 28, 30, 43].includes(lesson)) {
          const holes = line.filter((i) => heights[i] === 0).length;
          assert.equal(
            holes,
            lesson === 27 ? 1 : lesson === 28 ? 2 : lesson === 30 ? 3 : 8,
          );
        } else assert.ok(line.some((i) => heights[i] >= 5));
      }
      const seen = new Set([origin]);
      // Conservative grid walk with one-block climbs, swims and straight jumps across gaps.
      for (const i of seen)
        for (const d of [-18, 18, 1, -1]) {
          for (let length = 1; length <= 3; length++) {
            const j = i + d * length;
            if (
              j < 0 ||
              j >= 324 ||
              (Math.abs(d) === 1 && Math.floor(i / 18) !== Math.floor(j / 18))
            )
              break;
            if (
              heights[j] === 0 &&
              heights[i] === 2 &&
              f.travel!.lesson >= 24 &&
              f.travel!.lesson <= 30
            )
              continue;
            if (Math.abs(heights[i] - heights[j]) <= 1) seen.add(j);
            break;
          }
        }
      for (const p of f.targets) {
        assert.equal(heights[index(p)], p.y, "support " + step);
        assert.ok(seen.has(index(p)), "unreachable " + step + " seed " + seed);
      }
    }
    assert.ok(variants.size >= 30, "diversity " + step);
  }
});
test("module exams, mixed cycles, frozen and legacy identities", () => {
  for (let i = 7; i <= 47; i += 8) {
    assert.ok(examination("3B.1", i));
    const n = i === 47 ? 42 : 7;
    assert.equal(
      new Set(Array.from({ length: n }, (_, j) => travelStep(i, j, 42))).size,
      n,
    );
  }
  const session = { ...settings, step: 47, mixed: true };
  for (const offset of [0, 2]) {
    const seq = Array.from(
      { length: 42 },
      (_, i) =>
        skillFixture(
          session,
          42,
          offset === 2 ? 3 * i + 3 : 3 * Math.floor(i / 2) + 1 + (i % 2),
          8,
        ).travel!.lesson,
    );
    assert.deepEqual(new Set(seq), new Set(practiceSteps));
  }
  assert.equal(
    skillFixture(
      { ...settings, step: 10, travelVersion: 1, mixed: true },
      42,
      1,
      8,
    ).travel,
    undefined,
  );
  assert.notDeepEqual(
    skillFixture(settings, 42, 1, 8),
    skillFixture(settings, 42, 1, 8, true),
  );
});
test("waypoint transition scores the old target and water and precision cannot be skipped", () => {
  const zero = { x: 0, y: 0, z: 0 },
    one = { ...zero, x: 2 },
    far = { ...zero, x: 15 };
  const sample = {
    position: zero,
    ground: true,
    water: false,
    velocity: zero,
    health: 20,
    oxygen: 20,
    collision: false,
  };
  const track = travelTracker(travelCourse(8, 1).travel, zero, [one, far]);
  track(sample);
  const hit = track({ ...sample, position: one });
  assert.equal(hit.target, far);
  assert.ok(hit.travel.reward > 2);
  assert.equal(hit.done, false);
  assert.ok(track({ ...sample, position: far }).done);
  const water = travelTracker(travelCourse(33, 1).travel, zero, [far]);
  assert.equal(water({ ...sample, position: far }).done, false);
  water({ ...sample, water: true });
  assert.ok(water({ ...sample, position: far }).done);
  const precision = travelTracker(travelCourse(29, 1).travel, zero, [one]);
  assert.equal(
    precision({ ...sample, position: one, velocity: one }).done,
    false,
  );
  assert.equal(precision({ ...sample, position: one }).done, false);
  assert.ok(precision({ ...sample, position: one }).done);
});
test("full run checks every earlier module and rejects a weak final module", () => {
  for (const weak of [true, false]) {
    const p = createSkillPlan(
      "travel",
      {
        ...settings,
        lessonGenerations: Array(48).fill(1),
        generations: 12,
        continueMixed: true,
      },
      0.8,
    );
    for (let step = 0; step < 48; step++) {
      assert.equal(p.step, step);
      assert.equal(skillTask(p).generations, 1);
      finishTraining(p, "run" + step, [0], [0]);
      while (p.phase !== "train" && p.status === "running") {
        const t = skillTask(p);
        const trials = t.generations * 8;
        const modules = Array.from({ length: 6 }, (_, i) => ({
          wins: weak && i === 5 ? 36 : 56,
          trials: 56,
        }));
        finishPanel(p, {
          runId: "panel",
          slot: 0,
          panel: t.panel!,
          trials,
          wins: t.step === 47 && weak ? trials - 20 : trials,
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
      p.history[39].scores.filter((s) => s.panel === "regression").length,
      5,
    );
  }
});

test("local exploration credits distinct regions in any order and repeated visits give no bonus", () => {
  const spawn = { x: 0, y: 2, z: 0 },
    a = { ...spawn, x: 5 },
    b = { ...spawn, z: 6 };
  const track = travelTracker(travelCourse(46, 4).travel, spawn, [a, b]);
  const move = (position: typeof spawn) =>
    track({
      position,
      velocity: { x: 0, y: 0, z: 0 },
      water: false,
      ground: true,
      health: 20,
      oxygen: 20,
      collision: false,
    });
  move(spawn);
  assert.equal(move(b).progress, 0.5);
  assert.ok(move(b).travel.reward < 0);
  assert.ok(move(a).done);
});
test("recovery requires progress, and unsafe routes and missed landings fail", () => {
  const spawn = { x: 0, y: 2, z: 0 },
    target = { ...spawn, x: 12 };
  const sample = {
    position: spawn,
    ground: true,
    water: false,
    collision: true,
    velocity: { x: 0, y: 0, z: 0 },
    health: 20,
    oxygen: 20,
  };
  const track = travelTracker(travelCourse(40, 1).travel, spawn, [target]);
  for (let i = 0; i < 5; i++) track(sample);
  const recovery = track({
    ...sample,
    position: { ...spawn, x: 2 },
    collision: false,
  });
  assert.equal(recovery.travel.stats.recoveries, 1);
  assert.ok(recovery.travel.reward > 1);
  for (const lesson of [25, 43]) {
    const traverse = travelTracker(travelCourse(lesson, 1).travel, spawn, [
      target,
    ]);
    traverse(sample);
    traverse({ ...sample, ground: false });
    const landed = traverse({ ...sample, position: { ...spawn, y: 0 } });
    assert.equal(
      landed.travel.failure,
      lesson === 25 ? "MISSED_LANDING" : "FALL",
    );
  }
});
test("the generalist covers swimming and precision traversal with consistent batches",()=>{
 for(const step of [37,25]){
   const f=skillFixture({...settings,step},42,1,2);
   assert.equal(f.travel!.lesson,step);
   assert.deepEqual(f,skillFixture({...settings,step},42,2,2));
 }
});
test("historical 11-step plans retain their last step and original gate", () => {
  const plan = createSkillPlan("old", { ...settings, step: 10 }, 0.8);
  delete plan.settings.travelVersion;
  finishTraining(plan, "r", [0], [1]);
  for (const panel of ["screen", "confirmA", "confirmB"] as const) {
    const task = skillTask(plan);
    assert.equal(task.step, 10);
    const trials = task.generations * settings.agents;
    finishPanel(plan, { panel, slot: 0, runId: "r", wins: trials, trials });
  }
  assert.equal(plan.status, "running");
  assert.equal(plan.step, 10);
  assert.equal(plan.champions.length, 1);
});

test("physical layouts are disjoint between fitness, held-out and frozen scenarios", () => {
  const layouts = new Map<string, string>();
  for (const step of practiceSteps)
    for (let seed = 0; seed < 100; seed++) {
      for (const bank of ["train", "held", "frozen"]) {
        const f = skillFixture(
          { ...settings, step },
          seed,
          bank === "held" ? 3 : 1,
          8,
          bank === "frozen",
        );
        const key = JSON.stringify([f.arena.blueprint, f.targets]);
        assert.equal(layouts.get(key) ?? bank, bank);
        layouts.set(key, bank);
      }
    }
});
