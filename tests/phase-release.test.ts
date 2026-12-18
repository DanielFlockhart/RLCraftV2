import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { Store } from "../apps/control/src/store.js";
import { registerCurriculum } from "../apps/control/src/curriculum-control.js";
import { speedHistory } from "../apps/control/src/full-game.js";
import { diagnose } from "../packages/core/src/diagnostics.js";
import {
  curriculumVersion,
  fullGameLesson,
  speedGameLesson,
  type CurriculumRun,
  type EvaluationResult,
} from "../packages/core/src/curriculum.js";
import { runStage } from "../apps/dashboard/lib/training-progress.js";

const model = randomUUID();
const agent = {
  id: randomUUID(),
  name: "solo",
  hashes: { selector: "frozen" },
  sources: { "3B.1": randomUUID(), "3C.1": randomUUID() },
  arbitration: { model },
};
function batch(wins: number) {
  const results = Array.from({ length: 10 }, (_, i) => ({
    composition: agent.id,
    lesson: fullGameLesson,
    success: i < wins ? 100 : 0,
    passed: i < wins,
    survival: 100,
    trials: 1,
    failures: {},
    timing: {
      id: "child" + i,
      startedAt: 100 + i,
      generation: "world" + i,
      speedrun: false,
      status: "completed",
      splits:
        i < wins
          ? {
              "enter-nether": 10000,
              "enter-end": 20000,
              "kill-dragon": 30000,
              credits: 40000,
            }
          : {},
    },
  }));
  const ids = results.map((r) => r.timing.id);
  return {
    id: randomUUID(),
    created: 1,
    updated: 1,
    version: curriculumVersion,
    status: "completed",
    fullGame: true,
    fineTuneSelector: true,
    mode: "End-to-end",
    agents: 1,
    trials: 1,
    compositions: [agent],
    children: ids,
    rollouts: ids,
    results,
  } as unknown as CurriculumRun;
}
test("two sub-threshold skill reviews point to the correct specialist and clear after qualification", () => {
  const plan = {
    id: "training",
    settings: { network: "3C.1", generalist: true },
    step: 0,
    status: "running",
    threshold: 0.8,
    history: [0, 1].map(() => ({
      step: 0,
      scores: [{ panel: "confirmB", wins: 1, trials: 5 }],
    })),
    champions: [],
  };
  assert.equal(diagnose([], [plan as never])[0].target, "phase3c");
  assert.deepEqual(
    diagnose([], [{ ...plan, champions: [{ step: 0 }] } as never]),
    [],
  );
});
test("consistency is specific to a frozen agent and includes unsuccessful fresh worlds", () => {
  const r = batch(9);
  const history = () => speedHistory([r], r.compositions[0], () => undefined);
  assert.ok(history().ready);
  assert.ok(
    !speedHistory(
      [r],
      { ...r.compositions[0], hashes: { selector: "new" } },
      () => undefined,
    ).ready,
  );
  r.children = [...r.children, "aborted"];
  const interrupted = speedHistory(
    [r],
    r.compositions[0],
    () =>
      ({
        createdAt: new Date(200).toISOString(),
        status: "cancelled",
        world: { generationId: "new" },
        spec: { simulation: { batch: r.id, fullGame: {} } },
      }) as never,
  );
  assert.equal(interrupted.wins, 8);
  assert.ok(!interrupted.ready);
  r.results[9].timing!.generation = "world0";
  assert.ok(!history().ready);
  r.fullGame = false;
  assert.equal(history().recent.length, 0);
  assert.equal(
    runStage({
      spec: { simulation: { fullGame: { speedrun: true } } },
    } as never),
    "phase12",
  );
});
test("speed admission enforces qualification and produces a separate one-world objective", async () => {
  const store = new Store(":memory:"),
    app = Fastify();
  const close = registerCurriculum(
    app,
    store,
    {} as never,
    "",
    async () => {
      throw Error("unexpected launch");
    },
    async () => ({ ready: false, reason: "" }),
    {
      adapter: {} as never,
      scheduler: {} as never,
      busy: () => false,
      reserve: () => {},
    },
  );
  try {
    const selector = {
      id: model,
      kind: "skill-selector",
      status: "completed",
      hash: "frozen",
    };
    store.saveCurriculum("selector", selector);
    store.saveCurriculum("composition", agent);
    const start = (extra = {}) =>
      app.inject({
        method: "POST",
        url: "/curriculum/runs",
        payload: {
          composition: agent.id,
          mode: "End-to-end",
          lesson: speedGameLesson,
          agents: 1,
          ticks: 100000,
          trials: 1,
          difficulty: 4,
          seed: 13,
          ...extra,
        },
      });
    assert.match((await start()).body, /Consistent full-game/);
    store.saveCurriculum("run", batch(9));
    const status = (await app.inject({ url: "/speedruns" })).json();
    assert.ok(status.trainerAvailable && status.agents[0].report.ready);
    assert.deepEqual(
      (await app.inject({ url: "/curriculum/diagnostics" })).json(),
      [],
    );
    for (const bad of [
      { trials: 2 },
      { ticks: 99 },
      { agents: 2 },
      { mode: "Evaluation" },
      { fineTuneSelector: false },
    ])
      assert.ok((await start(bad)).statusCode >= 400);
    const result = (await start()).json();
    assert.ok(result.speedrun && result.fullGame && result.fineTuneSelector);
    assert.deepEqual(result.queue, [speedGameLesson]);
    assert.ok(
      Math.abs(result.speedBaseline - (0.9 * 3600000) / 3640000) < 1e-8,
    );
  } finally {
    await close();
    await app.close();
    store.close();
  }
});
test("diagnoses recurring failure by checkpoint and stage, clears improved lessons and identifies slow splits", () => {
  const r = batch(8);
  assert.equal(diagnose([r])[0].target, "phase4r");
  r.results[8].timing!.splits["enter-end"] = 100;
  assert.equal(diagnose([r]).length, 0);
  r.results[9].timing!.splits["enter-end"] = 100;
  assert.equal(diagnose([r])[0].target, "phase3d");
  const wins = batch(10);
  wins.results[9].timing!.splits.credits = 65000;
  assert.match(diagnose([wins])[0].title, /Exit portal slowdown/);
  const lesson = {
    lesson: "9A.3",
    composition: agent.id,
    success: 0,
    survival: 100,
    trials: 1,
    passed: false,
    failures: { "3C.3": 1 },
  } as unknown as EvaluationResult;
  const practice = { ...r, fullGame: false, results: [lesson] };
  assert.equal(diagnose([practice]).length, 0);
  practice.results.push(lesson);
  assert.equal(diagnose([practice])[0].target, "phase3c");
  practice.results.push({
    ...lesson,
    passed: true,
    success: 100,
    failures: {},
  });
  assert.deepEqual(diagnose([practice]), []);
  const event = {
    id: "e",
    source: "preview",
    verified: true,
    skill: "CRAFT",
    item: "stick",
    result: { status: "FAILURE" },
  };
  assert.equal(
    diagnose([], [], [[event, event] as never])[0].target,
    "phase8e",
  );
  assert.deepEqual(
    diagnose([], [], [[event, { ...event, verified: false }] as never]),
    [],
  );
});
