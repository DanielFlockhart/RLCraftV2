import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  rm,
  mkdir,
  writeFile,
  readdir,
  readFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatasetManager } from "../apps/control/src/datasets.js";
import { GoalModelManager } from "../apps/control/src/goal-models.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const python =
  process.env.PYTHON_PATH ??
  (process.platform === "win32" ? "python" : "python3");
const available = spawnSync(python, ["-c", "import torch"]).status === 0;
test(
  "Phase 1E trains and reloads a separate four-head checkpoint",
  { skip: !available },
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "goal-branches-"));
    const datasetId = randomUUID(),
      source = join(directory, "datasets", datasetId),
      output = join(source, "output");
    await mkdir(source, { recursive: true });
    const generated = spawnSync(
      python,
      [
        join(root, "scripts/datasets/progression.py"),
        "--output-dir",
        output,
        "--train-size",
        "96",
        "--validation-size",
        "48",
        "--test-size",
        "48",
        "--ood-size",
        "48",
      ],
      { encoding: "utf8" },
    );
    assert.equal(generated.status, 0, generated.stderr);
    await writeFile(
      join(source, "job.json"),
      JSON.stringify({
        id: datasetId,
        generatorId: "progression",
        status: "completed",
        artifacts: await readdir(output),
      }),
    );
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
      const job = models.start({
        datasetId,
        parameters: {
          network: "multi",
          epochs: 1,
          batchSize: 32,
          width: 16,
          layers: 1,
          threads: 1,
        },
      });
      await finish(job);
      assert.equal(job.stageId, "phase1e");
      await models.reload(job.id);
      const result = await models.predict(job.id, {
        example: {
          objective: "wood",
          inventory: { size: 41, slots: [], selected_hotbar_slot: 0 },
          context: { exploration_allowed: true },
        },
      });
      assert.equal(result.goal, "EXPLORE");
      for (const metric of [result.feasibility, result.expected_progress])
        assert.ok(metric != null && metric >= 0 && metric <= 1);
      assert.equal(models.review(job.id).test.groups.all.rows, 48);

      // Simulate an interruption between the final epoch and publishing scores.
      const original = join(directory, "models", job.id);
      job.status = "failed";
      await writeFile(join(original, "job.json"), JSON.stringify(job));
      const resumed = models.rerun(job.id);
      await finish(resumed);
      const recovered = join(directory, "models", resumed.id, "output");
      const saved = JSON.parse(
        await readFile(join(recovered, "config.json"), "utf8"),
      );
      assert.equal(saved.evaluation_recovered_from, job.id);
      assert.deepEqual(resumed.metrics, job.metrics);
      assert.deepEqual(
        resumed.evaluation?.splits.test,
        job.evaluation?.splits.test,
      );
      for (const file of [
        "training-state.pt",
        "history.jsonl",
        "checkpoint.pt",
      ]) {
        assert.deepEqual(
          await readFile(join(recovered, file)),
          await readFile(join(original, "output", file)),
        );
      }
      const metaPath = join(original, "output", "dataset.json");
      const meta = JSON.parse(await readFile(metaPath, "utf8"));
      meta.split_hashes.train = "changed";
      await writeFile(metaPath, JSON.stringify(meta));
      const mismatch = models.rerun(job.id);
      await assert.rejects(
        finish(mismatch),
        /Evaluation recovery dataset changed/,
      );
      assert.equal(mismatch.status, "failed");
      assert.equal(mismatch.metrics.length, 0);
    } finally {
      await models.close();
      await datasets.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);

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
      assert.equal(model.parameters.balance, "on");
      assert.ok(model.evaluation?.splits.test.per_family?.realistic);
      const review = models.review(model.id);
      assert.equal(review.test.groups.all.rows, 3300);
      assert.ok(review.challenges.groups.all.rows > 0);
      assert.ok(models.review(model.id, 1).diagnostics.challenge);
      assert.throws(
        () =>
          models.start({
            datasetId: dataset.id,
            parentId: model.id,
            parameters: { network: "multi" },
          }),
        /architecture/,
      );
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
      const stalled = await models.predict(model.id, {
        example: {
          ...input,
          context: { exploration_allowed: true },
          outcomes: [{ goal: "retrieve:crafting_table", failures: 2 }],
        },
      });
      assert.equal(stalled.goal, "EXPLORE");
      assert.equal(stalled.recovery, true);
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
      assert.ok(
        continued.evaluation!.splits.validation.loss! <=
          continued.evaluation!.baseline_validation.loss!,
      );
    } finally {
      await models.close();
      await datasets.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
);
