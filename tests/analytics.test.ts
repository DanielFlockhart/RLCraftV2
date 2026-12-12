import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  appendFileSync,
  rmSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { analyse, describe } from "../apps/control/src/analytics-query.js";
import { indexHistory } from "../apps/control/src/analytics-index.js";
import { registerAnalytics } from "../apps/control/src/analytics.js";
import type { Analysis, IndexStatus } from "../packages/core/src/analytics.js";

const q: Analysis = {
  source: "runs",
  x: "seed",
  y: "meanReward",
  chart: "line",
  aggregate: "mean",
  group: "stage",
  filters: {},
};
test("distributions, ties, missing data and constant measurements", () => {
  assert.equal(describe([]), null);
  assert.equal(describe([1, 2, 3])!.sd, 1);
  assert.equal(describe([1, 2, 3, 4])!.median, 2.5);
  assert.equal(describe([1, 2, 3, 4, 100])!.outliers, 1);
  const rows = [3, 2, 2, 1].map((v, i) => ({
    seed: i,
    meanReward: v,
    stage: "test",
  }));
  const report = analyse([...rows, { seed: 4 }], q, {}, {});
  assert.equal(report.total, 5);
  assert.equal(report.stats!.n, 4);
  assert.ok(Math.abs(report.correlation.spearman! + 0.948683) < 0.00001);
  assert.equal(
    analyse(
      rows.map((r) => ({ ...r, seed: 1 })),
      q,
      {},
      {},
    ).correlation.pearson,
    null,
  );
  for (const chart of ["box", "bar", "histogram", "line", "scatter"] as const) {
    const result = analyse(rows, { ...q, chart }, {}, {});
    assert.equal(
      result.points.reduce((n, p) => n + p.n, 0),
      4,
    );
    const p = result.points[0];
    assert.equal(
      analyse(
        rows,
        { ...q, chart, bucket: String(p.x), series: p.series },
        {},
        {},
      ).matched,
      p.n,
    );
  }
});
test("compares independent runs and excludes repeated seeds from significance testing", () => {
  const rows = Array.from({ length: 12 }, (_, seed) => ({
    seed,
    stage: "movement",
    mode: "simulator",
    backend: seed < 6 ? "a" : "b",
    meanReward: seed,
  }));
  const options = { ...q, group: "backend", baseline: "a", candidate: "b" };
  const comparison = analyse(rows, options, {}, {}).comparisons!;
  assert.equal(comparison.delta, 6);
  assert.ok(comparison.p !== null && comparison.p < 0.05);
  rows[0].seed = 1;
  assert.equal(analyse(rows, options, {}, {}).comparisons!.p, null);
});
test("refresh replaces changed run data, ignores partial writes and filters deleted jobs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mlcraft-analysis-"));
  const id = randomUUID(),
    run = join(dir, id);
  mkdirSync(run);
  for (let i = 0; i < 101; i++) mkdirSync(join(dir, randomUUID()));
  const job = randomUUID(),
    path = join(dir, "datasets", job);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "job.json"), JSON.stringify({ id: job }));
  writeFileSync(
    join(dir, "deleted-datasets.json"),
    JSON.stringify({ ids: [job] }),
  );
  const file = join(run, "metrics.jsonl");
  writeFileSync(file, '{"at":1,"reward":2}\n{"at":2');
  let status: IndexStatus | undefined;
  const index = indexHistory(dir, dir, (s) => (status = s));
  t.after(() => {
    index.close();
    rmSync(dir, { recursive: true, force: true });
  });
  index.refresh();
  assert.equal(status?.skipped, 1);
  assert.equal(index.counts.runs, 102);
  assert.equal(index.counts.datasets, 0);
  assert.equal(index.load("telemetry").length, 1);
  appendFileSync(file, ',"reward":4}\n');
  index.refresh();
  index.refresh();
  assert.equal(index.load("telemetry").length, 2);
  assert.equal(index.load("runs").find((r) => r.run === id)?.meanReward, 3);
});
test("worker exposes paginated results and rejects invalid queries", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mlcraft-analysis-"));
  const app = Fastify();
  registerAnalytics(app, { dataDir: dir, artifactDir: dir });
  t.after(async () => {
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  });
  mkdirSync(join(dir, randomUUID()));
  const status = async () =>
    (await app.inject({ url: "/analytics/status" })).json();
  for (let i = 0; i < 100 && !(await status()).at; i++)
    await new Promise((r) => setTimeout(r, 50));
  assert.ok((await status()).at);
  const send = (route: string, payload: object) =>
    app.inject({ method: "POST", url: "/analytics/" + route, payload });
  assert.equal((await send("query", q)).json().total, 1);
  assert.equal((await send("export", q)).json().rows.length, 1);
  assert.ok(
    (await send("query", { ...q, source: "unknown" })).statusCode >= 400,
  );
});
