import { test } from "node:test";
import { publishPhaseFile } from "../packages/runtime/src/phase-worker.js";
import assert from "node:assert/strict";
import {
  evaluationResults,
  withGameplay,
} from "../packages/runtime/src/phase-evaluations.js";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { PerceptionProgramme } from "../apps/control/src/perception-programme.js";
import { SegmentationManager } from "../apps/control/src/segmentation.js";
import { trainingOrder } from "../packages/core/src/perception-programme.js";
import { families, sceneFor } from "../apps/control/src/phase-one-scenes.js";
import {
  pairAnnotation,
  sceneAnnotation,
} from "../packages/agents/src/scene-annotations.js";
import type { AgentInputFrame } from "@mlcraft/core";

test("phase publications retry transient file locks and surface permanent errors", () => {
  let attempts = 0;
  publishPhaseFile("tmp", "queue", () => {
    if (++attempts < 3)
      throw Object.assign(new Error("locked"), { code: "EPERM" });
  });
  assert.equal(attempts, 3);
  assert.throws(
    () =>
      publishPhaseFile("tmp", "queue", () => {
        attempts++;
        throw Object.assign(new Error("missing"), { code: "ENOENT" });
      }),
    /missing/,
  );
  assert.equal(attempts, 4);
});

test("one deterministic scene cycle covers all families and preserves player setup", () => {
  const items = Array.from({ length: families.length }, (_, i) =>
    sceneFor(42, i),
  );
  assert.equal(new Set(items.map((item) => item.family)).size, families.length);
  for (const [i, scene] of items.entries()) {
    assert.deepEqual(scene, sceneFor(42, i));
    assert.ok(
      scene.commands.every((cmd) => !/[\r\n]/.test(cmd) && cmd.length < 1000),
    );
    assert.ok(scene.setup.spawn && scene.setup.spawn.y === 96);
  }
  assert.notDeepEqual(items[0], sceneFor(67, 0));
});
test("frame labels cannot enter policy observations or be paired with a different image", () => {
  const frame = {} as AgentInputFrame;
  const value = {
    source: "fabric-raycast-v1",
    sequence: 19,
    data: Buffer.alloc(3072, 12).toString("base64"),
  };
  assert.throws(() => pairAnnotation(frame, 18, value));
  pairAnnotation(frame, 19, value);
  assert.equal(sceneAnnotation(frame), value);
  assert.equal(JSON.stringify(frame), "{}");
  assert.throws(() =>
    pairAnnotation(frame, 19, {
      ...value,
      data: Buffer.alloc(3072, 13).toString("base64"),
    }),
  );
});
test("comparison plan uses three transfer strategies and all temporal widths with their correct parent", () => {
  const steps = trainingOrder(true);
  assert.equal(steps.filter((s) => s.stage === "2d").length, 12);
  assert.equal(steps.filter((s) => s.stage === "2g").length, 16);
  for (const s of steps.filter((s) => s.stage === "2g")) {
    assert.equal(steps.find((p) => p.key === s.parents![0])?.width, s.width);
    assert.ok([3, 8, 16, 32].includes(s.window!));
  }
});
test("queue persists the active job, resumes in order, and keeps synthetic transfer distinct from fusion", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mlcraft-programme-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const datasetId = randomUUID();
  const counts = Object.fromEntries(
    ["train", "validation", "test"].map((s) => [
      s,
      {
        frames: 200,
        mask: 60,
        sequences: 100,
        inventory: 200,
        geometry: 200,
        entities: 200,
        rgb: 200,
      },
    ]),
  );
  const jobs: any[] = [
    {
      id: datasetId,
      kind: "dataset",
      generator: "recordings",
      status: "completed",
      counts,
    },
    {
      id: "inventory",
      generator: "inventory",
      kind: "dataset",
      status: "completed",
    },
    {
      id: "synthetic",
      stage: "2f",
      datasetId: "inventory",
      status: "completed",
      qualification: { passed: true },
    },
  ];
  const calls: any[] = [];
  const manager = {
    snapshot: () => ({ jobs }),
    startPerception: (_kind: string, options: any) => {
      calls.push(options);
      const j = {
        ...options,
        id: options.resume ?? randomUUID(),
        kind: "model",
        status: "running",
      };
      jobs.unshift(j);
      return j;
    },
    cancel: (id: string) => {
      jobs.find((j) => j.id === id).status = "cancelled";
    },
  } as unknown as SegmentationManager;
  const init = () => new PerceptionProgramme(dir, manager, () => undefined);
  const q = init();
  q.start({ datasetId, epochs: 5 });
  q.tick();
  assert.equal(calls.length, 1);
  const first = jobs[0].id;
  q.pause();
  assert.equal(q.snapshot()?.status, "paused");
  const resumed = init();
  resumed.resume();
  assert.equal(calls[1].resume, first);
  for (let i = 0; i < 7; i++) {
    jobs[0].status = "completed";
    resumed.tick();
  }
  assert.equal(resumed.snapshot()?.status, "completed");
  assert.equal(calls.find((c) => c.stage === "2b").parents[0], first);
  assert.deepEqual(calls.find((c) => c.stage === "2f").parents, ["synthetic"]);
  assert.equal(calls.find((c) => c.stage === "2d").parents.length, 5);
  assert.deepEqual(calls.at(-1).parents, [
    jobs.find((j) => j.stage === "2d").id,
  ]);
});

