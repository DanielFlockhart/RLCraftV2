import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CombatFullRun, CombatReview, Run, RunSpec } from "@mlcraft/core";
import { CombatNeat, usefulSlot } from "../packages/agents/src/combat-neat.js";
import {
  combatDuelArena,
  mirroredDuelArena,
  combatSkillBonus,
} from "../packages/core/src/combat.js";
import {
  duelProgress,
  panelArena,
  reviewRate,
  nextPanel,
} from "../packages/core/src/combat-review.js";
import {
  beginReview,
  reviewTask,
  duelTarget,
  panelScore,
} from "../apps/control/src/combat-review.js";
import { validGenome } from "../packages/agents/src/neat-learning.js";

const spec: RunSpec = {
  stage: "pvp",
  combat: "C5",
  agents: 16,
  combatPopulation: 16,
  mode: "minecraft",
  component: "pipeline",
  episodes: 90,
  ticksPerEpisode: 240,
  tickMs: 100,
  seed: 43,
};

test("return leg swaps every genome, preserves opponents and reflects the arena", () => {
  const policy = new CombatNeat({
    ...spec,
    combatDuel: true,
    combatMirroredFrom: 0,
  });
  const seats = () =>
    Array.from({ length: 16 }, (_, i) => {
      policy.assign(i);
      return policy.inspect("policy", i).hyperparameters.genomeIndex;
    });
  const first = seats();
  policy.endEpisode();
  assert.deepEqual(
    seats(),
    first.map((_, i) => first[i ^ 1]),
  );
  policy.endEpisode();
  assert.notDeepEqual(seats(), first);
  const a = combatDuelArena("C5", 43).blueprint,
    b = mirroredDuelArena("C5", 43).blueprint;
  assert.equal(a.spawn.z, b.spawn.z);
  assert.equal(a.spawn.x + b.spawn.x, a.width - 1);
});

test("adaptive duel budget needs complete selection data and ignores validation", () => {
  assert.equal(duelTarget(120, 120, 600, 24), 192);
  assert.equal(duelTarget(120, 201, 600, 24), 240);
  assert.equal(duelTarget(120, 586, 600, 24), 600);
  const rows = [1, 2, 3].flatMap((generation) =>
    [1, 2, 3].map((scenarioIndex) => ({
      generation,
      scenarioIndex,
      batch: 1,
      trials: 16,
      wins: scenarioIndex === 3 ? 8 : 0,
      zeroDamageTimeouts: 16,
    })),
  );
  assert.equal(duelProgress(rows.slice(1), 3, 16, 3), undefined);
  assert.equal(duelProgress([...rows, ...rows], 3, 16, 3)?.stopped, true);
  rows[6].zeroDamageTimeouts = 12;
  assert.equal(duelProgress(rows, 3, 16, 3)?.improving, true);
});

test("screens and both confirmation banks have disjoint positions across rounds", () => {
  const seen = new Map<string, string>();
  for (const panel of ["screen", "confirmA", "confirmB", "regression"] as const)
    for (let i = 0; i < 400; i++) {
      const b = panelArena("C11", i, panel).blueprint;
      const key = JSON.stringify([b.spawn, b.entities[0].position]);
      assert.equal(b.spawn.z, 17);
      assert.equal(seen.get(key) ?? panel, panel);
      seen.set(key, panel);
    }
  assert.deepEqual(
    panelArena("C3", 501, "reference"),
    panelArena("C3", 501, "regression"),
  );
});

test("independent promotion, matched regression and persistent historical winner", () => {
  const plan = {
    stageIndex: 0,
    champions: [{ session: "C4", runId: "old" }],
    stages: [{ session: "C5", seed: 43, minWinRate: 0.7 }],
  } as CombatFullRun;
  beginReview(plan, "run", [0, 4, 6]);
  const r = plan.stages[0].review!;
  const tasks = [];
  for (const wins of [21, 29, 25, 44, 46, 30, 20]) {
    const t = reviewTask(plan)!;
    tasks.push(t);
    r.scores.push({
      panel: t.panel,
      slot: t.candidate.slot,
      wins,
      trials: t.episodes * 8,
      layouts: t.episodes,
      runId: "test",
    });
  }
  assert.deepEqual(
    tasks.map((t) => t.panel),
    [
      "screen",
      "screen",
      "screen",
      "confirmA",
      "confirmB",
      "reference",
      "regression",
    ],
  );
  assert.deepEqual(
    tasks.slice(3).map((t) => t.candidate.slot),
    [4, 4, undefined, 4],
  );
  assert.equal(tasks[5].candidate.runId, "old");
  assert.equal(tasks[5].seed, tasks[6].seed);
  assert.equal(reviewTask(plan), undefined);
  assert.equal(r.regressionDelta, -10 / 32);
  assert.equal(r.passed, true);
  assert.equal(plan.champions?.at(-1)?.slot, 4);
  assert.equal(reviewRate(r), 90 / 128);
  assert.ok(r.interval![0] < 0.7 && r.interval![1] > 0.7);
  assert.equal(r.spread, 2 / 64);
  const failed: CombatReview = {
    source: "run",
    round: 1,
    candidates: [0, 4, 6],
    scores: structuredClone(r.scores.slice(0, 5)),
  };
  failed.scores[4].wins--;
  assert.equal(nextPanel(failed, "C5", 0.7), undefined);
  assert.equal(failed.passed, false);
  beginReview(plan, "second", [0]);
  assert.notEqual(reviewTask(plan)!.seed, tasks[0].seed);
});

