import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  lessons,
  fullGameLesson,
  type CurriculumRun,
} from "../packages/core/src/curriculum.js";
import { buildScenario } from "../packages/core/src/curriculum-fixtures.js";
import { arenaCellOrigin } from "../packages/core/src/arenas.js";
import { expeditionTrial } from "../packages/agents/src/backends/expedition-trial.js";
import { verifyGame, gameSeed } from "../apps/control/src/full-game.js";
import { survivalResult } from "../packages/core/src/simulation.js";
import { Vec3 } from "vec3";
import { EventEmitter } from "node:events";
import {
  DEFAULT_AGENT_SETUP,
  DEFAULT_TRAINING_RULES,
  type Run,
} from "@mlcraft/core";
import type { Bot } from "mineflayer";
import { registerCurriculum } from "../apps/control/src/curriculum-control.js";
import { Store } from "../apps/control/src/store.js";
import Fastify from "fastify";

const composition = {
  id: randomUUID(),
  created: 0,
  name: "sample",
  hashes: { selector: "hash" },
  sources: Object.fromEntries(
    lessons.flatMap((l) => l.networks).map((id) => [id, randomUUID()]),
  ),
};
const make = (lesson: string, seed = 31) =>
  buildScenario(
    {
      parent: "p",
      composition,
      lesson,
      offset: 0,
      heldOut: false,
      difficulty: 4,
    },
    seed,
    1,
    1,
  );
test("all 14 advanced courses have deterministic tasks and explicit evidence", () => {
  const advanced = lessons.filter(
    (l) => make(l.id).steps[0].fixture.expedition,
  );
  assert.deepEqual(
    advanced.map((l) => l.id),
    [
      "9H.4",
      "9I.2",
      "9I.3",
      "9J.4",
      "9K.3",
      "9K.4",
      "9L.2",
      "9L.3",
      "9L.4",
      "9M.3",
      "9M.4",
      "9N.2",
      "9N.3",
      "9N.4",
    ],
  );
  for (const l of advanced) {
    const sides = new Set<number>();
    for (let seed = 1; seed < 24; seed++) {
      const s = make(l.id, seed);
      assert.deepEqual(make(l.id, s.replaySeed), s);
      assert.deepEqual(
        s.steps.map((x) => x.op),
        l.steps,
      );
      for (const { fixture: f } of s.steps) {
        sides.add(f.expedition!.side);
        assert.equal(f.setup, s.setup);
        assert.equal(f.arena, s.arena);
        assert.ok(
          f.targets.every((p) => p.x >= 0 && p.x < 21 && p.z >= 0 && p.z < 21),
        );
      }
    }
    assert.equal(sides.size, 2);
  }
  const { steps, setup } = make("9N.4");
  assert.deepEqual(
    steps.map((x) => x.fixture.expedition?.after).filter(Boolean),
    ["nether", "return", "eye", "end", "kill", "exit"],
  );
  assert.equal(
    setup.items.find((i) => i.item === "minecraft:ender_eye")?.count,
    2,
  );
  assert.ok(!make("9I.3").setup.items.some((i) => i.item.endsWith("log")));
  assert.throws(
    () =>
      buildScenario(
        {
          composition: { ...composition, sources: {} },
          lesson: "9N.4",
          parent: "p",
          difficulty: 4,
          offset: 0,
          heldOut: false,
        },
        2,
        1,
        1,
      ),
    /Missing champion/,
  );
});

