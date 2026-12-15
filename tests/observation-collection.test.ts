import assert from "node:assert/strict";
import { test } from "node:test";
import { tmpdir } from "node:os";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { AgentInputFrame, Run } from "@mlcraft/core";
import {
  observationCollection,
  recordableEpisode,
} from "../apps/control/src/observation-collection.js";
import { observationWindow } from "../apps/control/src/curriculum-inference.js";
import {
  observationProgress,
  type ObservationHistory,
} from "../apps/dashboard/lib/observation-progress.js";
import { observationCoverage } from "../packages/core/src/observation-coverage.js";

function frame(tick: number, at = tick * 100): AgentInputFrame {
  return {
    tick,
    at,
    sequence: tick,
    schemaVersion: 1,
    diagnostics: { eventBytes: 0, droppedBytes: 0, droppedEvents: 0 },
    channels: {
      "self.vitals": {
        status: "ready",
        sampledAt: at,
        source: "test",
        data: { food: 20, health: 15 },
      },
      "protocol.packets": {
        status: "ready",
        source: "test",
        sampledAt: at,
        data: { ignore: true },
      },
    },
  };
}

test("temporal input windows are agent-private, bounded and reset on stale or reversed frames", () => {
  const a = observationWindow(),
    b = observationWindow();
  for (let i = 1; i <= 4; i++) a(frame(i));
  assert.deepEqual(
    a(frame(4)).map((f) => f.tick),
    [2, 3, 4],
  );
  assert.equal(b(frame(4)).length, 1);
  assert.equal(a(frame(5, 1501)).length, 1);
  assert.equal(a(frame(1, 1600)).length, 1);
  assert.equal(a(frame(2, 1599)).length, 1);
});

test("skill collection skips held-out batches even within training runs", () => {
  const spec = {
    stage: "skill",
    component: "pipeline",
    agents: 8,
  } as Run["spec"];
  assert.deepEqual(
    [1, 2, 3, 4].map((ep) => recordableEpisode(spec, ep)),
    [true, true, false, true],
  );
});

test("short collection persists only supported observations and excludes evaluation and changed episodes", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "observations-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const manager = observationCollection(root);
  const run = {
    id: "test",
    world: { generationId: "world" },
    spec: { component: "pipeline", stage: "movement", mode: "minecraft" },
    episode: 2,
    status: "running",
  } as Run;
  let calls = 0;
  const capture = async () => frame(++calls);
  const result = await manager.capture(run, "agent", capture, () => true, 2);
  assert.equal(result.frames, 2);
  assert.deepEqual(result.channels, ["self.vitals"]);
  assert.deepEqual(observationCollection(root).saved.get(result.id), result);
  const text = await readFile(
    join(root, "observations", result.id, "inputs.jsonl"),
    "utf8",
  );
  assert.ok(!text.includes("protocol"));
  assert.equal(JSON.parse(text.trim().split("\n")[0]).episode, 2);
  await assert.rejects(
    manager.capture(run, "agent", capture, () => calls === 2, 1),
    /No compatible/,
  );
  await assert.rejects(
    manager.capture(
      { ...run, spec: { ...run.spec, component: "evaluation" } },
      "agent",
      capture,
      () => true,
      1,
    ),
    /practice/,
  );
  assert.equal(manager.saved.size, 1);
});

test("input readiness requires compatible data for every split and tracks training, validation and live usage separately", () => {
  const empty: ObservationHistory = {
    goals: [],
    perception: [],
    segmentation: [
      { kind: "dataset", id: "cancel", status: "cancelled", createdAt: 0 },
    ],
    datasets: [
      {
        status: "completed",
        generatorId: "progression",
        artifacts: ["train.jsonl"],
      },
    ],
  };
  assert.equal(
    observationProgress("phase2b", empty, []).label,
    "Awaiting data",
  );
  assert.equal(
    observationProgress("phase1b", empty, []).label,
    "Ready to train",
  );
  const counts = {
    train: { frames: 5, sequences: 3 },
    validation: { frames: 2, sequences: 1 },
    test: { frames: 1, sequences: 0 },
  };
  const history = {
    ...empty,
    perception: [
      {
        kind: "dataset" as const,
        id: "d",
        status: "completed" as const,
        createdAt: 1,
        counts,
      },
    ],
  };
  assert.equal(
    observationProgress("phase2d", history, []).label,
    "Ready to train",
  );
  assert.equal(observationCoverage("2g", counts).ready, false);
  assert.equal(
    observationProgress("phase2g", history, []).label,
    "Awaiting data",
  );
  const candidate = {
    kind: "model" as const,
    stage: "2d",
    id: "model",
    createdAt: 2,
    status: "completed" as const,
    validated: false,
  };
  const withModel = { ...history, perception: [candidate] };
  assert.equal(observationProgress("phase2d", withModel, []).label, "Trained");
  candidate.validated = true;
  assert.equal(
    observationProgress("phase2d", withModel, []).label,
    "Validated",
  );
  const run = {
    status: "running",
    spec: { curriculum: { composition: { sources: { perception: "model" } } } },
  } as const;
  assert.equal(observationProgress("phase2d", withModel, [run]).label, "Live");
  assert.equal(
    observationProgress("phase2a", withModel, [run]).label,
    "Awaiting data",
  );
});
