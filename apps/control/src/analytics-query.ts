import {
  dimensions,
  type Analysis,
  type Row,
  type Report,
  type Stats,
  type Point,
} from "../../../packages/core/src/analytics.ts";

const numeric = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function percentile(sorted: number[], p: number) {
  const i = (sorted.length - 1) * p,
    k = Math.floor(i);
  return sorted[k] + (sorted[Math.ceil(i)] - sorted[k]) * (i - k);
}
export function describe(xs: number[]): Stats | null {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b),
    n = s.length,
    avg = mean(s);
  const sd =
    n > 1
      ? Math.sqrt(s.reduce((a, b) => a + (b - avg) ** 2, 0) / (n - 1))
      : null;
  const q1 = percentile(s, 0.25),
    q3 = percentile(s, 0.75),
    fence = 1.5 * (q3 - q1);
  return {
    n,
    mean: avg,
    median: percentile(s, 0.5),
    min: s[0],
    max: s[n - 1],
    p05: percentile(s, 0.05),
    p95: percentile(s, 0.95),
    q1,
    q3,
    sd,
    ci: n >= 30 && sd !== null ? (1.96 * sd) / Math.sqrt(n) : null,
    outliers: s.filter((x) => x < q1 - fence || x > q3 + fence).length,
  };
}
function ranks(xs: number[]) {
  const order = xs.map((_, i) => i).sort((a, b) => xs[a] - xs[b]),
    out: number[] = [];
  for (let i = 0; i < xs.length;) {
    let j = i + 1;
    while (j < xs.length && xs[order[i]] === xs[order[j]]) j++;
    for (let k = i; k < j; k++) out[order[k]] = (i + j - 1) / 2;
    i = j;
  }
  return out;
}
function pearson(x: number[], y: number[]) {
  if (x.length < 2) return null;
  const a = mean(x),
    b = mean(y);
  let xx = 0,
    yy = 0,
    xy = 0;
  for (let i = 0; i < x.length; i++) {
    xx += (x[i] - a) ** 2;
    yy += (y[i] - b) ** 2;
    xy += (x[i] - a) * (y[i] - b);
  }
  return xx && yy ? Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy))) : null;
}
function correlate(rows: Row[], a: string, b: string, rank = false) {
  const x: number[] = [],
    y: number[] = [];
  for (const row of rows) {
    const u = row[a],
      v = row[b];
    if (numeric(u) && numeric(v)) {
      x.push(u);
      y.push(v);
    }
  }
  return {
    n: x.length,
    pearson: pearson(x, y),
    spearman: rank ? pearson(ranks(x), ranks(y)) : null,
  };
}
// Reproducible two-sided randomisation test on independent run means.
function permutation(a: number[], b: number[], delta: number) {
  const pool = [...a, ...b];
  let hits = 1,
    seed = 42;
  for (let k = 0; k < 1999; k++) {
    for (let i = pool.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = Math.floor((seed / 4294967296) * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    if (
      Math.abs(mean(pool.slice(0, a.length)) - mean(pool.slice(a.length))) >=
      Math.abs(delta) - 1e-12
    )
      hits++;
  }
  return hits / 2000;
}
function compare(rows: Row[], q: Analysis) {
  if (!q.baseline || !q.candidate || q.baseline === q.candidate) return;
  const values = (name: string) =>
    rows
      .filter((r) => String(r[q.group]) === name)
      .map((r) => r[q.y])
      .filter(numeric);
  const x = values(q.baseline),
    y = values(q.candidate),
    a = describe(x),
    b = describe(y);
  if (!a || !b) return;
  const delta = b.mean - a.mean;
  const pool =
    a.sd !== null && b.sd !== null
      ? Math.sqrt(
          ((a.n - 1) * a.sd ** 2 + (b.n - 1) * b.sd ** 2) / (a.n + b.n - 2),
        )
      : 0;
  const selected = rows.filter(
    (r) =>
      [q.baseline, q.candidate].includes(String(r[q.group])) && numeric(r[q.y]),
  );
  const independent =
    q.source === "runs" &&
    a.n >= 5 &&
    b.n >= 5 &&
    selected.every((r) => !r.plan && !r.resume && r.seed !== undefined) &&
    ["seed", "stage", "mode", "session"].every(
      (k) =>
        new Set(selected.map((r) => r[k])).size ===
        (k === "seed" ? selected.length : 1),
    );
  return {
    a,
    b,
    delta,
    percent: a.mean ? (100 * delta) / Math.abs(a.mean) : null,
    effect: pool ? delta / pool : null,
    p: independent ? permutation(x, y, delta) : null,
  };
}
export function analyse(
  all: Row[],
  q: Analysis,
  counts: Record<string, number>,
  overview: Record<string, number>,
  pageSize = 25,
): Report {
  const fields = new Set<string>(),
    facets = new Map<string, Set<string>>();
  const dims = new Set<string>(dimensions);
  const tests = Object.entries(q.filters);
  const rows = all.filter((r) => {
    for (const [k, v] of Object.entries(r)) {
      if (numeric(v)) fields.add(k);
      if (dims.has(k)) {
        if (!facets.has(k)) facets.set(k, new Set());
        facets.get(k)!.add(String(v));
      }
    }
    return (
      (!q.from || Number(r.at) >= q.from) &&
      (!q.to || Number(r.at) < q.to) &&
      tests.every(([k, v]) => String(r[k]) === v)
    );
  });
  const options = Object.fromEntries(
    [...facets].map(([k, set]) => [k, [...set].sort()]),
  );
  const groups = options[q.group] ?? [];
  const xs = rows.map((r) => r[q.y]).filter(numeric);
  const stats = describe(xs),
    points: Point[] = [],
    matrix: Report["matrix"] = [],
    insights: string[] = [];
  const correlation = correlate(rows, q.x, q.y, true);
  const histogram = q.chart === "histogram",
    box = q.chart === "box",
    scatter = q.chart === "scatter";
  const step = stats ? (stats.max - stats.min) / 20 || 1 : 1;
  const bucket = (r: Row) => {
    if (histogram && stats)
      return (
        stats.min +
        Math.min(19, Math.floor((Number(r[q.y]) - stats.min) / step)) * step
      );

    if (q.x === "day")
      return numeric(r.at)
        ? new Date(r.at).toISOString().slice(0, 10)
        : undefined;
    return r[q.x];
  };
  const series = (r: Row) =>
    q.group ? String(r[q.group] ?? "Unknown") : "All";
  const matching =
    q.bucket !== undefined
      ? rows.filter(
          (r) =>
            numeric(r[q.y]) &&
            String(bucket(r)) === q.bucket &&
            series(r) === q.series,
        )
      : rows;
  const start = q.offset ?? 0;
  const base = {
    total: rows.length,
    matched: matching.length,
    rows: matching.slice(start, start + pageSize),
    fields: [...fields].sort(),
    options,
    stats,
    points,
    groups,
    matrix,
    correlation,
    comparisons: compare(rows, q),
    insights,
    counts,
    overview,
    truncated: false,
  };
  if (!stats) return base;
  if (q.chart === "heatmap") {
    const keys = [...new Set([q.y, q.x, ...fields])]
      .filter((k) => fields.has(k) && k !== "at")
      .slice(0, 9);

    for (const [i, a] of keys.entries())
      for (const b of keys.slice(i)) {
        const r = correlate(rows, a, b).pearson;
        matrix.push({ a, b, r });
        if (a !== b) matrix.push({ a: b, b: a, r });
      }
  } else {
    const bins = new Map<string, Map<string | number, number[]>>();
    for (const r of rows) {
      const v = r[q.y],
        x = bucket(r),
        name = series(r);
      if (!numeric(v) || x === undefined) continue;
      if (scatter) {
        if (numeric(x)) points.push({ x, series: name, n: 1, value: v });
        continue;
      }
      if (!bins.has(name)) bins.set(name, new Map());
      const map = bins.get(name)!;
      if (!map.has(x)) map.set(x, []);
      map.get(x)!.push(v);
    }
    for (const [name, map] of bins)
      for (const [x, values] of map) {
        const s = box ? describe(values)! : undefined;
        const agg = histogram ? "count" : q.aggregate;
        const value = s
          ? s.median
          : agg === "count"
            ? values.length
            : agg === "mean"
              ? mean(values)
              : agg === "sum"
                ? values.reduce((a, b) => a + b, 0)
                : agg === "median"
                  ? percentile(
                      values.sort((a, b) => a - b),
                      0.5,
                    )
                  : values.reduce((a, b) =>
                      agg === "min" ? Math.min(a, b) : Math.max(a, b),
                    );
        points.push({
          x,
          series: name,
          n: values.length,
          value,
          ...(s ? { box: s } : {}),
        });
      }
    points.sort((a, b) =>
      typeof a.x === "number" && typeof b.x === "number"
        ? a.x - b.x
        : String(a.x).localeCompare(String(b.x)),
    );
    const limit = box ? 24 : scatter ? 1000 : q.chart === "bar" ? 60 : 360;
    if (points.length > limit) {
      base.truncated = true;
      if (q.chart === "bar" || box)
        points.sort((a, b) => b.value - a.value).splice(limit);
      else {
        const sample = Array.from(
          { length: limit },
          (_, i) => points[Math.round((i * (points.length - 1)) / (limit - 1))],
        );
        points.splice(0, points.length, ...sample);
      }
    }
  }
  if (stats.outliers)
    insights.push(
      stats.outliers +
        " values fall outside the 1.5 × IQR fences (" +
        stats.n +
        " observations).",
    );
  if (
    correlation.pearson !== null &&
    correlation.n >= 10 &&
    Math.abs(correlation.pearson) > 0.65 &&
    q.x !== q.y
  )
    insights.push(
      "Strong linear association with " +
        q.x +
        " (r = " +
        correlation.pearson.toFixed(2) +
        ", n = " +
        correlation.n +
        ").",
    );
  if (
    q.filters.run &&
    xs.length >= 20 &&
    ["telemetry", "evolution", "trials"].includes(q.source) &&
    new Set(rows.map((r) => r.split)).size === 1
  ) {
    const old = mean(xs.slice(-20, -10)),
      latest = mean(xs.slice(-10)),
      delta = latest - old;
    insights.push(
      (Math.abs(delta) <= Math.abs(old) * 0.01
        ? "Possible plateau"
        : delta < 0
          ? "Decrease"
          : "Increase") +
        " across the last two windows of 10 observations (" +
        old.toFixed(3) +
        " → " +
        latest.toFixed(3) +
        ").",
    );
  }
  if (
    q.source === "epochs" &&
    rows.some((r) => Number(r.validation_loss) > Number(r.train_loss) * 1.2)
  )
    insights.push(
      "Validation loss exceeds training loss by over 20% in at least one epoch. Check for overfitting.",
    );
  if (q.source === "runs" && rows.some((r) => r.status === "failed"))
    insights.push(
      rows.filter((r) => r.status === "failed").length +
        " failed runs. Filter by status to investigate.",
    );

  if (q.source === "runs") {
    const gaps = rows.filter((row) => Number(row.gap) > 0.1);
    if (gaps.length)
      insights.push(
        (gaps.length === 1 ? "1 run" : gaps.length + " runs") +
          " scored over 10 percentage points lower on evaluation trials than training trials.",
      );
    const recent = rows
      .filter(
        (row) => numeric(row.heldOutSuccess) && row.status === "completed",
      )
      .sort((a, b) => Number(b.at) - Number(a.at));
    const last = recent[0];
    const prior =
      last &&
      recent
        .slice(1)
        .find((row) =>
          ["stage", "session", "mode", "backend", "difficulty"].every(
            (k) => row[k] === last[k],
          ),
        );
    if (prior) {
      const change =
        100 * (Number(last.heldOutSuccess) - Number(prior.heldOutSuccess));
      insights.push(
        "Latest " +
          (last.session ?? last.stage) +
          " evaluation vs previous matching session (" +
          String(last.run).slice(0, 8) +
          " vs " +
          String(prior.run).slice(0, 8) +
          ") · " +
          (change > 0 ? "+" : "") +
          change.toFixed(2) +
          " percentage points.",
      );
    }
  }
  if (
    q.source === "progress" &&
    q.y === "minutes" &&
    q.x === "milestone" &&
    q.aggregate === "median" &&
    !q.group &&
    q.chart === "bar"
  ) {
    const slowest = points
      .filter((p) => p.n >= 5)
      .sort((a, b) => b.value - a.value)[0];
    if (slowest)
      insights.push(
        "Longest median wait among milestones with at least five observations · " +
          slowest.x +
          " (" +
          slowest.value.toFixed(1) +
          " min, n = " +
          slowest.n +
          ").",
      );
  }
  if (
    q.source === "models" &&
    ["top1", "foreground_mean_iou", "mean_iou"].includes(q.y)
  ) {
    const best = rows
      .filter((row) => row.split === "test" && numeric(row[q.y]))
      .sort((a, b) => Number(b[q.y]) - Number(a[q.y]))[0];
    if (best)
      insights.push(
        "Highest test " +
          q.y +
          " · " +
          String(best.model).slice(0, 8) +
          " (" +
          Number(best[q.y]).toFixed(4) +
          ").",
      );
  }
  return base;
}
