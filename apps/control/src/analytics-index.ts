import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  sources,
  type Row,
  type Source,
  type IndexStatus,
} from "../../../packages/core/src/analytics.ts";

// Legacy artefacts have several schemas. Only project known fields and finite scalar measurements.
type RecordData = Record<string, any>;
function clean(data: RecordData): Row {
  return Object.fromEntries(
    Object.entries(data).filter(
      ([, v]) => typeof v === "string" || Number.isFinite(v),
    ),
  );
}
function measures(data: RecordData = {}): Row {
  return Object.fromEntries(
    Object.entries(data).filter(([, v]) => Number.isFinite(v)),
  );
}
const average = (xs: number[]) =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined;
const splitOf = (v: RecordData) =>
  v.heldOut ? "held-out" : v.evaluation ? "evaluation" : "train";
const files = [
  "config.json",
  "metrics.jsonl",
  "episodes.jsonl",
  "survival.json",
  "evolution.jsonl",
  "motor-trials.jsonl",
  "combat-trials.jsonl",
  "interaction-trials.jsonl",
  "locomotion-trials.jsonl",
  "skill-results.jsonl",
];
const uuid = /^[a-f0-9-]{36}$/i;
export function indexHistory(
  data: string,
  root: string,
  progress: (s: IndexStatus) => void,
) {
  const db = new DatabaseSync(join(data, "analytics-v1.sqlite"));
  const status: IndexStatus = {
    done: 0,
    total: 0,
    at: 0,
    skipped: 0,
    missing: 0,
  };
  const counts: Record<string, number> = {},
    overview: Record<string, number> = {};
  const metadata = new Map<string, Row>();
  const extras = new Map<Source, Row[]>();
  function add(s: Source, r: RecordData) {
    if (!extras.has(s)) extras.set(s, []);
    extras.get(s)!.push(clean(r));
  }
  function read(path: string): RecordData {
    if (!existsSync(path)) return {};
    try {
      return JSON.parse(readFileSync(path, "utf8")) ?? {};
    } catch {
      status.skipped++;
      return {};
    }
  }
  function lines(path: string, visit: (v: RecordData) => void) {
    if (!existsSync(path)) return;
    try {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          const item = JSON.parse(line);
          if (!item || typeof item !== "object" || Array.isArray(item))
            throw Error();
          visit(item);
        } catch {
          status.skipped++;
        }
      }
    } catch {
      status.skipped++;
    }
  }
  function importRun(dir: string, run: RecordData) {
    const s = run.spec ?? {},
      at = Date.parse(run.createdAt);
    const common = clean({
      run: run.id,
      model: s.simulation?.source,
      stage: s.simulation
        ? "simulation"
        : (s.skill?.network ?? (s.locomotion ? "locomotion" : s.stage)),
      session:
        (s.simulation ? "Survival" : s.curriculum?.lesson) ??
        s.combat ??
        s.interaction ??
        s.motor ??
        s.locomotion ??
        s.skill?.session,
      mode: s.mode,
      backend: s.backend,
      world: run.world?.levelName,
      difficulty: run.world?.settings?.difficulty,
      seed: s.seed,
      plan:
        s.simulation?.batch ??
        s.combatFullRunId ??
        s.motorFullRunId ??
        s.interactionFullRunId ??
        s.locomotionFullRunId,
    });
    const samples: Row[] = [],
      trials: Row[] = [],
      evolution: Row[] = [],
      episodes: Row[] = [],
      skills: Row[] = [];
    const agents = new Map<string, Row>();
    const byEpisode = new Map<number, Row>();
    for (const name of files.filter((n) => n.endsWith("-trials.jsonl")))
      lines(join(dir, name), (v) => {
        const trial = clean({
          ...measures(v),
          scenario: v.scenario,
          objective: v.objective,
          difficulty: v.difficulty,
          split: splitOf(v),
          successRate: v.winRate ?? v.successRate,
        });
        trials.push(trial);
        byEpisode.set(v.episode, trial);
      });
    function generation(v: RecordData) {
      evolution.push(
        clean({
          ...measures(v),
          stagnant: v.speciesDetails?.filter((x: RecordData) => x.stagnant)
            .length,
        }),
      );
    }
    lines(join(dir, "evolution.jsonl"), generation);
    const fallback: Row[] = [],
      neat: RecordData[] = [];
    lines(join(dir, "metrics.jsonl"), (m) => {
      if (m.kind === "evolution" && m.neat)
        neat.push({ ...m.neat, episode: m.episode, at: m.at });
      const t = m.motor ?? m.combat ?? m.interaction;
      if (t)
        fallback.push(
          clean({
            ...measures(t),
            successRate: t.winRate ?? t.successRate,
            at: m.at,
            episode: m.episode,
            split: splitOf(t),
          }),
        );
      if (!m.kind && !t && Number.isFinite(m.at))
        samples.push(
          clean({ ...measures(m), split: byEpisode.get(m.episode)?.split }),
        );
    });
    if (!evolution.length) neat.forEach(generation);
    if (!trials.length) trials.push(...fallback);
    if (s.simulation && s.stage === "survival") {
      const v = read(join(dir, "survival.json"));
      if (v.child === run.id) {
        const result = clean({
          ...measures(v),
          at,
          split: "evaluation",
          durationMs: v.ms,
          successRate: Number(v.success),
          milestones: Object.keys(v.milestones ?? {}).length,
          reason: v.failure ?? "Credits",
          episode: v.trial,
          trials: 1,
          wins: Number(v.success),
        });
        trials.push(result);
        byEpisode.set(1, result);
      }
    }
    lines(join(dir, "episodes.jsonl"), (v) => {
      const split = byEpisode.get(v.episode)?.split;
      episodes.push(
        clean({
          ...measures(v),
          reason: v.endedBy,
          split,
          ...(s.simulation
            ? {
                episode: v.episode + s.simulation.offset,
                seed: s.seed,
              }
            : {}),
        }),
      );
      for (const a of v.agents ?? []) {
        if (!a.username) continue;
        const key = a.username + "|" + split;
        const agent =
          agents.get(key) ??
          clean({ agent: a.username, split, observations: 0 });
        agent.at = v.at;
        agent.observations = Number(agent.observations) + 1;
        for (const k of [
          "reward",
          "health",
          "food",
          "ticks",
          "combatKills",
          "survived",
          "targetReached",
        ]) {
          const value =
            k === "survived" && Number.isFinite(a.health)
              ? Number(a.health > 0)
              : k === "targetReached" && typeof a[k] === "boolean"
                ? Number(a[k])
                : a[k];
          if (!Number.isFinite(value)) continue;
          const n = Number(agent[k + "N"] ?? 0) + 1;
          agent[k + "N"] = n;
          agent[k] =
            Number(agent[k] ?? 0) + (value - Number(agent[k] ?? 0)) / n;
        }
        agents.set(key, agent);
      }
    });
    lines(join(dir, "skill-results.jsonl"), (v) =>
      skills.push(
        clean({
          episode: v.episode,
          at: byEpisode.get(v.episode)?.at ?? at,
          agent: v.username,
          kind: v.request?.skill,
          reason: v.result?.reason,
          status: v.result?.status,
          split: splitOf(v),
          durationMs: v.result?.duration_ms,
          ...measures(v.result?.metrics),
        }),
      ),
    );
    const values = (rows: Row[], key: string) =>
      rows.map((r) => r[key]).filter((x): x is number => typeof x === "number");
    const rates = (test: boolean) => {
      const selected = trials.filter(
        (r) =>
          (r.split !== "train") === test &&
          typeof r.trials === "number" &&
          typeof (r.wins ?? r.successes) === "number",
      );
      const n = selected.reduce((n, r) => n + Number(r.trials), 0);
      return n
        ? selected.reduce((n, r) => n + Number(r.wins ?? r.successes), 0) / n
        : undefined;
    };
    const train = rates(false),
      held = rates(true);
    const rewards = values(samples, "reward");
    const summary = clean({
      at,
      status: run.status,
      agents: s.agents,
      ticksPerEpisode: s.ticksPerEpisode,
      targetEpisodes: s.episodes,
      episodes: episodes.length,
      samples: samples.length,
      population:
        s.combatPopulation ?? s.motorPopulation ?? s.interactionPopulation,
      resume: s.combatResume ?? s.motorResume ?? s.interactionResume,
      elapsedMinutes: (Date.parse(run.updatedAt) - at) / 60000,
      meanReward: average(rewards),
      rewardChange:
        rewards.length > 1 ? rewards.at(-1)! - rewards[0] : undefined,
      stepsPerSecond: average(values(samples, "stepsPerSecond")),
      trainSuccess: train,
      heldOutSuccess: held,
      gap: train !== undefined && held !== undefined ? train - held : undefined,
      bestFitness: evolution.at(-1)?.bestFitness,
      generations: evolution.length,
    });
    return {
      common,
      records: {
        runs: [summary],
        telemetry: samples,
        trials,
        evolution,
        episodes,
        skills,
        agents: [...agents.values()].map((a) =>
          Object.fromEntries(
            Object.entries(a).filter(([k]) => !k.endsWith("N")),
          ),
        ),
      },
    };
  }
  function jobs() {
    const deleted = new Set<string>([
      ...(read(join(data, "deleted-datasets.json")).ids ?? []),
      ...(read(join(data, "deleted-goal-models.json")).ids ?? []),
    ]);
    const audits = new Map<string, RecordData>();
    const audit = join(data, "dataset-analytics");
    if (existsSync(audit))
      for (const file of readdirSync(audit).filter((n) =>
        n.endsWith(".json"),
      )) {
        const v = read(join(audit, file));
        if (v.dataset_id) audits.set(v.dataset_id, v);
      }
    for (const kind of [
      "datasets",
      "goal-models",
      "segmentation",
      "perception",
    ]) {
      const base = join(root, kind);
      if (!existsSync(base)) continue;
      for (const id of readdirSync(base).filter(
        (n) => uuid.test(n) && !deleted.has(n),
      )) {
        const job = read(join(base, id, "job.json")),
          dir = join(base, id, "output");
        if (!job.id) continue;
        const common = {
          at: job.createdAt,
          status: job.status,
          stage: job.stageId ?? job.stage ?? job.generatorId ?? kind,
          kind,
        };
        if (job.kind === "dataset" || kind === "datasets") {
          const meta = read(
            join(dir, kind === "datasets" ? "metadata.json" : "dataset.json"),
          );
          const sizes = meta.split_sizes ?? meta.splits ?? { unknown: null };
          for (const [split, rows] of Object.entries(sizes)) {
            const coverage = meta.coverage?.[split],
              report = audits.get(id)?.splits?.[split];
            const key = { ...common, dataset: id, split };
            add("datasets", {
              ...key,
              rows,
              malformed: report?.malformed,
              invalidLabels: report?.invalid_labels,
              blocked: coverage?.blocked_rows,
              missingCases: coverage?.missing_cases?.length,
              covered: coverage?.covered_cases,
              required: coverage?.required_cases,
            });
            for (const [category, dist] of [
              ["goal", report?.goals],
              ["family", coverage?.families ?? report?.families],
            ] as const)
              for (const [family, count] of Object.entries(dist ?? {}))
                add("families", {
                  ...key,
                  kind: category,
                  family,
                  rows: count,
                });
          }
        } else {
          const key = {
            ...common,
            model: id,
            dataset: deleted.has(job.datasetId) ? undefined : job.datasetId,
          };
          const ev = job.evaluation ?? read(join(dir, "evaluation.json"));
          const splits = ev.splits ?? ev;
          let seen = false;
          for (const split of ["train", "validation", "test", "ood_test"])
            if (splits[split]) {
              seen = true;
              add("models", {
                ...key,
                split,
                ...measures(ev),
                ...measures(splits[split]),
              });
            }
          if (!seen) add("models", { ...key, ...measures(ev) });
          const epoch = (m: RecordData) =>
            add("epochs", {
              ...key,
              ...measures(m),
              gap: Number(m.validation_loss) - Number(m.train_loss),
            });
          if (job.metrics?.length) job.metrics.forEach(epoch);
          else lines(join(dir, "history.jsonl"), epoch);
        }
      }
    }
  }
  function refresh() {
    Object.assign(status, { done: 0, total: 0, at: 0, skipped: 0, missing: 0 });
    extras.clear();
    metadata.clear();
    const runs = new Map<string, RecordData>();
    const live = join(data, "control.sqlite");
    const storage = existsSync(live)
      ? new DatabaseSync(live, { readOnly: true })
      : null;
    try {
      const table = (name: string) =>
        storage
          ?.prepare(
            "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
          )
          .get(name);
      if (table("runs"))
        for (const row of storage!.prepare("SELECT body FROM runs").iterate()) {
          const r = JSON.parse(String(row.body));
          if (uuid.test(r.id)) runs.set(r.id, r);
        }
      if (existsSync(root))
        for (const id of readdirSync(root).filter((n) => uuid.test(n)))
          if (!runs.has(id)) {
            const config = read(join(root, id, "config.json"));
            runs.set(id, {
              ...config,
              id,
              status: "archive",
            });
          }
      // A failed or cancelled attempt can leave partial telemetry behind.
      // Only index the worker whose result was committed for this attempt.
      if (table("simulation_trials")) {
        const accepted = storage!.prepare(
          "SELECT json_extract(body,'$.child') child FROM simulation_trials WHERE batch=? AND agent=? AND trial=?",
        );
        for (const [id, run] of runs) {
          const tag = run.spec?.simulation;
          if (
            tag &&
            accepted.get(tag.batch, tag.source, tag.offset + 1)?.child !== id
          )
            runs.delete(id);
        }
      }
      status.total = runs.size;
      progress(status);
      db.exec(
        "CREATE TABLE IF NOT EXISTS cache(id TEXT PRIMARY KEY, stamp TEXT, meta TEXT, skipped INTEGER); CREATE TABLE IF NOT EXISTS records(source TEXT,id TEXT,body TEXT,n INTEGER,PRIMARY KEY(source,id)); BEGIN IMMEDIATE",
      );
      const cached = db.prepare(
        "SELECT meta,skipped FROM cache WHERE id=? AND stamp=?",
      );
      const save = db.prepare("INSERT OR REPLACE INTO cache VALUES(?,?,?,?)");
      const put = db.prepare("INSERT OR REPLACE INTO records VALUES(?,?,?,?)");
      const remove = db.prepare("DELETE FROM records WHERE id=?");
      try {
        for (const { id } of db.prepare("SELECT id FROM cache").all())
          if (!runs.has(String(id))) {
            remove.run(id);
            db.prepare("DELETE FROM cache WHERE id=?").run(id);
          }
        for (const [id, run] of runs) {
          const dir = join(root, id);
          const stamp = JSON.stringify([
            run.status,
            run.updatedAt,
            ...files.map((f) => {
              const st = statSync(join(dir, f), { throwIfNoEntry: false });
              return st ? [st.size, st.mtimeMs] : null;
            }),
          ]);
          const hit = cached.get(id, stamp);
          if (hit) {
            metadata.set(id, JSON.parse(String(hit.meta)));
            status.skipped += Number(hit.skipped);
          } else {
            const before = status.skipped;
            const { common, records } = importRun(dir, run);
            metadata.set(id, common);
            remove.run(id);
            for (const [source, rows] of Object.entries(records))
              if (rows.length)
                put.run(source, id, JSON.stringify(rows), rows.length);
            save.run(
              id,
              stamp,
              JSON.stringify(common),
              status.skipped - before,
            );
          }
          if (++status.done % 20 === 0) progress(status);
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      if (table("host_metrics"))
        for (const row of storage!
          .prepare("SELECT body FROM host_metrics ORDER BY id")
          .iterate())
          add("host", measures(JSON.parse(String(row.body))));

      const previous = new Map<string, { at: number; milestone: string }>();
      if (table("progress_evidence"))
        for (const row of storage!
          .prepare("SELECT body,eligible FROM progress_evidence ORDER BY at")
          .iterate()) {
          const p = JSON.parse(String(row.body)),
            created = Date.parse(runs.get(p.runId)?.createdAt);

          if (row.eligible) {
            const key = p.runId + "/" + p.agentId;
            const last = previous.get(key);
            if (last && p.at > last.at) {
              add("transitions", {
                ...metadata.get(p.runId),
                at: p.at,
                agent: p.username,
                previous: last.milestone,
                milestone: p.milestoneId,
                transition: last.milestone + " → " + p.milestoneId,
                minutes: (p.at - last.at) / 60000,
              });
            }
            previous.set(key, { at: p.at, milestone: p.milestoneId });
          }
          add("progress", {
            ...metadata.get(p.runId),
            at: p.at,
            agent: p.username,
            milestone: p.milestoneId,
            episode: p.episode,
            kind: p.source,
            status: row.eligible ? "eligible" : "ineligible",
            minutes: (p.at - created) / 60000,
          });
        }
      jobs();
      for (const source of sources)
        counts[source] =
          extras.get(source)?.length ??
          Number(
            db
              .prepare("SELECT sum(n) n FROM records WHERE source=?")
              .get(source)?.n ?? 0,
          );
      const summaries = load("runs");
      status.missing = summaries.filter(
        (r) =>
          !r.samples &&
          !r.episodes &&
          !r.generations &&
          r.trainSuccess === undefined,
      ).length;
      overview.completed = summaries.filter(
        (r) => r.status === "completed",
      ).length;
      overview.failed = summaries.filter((r) => r.status === "failed").length;
      overview.stages = new Set(summaries.map((r) => r.stage)).size;
      status.at = Date.now();
      progress(status);
    } finally {
      storage?.close();
    }
  }
  function load(source: Source): Row[] {
    if (extras.has(source)) return extras.get(source)!;
    const out: Row[] = [];
    for (const r of db
      .prepare("SELECT id,body FROM records WHERE source=?")
      .iterate(source)) {
      const common = metadata.get(String(r.id));
      for (const row of JSON.parse(String(r.body)))
        out.push({ ...common, ...row });
    }
    return out;
  }
  return { refresh, load, counts, overview, close: () => db.close() };
}