test("incomplete or mismatched panel artifacts cannot advance training", async () => {
  const root = mkdtempSync(join(tmpdir(), "review-"));
  try {
    mkdirSync(join(root, "panel"));
    const run = {
      id: "panel",
      spec: { ...spec, combatPanel: "screen", episodes: 2 },
    } as Run;
    const save = (seeds: number[]) =>
      writeFileSync(
        join(root, "panel", "combat-trials.jsonl"),
        seeds
          .map((scenarioSeed, i) =>
            JSON.stringify({
              episode: i + 1,
              panel: "screen",
              scenario: "C5",
              scenarioSeed,
              trials: 16,
              wins: 11,
            }),
          )
          .join("\n"),
      );
    save([80]);
    await assert.rejects(panelScore(root, run), /Incomplete/);
    save([80, 80]);
    await assert.rejects(panelScore(root, run), /Invalid/);
    save([80, 117]);
    assert.equal((await panelScore(root, run)).wins, 22);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("useful slots skip empty inventory, progress bonuses are bounded", () => {
  const item = { melee: true, ranged: false, consumable: false };
  const cues = { selectedSlot: 0, hotbar: [item] } as NonNullable<
    Parameters<typeof usefulSlot>[0]
  >;
  assert.equal(usefulSlot(cues, 1), undefined);
  cues.hotbar[6] = item;
  assert.equal(usefulSlot(cues, -1), 6);
  const t = {
    trackedStreak: 10,
    closingDistance: 1,
    closeSteps: 10,
    alignedSteps: 6,
    hits: 0,
    lateralSteps: 8,
  };
  const start = combatSkillBonus(t);
  t.hits = 2;
  assert.ok(combatSkillBonus(t) > start);
  t.hits = 3;
  assert.equal(combatSkillBonus(t), combatSkillBonus({ ...t, hits: 100 }));
});

test("seed families, structural-only mutation, edge cohorts, archive refresh and candidate loading", () => {
  const n = new CombatNeat(spec);
  const initial = n.checkpoint();
  const guided = initial.population.filter((g) =>
    g.connections.some((e) => e.weight === 3.8),
  );
  assert.ok(guided.length > 0 && guided.length < 16);
  let changed = 0,
    retests = 0;
  for (let gen = 0; gen < 12; gen++) {
    const parents = n.checkpoint().population;
    for (let trial = 0; trial < 3; trial++) {
      for (let i = 0; i < 16; i++) {
        n.assign(i);
        n.observe(i, i - gen * 100, false, {
          approach: i / 16,
          inReach: 0,
          lateral: 0,
          disengage: 0,
          engaged: false,
          hits: trial === 2 ? 100 : i % 3,
        });
      }
      n.endEpisode();
    }
    const c = n.checkpoint(),
      d = c.resumeState.diversity!,
      stats = d.history.at(-1)!;
    assert.ok(stats.functional! > 1);
    assert.equal(stats.measured, 16);
    retests += stats.retested!;
    for (const [i, o] of d.origins.entries())
      if (o.structureOnly) {
        changed++;
        const g = c.population[i];
        const prior = parents[o.parents[0].slot];
        assert.equal(o.parents.length, 1);
        for (const edge of prior.connections)
          assert.equal(
            g.connections.find((e) => e.innovation === edge.innovation)?.weight,
            edge.weight,
          );
        assert.ok(validGenome(g));
      }
  }
  assert.ok(changed > 0 && retests > 0);
  const saved = n.checkpoint(),
    d = saved.resumeState.diversity!;
  assert.deepEqual(
    d.history.at(-1)!.persistence!.map((v) => v.age),
    [10, 3],
  );
  assert.equal(d.finalistSlots?.length, 3);
  const dir = mkdtempSync(join(tmpdir(), "candidate-"));
  try {
    mkdirSync(join(dir, "run"));
    writeFileSync(
      join(dir, "run", "checkpoint.json"),
      JSON.stringify({ ...saved, seed: spec.seed }),
    );
    const slot = d.finalistSlots![1];
    const frozen = new CombatNeat(
      {
        ...spec,
        combatSource: "run",
        component: "evaluation",
        combatCandidate: slot,
      },
      dir,
    );
    assert.deepEqual(
      frozen.checkpoint().champion.connections,
      saved.population[slot].connections,
    );
    const resume = new CombatNeat(
      {
        ...spec,
        combatResume: "run",
        combatRecall: { runId: "run", slot, session: "C5" },
      },
      dir,
    );
    assert.deepEqual(resume.checkpoint().population, saved.population);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
