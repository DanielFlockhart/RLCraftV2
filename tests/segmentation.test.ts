import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SegmentationManager } from "../apps/control/src/segmentation.js";

test("segmentation jobs reject invalid requests and persist worker failures", async () => {
  const directory = await mkdtemp(join(tmpdir(), "segmentation-test-"));
  try {
    const manager = new SegmentationManager(directory, process.cwd(), join(directory, "missing-python"));
    assert.throws(() => manager.start("dataset", { train: 0 }));
    assert.throws(() => manager.start("model", { datasetId: "00000000-0000-4000-8000-000000000000" }));
    const job = manager.start("dataset", { train: 1, validation: 1, test: 1 });
    assert.throws(() => manager.start("dataset", {}));
    for (let i = 0; i < 100 && manager.snapshot().jobs[0].status === "running"; i++)
      await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal(manager.snapshot().jobs[0].status, "failed");
    assert.equal(new SegmentationManager(directory, process.cwd(), "python").snapshot().jobs[0].id, job.id);
    assert.throws(() => manager.artifact(job.id, "../job.json"));
    await manager.close();
  } finally { await rm(directory, { recursive: true, force: true }); }
});
