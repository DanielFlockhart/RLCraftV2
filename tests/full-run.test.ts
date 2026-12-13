import { trainingPlugins } from "../packages/agents/src/registry.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Run, RunSpec } from "@mlcraft/core";
import {
  controlFullRun,
  fullRunController,
} from "../apps/control/src/full-run.js";
import { trainingEpisodes } from "../apps/control/src/training-episodes.js";
import {
  reviewDecision,
  type PanelResult,
} from "../packages/core/src/neat-review.js";
import { skillSample } from "../packages/core/src/skill-sampling.js";
import { combatRehearsal } from "../packages/core/src/combat.js";
import { Store } from "../apps/control/src/store.js";
import { linkRecoveredRun } from "../apps/control/src/recovery.js";
import { createSkillPlan } from "../apps/control/src/skill-plan.js";

test("overlapping Full Run polls share one advance and draining cannot overwrite a newer pause", async () => {
  let row = { id: "p", status: "running", step: 0 };
  let starts = 0;
  let release!: () => void;
  const delay = new Promise<void>((resolve) => {
    release = resolve;
  });
  const controller = fullRunController<typeof row>({
    stopped: () => false,
    list: () => [structuredClone(row)],
    get: () => row,
    save: (p) => {
      row = structuredClone(p);
    },
    failure: () => "failed",
    async advance(p, publish) {
      starts++;
      p.step++;
      publish();
      await delay;
      p.step++;
    },
  });
  const first = controller.tick();
  assert.equal(controller.tick(), first);
  assert.equal(controller.busy(), true);
  assert.equal(row.step, 1);
  row.status = "paused";
  release();
  await controller.drain();
  assert.deepEqual(row, { id: "p", status: "paused", step: 1 });
  assert.equal(starts, 1);
  assert.equal(controller.busy(), false);
});

test("Full Run failure policies preserve paused, failed and delayed retry semantics", async () => {
  const rows = ["paused", "failed", "retry"].map((id) => ({
    id,
    status: "running",
    error: "",
    retryAt: 0,
    retryRequested: false,
  }));
  const start = Date.now();
  const controller = fullRunController<(typeof rows)[number]>({
    stopped: () => false,
    list: () => structuredClone(rows),
    get: (id) => rows.find((r) => r.id === id),
    save: (p) =>
      Object.assign(
        rows.find((r) => r.id === p.id)!,
        p,
      ),
    failure: (p) =>
      p.id === "retry" ? "retry" : p.id === "paused" ? "paused" : "failed",
    async advance() {
      throw Error("offline");
    },
  });
  await controller.tick();
  assert.deepEqual(
    rows.map((r) => r.status),
    ["paused", "failed", "running"],
  );
  assert.ok(rows[2].retryAt >= start + 30000);
  assert.ok(rows[2].retryRequested);
  assert.match(rows[2].error, /offline/);
});

test("plan actions handle queued training and active evaluation without touching finished workers", () => {
  const plan = { id: "p", status: "running" };
  const runs = ["queued", "running", "completed"].map(
    (status, i) => ({ id: String(i), status, spec: {} }) as Run,
  );
  const calls: string[] = [];
  const scheduler = {
    action: (id: string, action: string) => {
      calls.push(action + id);
      return runs[Number(id)];
    },
  };
  const store = {
    saveRun: (run: Run) => {
      calls.push("saved" + run.id);
    },
  };
  controlFullRun(plan, "pause", runs, store, scheduler);
  assert.equal(runs[0].spec.startPaused, true);
  runs[1].status = "pausing";
  assert.throws(
    () => controlFullRun(plan, "resume", runs, store, scheduler),
    /Wait/,
  );
  runs[1].status = "paused";
  controlFullRun(plan, "resume", runs, store, scheduler);
  assert.equal(runs[0].spec.startPaused, false);
  controlFullRun(plan, "cancel", runs, store, scheduler);
  assert.deepEqual(calls, [
    "saved0",
    "pause1",
    "saved0",
    "resume1",
    "cancel0",
    "cancel1",
  ]);
});

