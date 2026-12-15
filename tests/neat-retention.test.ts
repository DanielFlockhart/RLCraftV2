import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempDisposable,
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run, CombatFullRunStage } from "@mlcraft/core";
import {
  createSkillPlan,
  finishPanel,
  finishTraining,
  nextSkillLesson,
  skillTask,
} from "../apps/control/src/skill-plan.js";
import {
  SkillTiming,
  sampleServerTick,
} from "../apps/control/src/skill-timing.js";
import { skillGeneralistIds } from "../packages/core/src/phase3.js";
import { skillCourse } from "../packages/core/src/skill-course.js";
import {
  correctiveLayout,
  skillSample,
} from "../packages/core/src/skill-sampling.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import { resizeCombatStages } from "../packages/core/src/combat.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { skillRetention } from "../apps/dashboard/lib/retention.js";

const settings = {
  network: "3C.1" as const,
  step: 3,
  population: 8,
  agents: 2,
  seed: 42,
  generations: 1,
  ticksPerEpisode: 100,
  tickMs: 100,
};
type Plan = ReturnType<typeof createSkillPlan>;
function score(p: Plan, fraction = 1) {
  const t = skillTask(p);
  const trials = t.generations * t.agents;
  finishPanel(p, {
    panel: t.panel!,
    slot: t.slot!,
    trials,
    wins: Math.floor(fraction * trials),
    runId: "panel" + p.round + "-" + p.scores.length,
  });
}

test("all skill tracks audit failed screens, recheck with fresh starts and retire corrective practice", () => {
  for (const network of skillGeneralistIds) {
    const p = createSkillPlan("p", { ...settings, network }, 0.8);
    p.champions = [0, 1, 2].map((step) => ({
      step,
      runId: "prior" + step,
      slot: 1,
      rate: 1,
    }));
    finishTraining(p, "candidate", [0], []);
    score(p, 0);
    assert.equal(p.phase, "reference");
    const a = skillTask(p);
    score(p);
    assert.equal(skillTask(p).panelSeed, a.panelSeed);
    score(p, 0.25);
    assert.ok(p.repeatCheck);
    const b = skillTask(p);
    assert.equal(a.step, b.step);
    assert.notEqual(a.panelSeed, b.panelSeed);
    score(p);
    const restored = JSON.parse(JSON.stringify(p));
    assert.deepEqual(skillTask(restored), skillTask(p));
    assert.equal(skillTask(p).panelSeed, b.panelSeed);
    score(p, 0.5);
    const track = p.retention![a.step];
    assert.equal(track.delta, -0.75);
    assert.equal(track.repeat, -0.5);
    assert.equal(track.practice, true);
    const next = skillTask(p);
    assert.equal(next.step, 3);
    assert.equal(next.rehearsal?.[0], a.step);
    assert.equal(next.recall?.runId, a.sourceRunId);
    assert.equal(p.champions.length, 3);
    assert.equal(
      skillRetention(p, skillCourse(p.settings).steps).find((x) => x.practice)
        ?.key,
      String(a.step),
    );
    finishTraining(p, "corrected", [0], []);
    while (skillTask(p).evaluate) score(p);
    assert.equal(p.retention![a.step].practice, false);
    assert.equal(p.step, 3);
    assert.equal(p.champions.length, 4);
  }
});

test("a recovered repeat never queues practice or overrides the qualification gate", () => {
  const p = createSkillPlan("p", settings, 0.8);
  p.champions = [{ step: 2, rate: 1, slot: 0, runId: "old" }];
  finishTraining(p, "one", [0], []);
  for (const f of [1, 1, 1, 1, 0.5, 1, 1]) score(p, f);
  assert.equal(p.retention![2].repeat, 0);
  assert.equal(p.retention![2].practice, false);
  assert.equal(p.champions.length, 1);
  assert.equal(p.phase, "train");
});

test("oldest checks still rotate under a persistent decline, including after moving back", () => {
  const p = createSkillPlan("p", settings, 0.8);
  p.champions = [0, 1, 2].map((step) => ({
    step,
    rate: 1,
    slot: 0,
    runId: String(step),
  }));
  for (let i = 0; i < 9; i++) {
    finishTraining(p, "learner" + i, [0], []);
    const step = p.retentionStep;
    while (skillTask(p).evaluate)
      score(p, step === 2 && skillTask(p).panel === "regression" ? 0 : 1);
  }
  assert.deepEqual(Object.keys(p.retention!), ["0", "1", "2"]);
  const prior = p.source;
  nextSkillLesson(p, true);
  assert.equal(p.step, 2);
  assert.equal(skillTask(p).sourceRunId, prior);
  assert.equal(p.history.length, 9);
  finishTraining(p, "reverse", [0], []);
  assert.notEqual(p.retentionStep, p.step);
});

