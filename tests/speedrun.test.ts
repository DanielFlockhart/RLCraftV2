import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AGENT_SETUP,
  DEFAULT_TRAINING_RULES,
  type ProgressEvidence,
  type Run,
  type RunSpec,
  type WorldRunContext,
} from "@mlcraft/core";
import {
  eligibleAttempt,
  recordSplit,
  speedrunReport,
  speedrunReward,
  type SpeedrunClock,
  type TimedAttempt,
} from "../packages/core/src/speedrun.js";
import { Store } from "../apps/control/src/store.js";
import {
  runStage,
  isTrainer,
} from "../apps/dashboard/lib/training-progress.js";

test("Phase 12 only tracks runs with the speedrunning objective", () => {
  assert.ok(isTrainer("phase12"));
  assert.equal(
    runStage({ spec: { stage: "survival", speedrun: true } } as Run),
    "phase12",
  );
  assert.notEqual(runStage({ spec: { stage: "survival" } } as Run), "phase12");
});

test("only a live ordered solo finish earns speed reward", () => {
  const clock: SpeedrunClock = { startedAt: 1000, splits: {} };
  function event(
    milestoneId: string,
    source: ProgressEvidence["source"],
    at: number,
    overrides: Partial<ProgressEvidence> = {},
  ) {
    recordSplit(clock, {
      milestoneId,
      source,
      at,
      gameMode: "survival",
      origin: "live",
      detail: "test",
      ...overrides,
    });
  }
  event("enter-end", "dimension", 1050, { origin: "setup" });
  event("kill-dragon", "advancement", 1100);
  event("credits", "credits", 1200);
  assert.deepEqual(clock.splits, {});
  event("enter-end", "dimension", 2000);
  event("kill-dragon", "advancement", 2500, { origin: "existing" });
  event("credits", "credits", 2600);
  assert.equal(speedrunReward(clock.splits.credits), 0);
  event("kill-dragon", "statistic", 3000);
  event("credits", "credits", 2700);
  event("credits", "credits", 3500, { gameMode: "creative" });
  event("credits", "end-return", 3800);
  assert.equal(speedrunReward(clock.splits.credits), 0);
  event("credits", "credits", 4000);
  event("credits", "credits", 5000);
  assert.equal(clock.splits.credits, 3000);
  assert.ok(speedrunReward(3000) > speedrunReward(3001));
  assert.ok(speedrunReward(1e8) > 0);
  for (const invalid of [0, NaN, -1, Infinity])
    assert.equal(speedrunReward(invalid), 0);
});

test("timed attempts exclude arenas, kits, previews and assisted or simulated runs", () => {
  const spec: RunSpec = {
    stage: "survival",
    mode: "minecraft",
    agents: 1,
    episodes: 1,
    component: "pipeline",
    seed: 1,
    tickMs: 100,
    ticksPerEpisode: 1000,
    setup: DEFAULT_AGENT_SETUP,
    rules: { ...DEFAULT_TRAINING_RULES, keepInventory: false },
  };
  const world = {
    settings: {
      type: "survival",
      gamemode: "survival",
      structures: true,
      difficulty: "normal",
    },
  } as WorldRunContext;
  assert.ok(eligibleAttempt(spec, world));
  const invalid: Partial<RunSpec>[] = [
    { preview: true },
    { agents: 2 },
    { episodes: 5 },
    { arena: {} as RunSpec["arena"] },
    { stage: "skill" },
    { mode: "simulator" },
    { rules: DEFAULT_TRAINING_RULES },
    {
      setup: {
        ...DEFAULT_AGENT_SETUP,
        items: [{ slot: 0, item: "minecraft:stone", count: 1 }],
      },
    },
  ];
  for (const patch of invalid)
    assert.equal(eligibleAttempt({ ...spec, ...patch }, world), false);
});

function attempt(n: number): TimedAttempt {
  return {
    id: String(n),
    generation: "world" + n,
    speedrun: false,
    startedAt: n,
    status: "completed",
    splits: { "enter-end": 10, "kill-dragon": 20, credits: 1000 * n },
  };
}
test("nine of ten unique worlds unlock speed training and subsequent failures can relock it", () => {
  const history = Array.from({ length: 9 }, (_, i) => attempt(i + 1));
  assert.equal(speedrunReport(history).ready, false);
  history.push({ ...attempt(10), generation: "world1" });
  assert.equal(speedrunReport(history).ready, false);
  history.push({ ...attempt(11), status: "cancelled" });
  const report = speedrunReport(history);
  assert.equal(report.ready, true);
  assert.equal(report.wins, 9);
  assert.equal(report.best.time, 1000);
  assert.equal(report.medianMs, 5000);
  history.push({ ...attempt(12), splits: {} });
  assert.equal(speedrunReport(history).ready, false);
});

test("the control store retains timing and includes failed runs in the denominator", () => {
  const store = new Store(":memory:");
  try {
    for (let i = 1; i <= 10; i++) {
      const { id, generation, startedAt, splits } = attempt(i);
      store.saveRun({
        id,
        status: i === 1 ? "failed" : "completed",
        world: { generationId: generation },
        spec: { stage: "survival" },
        timing: { speedrun: { startedAt, splits } },
      } as Run);
    }
    assert.ok(store.generationUsed("world1"));
    assert.equal(store.speedrunHistory().wins, 9);
    assert.equal(store.speedrunHistory().best.time, 2000);
  } finally {
    store.close();
  }
});