function fakeBot(f: ReturnType<typeof make>["steps"][number]["fixture"]) {
  const o = arenaCellOrigin(f.arena, 0);
  const origin = new Vec3(o.x + 1, o.y + 1, o.z + 1);
  let tile = "air";
  const bot = Object.assign(new EventEmitter(), {
    entity: { position: origin.offset(10.5, 0, 16.5), onGround: true },
    game: { dimension: "overworld" },
    health: 20,
    food: 20,
    inventory: { items: () => [] },
    blockAtCursor: () => null,
    blockAt: (p: Vec3) => ({ name: p.y < origin.y ? "stone" : tile }),
  });
  return {
    bot: bot as unknown as Bot,
    origin,
    set: (name: string) => (tile = name),
  };
}
test("portal contact requires the correct live block and living participant", async () => {
  const f = make("9N.2").steps.find((s) => s.op === "enterNether")!.fixture;
  const { bot, origin, set } = fakeBot(f);
  const trial = await expeditionTrial(bot, f, 0, async () => {});
  bot.entity.position = origin.offset(10.5, 1, 10.5);
  assert.equal(trial.inspect().done, false);
  set("end_portal");
  assert.equal(trial.inspect().done, false);
  set("nether_portal");
  assert.equal(trial.inspect().done, true);
  bot.health = 0;
  assert.equal(trial.inspect().done, false);
  await trial.close();
  assert.equal(bot.listenerCount("physicsTick"), 0);
});
test("managed End exit requires a slab over a live portal", async () => {
  const f = make("9M.4").steps.at(-1)!.fixture;
  const { bot, origin } = fakeBot(f);
  bot.game.dimension = "the_end" as typeof bot.game.dimension;
  bot.entity.position = origin.offset(10.5, 0.5, 6.5);
  let cover = "air",
    base = "stone";
  bot.blockAt = ((p: Vec3) => ({
    name: p.y < origin.y ? base : cover,
  })) as Bot["blockAt"];
  const trial = await expeditionTrial(bot, f, 0, async () => {});
  cover = "smooth_stone_slab";
  assert.equal(trial.inspect().done, false);
  base = "end_portal";
  assert.equal(trial.inspect().done, true);
  cover = "air";
  assert.equal(trial.inspect().done, false);
  await trial.close();
});
test("shortcut gate requires a real crossing and rejects the longer gap", async () => {
  const f = make("9I.2").steps[0].fixture;
  for (const valid of [false, true]) {
    const { bot, origin } = fakeBot(f);
    const sign = f.expedition!.side ? 1 : -1;
    bot.blockAt = ((p: Vec3) => ({
      name:
        p.z !== origin.z + 10 ||
        [10 + 2 * sign, 10 - 7 * sign].includes(p.x - origin.x)
          ? "air"
          : "stone",
    })) as Bot["blockAt"];
    const trial = await expeditionTrial(bot, f, 0, async () => {});
    bot.entity.position = origin.offset(
      10.5 + (valid ? 2 : -7) * sign,
      0,
      10.5,
    );
    bot.emit("physicsTick");
    bot.entity.position = origin.offset(10.5, 0, 4.5);
    assert.equal(trial.inspect().done, valid);
    await trial.close();
  }
});
test("full-game attempts bind the world, parent and full survival horizon", () => {
  const batch = {
    id: "batch",
    compositions: [composition],
    seed: 0,
    cursor: 0,
    ticks: 40,
  } as unknown as CurriculumRun;
  const tag = {
    batch: batch.id,
    source: composition.id,
    offset: 0,
    fullGame: { composition, ticks: 40 },
    agent: { id: composition.id, name: "demo" },
  };
  const run = {
    id: "child",
    status: "completed",
    createdAt: new Date().toISOString(),
    spec: {
      backend: "mineflayer",
      setup: DEFAULT_AGENT_SETUP,
      rules: { ...DEFAULT_TRAINING_RULES, keepInventory: false },
      stage: "survival",
      component: "evaluation",
      mode: "minecraft",
      agents: 1,
      episodes: 1,
      seed: 1,
      simulation: tag,
    },
    world: {
      settings: {
        type: "survival",
        seed: "1",
        structures: true,
        gamemode: "survival",
        difficulty: "normal",
      },
      generationId: "gen",
    },
  } as unknown as Run;
  const trial = survivalResult(
    tag,
    "child",
    "gen",
    1,
    { startedAt: 0, splits: {} },
    1234,
    0,
    40,
  );
  assert.equal(gameSeed(0, 0), 1);
  assert.notEqual(gameSeed(0, 1), 1);
  assert.equal(verifyGame(batch, run, trial).success, false);
  for (const update of [
    { steps: 39 },
    { trial: 2 },
    { success: true },
    { generation: "other" },
    { agent: "other" },
    { seed: 3 },
    { child: "stale" },
  ])
    assert.throws(() => verifyGame(batch, run, { ...trial, ...update }));
  const win = {
    ...trial,
    steps: 32,
    endMs: 10,
    dragonMs: 234,
    creditsMs: trial.ms,
    success: true,
  };
  assert.equal(verifyGame(batch, run, win).success, true);
  assert.throws(() => verifyGame(batch, run, { ...win, creditsMs: undefined }));
  assert.equal(
    verifyGame(batch, run, { ...trial, endMs: 10, dragonMs: 234 }).success,
    false,
  );
  assert.throws(() => verifyGame(batch, run, { ...win, dragonMs: 2 }));
  assert.throws(() => verifyGame(batch, run, { ...win, steps: 41 }));
});
test("only explicit solo Phase 10 requests reserve full survival episodes", async () => {
  const app = Fastify(),
    store = new Store(":memory:");
  let busy = true;
  const model = randomUUID();
  const selector = { id: model, kind: "skill-selector", status: "completed" };
  const agent = { ...composition, arbitration: { model } };
  store.saveCurriculum("selector", selector);
  store.saveCurriculum("composition", agent);
  const close = registerCurriculum(
    app,
    store,
    {} as never,
    "",
    async () => {
      throw Error("no launch");
    },
    async () => ({ ready: false, reason: "no arena" }),
    {
      adapter: {} as never,
      scheduler: {} as never,
      reserve: () => {},
      busy: () => busy,
    },
  );
  try {
    const start = (extra = {}) =>
      app.inject({
        url: "/curriculum/runs",
        method: "POST",
        payload: {
          composition: composition.id,
          lesson: fullGameLesson,
          mode: "End-to-end",
          agents: 1,
          seed: 0,
          trials: 2,
          ticks: 100000,
          difficulty: 2,
          ...extra,
        },
      });
    assert.match((await start()).body, /idle simulation/);
    busy = false;
    for (const bad of [
      { agents: 2 },
      { mode: "Practice" },
      { fineTuneSelector: false },
      { ticks: 100001 },
      { lesson: "9A.3" },
    ])
      assert.ok((await start(bad)).statusCode >= 400);
    const r = (await start()).json();
    assert.equal(r.fullGame, true);
    assert.equal(r.fineTuneSelector, true);
    assert.equal(r.trials, 1);
    assert.deepEqual(r.queue, [fullGameLesson, fullGameLesson]);
  } finally {
    await close();
    await app.close();
    store.close();
  }
});