import {
  matchedSeeds,
  gameplayReports,
} from "../packages/core/src/perception-gameplay.js";
import {
  curriculumVersion,
  type Episode,
  type CurriculumRun,
} from "../packages/core/src/curriculum.js";

test("gameplay evidence requires verified seed pairs and the same frozen controllers across all lessons", () => {
  const episode = {
    heldOut: true,
    lesson: "9A.3",
    episode: 1,
    seed: 5,
    replaySeed: 7,
  } as Episode;
  assert.equal(matchedSeeds([episode], [{ ...episode, replaySeed: 6 }]), false);
  assert.equal(matchedSeeds([episode], [episode]), true);
  const base = {
    id: "a",
    arbitration: { model: "selector" },
    sources: {},
    hashes: { selector: "s", skill: "h" },
  };
  const agent = {
    ...base,
    id: "b",
    sources: { perception: "model" },
    hashes: { ...base.hashes, perception: "m" },
  };
  const runs = ["9A.3", "9B.2", "9F.3"].map((lesson) => ({
    version: curriculumVersion,
    mode: "Comparison",
    status: "completed",
    trials: 40,
    difficulty: 4,
    agents: 1,
    threshold: 85,
    survival: 90,
    regression: 5,
    compositions: [base, agent],
    matchedSeeds: [lesson],
    results: [base, agent].map((c) => ({
      composition: c.id,
      lesson,
      trials: 40,
      passed: true,
      success: c === base ? 85 : 90,
      failures: { "3C.1": c === base ? 6 : 4 },
      survival: 100,
      meanMs: 400,
    })),
  })) as unknown as CurriculumRun[];
  assert.equal(gameplayReports(runs)[0].passed, true);
  assert.deepEqual(gameplayReports(runs)[0].rows[0].baselineFailures, {
    "3C.1": 6,
  });
  assert.deepEqual(gameplayReports(runs)[0].rows[0].candidateFailures, {
    "3C.1": 4,
  });
  assert.equal(gameplayReports(runs)[0].rows[0].baselineSuccess, 85);
  assert.equal(gameplayReports(runs)[0].rows[0].candidateSuccess, 90);
  assert.equal(gameplayReports(runs.slice(1))[0].passed, false);
  const dir = mkdtempSync(join(tmpdir(), "comparison-"));
  try {
    const id = randomUUID();
    const root = join(dir, "phase-one", "evaluations", id);
    mkdirSync(root, { recursive: true });
    const candidate = {
      id: "model",
      datasetId: "data",
      stage: "2d",
      validated: true,
      qualification: {
        passed: false,
        metrics: { gameplay_improvement: null as number | null },
      },
    };
    const data = { id: "data", counts: { test: { frames: 100 } } };
    const result = (status: string) => {
      writeFileSync(
        join(root, "report.json"),
        JSON.stringify({
          id,
          status,
          model: "model",
          reports: gameplayReports(runs),
        }),
      );
      const snapshot = evaluationResults(dir, [candidate, data]);
      const result = withGameplay([candidate, data], snapshot.gameplay)[0];
      assert.ok("qualification" in result);
      return result.qualification;
    };
    assert.equal(result("running")?.passed, false);
    assert.equal(result("completed")?.passed, true);
    assert.equal(result("completed")?.metrics.gameplay_improvement, 0.05);
    data.counts.test.frames = 99;
    assert.equal(result("completed")?.passed, false);
    data.counts.test.frames = 100;
    candidate.validated = false;
    assert.equal(result("completed")?.passed, false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  runs[1].results[1].survival = 95;
  assert.equal(gameplayReports(runs)[0].passed, false);
  agent.hashes.skill = "changed";
  assert.equal(gameplayReports(runs).length, 0);
});
