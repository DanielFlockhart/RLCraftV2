import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempDisposable,
  mkdir,
  readFile,
  writeFile,
  rename,
  readdir,
  appendFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type {
  CombatFullRun,
  Observation,
  RunSpec,
  Metric,
  Run,
} from "@mlcraft/core";
import { combatRehearsal, combatSetup } from "../packages/core/src/combat.js";
import { TargetDecisions } from "../packages/core/src/combat-focus.js";
import {
  adaptiveCombatBudget,
  combatBudget,
  emptyDiversity,
  type GenerationStats,
} from "../packages/agents/src/neat-diversity.js";
import {
  beginReview,
  reviewTask,
  panelScore,
  recordMatch,
  leagueOpponents,
} from "../apps/control/src/combat-review.js";
import {
  stageCombatCommit,
  finishCombatCommit,
  reconcileCombat,
} from "../apps/control/src/combat-commit.js";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";

const spec: RunSpec = {
  stage: "pvp",
  component: "pipeline",
  combat: "C8",
  agents: 8,
  combatPopulation: 16,
  mode: "minecraft",
  ticksPerEpisode: 240,
  tickMs: 100,
  episodes: 60,
  seed: 43,
};
test("rehearsal covers the full population once per four generations, without validation or duel leakage", () => {
  const s: RunSpec = {
    ...spec,
    combatPractice: { session: "C5", fromGeneration: 1 },
  };
  const episodes = Array.from({ length: 48 }, (_, i) => i + 1).filter((i) =>
    combatRehearsal(s, i),
  );
  assert.deepEqual(episodes, [27, 28]);
  assert.deepEqual(combatRehearsal(s, 27)?.setup, combatSetup("C5"));
  assert.deepEqual(combatRehearsal(s, 27), combatRehearsal(s, 28));
  assert.equal(combatRehearsal({ ...s, combatDuel: true }, 27), undefined);
  assert.equal(
    combatRehearsal({ ...s, component: "evaluation" }, 27),
    undefined,
  );
});
test("only a replicated decline schedules practice, recovery clears it", () => {
  const plan = {
    curriculum: "catalog",
    stageIndex: 0,
    champions: [{ runId: "saved", session: "C5" }],
    stages: [{ session: "C8", seed: 43, continuous: true }],
  } as CombatFullRun;
  for (const repeat of [30, 12, 31]) {
    beginReview(plan, "current");
    const tasks = [];
    for (const wins of [32, 20, 32, repeat]) {
      const t = reviewTask(plan)!;
      tasks.push(t);
      plan.stages[0].review!.scores.push({
        panel: t.panel,
        trials: 32,
        wins,
        runId: "x",
        layouts: 4,
      });
    }
    assert.equal(tasks[0].seed, tasks[1].seed);
    assert.notEqual(tasks[1].seed, tasks[2].seed);
    assert.equal(tasks[2].seed, tasks[3].seed);
    assert.equal(reviewTask(plan), undefined);
    assert.equal(plan.retention!.C5!.practice, repeat === 12);
  }
});
test("league includes the pre-duel winner and alternates earlier mob and duel opponents", () => {
  const plan = {
    curriculum: "catalog",
    stageIndex: 1,
    champions: [
      { session: "C1", runId: "first" },
      { session: "C2", runId: "latest" },
    ],
    stages: [{ session: "C2" }, { session: "C2", duel: true }],
  } as CombatFullRun;
  assert.deepEqual(
    leagueOpponents(plan).map((c) => c.runId),
    ["latest", "first"],
  );
  recordMatch(plan, { runId: "duelist", session: "C1" }, plan.champions![0], {
    runId: "match",
    panel: "league",
    wins: 1,
    draws: 2,
    trials: 4,
    layouts: 2,
  });
  assert.deepEqual(
    leagueOpponents(plan).map((c) => c.runId),
    ["latest", "duelist"],
  );
});
test("focus ignores hidden mobs, tolerates small changes and switches on substantial changes", () => {
  const decisions = new TargetDecisions();
  const o = (a: number, b: number, visible = true) =>
    ({
      position: { x: 0, y: 0, z: 0 },
      combat: {
        cues: {},
        targets: [
          { id: 7, position: { x: a, y: 0, z: 0 }, sight: { visible } },
          { id: 8, position: { x: b, y: 0, z: 0 }, sight: { visible: true } },
        ],
      },
    }) as unknown as Observation;
  assert.equal(decisions.choose(o(2, 3)), 7);
  assert.equal(decisions.choose(o(3, 2.8)), 7);
  assert.equal(decisions.choose(o(5, 2)), 8);
  assert.equal(decisions.choose(o(1, 6, false)), 8);
  assert.equal(decisions.switches, 1);
  const change = new TargetDecisions();
  change.choose(o(1, 6));
  change.choose(o(1, 6, false));
  assert.equal(change.replacements, 1);
  change.record(10, 1, 4);
  change.record(15, 0, 0);
  change.record(17, 0, 2);
  change.record(19, 1, 3);
  assert.equal(change.secondHitDelay, 7);
});
test("adaptive allocation respects stage, evidence, diversity and stagnation", () => {
  const d = emptyDiversity();
  const row = {
    stage: "C8",
    functional: 140,
    points: Array.from({ length: 256 }, (_, i) => ({
      kind: i < 24 ? "fresh" : i < 48 ? "explore" : "standard",
      wins: i < 24 ? 0 : 2,
    })),
  } as GenerationStats;
  d.history = [row, row];
  assert.deepEqual(adaptiveCombatBudget(256, d, "C8"), combatBudget(256));
  d.history.push(row);
  assert.deepEqual(adaptiveCombatBudget(256, d, "C8"), {
    ...combatBudget(256),
    fresh: 12,
    explore: 36,
  });
  assert.deepEqual(adaptiveCombatBudget(256, d, "C9"), combatBudget(256));
  d.stale = 26;
  assert.deepEqual(adaptiveCombatBudget(256, d, "C8"), combatBudget(256));
  d.stale = 0;
  row.functional = 45;
  assert.deepEqual(adaptiveCombatBudget(256, d, "C8"), combatBudget(256));
});
test("frozen opponents swap seats, no learning, validated series updates Elo only once", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "league-"));
  const root = temp.path;
  const a = new CombatNeat(spec);
  const saved = a.checkpoint();
  for (const [i, id] of ["a", "b"].entries()) {
    await mkdir(join(root, id));
    await writeFile(
      join(root, id, "checkpoint.json"),
      JSON.stringify({ ...saved, champion: saved.population[i] }),
    );
  }
  const opponent = { runId: "b", session: "C7" as const, slot: 2 };
  const evalSpec: RunSpec = {
    ...spec,
    combatOpponent: opponent,
    combatSource: "a",
    component: "evaluation",
    combatDuel: true,
    combatPanel: "league",
    episodes: 2,
    combatPopulation: undefined,
  };
  const n = new CombatNeat(evalSpec, root);
  assert.deepEqual(
    n.checkpoint().population[1].connections,
    saved.population[2].connections,
  );
  const seats = () =>
    Array.from({ length: 8 }, (_, i) => {
      n.assign(i);
      return n.inspect("policy", i).hyperparameters.genomeIndex;
    });
  assert.deepEqual(seats(), [0, 1, 2, 3, 4, 5, 6, 7]);
  n.endEpisode();
  assert.deepEqual(seats(), [1, 0, 3, 2, 5, 4, 7, 6]);
  n.endEpisode();
  assert.equal(n.checkpoint().generation, 0);
  const r = { id: "a", spec: evalSpec } as Run;
  const save = async (lastSeat: number) =>
    writeFile(
      join(root, "a", "combat-trials.jsonl"),
      [0, lastSeat]
        .map((seat, i) =>
          JSON.stringify({
            episode: i + 1,
            scenarioSeed: 80,
            scenario: "C8",
            trials: 8,
            wins: 2,
            draws: 2,
            panel: "league",
            league: { wins: 2, losses: 0, draws: 2, seat },
          }),
        )
        .join("\n"),
    );
  await save(0);
  await assert.rejects(panelScore(root, r), /Invalid/);
  await save(1);
  const series = await panelScore(root, r);
  assert.equal(series.trials, 8);
  assert.equal(series.draws, 4);
  const plan = {} as CombatFullRun;
  for (let i = 0; i < 2; i++)
    recordMatch(plan, { runId: "a", session: "C8" }, opponent, series);
  assert.equal(plan.league!.results.length, 1);
  assert.deepEqual(
    Object.values(plan.league!.players).map((p) => p.rating),
    [1508, 1492],
  );
});
test("recover before publication, after rename, mid-log and after IPC without duplicate results", async () => {
  await using temp = await mkdtempDisposable(join(tmpdir(), "commit-"));
  const root = temp.path;
  const dir = join(root, "a");
  await mkdir(dir);
  const run = { id: "a", spec, episode: 0 } as Run;
  const metrics: Metric[] = [];
  const store = {
    metrics: () => metrics,
    metric: (m: Metric) => {
      metrics.push(m);
    },
    saveRun: () => {},
  };
  for (let episode = 1; episode <= 5; episode++) {
    const metric = {
      episode,
      at: episode,
      runId: "a",
      kind: "combat-trial",
      combat: { wins: 4, trials: 8 },
    } as Metric;
    const checkpoint = {
      kind: "neat-rl",
      runId: "a",
      episode,
      population: [{}],
      resumeState: {},
    };
    const commit = await stageCombatCommit(
      dir,
      checkpoint,
      [
        metric,
        {
          ...metric,
          kind: "evolution",
          neat: { generation: episode },
        } as Metric,
      ],
      JSON.stringify({ episode }) + "\n",
    );
    if (episode === 2 || episode === 3)
      await rename(join(dir, commit.temporary), join(dir, "checkpoint.json"));
    if (episode === 3)
      await appendFile(join(dir, "combat-trials.jsonl"), '{"ep');
    if (episode === 4) {
      await finishCombatCommit(dir, commit);
      metrics.push(metric);
    }
    if (episode === 5) {
      await finishCombatCommit(dir, commit);
      await rename(join(dir, "checkpoint.json"), join(dir, "missing.json"));
    }
    for (let i = 0; i < 2; i++)
      assert.equal(await reconcileCombat(root, run, store), episode);
    assert.equal(metrics.length, 2 * episode);
    assert.equal(
      JSON.parse(await readFile(join(dir, "checkpoint.json"), "utf8")).episode,
      episode,
    );
  }
  assert.equal(
    (await readdir(dir)).filter((f) => f.startsWith("combat-backup")).length,
    3,
  );
  for (const file of ["combat-trials", "episodes", "evolution", "metrics"]) {
    const rows = (await readFile(join(dir, file + ".jsonl"), "utf8"))
      .trim()
      .split("\n")
      .map((s) => JSON.parse(s));
    assert.equal(rows.length, file === "metrics" ? 10 : 5);
  }
  await appendFile(join(dir, "combat-trials.jsonl"), "bad");
  await assert.rejects(
    reconcileCombat(root, run, store),
    /Unexpected combat log/,
  );
});
