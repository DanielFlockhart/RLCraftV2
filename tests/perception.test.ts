import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { SegmentationManager } from "../apps/control/src/segmentation.js";

import {
  isTrainer,
  isGoal,
  isPerception,
} from "../apps/dashboard/lib/training-progress.js";

test("all thirteen goal and perception stages have distinct training routes", () => {
  const stages = [1, 2].flatMap((phase) =>
    Array.from(phase === 1 ? "abcdef" : "abcdefg", (letter) => ({
      phase,
      id: "phase" + phase + letter,
    })),
  );
  assert.equal(stages.length, 13);
  for (const stage of stages) {
    assert.ok(isTrainer(stage.id));
    assert.equal(isGoal(stage.id), stage.phase === 1);
    assert.equal(isPerception(stage.id), stage.phase === 2);
  }
  assert.equal(isGoal("phase10"), false);
});

test("perception jobs enforce recorded sources and independent worlds", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mlcraft-frames-"));
  try {
    const manager = new SegmentationManager(
      join(dir, "perception"),
      process.cwd(),
      "python",
    );
    const runs = [randomUUID(), randomUUID(), randomUUID()];
    const options = { runs, profile: "structured", limit: 3 };
    assert.throws(
      () => manager.startPerception("dataset", options, () => undefined),
      /unavailable/,
    );
    for (const id of runs) {
      const folder = join(dir, id === runs[0] ? "observations" : "", id);
      mkdirSync(folder, { recursive: true });
      const row = {
        username: "test",
        episode: 1,
        phase: "before",
        frame: {
          at: 100,
          tick: 1,
          channels: {
            "self.inventory": {
              status: "ready",
              data: {
                slots: [{ slot: 36, item: { name: "stone", count: 1+runs.indexOf(id) } }],
              },
            },
          },
        },
      };
      writeFileSync(join(folder, "inputs.jsonl"), JSON.stringify(row) + "\n");
    }
    assert.throws(
      () =>
        manager.startPerception("dataset", options, (id) =>
          id === runs[0] ? { world: "same", capture: true } : "same",
        ),
      /different world/,
    );
    assert.throws(
      () =>
        manager.startPerception(
          "model",
          { datasetId: runs[0], stage: "2a" },
          () => undefined,
        ),
      /completed/,
    );
    assert.throws(() =>
      manager.startPerception(
        "dataset",
        { ...options, profile: "unknown" },
        (id) => id,
      ),
    );
    assert.equal(manager.snapshot().jobs.length, 0);
    if (
      spawnSync("python", [
        "-c",
        "import importlib.util; assert importlib.util.find_spec('torch')",
      ]).status === 0
    ) {
      const finish = async (job: { status: string; logs: string[] }) => {
        const deadline = Date.now() + 60000;
        while (job.status === "running" && Date.now() < deadline)
          await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(job.status, "completed", job.logs.join("\n"));
      };
      try {
        const dataset = manager.startPerception("dataset", options, (id) =>
          id === runs[0] ? { world: id, capture: true } : id,
        );
        await finish(dataset);
        assert.ok(dataset.counts?.train.inventory);
        assert.throws(
          () =>
            manager.startPerception(
              "model",
              { stage: "2a", datasetId: dataset.id },
              () => undefined,
            ),
          /Missing rgb/,
        );
        const model = manager.startPerception(
          "model",
          { stage: "2f", datasetId: dataset.id, epochs: 1 },
          (id) => id,
        );
        await finish(model);
        assert.equal(typeof model.validated, "boolean");
        const response = (await manager.predict(model.id, [
          {
            at: 200,
            tick: 2,
            channels: {
              "self.inventory": { status: "ready", data: { slots: [] } },
            },
          },
        ])) as { features: number[] };
        assert.equal(response.features.length, 32);
      } finally {
        await manager.close();
      }
    }
    await manager.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
