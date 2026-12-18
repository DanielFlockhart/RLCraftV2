import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempDisposable, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Metric, Run } from "@mlcraft/core";
import {
  createSkillPlan,
  nextSkillLesson,
  skillTask,
  finishTraining,
  finishPanel,
} from "../apps/control/src/skill-plan.js";
import {
  stageSkillCommit,
  finishCombatCommit,
} from "../apps/control/src/combat-commit.js";
import { networkIds, skillGeneralistIds } from "../packages/core/src/phase3.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";

const settings = {
  network: "3B.1" as const,
  agents: 2,
  population: 8,
  generations: 5,
  ticksPerEpisode: 100,
  tickMs: 100,
  seed: 42,
  step: 0,
};
test("all networks screen retained candidates on shared starts and confirm independently before transfer", () => {
  for (const network of skillGeneralistIds) {
    const p = createSkillPlan("plan", { ...settings, network }, 0.7);
    for (let step = 0; step < 4; step++) {
      assert.equal(p.step, step);
      assert.equal(
        skillTask(p).recall?.runId,
        step ? "train" + (step - 1) : undefined,
      );
      finishTraining(p, "train" + step, [0, 2, 5], [0, 0, 0]);
      const score = (wins: number) => {
        const t = skillTask(p);
        finishPanel(p, {
          runId: "test",
          wins: Math.round(wins * t.generations / (t.panel === "screen" ? 4 : 8)),
          trials: t.generations * settings.agents,
          slot: t.slot!,
          panel: t.panel!,
        });
      };
      const start = skillTask(p).panelSeed;
      score(3);
      assert.equal(skillTask(p).panelSeed, start);
      score(8);
      score(5);
      assert.equal(skillTask(p).slot, 2);
      const a = skillTask(p).panelSeed;
      assert.notEqual(a, start);
      score(10);
      assert.notEqual(skillTask(p).panelSeed, a);
      score(13);
      if (step) {
        const reference = skillTask(p);
        assert.equal(reference.sourceRunId, "train" + (step - 1));
        score(16);
        assert.equal(skillTask(p).panelSeed, reference.panelSeed);
        assert.equal(skillTask(p).step, step - 1);
        assert.equal(skillTask(p).sourceRunId, "train" + step);
        score(15);
        assert.equal(p.champions.at(-1)?.regressionDelta, (reference.generations * 2 - 1) / (reference.generations * 2) - 1);
      }
      assert.equal(p.champions.length, step + 1);
      assert.equal(p.history.at(-1)?.step, step);
      assert.equal(p.step, step);
      if (step < 3) nextSkillLesson(p);
    }
    assert.equal(p.status, "running");
    assert.equal(p.step, 3);
  }
});
test("every NEAT skill keeps its best qualifier and trains on until Next lesson", () => {
  for (const network of skillGeneralistIds) {
    const p = createSkillPlan("plan", { ...settings, network, generations: 1 }, 0.8);
    for (const [i, rate] of [1, 0.875, 0].entries()) {
      assert.equal(skillTask(p).generations, 1);
      finishTraining(p, "train" + i, [0], []);
      while (p.phase !== "train") {
        const t = skillTask(p);
        const trials = t.generations * t.agents;
        assert.ok(t.panel && t.panel !== "regression" && t.panel !== "reference");
        finishPanel(p, {
          runId: "panel",
          panel: t.panel,
          slot: 0,
          trials,
          wins: Math.floor(rate * trials),
        });
      }
      assert.equal(p.status, "running");
      assert.equal(p.step, 0);
      assert.equal(p.champions.length, 1);
      assert.equal(p.champions[0].runId, "train0");
      assert.equal(skillTask(p).sourceRunId, "train" + i);
    }
    nextSkillLesson(p);
    assert.equal(p.step, 1);
    assert.equal(skillTask(p).sourceRunId, "train2");
    assert.equal(skillTask(p).recall?.runId, "train0");
    assert.throws(() => nextSkillLesson(p), /training block/);
  }
});

test("a failed screen adds a generation without qualifying or advancing", () => {
  const p = createSkillPlan("plan", settings, 0.7);
  finishTraining(p, "train", [0], [0, 0.02, 0.04]);
  assert.equal(skillTask(p).generations, 2);
  finishTraining(p, "more", [0], [0, 0.02, 0.04]);
  assert.throws(() =>
    finishPanel(p, {
      runId: "test",
      panel: "screen",
      wins: 5,
      trials: 5,
      slot: 0,
    }),
  );
  finishPanel(p, {
    runId: "test",
    panel: "screen",
    wins: 5,
    trials: 8,
    slot: 0,
  });
  assert.equal(p.status, "running");
  assert.equal(skillTask(p).generations, 1);
  nextSkillLesson(p);
  assert.equal(p.step, 1);
  assert.equal(p.champions.length, 0);
});
test("skill commits recover partial result lines once and reject corrupt bytes", async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "skill-commit-"));
  const metric = {
    kind: "interaction-trial",
    episode: 1,
    runId: "run",
    interaction: { successes: 1, trials: 1 },
  } as Metric;
  const cp = {
    kind: "neat-rl",
    runId: "run",
    episode: 1,
    population: [{}],
    resumeState: {},
  };
  const row = '{"episode":1}\n';
  const commit = await stageSkillCommit(tmp.path, cp, metric, row, row, row);
  const results = join(tmp.path, "skill-results.jsonl");
  await writeFile(results, row.slice(0, 5));
  await finishCombatCommit(tmp.path, commit, true);
  await finishCombatCommit(tmp.path, commit, true);
  for (const file of ["skill-results", "interaction-trials", "evolution"])
    assert.equal(await readFile(join(tmp.path, file + ".jsonl"), "utf8"), row);
  await writeFile(results, "oops");
  await assert.rejects(
    finishCombatCommit(tmp.path, commit, true),
    /Conflicting/,
  );
});
test("all phase generalists outside combat evolve a full population with synthetic observations", () => {
  for (const network of skillGeneralistIds)
    for (let step = 0; step < 4; step++) {
      const spec: Run["spec"] = {
        stage: "skill",
        mode: "minecraft",
        component: "pipeline",
        episodes: 12,
        ...settings,
        skill: { network, generalist: true, step, population: 8 },
      };
      const n = new MotorNeat(spec);
      for (let e = 0; e < 12; e++) {
        for (let i = 0; i < 2; i++) {
          n.assign(i);
          n.observe(i, i === 1 ? 1 : 0, i === 1);
        }
        n.endEpisode();
      }
      const cp = n.checkpoint();
      assert.equal(cp.generation, 1);
      assert.equal(cp.bestWins, 2);
      assert.equal(
        cp.resumeState.diversity?.history.at(-1)?.stage,
        "general/" + network + "/" + step,
      );
      assert.ok(cp.resumeState.diversity?.finalistSlots?.length);
    }
});

test("skill review starts are separated and regression replays the reference", () => {
  for (const network of networkIds)
    if (!network.startsWith("3D"))
      for (let step = 0; step < 4; step++) {
        const cameras = new Set<number>();
        for (const panel of [
          "screen",
          "confirmA",
          "confirmB",
          "reference",
        ] as const) {
          for (let episode = 1; episode <= 8; episode++) {
            const session = { network, step, population: 8, panel };
            const f = skillFixture(session, 42, episode, 2, true);
            assert.ok(!cameras.has(f.yaw), network);
            cameras.add(f.yaw);
            if (panel === "reference")
              assert.equal(
                skillFixture(
                  { ...session, panel: "regression" },
                  42,
                  episode,
                  2,
                  true,
                ).yaw,
                f.yaw,
              );
          }
        }
      }
});
