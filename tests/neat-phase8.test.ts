import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Run, RunSpec } from "@mlcraft/core";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import { motorTracker } from "../packages/core/src/motor-feedback.js";
import type { MotorTask } from "../packages/core/src/motor-lessons.js";
import { duelDrawCredit } from "../packages/core/src/combat.js";
import { screenSlot, type SkillFeedback } from "../packages/core/src/phase3.js";
import { miningCost, SkillCredit } from "../packages/core/src/skill-credit.js";
import { OperationRetry } from "../packages/agents/src/backends/operation-retry.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import type { Genome } from "../packages/agents/src/neat-learning.js";
import {
  actionIdentity,
  actionPaths,
  editRates,
  rehearsalOrder,
  phaseOutputs,
} from "../packages/agents/src/neat-selection.js";
import {
  acceptSkillRun,
  createSkillPlan,
  finishPanel,
  finishTraining,
  skillTask,
} from "../apps/control/src/skill-plan.js";
import { recordRetention } from "../apps/control/src/skill-retention.js";
import {
  protectedTransfer,
  leagueOpponents,
} from "../apps/control/src/combat-review.js";

const settings = {
  network: "3B.1" as const,
  travelVersion: 2 as const,
  agents: 32,
  population: 32,
  seed: 42,
  step: 0,
  generations: 5,
  ticksPerEpisode: 100,
  tickMs: 100,
};
const spec: RunSpec = {
  stage: "skill",
  mode: "minecraft",
  component: "pipeline",
  episodes: 6,
  ...settings,
  agents: 4,
  skill: {
    network: "3A.1",
    generalist: true,
    neatRevision: 2,
    motorVersion: 2,
    population: 8,
    step: 0,
  },
};

