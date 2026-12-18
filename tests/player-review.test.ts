import assert from "node:assert/strict";
import { test } from "node:test";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import { arenaSpawn } from "../packages/core/src/arenas.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import {
  currentVersions,
  newCourse,
} from "../packages/core/src/skill-course.js";
import { playerTrial } from "../packages/agents/src/backends/player-trial.js";
import type { NetworkId, SkillSession } from "../packages/core/src/phase3.js";
import { miningExercise } from "../packages/core/src/skill-sampling.js";

function session(network: NetworkId, step: number): SkillSession {
  return {
    network,
    step,
    ...currentVersions(network),
    generalist: true,
    population: 256,
  };
}
function frozen(network: NetworkId, step: number, k = 1) {
  return skillFixture(session(network, step), 42 + 1009 * k, k, 32, true);
}

test("obstructed boarding never replaces water, and leading starts outside the lure zone", () => {
  for (let k = 1; k <= 360; k++) {
    for (const [episode, review] of [
      [1 + 24 * (k - 1), false],
      [17 + 24 * (k - 1), false],
      [k, true],
    ] as const) {
      const f = skillFixture(
        session("3L.1", 13),
        42 + 1009 * k,
        episode,
        32,
        review,
      );
      const q = f.targets[0];
      const at = f.arena.blueprint.regions.findLast((r) =>
        (["x", "y", "z"] as const).every(
          (a) => r.from[a] <= q[a] && q[a] <= r.to[a],
        ),
      );
      assert.equal(at?.block, "minecraft:water");
    }
    for (const step of [33, 34, 37]) {
      const f = frozen("3K.1", step, k);
      const p = f.arena.blueprint.entities[0].position,
        q = f.targets[0];
      assert.ok(Math.hypot(p.x - q.x, p.z - q.z) > 5);
    }
  }
});

test("all nine equipment positions occur exactly once per review, including already held", () => {
  const s = session("3G.1", 0);
  assert.equal(newCourse(s.network).panelTrials(0), 9);
  for (const seed of [42, 1051, 2060, 3069]) {
    const slots = new Set<number>();
    for (let ep = 1; ep <= 9; ep++) {
      const f = skillFixture(s, seed, ep, 32, true);
      const [tool, decoy] = f.setup.items;
      assert.notEqual(tool.slot, decoy.slot);
      slots.add(tool.slot);
    }
    assert.equal(slots.size, 9);
  }
});

test("mining panels cover every practical, with an interleaved cumulative final", () => {
  const course = newCourse("3C.1");
  for (const step of [15, 31, 47]) {
    const n = step === 47 ? 45 : 15;
    assert.equal(course.examTrials(step), n);
    assert.ok(course.evaluationLimit >= n);
    for (const seed of [42, 1051, 2060]) {
      const variants = new Set();
      for (let i = 0; i < n; i++) {
        const f = skillFixture(session("3C.1", step), seed, i + 1, 32, true);
        const v = f.mining!.variant;
        assert.equal(v, miningExercise(step, i, seed));
        assert.notEqual(v % 16, 15);
        if (step !== 47)
          assert.equal(Math.floor(v / 16), Math.floor(step / 16));
        variants.add(v);
      }
      assert.equal(variants.size, n);
    }
  }
});

test("each scored pair rehearses the fragile skill without changing validation", () => {
  for (const [network, step] of [
    ["3A.1", 1],
    ["3C.1", 10],
  ] as const) {
    const s = { ...session(network, step), rehearsal: [step - 1] };
    for (let g = 0; g < 8; g++) {
      const a = [1, 9, 17].map((ep) => skillFixture(s, 42, 24 * g + ep, 32));
      const steps = a.map((f) => f.motorTask?.lesson ?? f.mining!.lesson);
      assert.deepEqual(
        steps.slice(0, 2).sort((a, b) => a! - b!),
        [step - 1, step],
      );
      assert.equal(steps[2], step);
      if (network === "3A.1") {
        assert.deepEqual(
          a[0].arena.blueprint.spawn,
          a[1].arena.blueprint.spawn,
        );
        assert.equal(a[0].yaw, a[1].yaw);
      }
      const review = skillFixture(s, 42, g + 1, 32, true);
      assert.equal(review.motorTask?.lesson ?? review.mining!.lesson, step);
    }
  }
});

test("bridges end with a protected crossing, and a roof covers an accessible interior", () => {
  for (let i = 32; i < 39; i++) {
    const f = frozen("3F.1", i),
      goals = f.player!.objectives;
    assert.ok(goals.slice(-4).every((g) => g.kind === "walk"));
    assert.ok(goals.slice(-3).every((g) => g.safe && g.minHeight === 2));
    assert.equal(goals.at(-1)!.at.z, f.arena.blueprint.spawn.z - 8);
  }
  const goals = frozen("3F.1", 43).player!.objectives;
  const interior = goals.at(-1)!;
  assert.equal(interior.kind, "walk");
  assert.equal(
    goals.filter((g) => g.kind === "place" && g.at.y === 2).length,
    9,
  );
  assert.ok(
    goals.some(
      (g) =>
        g.kind === "place" &&
        g.at.x === interior.at.x &&
        g.at.z === interior.at.z &&
        g.at.y === 2,
    ),
  );
  assert.deepEqual(
    frozen("3H.1", 44).player!.objectives.map((g) => g.kind),
    ["walk", "fill"],
  );
});

async function pickup(step: number) {
  const f = frozen("3J.1", step),
    spawn = arenaSpawn(f.arena, 0);
  const items: { name: string; count: number }[] = [];
  const bot = {
    look: async () => {},
    entity: { position: new Vec3(spawn.x, spawn.y, spawn.z), yaw: 0, pitch: 0 },
    health: 20,
    food: 20,
    inventory: { items: () => items, slots: [] },
    nearestEntity: () => null,
    blockAt: () => null,
    blockAtCursor: () => null,
  } as unknown as Bot;
  const trial = await playerTrial(bot, f, 0, async () => {});
  return {
    trial,
    add: (i: number, count = 1) =>
      items.push({ name: f.player!.objectives[i].item, count }),
  };
}

test("sequence rejects an early second item, supply list remains unordered, exact quota rejects excess", async () => {
  const early = await pickup(45);
  early.add(1);
  early.add(0);
  assert.equal(early.trial.inspect().player?.failure, "OUT_OF_ORDER");
  const valid = await pickup(45);
  valid.add(0);
  assert.equal(valid.trial.inspect().done, false);
  valid.add(1);
  assert.ok(valid.trial.inspect().done);
  const list = await pickup(46);
  list.add(2, 2);
  list.add(1);
  list.add(0);
  assert.ok(list.trial.inspect().done);
  const over = await pickup(28);
  over.add(0, 7);
  assert.equal(over.trial.inspect().player?.failure, "EXCESS_PICKUP");
});
