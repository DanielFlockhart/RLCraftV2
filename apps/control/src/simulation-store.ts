import type { DatabaseSync } from "node:sqlite";
import type {
  Simulation,
  SimulationDetails,
  SimulationTrial,
} from "../../../packages/core/src/simulation.js";

export class SimulationStore {
  constructor(private db: DatabaseSync) {
    db.exec(`
    CREATE TABLE IF NOT EXISTS simulations(id TEXT PRIMARY KEY, created INTEGER, body TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS simulation_status ON simulations(json_extract(body,'$.status'));
    CREATE TABLE IF NOT EXISTS simulation_trials(
      batch TEXT NOT NULL, agent TEXT NOT NULL, trial INTEGER NOT NULL, body TEXT NOT NULL,
      PRIMARY KEY(batch,agent,trial)
    );
    CREATE INDEX IF NOT EXISTS simulation_page ON simulation_trials(batch,trial,agent);
  `);
  }
  active(): Simulation | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM simulations WHERE json_extract(body,'$.status') IN ('running','paused','pausing','queued') LIMIT 1",
      )
      .get();
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  list(): Simulation[] {
    return this.db
      .prepare("SELECT body FROM simulations ORDER BY created DESC,rowid DESC")
      .all()
      .map((r) => JSON.parse(String(r.body)));
  }
  get(id: string): Simulation {
    const row = this.db
      .prepare("SELECT body FROM simulations WHERE id=?")
      .get(id);
    if (!row) throw Error("Unknown simulation");
    return JSON.parse(String(row.body));
  }
  save(b: Simulation) {
    b.updated = Date.now();
    this.db
      .prepare(
        "INSERT INTO simulations VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(b.id, b.created, JSON.stringify(b));
  }
  // Advance the cursor in the same transaction as its evidence. A retry can
  // never count the same agent and repetition twice.
  commit(b: Simulation, rows: SimulationTrial[]) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insert = this.db.prepare(
        "INSERT INTO simulation_trials VALUES(?,?,?,?)",
      );
      for (const r of rows)
        insert.run(b.id, r.agent, r.trial, JSON.stringify(r));
      this.save(b);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  private latest?: SimulationDetails;
  details(id: string): SimulationDetails {
    const batch = this.get(id);
    // While an attempt is in progress only the worker or batch status changes.
    if (
      this.latest?.batch.id === id &&
      this.latest.batch.cursor === batch.cursor
    )
      return { ...this.latest, batch };
    const summary = this.db
      .prepare(
        `SELECT agent,COUNT(*) count,
   SUM(json_extract(body,'$.success')) wins,COUNT(json_extract(body,'$.netherMs')) nether,
   COUNT(json_extract(body,'$.endMs')) "end",
   COUNT(json_extract(body,'$.dragonMs')) dragons,
   AVG(json_extract(body,'$.ms')) meanMs,
   MIN(CASE WHEN json_extract(body,'$.success') THEN json_extract(body,'$.ms') END) bestMs,
   SUM(json_extract(body,'$.deaths')) deaths
   FROM simulation_trials WHERE batch=? GROUP BY agent`,
      )
      .all(id) as SimulationDetails["summary"];
    const failures = this.db
      .prepare(
        `SELECT agent,coalesce(json_extract(body,'$.failure'),'Unverified') failure,count(*) count
    FROM simulation_trials WHERE batch=? AND NOT json_extract(body,'$.success')
    GROUP BY agent,failure ORDER BY count DESC`,
      )
      .all(id) as SimulationDetails["failures"];
    this.latest = { batch, summary, failures };
    return this.latest;
  }
  page(
    id: string,
    offset: number,
    limit: number,
    agent?: string,
    failed = false,
  ) {
    const query =
      "SELECT body FROM simulation_trials WHERE batch=?" +
      (agent ? " AND agent=?" : "") +
      (failed ? " AND NOT json_extract(body,'$.success')" : "") +
      " ORDER BY trial DESC,agent LIMIT ? OFFSET ?";
    return this.db
      .prepare(query)
      .all(id, ...(agent ? [agent] : []), limit, offset)
      .map((r) => JSON.parse(String(r.body)) as SimulationTrial);
  }
  async *csv(id: string) {
    const b = this.get(id);
    const names = new Map(b.agents.map((a) => [a.id, a.name]));
    const field = (v: unknown) => {
      const str = String(v ?? "");
      const safe =
        typeof v === "string" && /^\s*[=+@-]/.test(str) ? "'" + str : str;
      return '"' + safe.replaceAll('"', '""') + '"';
    };
    const columns: (keyof SimulationTrial)[] = [
      "trial",
      "agent",
      "seed",
      "success",
      "generation",
      "deaths",
      "netherMs",
      "endMs",
      "dragonMs",
      "milestones",
      "ms",
      "steps",
      "failure",
      "child",
    ];
    yield ["simulation", "name", ...columns].join(",") + "\r\n";
    // Snapshot the high-water mark so a running batch can keep writing.
    const max = this.db
      .prepare("SELECT max(rowid) n FROM simulation_trials WHERE batch=?")
      .get(id)!.n;
    if (!max) return;
    let cursor = 0;
    const stmt = this.db.prepare(
      "SELECT rowid,body FROM simulation_trials WHERE batch=? AND rowid>? AND rowid<=? ORDER BY rowid LIMIT 500",
    );
    while (cursor < Number(max)) {
      const rows = stmt.all(id, cursor, max);
      if (!rows.length) return;
      yield rows
        .map((row) => {
          const r = JSON.parse(String(row.body)) as SimulationTrial;
          return (
            [
              b.id,
              names.get(r.agent),
              ...columns.map((k) =>
                k === "milestones" ? JSON.stringify(r.milestones ?? {}) : r[k],
              ),
            ]
              .map(field)
              .join(",") + "\r\n"
          );
        })
        .join("");
      cursor = Number(rows.at(-1)!.rowid);
    }
  }
}