test("corrections leave a scored layout for the active lesson in every generation", () => {
  for (let g = 0; g < 20; g++) {
    const session = {
      ...settings,
      generalist: true,
      rehearsal: [1],
      revisionStart: correctiveLayout(g),
    };
    const samples = [1, 5, 9].map((e) =>
      skillSample(session, 42, 12 * g + e, 2, false),
    );
    assert.deepEqual(
      samples
        .slice(0, 2)
        .map((s) => s.step)
        .sort(),
      [1, 3],
    );
    assert.equal(samples[2].step, 3);
    assert.equal(samples[2].held, true);
  }
});

test("mixed checks replay prior lessons and protect held-out and frozen layouts", () => {
  const p = createSkillPlan("p", { ...settings, step: 47 }, 0.8);
  p.champions = [{ step: 2, rate: 1, runId: "old", slot: 0 }];
  p.mixed = true;
  finishTraining(p, "mixed", [0], []);
  assert.equal(p.phase, "reference");
  assert.equal(skillTask(p).step, 2);
  assert.equal(skillTask(p).mixed, false);
  for (const f of [1, 0.5, 1, 0.5]) score(p, f);
  const s = { ...skillTask(p), revisionStart: 0 };
  const normal = { ...s, rehearsal: undefined, revisionStart: undefined };
  assert.equal(skillFixture(s, 42, 1, 2).mining!.lesson, 2);
  assert.deepEqual(
    skillFixture(s, 42, 9, 2).mining,
    skillFixture(normal, 42, 9, 2).mining,
  );
  assert.deepEqual(
    skillFixture(s, 42, 1, 2, true).mining,
    skillFixture(normal, 42, 1, 2, true).mining,
  );
  const end = { ...s, rehearsal: [s.step] };
  assert.equal(skillFixture(end, 42, 1, 2).mining!.lesson, s.step);
  nextSkillLesson(p, true);
  assert.equal(p.mixed, false);
  assert.equal(p.step, 47);
});

test("rebatching preserves genome IDs, learner state and original bytes at a complete generation", async () => {
  await using dir = await mkdtempDisposable(join(tmpdir(), "neat-rebatch-"));
  const spec: Run["spec"] = {
    ...settings,
    mode: "minecraft",
    stage: "skill",
    component: "pipeline",
    episodes: 12,
    skill: { ...settings, generalist: true },
  };
  const engine = new MotorNeat(spec);
  const path = join(dir.path, "old", "checkpoint.json");
  await mkdir(join(dir.path, "old"));
  const reload = () =>
    new MotorNeat(
      {
        ...spec,
        agents: 4,
        motorResume: "old",
        skill: { ...spec.skill!, rebatch: true },
      },
      dir.path,
    );
  for (let i = 0; i < 12; i++) {
    for (let j = 0; j < 2; j++) {
      engine.assign(j);
      engine.observe(j, i + j, true);
    }
    engine.endEpisode();
    if (i === 10) {
      await writeFile(
        path,
        JSON.stringify({ ...engine.checkpoint(), seed: 42 }),
      );
      assert.throws(reload, /complete generation/);
    }
  }
  const bytes = JSON.stringify({ ...engine.checkpoint(), seed: 42 });
  await writeFile(path, bytes);
  const after = reload().checkpoint();
  assert.equal(after.episode, 6);
  assert.equal(after.generation, 1);
  const prior = JSON.parse(bytes);
  assert.deepEqual(
    JSON.parse(JSON.stringify(after.population)),
    prior.population,
  );
  assert.deepEqual(
    JSON.parse(JSON.stringify(after.resumeState)),
    prior.resumeState,
  );
  assert.equal(await readFile(path, "utf8"), bytes);
});

test("combat resize rescales absolute targets and rejects incompatible duel batches", () => {
  const stage: CombatFullRunStage = {
    ...settings,
    session: "C1",
    runIds: [],
    startEpisode: 24,
    episodes: 12,
    duel: true,
  };
  const [next] = resizeCombatStages([stage], 4);
  assert.equal(next.startEpisode, 12);
  assert.equal(next.episodes, 6);
  assert.equal(stage.episodes, 12);
  assert.throws(() => resizeCombatStages([stage], 3), /even/);
});

test("timing measures waits separately from actions and tolerates missing server ticks", async () => {
  const t = new SkillTiming(60, 100);
  t.record(1, 3, 0, 1, 101, 201);
  t.record(1, 5, 1, 3, 4, 154);
  const result = t.summary(260, 50, 55);
  assert.equal(result.simulationTicks, 5);
  assert.equal(result.lateSteps, 1);
  assert.equal(result.decisions, 2);
  assert.equal(result.dispatchSpreadMs?.max, 2);
  assert.equal(result.actionApplyMs?.p95, 100);
  assert.equal(
    await sampleServerTick(async () => {
      throw Error("unavailable");
    }),
    undefined,
  );
});