const skill = {
  network: "3C.1" as const,
  generalist: true,
  step: 0,
  population: 8,
  planId: "p",
  segment: 0,
};
for (const stage of ["skill", "pvp"] as const) {
  test(
    stage +
      " resumes the same batch, repeats invalid trials and holds out the last scenario",
    async () => {
      const spec = {
        stage,
        component: "pipeline",
        episodes: 7,
        agents: 4,
        ...(stage === "skill"
          ? { skill: { ...skill, resume: "a" } }
          : { combatResume: "a", combatPopulation: 8 }),
      } as RunSpec;
      const progress: number[] = [];
      const seen: number[] = [];
      const held: number[] = [];
      const worker = {
        checkpoint: async () => ({ episode: 3 }),
        stopping: () => false,
        hold: async () => {},
        progress: (n: number) => progress.push(n),
      };
      for await (const row of trainingEpisodes(spec, worker)) {
        seen.push(row.episode);
        if (row.episode === 4 && !row.retrying) row.retry();
        if (row.heldOut) held.push(row.episode);
      }
      assert.deepEqual(progress, [3]);
      assert.deepEqual(seen, [4, 4, 5, 6, 7]);
      assert.deepEqual(held, [5, 6]);
      for await (const row of trainingEpisodes(
        { ...spec, component: "evaluation" },
        worker,
      ))
        assert.ok(row.heldOut);
    },
  );
}
test("the practice scheduler preserves both cadences across batches, excluding held and frozen trials", () => {
  const spec = {
    stage: "pvp",
    component: "pipeline",
    agents: 4,
    seed: 23,
    combatPopulation: 8,
    combatPractice: { session: "C0", fromGeneration: 1 },
  } as RunSpec;
  const session = { ...skill, step: 9, rehearsal: [2, 4, 1], revisionStart: 2 };
  for (let episode = 1; episode <= 120; episode++) {
    const generation = Math.floor((episode - 1) / 6),
      scenario = Math.floor(((episode - 1) % 6) / 2);
    const n = generation * 2 + scenario,
      i = n % 10;
    const combat = generation >= 1 && generation % 4 === 0 && scenario === 1;
    assert.equal(!!combatRehearsal(spec, episode), combat);
    const expected =
      scenario === 2
        ? 9
        : i === 9 || n === 2
          ? 2
          : i === 3 || i === 6
            ? session.rehearsal[
                (23 + 2 * Math.floor(n / 10) + Number(i === 6)) % 3
              ]
            : 9;
    assert.equal(skillSample(session, 23, episode, 4, false).step, expected);
    assert.equal(skillSample(session, 23, episode, 4, true).step, 9);
  }
});

test("both review policies replay the same frozen sequence and keep their regression rules", () => {
  const scores: PanelResult[] = [];
  const policy = { gate: 0.7, prior: true };
  for (const [panel, slot, wins] of [
    ["screen", 1, 3],
    ["screen", 2, 4],
    ["confirmA", 2, 5],
    ["confirmB", 2, 7],
    ["reference", undefined, 8],
    ["regression", 2, 6],
  ] as const) {
    const decision = reviewDecision([1, 2], scores, policy);
    assert.equal(decision.next, panel);
    assert.equal(decision.slot, slot);
    scores.push({ panel, slot, wins, trials: panel === "screen" ? 4 : 8 });
  }
  assert.equal(
    reviewDecision([1, 2], scores, { ...policy, tolerance: 0.1 }).passed,
    false,
  );
  const combat = reviewDecision([1, 2], scores, {
    ...policy,
    auditAfterFailure: true,
  });
  assert.equal(combat.passed, true);
  assert.equal(combat.delta, -0.25);
  assert.equal(combat.evidence?.rate, 0.75);
});

test("recovery only links the latest continuation to its original lesson segment", () => {
  const store = new Store(":memory:");
  try {
    const plan = createSkillPlan(
      "p",
      {
        ...skill,
        seed: 43,
        agents: 4,
        ticksPerEpisode: 80,
        tickMs: 100,
        generations: 5,
      },
      0.7,
    );
    const source = {
      id: "old",
      status: "interrupted",
      spec: { stage: "skill", skill },
    } as Run;
    plan.current = source.id;
    store.saveSkillPlan(plan);
    store.saveRun(source);
    const next = {
      ...source,
      id: "new",
      status: "queued",
      spec: { ...source.spec, skill: { ...skill, resume: source.id } },
    } as Run;
    linkRecoveredRun(store, source, next, true);
    assert.equal(store.skillPlans()[0].current, source.id);
    store.saveRun(next);
    linkRecoveredRun(store, source, next);
    linkRecoveredRun(store, source, next);
    assert.equal(store.skillPlans()[0].current, next.id);
    store.saveSkillPlan({ ...plan, segment: 1 });
    assert.throws(() => linkRecoveredRun(store, source, next), /plan changed/);
  } finally {
    store.close();
  }
});

for (const settings of [
  { stage: "pvp", combat: "C0" },
  { stage: "skill", skill },
] as const) {
  test(
    settings.stage +
      " trainers assign policies to the right population when two runs are loaded",
    async () => {
      const a: RunSpec = {
        mode: "minecraft",
        component: "pipeline",
        seed: 23,
        agents: 4,
        episodes: 6,
        ticksPerEpisode: 40,
        tickMs: 100,
        ...settings,
      };
      const b = { ...a, seed: 24 };
      const plugin = trainingPlugins[a.stage];
      const first = plugin.createTrainer(a);
      const second = plugin.createTrainer(b);
      await plugin.createPolicy("agent_0", a).reset(23);
      assert.equal((await first.endEpisode(1)).trialEvaluations, 1);
      assert.equal((await second.endEpisode(1)).trialEvaluations, 0);
    },
  );
}
