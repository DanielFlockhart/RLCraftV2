import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { Worker } from "node:worker_threads";
import {
  createSummary,
  addRow,
  finishSummary,
} from "../scripts/datasets/analyse.mjs";

const stack = (slot, count = 1, item = "minecraft:coal") => ({
  slot,
  count,
  item,
});
const example = (extra = {}) => ({
  schema_version: 3,
  objective: "milestone:iron",
  inventory: { size: 41, slots: [stack(0, 3), stack(9, 5)] },
  storage_inventories: [
    { id: "base", size: 27, accessible: true, slots: [stack(0, 7)] },
    {
      id: "remote",
      size: 27,
      accessible: false,
      slots: [stack(0, 11), stack(1, 2, "minecraft:iron_ingot")],
    },
  ],
  context: { health: 10, hunger: 20, portal_open: -1, nether_access: false },
  target: {
    goal: "SMELT_IRON",
    label_status: "actionable",
    valid_goals: { SMELT_IRON: true },
    probabilities: { SMELT_IRON: 1 },
  },
  diagnostics: {
    progression_stage: 3,
    inventory_profile: "iron",
    sampling_family: "realistic",
  },
  ...extra,
});
test("item presence counts examples, preserves quantities and separates inaccessible storage", () => {
  const summary = createSummary();
  addRow(summary, example(), 12);
  assert.deepEqual(summary.inventory.carried["minecraft:coal"], {
    rows: 1,
    stacks: 2,
    quantity: 8,
    first_index: 12,
    goals: { SMELT_IRON: 1 },
  });
  assert.equal(summary.inventory.known["minecraft:coal"].quantity, 18);
  assert.equal(summary.inventory.accessible["minecraft:coal"].quantity, 7);
  assert.equal(summary.inventory.accessible["minecraft:iron_ingot"], undefined);
  assert.equal(summary.rows_with_storage, 1);
  assert.equal(summary.rows_with_inaccessible_storage, 1);
  assert.equal(summary.occupancy[2], 1);
  assert.equal(summary.stored_occupancy[3], 1);
  assert.equal(summary.first_goals.SMELT_IRON, 12);
});
test("world moments distinguish unknown and missing from false, including legacy records", () => {
  const summary = createSummary();
  addRow(summary, example(), 0);
  addRow(
    summary,
    example({
      schema_version: 2,
      context: { health: 20, portal_open: 0, nether_access: true },
      storage_inventories: undefined,
    }),
    1,
  );
  finishSummary(summary);
  assert.equal(summary.context.health.mean, 15);
  assert.equal(summary.context.health.stddev, 5);
  assert.equal(summary.context.portal_open.unknown, 1);
  assert.equal(summary.context.portal_open.false, 1);
  assert.equal(summary.context.portal_open.mean, 0);
  assert.equal(summary.context.hunger.missing, 1);
  assert.equal(summary.context.nether_access.true, 1);
  assert.equal(summary.context.nether_access.false, 1);
  assert.equal(summary.storage_count[0], 1);
  assert.equal(summary.schemas[2], 1);
});
test("quality checks identify malformed rows, invalid slots and invalid teacher labels", () => {
  const summary = createSummary();
  addRow(summary, {}, 0);
  addRow(
    summary,
    example({
      inventory: {
        size: 41,
        slots: [stack(0), stack(0), stack(41), stack(2, -1)],
      },
      target: {
        goal: "SMELT_IRON",
        valid_goals: { SMELT_IRON: false },
        probabilities: { SMELT_IRON: 0.5 },
      },
    }),
    1,
  );
  assert.equal(summary.malformed, 1);
  assert.equal(summary.rows, 1);
  assert.equal(summary.invalid_stacks, 3);
  assert.equal(summary.invalid_labels, 1);
});
test("full streaming worker handles split hashes, empty splits, malformed JSON and API failure", async () => {
  const body = `${JSON.stringify(example())}\nnot-json\n${JSON.stringify(example({ context: {} }))}\n`;
  const server = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer fixture") {
      res.writeHead(401).end();
      return;
    }
    if (req.url.endsWith("train.jsonl")) res.end(body);
    else if (req.url.endsWith("test.jsonl")) res.end("");
    else res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const port = server.address().port;
  const run = (artifacts) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(
        new URL("../scripts/datasets/analyse.mjs", import.meta.url),
        {
          workerData: {
            origin: `http://127.0.0.1:${port}`,
            token: "fixture",
            job: { id: "fixture", artifacts },
            metadata: {
              split_sizes: { train: 3, test: 0 },
              split_hashes: {
                train: createHash("sha256").update(body).digest("hex"),
              },
            },
          },
        },
      );
      worker.on("message", (message) => {
        if (message.type === "complete" || message.type === "failed")
          resolve(message);
      });
      worker.on("error", reject);
    });
  try {
    const result = await run(["train.jsonl", "test.jsonl"]);
    assert.equal(result.type, "complete");
    const train = result.report.splits.train;
    assert.equal(train.hash_matches, true);
    assert.equal(train.lines, 3);
    assert.equal(train.rows, 2);
    assert.equal(train.malformed, 1);
    assert.equal(train.bytes, Buffer.byteLength(body));
    assert.equal(train.context.health.missing, 1);
    assert.equal(result.report.splits.test.rows, 0);
    assert.equal((await run(["validation.jsonl"])).type, "failed");
  } finally {
    await new Promise((done) => server.close(done));
  }
});