test("only flat scored history and repeated flat screens can delay the next review", () => {
  const p = createSkillPlan("plan", { ...settings, generations: 3 }, 0.8);
  const miss = (rates: number[]) => {
    finishTraining(p, "source", [0], rates);
    const task = skillTask(p);
    finishPanel(p, {
      panel: "screen",
      slot: 0,
      wins: 0,
      trials: task.agents * task.generations,
      runId: "test",
    });
    return skillTask(p).generations;
  };
  assert.equal(miss([0, 0, 0]), 1);
  assert.equal(miss([0, 0, 0]), 2);
  assert.equal(miss([0, 0.1, 0.3]), 1);
});
test("corrective pairs rotate both losses and always retain one current scenario", () => {
  for (const network of ["3H.1", "3B.1"] as const) {
    const travel = network === "3B.1";
    const repairs = travel ? [6] : [2, 3];
    const s = {
      network,
      generalist: true,
      population: 8,
      step: 8,
      neatRevision: 2 as const,
      repairs,
      rehearsal: repairs,
      ...(travel
        ? { travelVersion: 2 as const }
        : { skillVersion: 2 as const }),
    };
    const lesson = (ep: number) => {
      const f = skillFixture(s, 42, ep, 4);
      return f.travel?.lesson ?? f.player?.lesson;
    };
    for (let g = 0; g < 4; g++) {
      const pair = [lesson(6 * g + 1), lesson(6 * g + 3)];
      assert.equal(pair[g % 2], 8);
      assert.equal(pair[1 - (g % 2)], repairs[g % repairs.length]);
      assert.equal(lesson(6 * g + 5), 8);
    }
  }
});
test("paired mining balances both heights in both positions without moving validation targets", () => {
  const original = {
    network: "3C.1" as const,
    generalist: true,
    population: 256,
    step: 10,
    rehearsal: [9],
  };
  const revised = { ...original, neatRevision: 2 as const };
  for (const seed of [42, 43]) {
    const seen = new Set<string>();
    for (let g = 0; g < 4; g++) {
      const episode = 24 * g + 1;
      for (const i of [0, 1]) {
        const f = skillFixture(revised, seed, episode + i * 8, 32);
        assert.equal(f.mining?.variant, i === g % 2 ? 10 : 9);
        if (f.mining?.variant === 10) seen.add(i + "/" + f.targets[0].y);
      }
      for (const frozen of [true, false]) {
        const ep = frozen ? g + 1 : episode + 16;
        assert.deepEqual(
          skillFixture(revised, seed, ep, 32, frozen).targets,
          skillFixture(original, seed, ep, 32, frozen).targets,
        );
      }
    }
    assert.equal(seen.size, 4);
  }
});
test("motor commands project onto independent local axes and preserve the old lateral signal", () => {
  const position = { x: 0, y: 0, z: 0 };
  for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI]) {
    const task = {
      lesson: 0,
      startYaw: yaw,
      sign: 1,
      delay: 0,
      commands: [
        {
          mode: "walk",
          yaw,
          pitch: 0,
          x: Math.cos(yaw),
          z: -Math.sin(yaw),
          y: 0,
          hold: 2,
          speed: 0.1,
          radius: 0.2,
        },
      ],
    } as MotorTask;
    const frame = {
      position,
      yaw,
      pitch: 0,
      ground: true,
      water: false,
      surface: "stone",
      ladder: false,
      clearance: 1,
      edge: 1,
      controls: {},
      vy: 0,
      health: 20,
    };
    const feedback = motorTracker(task, position).sample(
      frame,
      true,
    ).motorFeedback;
    assert.ok(Math.abs(feedback.inputs[0]) < 1e-9);
    assert.ok(Math.abs(feedback.inputs[1] - 1) < 1e-9);
    assert.equal(
      feedback.legacyRight,
      motorTracker(task, position, false).sample(frame, true).motorFeedback
        .inputs[1],
    );
  }
});
test("a stationary retry backs off after two failures and resets on movement or target change", () => {
  const r = new OperationRetry();
  const attempt = (tick: number, x = 0, block = "one") =>
    r.allow(tick, "place", { x, y: 0, z: 0 }, block);
  assert.ok(attempt(0));
  r.failed(0, "place");
  assert.ok(attempt(1));
  r.failed(1, "place");
  assert.ok(!attempt(2));
  assert.ok(attempt(5));
  r.failed(5, "place");
  assert.ok(attempt(6, 0.5));
  r.failed(6, "place");
  assert.ok(attempt(7, 0.5));
  r.failed(7, "place");
  assert.ok(attempt(8, 0.5, "two"));
  r.accepted();
  assert.equal(r.stats.suppressed, 1);
});
test("ignored mining slots are free, first sight pays once and stall detection never stops the trial", () => {
  const f = skillFixture(
    { network: "3C.1", generalist: true, population: 8, step: 9 },
    42,
    1,
    4,
  );
  const credit = new SkillCredit({
    ...f,
    mining: { ...f.mining!, search: true },
  });
  const initial = {
    health: 20,
    progress: 0,
    visible: false,
    miningStats: { switches: 1 },
  } as unknown as SkillFeedback;
  const after = {
    ...initial,
    visible: true,
    miningInputs: [0, 0, 0, 0, 0, 1],
    miningStats: { switches: 2 },
  } as SkillFeedback;
  assert.equal(miningCost(initial, after), 0);
  after.miningInputs![5] = 0;
  assert.equal(miningCost(initial, after), 0.01);
  assert.ok(credit.observe(initial, after, 1) > 0);
  assert.equal(credit.observe(initial, after, 101), 0);
  assert.equal(credit.stalledAt, 101);
});
test("reachable identity includes feedback paths and ignores dormant outputs", () => {
  const g = {
    fitness: 0,
    wins: 0,
    nodes: [],
    connections: [
      [0, 4],
      [4, 2],
      [2, 4],
      [1, 3],
      [3, 2],
    ].map(([from, to], innovation) => ({
      from,
      to,
      innovation,
      enabled: innovation !== 4,
      weight: 1,
      recurrent: innovation === 2,
    })),
  } as Genome;
  assert.deepEqual(actionPaths(g, [2]), new Set([0, 1, 2]));
  const key = actionIdentity(g, [2]);
  g.connections[3].weight++;
  assert.equal(actionIdentity(g, [2]), key);
  g.connections[2].weight++;
  assert.notEqual(actionIdentity(g, [2]), key);
  assert.equal(phaseOutputs(spec, 50).length, 9);
  const rates = editRates(2000, 200, 0.008);
  assert.ok(rates.other > 0 && rates.active > rates.other);
  assert.ok(Math.abs(200 * rates.active + 1800 * rates.other - 4) < 1e-9);
});
test("joint and current finalists compare wins before incompatible reward scales", () => {
  const pop = [1, 2, 0].map((wins) => ({ wins }) as Genome);
  const ranks = rehearsalOrder(
    pop,
    new Map(
      pop.map((_, i) => [
        i,
        [
          {
            current: true,
            exercise: 8,
            won: i !== 2,
            reward: [20, 10, 10000][i],
          },
          { current: false, exercise: 6, won: i === 1, reward: -1000 },
        ],
      ]),
    ),
  );
  assert.equal(ranks?.joint[0], pop[1]);
  assert.equal(ranks?.current[0], pop[0]);
});
function batch(n: MotorNeat, e: number, heldReward = 0) {
  for (let i = 0; i < 4; i++) {
    n.assign(i);
    n.observe(
      i,
      e >= 4 ? heldReward : i,
      e >= 4 ? !!heldReward : i === 1,
      undefined,
      { exercise: e < 2 ? 8 : 6, current: e < 2 },
    );
  }
  n.endEpisode();
}
const hash = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
test("a mid-generation restore reproduces the same descendants and ignores held-out rewards", async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "phase8-"));
  const n = new MotorNeat(spec);
  for (let i = 0; i < 3; i++) batch(n, i);
  const cp = n.checkpoint();
  assert.equal(cp.resumeState.scoredExercises?.length, 8);
  await mkdir(join(tmp.path, "source"));
  await writeFile(
    join(tmp.path, "source", "checkpoint.json"),
    JSON.stringify({ ...cp, seed: 42, runId: "source" }),
  );
  const resumed = new MotorNeat({ ...spec, motorResume: "source" }, tmp.path);
  for (let i = 3; i < 6; i++) {
    batch(n, i);
    batch(resumed, i, 100000);
  }
  assert.equal(n.checkpoint().generation, 1);
  assert.equal(
    hash(n.checkpoint().population),
    hash(resumed.checkpoint().population),
  );
  assert.deepEqual(n.checkpoint().resumeState.scoredExercises, []);
});
test("old lateral connections retain their identity after a completed-generation upgrade", async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "phase8-"));
  const old = new MotorNeat({
    ...spec,
    skill: { ...spec.skill!, neatRevision: undefined },
  });
  await mkdir(join(tmp.path, "source"));
  const save = () =>
    writeFile(
      join(tmp.path, "source", "checkpoint.json"),
      JSON.stringify({ ...old.checkpoint(), seed: 42, runId: "source" }),
    );
  batch(old, 0);
  await save();
  const upgrade = () =>
    new MotorNeat({ ...spec, motorResume: "source" }, tmp.path);
  assert.throws(upgrade, /completed generation/);
  for (let i = 1; i < 6; i++) batch(old, i);
  await save();
  const migrated = upgrade().checkpoint();
  const links = (cp: typeof migrated, name: string) =>
    cp.population.flatMap((g) =>
      g.connections
        .filter((e) => e.from === cp.inputs.indexOf(name))
        .map((e) => e.weight),
    );
  assert.deepEqual(
    links(migrated, "legacy_lateral"),
    links(old.checkpoint(), "desired_right"),
  );
  assert.deepEqual(links(migrated, "desired_right"), []);
});
test("rotating frozen policies produce the same action sequence as single-candidate reviews", async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "phase8-"));
  const skill = {
    ...spec.skill!,
    network: "3B.1" as const,
    motorVersion: undefined,
    travelVersion: 2 as const,
  };
  const pop = new MotorNeat({ ...spec, skill });
  for (let i = 0; i < 6; i++) batch(pop, i);
  await mkdir(join(tmp.path, "source"));
  await writeFile(
    join(tmp.path, "source", "checkpoint.json"),
    JSON.stringify(pop.checkpoint()),
  );
  const slots = [0, 3, 6];
  const frozen = (candidate: number, screenSlots?: number[]) =>
    new MotorNeat(
      {
        ...spec,
        agents: 3,
        component: "evaluation",
        motorSource: "source",
        skill: { ...skill, candidate, screenSlots },
      },
      tmp.path,
    );
  const shared = frozen(0, slots);
  const solo = slots.map((slot) => frozen(slot));
  for (let ep = 1; ep <= 4; ep++) {
    for (let i = 0; i < 3; i++) {
      const slot = screenSlot(slots, ep, i),
        alone = solo[slots.indexOf(slot)];
      shared.assign(i);
      alone.assign(i);
      assert.equal(
        shared.inspect("policy", i).hyperparameters.genomeIndex,
        slot,
      );
      for (let tick = 1; tick <= 4; tick++) {
        const obs = {
          tick,
          inputs: {
            channels: { "self.pose": { data: { yaw: tick / 10, pitch: 0 } } },
          },
          motor: { targetDx: i, targetDy: 0, targetDz: ep },
          skill: {
            aligned: false,
            visible: true,
            inRange: false,
            held: false,
            progress: 0,
            ready: true,
            mounted: false,
            submerged: false,
            hungry: false,
            loaded: false,
            fuelled: false,
            health: 20,
            oxygen: 20,
            step: 0,
            travel: { arrival: [0.225, 0.06, 1, 1] },
          },
        } as unknown as Parameters<MotorNeat["act"]>[1];
        assert.deepEqual(shared.act(i, obs), alone.act(i, obs));
      }
    }
    shared.endEpisode();
    solo.forEach((p) => p.endEpisode());
  }
});
test("shared screens validate each slot, choose a winner, and keep full independent confirmations", async () => {
  await using tmp = await mkdtempDisposable(join(tmpdir(), "phase8-"));
  const p = createSkillPlan("plan", settings, 0.7);
  finishTraining(p, "source", [0, 1, 2], []);
  const t = skillTask(p);
  assert.equal(t.agents, 30);
  assert.equal(t.generations, 8);
  const run = {
    id: "review",
    spec: {
      ...spec,
      agents: t.agents,
      episodes: 8,
      component: "evaluation",
      seed: t.panelSeed,
      skill: { ...t, source: "source", candidate: 0 },
    },
  } as unknown as Run;
  const rows = Array.from({ length: 8 }, (_, i) => ({
    episode: i + 1,
    seed: t.panelSeed,
    heldOut: true,
    trials: 30,
    successes: 16,
    travel: { lesson: 0 },
    screen: t.screenSlots!.map((slot, j) => ({
      slot,
      wins: [2, 9, 5][j],
      trials: Array.from({ length: 30 }, (_, agent) =>
        screenSlot(t.screenSlots!, i + 1, agent),
      ).filter((s) => s === slot).length,
    })),
  }));
  await mkdir(join(tmp.path, run.id));
  const save = () =>
    writeFile(
      join(tmp.path, run.id, "interaction-trials.jsonl"),
      rows.map((r) => JSON.stringify(r)).join("\n"),
    );
  rows[0].successes++;
  await save();
  await assert.rejects(acceptSkillRun(tmp.path, p, run), /total mismatch/);
  rows[0].successes--;
  await save();
  await acceptSkillRun(tmp.path, p, run);
  assert.equal(p.selected, 1);
  assert.equal(skillTask(p).agents, 32);
  assert.equal(p.phase, "confirmA");
});
test("confirmed retention losses retain both exercises for corrective practice", () => {
  const p = createSkillPlan("plan", settings, 0.7);
  for (const repeat of [false, true]) {
    for (const baseline of [true, false])
      p.scores.push({
        runId: "run",
        testedStep: 7,
        repeat,
        panel: baseline ? "reference" : "retention",
        slot: 0,
        wins: baseline ? 20 : 0,
        trials: 20,
        exercises: {
          2: { wins: baseline ? 10 : 0, trials: 10 },
          3: { wins: baseline ? 10 : 0, trials: 10 },
        },
      } as (typeof p.scores)[number]);
    assert.equal(recordRetention(p, -1), repeat);
  }
  assert.deepEqual(p.retention?.[7].exercises, [2, 3]);
});
test("duel credit is antisymmetric and only two confirmed drops protect a pre-duel branch", () => {
  assert.equal(duelDrawCredit(15, 5), -duelDrawCredit(5, 15));
  assert.equal(duelDrawCredit(0, 10), 0);
  const prior = { session: "C18", runId: "prior", slot: 0 };
  const review = {
    complete: true,
    prior,
    regressionDelta: -0.5,
    repeatDelta: 0,
  };
  const plan = {
    curriculum: "catalog",
    stageIndex: 1,
    pendingStageIndex: 2,
    stages: [{ champion: prior }, { duel: true, session: "C18", review }],
    champions: [
      { ...prior, session: "C16", runId: "a" },
      { ...prior, session: "C16", runId: "b" },
      prior,
    ],
  } as unknown as Parameters<typeof protectedTransfer>[0];
  assert.equal(protectedTransfer(plan), undefined);
  review.repeatDelta = -0.5;
  assert.equal(protectedTransfer(plan), "prior");
  assert.deepEqual(
    leagueOpponents(plan).map((c) => c.runId),
    ["prior", "b"],
  );
});
