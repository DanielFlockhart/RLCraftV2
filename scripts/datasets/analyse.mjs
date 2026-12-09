import { parentPort, workerData } from "node:worker_threads";
import { createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { createInterface } from "node:readline";

export const ANALYSIS_VERSION = 1;
export const SPLITS = ["train", "validation", "test", "ood_test"];
const increment = (map, key, amount = 1) => {
  map[key] = (map[key] ?? 0) + amount;
};
const moments = () => ({ count: 0, mean: 0, m2: 0, min: null, max: null });
function observe(stat, value) {
  stat.count++;
  const delta = value - stat.mean;
  stat.mean += delta / stat.count;
  stat.m2 += delta * (value - stat.mean);
  stat.min = stat.min === null ? value : Math.min(stat.min, value);
  stat.max = stat.max === null ? value : Math.max(stat.max, value);
}
export function createSummary() {
  return {
    rows: 0,
    malformed: 0,
    invalid_stacks: 0,
    invalid_labels: 0,
    goals: {},
    objectives: {},
    statuses: {},
    stages: {},
    profiles: {},
    families: {},
    scenarios: {},
    schemas: {},
    first_goals: {},
    inventory: { carried: {}, known: {}, accessible: {} },
    occupancy: {},
    stored_occupancy: {},
    storage_count: {},
    accessible_storage_count: {},
    rows_with_storage: 0,
    rows_with_inaccessible_storage: 0,
    catalog_rows: 0,
    confidence: {},
    valid_goal_count: {},
    context: {},
  };
}
export function addRow(summary, row, index) {
  if (
    !row ||
    !Array.isArray(row.inventory?.slots) ||
    !Number.isInteger(row.inventory.size) ||
    row.inventory.size <= 0 ||
    !row.target ||
    (typeof row.target.goal !== "string" && row.target.goal !== null) ||
    !row.target.valid_goals ||
    !row.target.probabilities ||
    !row.context ||
    !row.diagnostics ||
    (row.storage_inventories !== undefined &&
      (!Array.isArray(row.storage_inventories) ||
        row.storage_inventories.some(
          (store) =>
            !store ||
            !Array.isArray(store.slots) ||
            !Number.isInteger(store.size) ||
            store.size <= 0,
        )))
  ) {
    summary.malformed++;
    return;
  }
  summary.rows++;
  const target = row.target;
  const goal = target.goal ?? "(no goal)";
  increment(summary.goals, goal);
  summary.first_goals[goal] ??= index;
  increment(summary.objectives, row.objective ?? "(legacy / unspecified)");
  increment(
    summary.statuses,
    target.label_status ?? (target.goal === null ? "blocked" : "unspecified"),
  );
  increment(
    summary.stages,
    String(row.diagnostics.progression_stage ?? "unknown"),
  );
  increment(
    summary.profiles,
    row.diagnostics.inventory_profile ?? "(unspecified)",
  );
  increment(
    summary.families,
    row.diagnostics.sampling_family ?? "(unspecified)",
  );
  increment(
    summary.scenarios,
    row.diagnostics.world_scenario ?? "(unspecified)",
  );
  increment(summary.schemas, String(row.schema_version ?? "unknown"));
  if (row.diagnostics.catalog_coverage) summary.catalog_rows++;
  const stores = row.storage_inventories ?? [];
  increment(summary.occupancy, String(row.inventory.slots.length));
  increment(
    summary.stored_occupancy,
    String(stores.reduce((n, store) => n + store.slots.length, 0)),
  );
  increment(summary.storage_count, String(stores.length));
  increment(
    summary.accessible_storage_count,
    String(stores.filter((store) => store.accessible).length),
  );
  if (stores.length) summary.rows_with_storage++;
  if (stores.some((store) => !store.accessible))
    summary.rows_with_inaccessible_storage++;
  const checkSlots = (slots, size) => {
    const seen = new Set();
    for (const stack of slots) {
      if (
        !stack ||
        typeof stack.item !== "string" ||
        !Number.isInteger(stack.count) ||
        stack.count <= 0 ||
        !Number.isInteger(stack.slot) ||
        stack.slot < 0 ||
        stack.slot >= size ||
        seen.has(stack.slot)
      )
        summary.invalid_stacks++;
      if (stack) seen.add(stack.slot);
    }
  };
  checkSlots(row.inventory.slots, row.inventory.size);
  for (const store of stores) checkSlots(store.slots, store.size);
  const inventories = {
    carried: row.inventory.slots,
    known: stores.flatMap((store) => store.slots),
    accessible: stores
      .filter((store) => store.accessible)
      .flatMap((store) => store.slots),
  };
  for (const [location, slots] of Object.entries(inventories)) {
    const seen = new Set();
    for (const stack of slots) {
      if (
        !stack ||
        typeof stack.item !== "string" ||
        !Number.isFinite(stack.count) ||
        stack.count <= 0
      )
        continue;
      const item = (summary.inventory[location][stack.item] ??= {
        rows: 0,
        stacks: 0,
        quantity: 0,
        first_index: index,
        goals: {},
      });
      item.stacks++;
      item.quantity += stack.count;
      if (!seen.has(stack.item)) {
        item.rows++;
        increment(item.goals, goal);
        seen.add(stack.item);
      }
    }
  }
  increment(
    summary.valid_goal_count,
    String(Object.values(target.valid_goals ?? {}).filter(Boolean).length),
  );
  const probabilities = Object.values(target.probabilities ?? {});
  const maximum = Math.max(0, ...probabilities);
  increment(summary.confidence, String(Math.min(9, Math.floor(maximum * 10))));
  const sum = probabilities.reduce((n, p) => n + p, 0);
  if (
    (target.goal !== null && target.valid_goals?.[target.goal] === false) ||
    probabilities.some((p) => !Number.isFinite(p) || p < 0 || p > 1) ||
    (probabilities.length > 0 &&
      Math.abs(sum - (target.goal === null ? 0 : 1)) > 0.001)
  )
    summary.invalid_labels++;
  for (const [key, value] of Object.entries(row.context)) {
    const stat = (summary.context[key] ??= {
      ...moments(),
      true: 0,
      false: 0,
      unknown: 0,
      other: 0,
      histogram: {},
    });
    if (value === null || value === undefined || value === -1) {
      stat.unknown++;
      continue;
    }
    if (value === true || value === 1) stat.true++;
    else if (value === false || value === 0) stat.false++;
    else stat.other++;
    const number = typeof value === "boolean" ? Number(value) : value;
    if (typeof number === "number" && Number.isFinite(number)) {
      observe(stat, number);
      const bin = String(Math.floor(number));
      increment(
        stat.histogram,
        bin in stat.histogram || Object.keys(stat.histogram).length < 128
          ? bin
          : "(other values)",
      );
    }
  }
}
export function finishSummary(summary) {
  for (const stat of Object.values(summary.context)) {
    stat.missing = summary.rows - stat.count - stat.unknown;
    stat.stddev = stat.count ? Math.sqrt(stat.m2 / stat.count) : null;
    if (!stat.count) stat.mean = null;
    delete stat.m2;
  }
  return summary;
}

async function analyse({ origin, token, job, metadata }) {
  const request = async (file) => {
    const response = await fetch(
      `${origin}/datasets/${job.id}/artifacts/${file}`,
      {
        headers: { authorization: `Bearer ${token}` },
        redirect: "error",
        signal: AbortSignal.timeout(3600000),
      },
    );
    if (!response.ok || !response.body)
      throw new Error(`Cannot read ${file} (${response.status})`);
    return response;
  };
  const report = {
    version: ANALYSIS_VERSION,
    dataset_id: job.id,
    generator: job.generatorId,
    generator_version: job.generatorVersion,
    source_hash: job.sourceHash,
    created_at: new Date().toISOString(),
    mode: "full",
    metadata,
    splits: {},
  };
  let scanned = 0;
  for (const split of SPLITS) {
    if (!job.artifacts.includes(`${split}.jsonl`)) continue;
    const summary = createSummary();
    const hash = createHash("sha256");
    let bytes = 0;
    const response = await request(`${split}.jsonl`);
    const stream = Readable.fromWeb(response.body).pipe(
      new Transform({
        transform(chunk, encoding, callback) {
          bytes += chunk.length;
          hash.update(chunk);
          callback(null, chunk);
        },
      }),
    );
    const lines = createInterface({ input: stream, crlfDelay: Infinity });
    let index = 0;
    let lastUpdate = Date.now();
    try {
      for await (const line of lines) {
        if (!line.trim()) continue;
        try {
          addRow(summary, JSON.parse(line), index);
        } catch {
          summary.malformed++;
        }
        index++;
        scanned++;
        if (Date.now() - lastUpdate >= 1000) {
          parentPort.postMessage({
            type: "progress",
            scanned,
            split,
            split_rows: index,
          });
          lastUpdate = Date.now();
        }
      }
    } finally {
      lines.close();
      stream.destroy();
    }
    summary.lines = index;
    summary.bytes = bytes;
    summary.sha256 = hash.digest("hex");
    const expectedHash = metadata.split_hashes?.[split];
    summary.hash_matches =
      typeof expectedHash === "string" ? summary.sha256 === expectedHash : null;
    summary.expected_rows = metadata.split_sizes?.[split] ?? null;
    report.splits[split] = finishSummary(summary);
    parentPort.postMessage({
      type: "progress",
      scanned,
      split,
      split_rows: index,
    });
  }
  parentPort.postMessage({ type: "complete", report });
}
if (workerData && parentPort) {
  analyse(workerData).catch((error) =>
    parentPort.postMessage({ type: "failed", error: error.message }),
  );
}
