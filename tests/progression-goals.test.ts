import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatasetManager } from "../apps/control/src/datasets.js";
import { GoalModelManager } from "../apps/control/src/goal-models.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const python =
  process.env.PYTHON_PATH ??
  (process.platform === "win32" ? "python" : "python3");
const available = spawnSync(python, ["-c", "import torch"]).status === 0;
async function finish(job: { status: string; error?: string }) {
  const deadline = Date.now() + 180000;
  while (job.status === "running" && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal(job.status, "completed", job.error);
}

test(
  "progression teacher behavior and deterministic coverage",
  { skip: !available },
  () => {
    const result = spawnSync(
      python,
      [join(root, "tests/progression_test.py")],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
  },
);

test(
  "full progression dataset trains, reloads and predicts with separate storage through control managers",
  { skip: !available },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "rlcraft-progression-"));
    const datasets = new DatasetManager(
      join(directory, "datasets"),
      root,
      python,
    );
    const models = new GoalModelManager(
      join(directory, "models"),
      root,
      python,
      datasets,
    );
    try {
      const dataset = datasets.start({
        generatorId: "progression",
        parameters: {
          trainSize: 3300,
          validationSize: 3300,
          testSize: 3300,
          oodSize: 3300,
        },
      });
      await finish(dataset);
      const preview = await datasets.examples(dataset.id, {
        split: "test",
        offset: 270,
        limit: 1,
      });
      assert.equal(preview.examples[0].data.schema_version, 3);
      assert.equal(preview.coverage?.covered_cases, 3397);
      const model = models.start({
        datasetId: dataset.id,
        parameters: { epochs: 1, threads: 1, width: 32, layers: 1 },
      });
      await finish(model);
      assert.equal(model.stageId, "phase1a");
      assert.equal(model.evaluation?.splits.test.rows, 3300);
      assert.equal(model.evaluation?.slot_order_invariant, true);
      const input = {
        objective: "table",
        inventory: { size: 41, selected_hotbar_slot: 0, slots: [] },
        storage_inventories: [
          {
            id: "chest",
            accessible: true,
            size: 27,
            slots: [{ slot: 8, item: "minecraft:crafting_table", count: 1 }],
          },
        ],
        context: {},
      };
      const prediction = await models.predict(model.id, { example: input });
      assert.equal(prediction.objective, "table");
      assert.equal(prediction.goal, "retrieve:crafting_table");
      assert.equal(prediction.status, "actionable");
      const withLeakedLabels = await models.predict(model.id, {
        example: {
          ...input,
          target: { goal: "COMPLETE", valid_goals: { COMPLETE: true } },
          diagnostics: { progression_stage: 74 },
        },
      });
      assert.deepEqual(
        withLeakedLabels.probabilities,
        prediction.probabilities,
      );
      input.storage_inventories[0].accessible = false;
      assert.equal(
        (await models.predict(model.id, { example: input })).status,
        "blocked",
      );
      await models.reload(model.id);
      const continued = models.start({
        datasetId: dataset.id,
        parentId: model.id,
        trainingMode: "continue",
        parameters: { epochs: 1 },
      });
      await finish(continued);
      assert.equal(continued.status, "completed");
    } finally {
      await models.close();
      await datasets.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
