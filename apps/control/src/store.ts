import {retiredStage,retiredMessage} from "./retired-training.js";
import { speedrunReport, type TimedAttempt } from "../../../packages/core/src/speedrun.js";
import { SimulationStore } from "./simulation-store.js";
import { DatabaseSync } from "node:sqlite";
import { motorTrialPlan } from "../../../packages/core/src/motor.js";
import { ArchiveQueue } from "./archive-queue.js";
import { progressRecordSchema, progressAgentSchema } from "./progress.js";
import type {
  ProgressRecord,
  ProgressAgent,
  ProgressSummary,
} from "@mlcraft/core";
import type {
  AgentState,
  HostMetric,
  LogEntry,
  Metric,
  Run,
  MotorFullRun,
  MotorTerrainRun,
  CombatFullRun,
  InteractionFullRun,
  AgentPreset,
  ArenaPreset,
} from "@mlcraft/core";
export class Store {
  private db: DatabaseSync;
  readonly archive: ArchiveQueue;
  readonly simulations: SimulationStore;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS curricula(id TEXT PRIMARY KEY, kind TEXT, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS runs_by_status ON runs(status);
      CREATE INDEX IF NOT EXISTS timed_attempts ON runs(id) WHERE json_extract(body,'$.timing.speedrun') IS NOT NULL;
      CREATE TABLE IF NOT EXISTS skill_plans(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS training_rotation(name TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS motor_full_runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS motor_terrain_runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS combat_full_runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS locomotion_full_runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS interaction_full_runs(id TEXT PRIMARY KEY, status TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, run_id TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS metrics(id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS metrics_run_at ON metrics(run_id,at);
      CREATE TABLE IF NOT EXISTS logs(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, run_id TEXT, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS logs_run ON logs(run_id,id);
      CREATE TABLE IF NOT EXISTS host_metrics(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_presets(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS arena_presets(id TEXT PRIMARY KEY, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS progress_evidence(run_id TEXT NOT NULL, agent_id TEXT NOT NULL, milestone_id TEXT NOT NULL, eligible INTEGER NOT NULL, at INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(run_id,agent_id,milestone_id,eligible));
      CREATE INDEX IF NOT EXISTS progress_milestone_at ON progress_evidence(milestone_id,at);
      CREATE TABLE IF NOT EXISTS progress_agents(run_id TEXT NOT NULL, agent_id TEXT NOT NULL, supported INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(run_id,agent_id));
      CREATE TABLE IF NOT EXISTS goal_live_evidence(run_id TEXT, agent_id TEXT, milestone_id TEXT, episode INTEGER, body TEXT NOT NULL, PRIMARY KEY(run_id,agent_id,milestone_id));
      CREATE TABLE IF NOT EXISTS agent_memories(id TEXT PRIMARY KEY, updated INTEGER, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS memories_experiences(id TEXT PRIMARY KEY, memory TEXT, at INTEGER, episode INTEGER, importance INTEGER, body TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS memory_recent ON memories_experiences(memory,episode,at DESC);
      CREATE TABLE IF NOT EXISTS memories_summary(memory TEXT, episode INTEGER, item TEXT, skill TEXT, status TEXT, count INTEGER, duration INTEGER, PRIMARY KEY(memory,episode,item,skill,status));
      CREATE TABLE IF NOT EXISTS goal_memory(run_id TEXT, agent_id TEXT, body TEXT NOT NULL, PRIMARY KEY(run_id,agent_id));
      CREATE TABLE IF NOT EXISTS goal_validation(model_id TEXT, run_id TEXT, agent_id TEXT, objective TEXT, updated INTEGER, body TEXT NOT NULL, PRIMARY KEY(model_id,run_id,agent_id,objective));
      PRAGMA user_version=1;`);
    this.simulations = new SimulationStore(this.db);
    this.archive = new ArchiveQueue(this.db);
    this.archive.configure();
  }
  rotation<T>(name: "slot" | "schedule"): T | undefined {
    const row = this.db.prepare("SELECT body FROM training_rotation WHERE name=?").get(name);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  saveRotation(name: "slot" | "schedule", state: unknown) {
    this.db.prepare("INSERT OR REPLACE INTO training_rotation VALUES(?,?)").run(name, JSON.stringify(state));
  }
  saveSkillPlan(
    plan: import("../../../packages/core/src/skill-plan.js").SkillPlan,
  ) {
    this.db
      .prepare(
        "INSERT INTO skill_plans(id,status,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status, body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  skillPlans(): import("../../../packages/core/src/skill-plan.js").SkillPlan[] {
    return this.db
      .prepare("SELECT body FROM skill_plans WHERE json_extract(body,'$.settings.generalist') = 1 ORDER BY rowid DESC LIMIT 100")
      .all()
      .map((row) => JSON.parse(String(row.body)));
  }
  // A generation spans several batches and can cross a worker handoff.
  // Only compare complete held-out populations on the same lesson.
  heldOutGain(id: string, step: number, combat: boolean, agents: number, population: number) {
    const path = combat ? "$.combat" : "$.interaction";
    const { batches, episodesPerEvolution } = motorTrialPlan(1, agents, population);
    const results = this.db.prepare(`
      WITH recent AS (
        SELECT id FROM runs WHERE json_extract(body,'$.spec.component')='pipeline'
        AND json_extract(body,'$.spec.agents')=?
        AND json_extract(body,'${combat ? "$.spec.combatFullRunId" : "$.spec.skill.planId"}')=?
        AND json_extract(body,'${combat ? "$.spec.combatFullRunStage" : "$.spec.skill.step"}')=?
        ORDER BY rowid DESC LIMIT 12
      ), batches AS (
        SELECT json_extract(body,'$.episode') AS episode,
          json_extract(body,'${path}.trials') AS trials,
          json_extract(body,'${path}.${combat ? "wins" : "successes"}') AS wins,
          MAX(id) AS latest FROM metrics WHERE run_id IN (SELECT id FROM recent)
          AND json_extract(body,'${path}.heldOut')=1
          AND json_extract(body,'$.kind')='${combat ? 'combat-trial' : 'interaction-trial'}'
        GROUP BY json_extract(body,'$.episode')
      )
      SELECT SUM(wins)*1.0/SUM(trials) AS rate FROM batches
      GROUP BY CAST((episode-1)/? AS INTEGER)
      HAVING COUNT(*)=? AND SUM(trials)=? AND COUNT(wins)=?
      ORDER BY MAX(latest) DESC LIMIT 6
    `).all(agents, id, step, episodesPerEvolution, batches, population, batches);
    if (results.length < 6) return;
    const rates = results.map(r => Number(r.rate));
    return (rates[0] + rates[1] + rates[2] - rates[3] - rates[4] - rates[5]) / 3;
  }
  skillSegment(id: string, segment: number): Run | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM runs WHERE json_extract(body,'$.spec.skill.planId')=? AND json_extract(body,'$.spec.skill.segment')=? ORDER BY rowid DESC LIMIT 1",
      )
      .get(id, segment);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  saveLocomotionFullRun(
    plan: import("../../../packages/core/src/locomotion.js").LocomotionFullRun,
  ) {
    this.db
      .prepare(
        "INSERT INTO locomotion_full_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  locomotionFullRuns(
    limit = 1000,
  ): import("../../../packages/core/src/locomotion.js").LocomotionFullRun[] {
    return this.db
      .prepare(
        "SELECT body FROM locomotion_full_runs ORDER BY rowid DESC LIMIT ?",
      )
      .all(limit)
      .map((row) => JSON.parse(String(row.body)));
  }
  locomotionFullRun(id: string) {
    return this.locomotionFullRuns().find((plan) => plan.id === id);
  }
  saveCurriculum(kind: string, data: { id: string }) {
    this.db
      .prepare("INSERT OR REPLACE INTO curricula VALUES(?,?,?)")
      .run(data.id, kind, JSON.stringify(data));
  }
  curriculumRecords<T>(kind: string): T[] {
    return this.db
      .prepare("SELECT body FROM curricula WHERE kind=? ORDER BY rowid DESC")
      .all(kind)
      .map((r) => JSON.parse(String(r.body)));
  }
  saveRun(run: Run) {
    this.db
      .prepare(
        "INSERT INTO runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(run.id, run.status, JSON.stringify(run));
  }
  saveMotorFullRun(plan: MotorFullRun) {
    this.db
      .prepare(
        "INSERT INTO motor_full_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  motorFullRun(id: string): MotorFullRun | undefined {
    const row = this.db
      .prepare("SELECT body FROM motor_full_runs WHERE id=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  motorFullRuns(limit = 20): MotorFullRun[] {
    return this.db
      .prepare("SELECT body FROM motor_full_runs ORDER BY rowid DESC LIMIT ?")
      .all(limit)
      .map((row) => JSON.parse(String(row.body)));
  }
  saveMotorTerrainRun(plan: MotorTerrainRun) {
    this.db
      .prepare(
        "INSERT INTO motor_terrain_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  motorTerrainRun(id: string): MotorTerrainRun | undefined {
    const row = this.db
      .prepare("SELECT body FROM motor_terrain_runs WHERE id=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  motorTerrainRuns(limit = 20): MotorTerrainRun[] {
    return this.db
      .prepare(
        "SELECT body FROM motor_terrain_runs ORDER BY rowid DESC LIMIT ?",
      )
      .all(limit)
      .map((row) => JSON.parse(String(row.body)));
  }
  saveCombatFullRun(plan: CombatFullRun) {
    this.db
      .prepare(
        "INSERT INTO combat_full_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  combatFullRun(id: string): CombatFullRun | undefined {
    const row = this.db
      .prepare("SELECT body FROM combat_full_runs WHERE id=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  combatFullRuns(limit = 20): CombatFullRun[] {
    return this.db
      .prepare("SELECT body FROM combat_full_runs ORDER BY rowid DESC LIMIT ?")
      .all(limit)
      .map((row) => JSON.parse(String(row.body)));
  }
  saveInteractionFullRun(plan: InteractionFullRun) {
    this.db
      .prepare(
        "INSERT INTO interaction_full_runs VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,body=excluded.body",
      )
      .run(plan.id, plan.status, JSON.stringify(plan));
  }
  interactionFullRun(id: string): InteractionFullRun | undefined {
    const row = this.db
      .prepare("SELECT body FROM interaction_full_runs WHERE id=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  interactionFullRuns(limit = 20): InteractionFullRun[] {
    return this.db
      .prepare(
        "SELECT body FROM interaction_full_runs ORDER BY rowid DESC LIMIT ?",
      )
      .all(limit)
      .map((row) => JSON.parse(String(row.body)));
  }
  goalEvidence(agent: AgentState): ProgressRecord[] {
    // Historical firsts can be setup evidence. Prefer fresh live records in reset arenas.
    const records = new Map<string, ProgressRecord>();
    for (const row of this.db
      .prepare(
        "SELECT body FROM progress_evidence WHERE run_id=? AND agent_id=? AND eligible=1 UNION ALL SELECT body FROM goal_live_evidence WHERE run_id=? AND agent_id=?",
      )
      .all(agent.runId, agent.id, agent.runId, agent.id)) {
      const record: ProgressRecord = JSON.parse(String(row.body));
      if (record.origin === "live") records.set(record.milestoneId, record);
    }
    return [...records.values()];
  }
  memorySessions() {
    return this.db
      .prepare(
        `SELECT id, body ->> '$.username' AS username, body ->> '$.world' AS world,
        body ->> '$.runId' AS runId, body ->> '$.objective' AS objective, body ->> '$.at' AS at
        FROM agent_memories ORDER BY updated DESC LIMIT 100`,
      )
      .all();
  }
  memory(
    id: string,
  ): import("../../../packages/core/src/planning.js").AgentMemory | undefined {
    const row = this.db
      .prepare("SELECT body FROM agent_memories WHERE id=?")
      .get(id);
    return row ? JSON.parse(String(row.body)) : undefined;
  }
  saveMemory(m: import("../../../packages/core/src/planning.js").AgentMemory) {
    this.db
      .prepare("INSERT OR REPLACE INTO agent_memories VALUES(?,?,?)")
      .run(m.id, Date.now(), JSON.stringify(m));
  }
  experience(
    m: string,
    e: import("../../../packages/core/src/planning.js").Experience,
  ) {
    const summary = this.db
      .prepare(
        "SELECT count FROM memories_summary WHERE memory=? AND episode=? AND item=? AND skill=? AND status=?",
      )
      .get(m, e.episode, e.item, e.skill, e.result.status);
    const importance =
      Number(!summary) * 10 +
      Number(e.result.reason === "AGENT_DIED") * 5 +
      Number(e.verified) * 2 +
      Math.round(e.progress * 3);
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const added = this.db
        .prepare(
          "INSERT OR IGNORE INTO memories_experiences VALUES(?,?,?,?,?,?)",
        )
        .run(e.id, m, e.at, e.episode, importance, JSON.stringify(e));
      if (added.changes) {
        this.db
          .prepare(
            "INSERT INTO memories_summary VALUES(?,?,?,?,?,1,?) ON CONFLICT(memory,episode,item,skill,status) DO UPDATE SET count=count+1,duration=duration+excluded.duration",
          )
          .run(
            m,
            e.episode,
            e.item,
            e.skill,
            e.result.status,
            e.result.duration_ms,
          );
        this.db
          .prepare(
            "DELETE FROM memories_experiences WHERE id IN (SELECT id FROM memories_experiences WHERE memory=? ORDER BY importance DESC,at DESC LIMIT -1 OFFSET 10000)",
          )
          .run(m);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
  experiences(
    id: string,
    episode: number,
    limit = 10000,
  ): import("../../../packages/core/src/planning.js").Experience[] {
    return this.db
      .prepare(
        "SELECT body FROM memories_experiences WHERE memory=? AND episode=? ORDER BY at DESC LIMIT ?",
      )
      .all(id, episode, limit)
      .map((r) => JSON.parse(String(r.body)));
  }
  memorySummary(id: string, episode: number) {
    return this.db
      .prepare(
        "SELECT item,skill,status,count,duration FROM memories_summary WHERE memory=? AND episode=? ORDER BY count DESC LIMIT 256",
      )
      .all(id, episode);
  }
  goalMemory(
    agent: AgentState,
  ): import("@mlcraft/core").GoalMemory | undefined {
    const row = this.db
      .prepare("SELECT body FROM goal_memory WHERE run_id=? AND agent_id=?")
      .get(agent.runId, agent.id);
    return row && JSON.parse(String(row.body));
  }
  saveGoalMemory(
    agent: AgentState,
    memory: import("@mlcraft/core").GoalMemory,
  ) {
    this.db
      .prepare("INSERT OR REPLACE INTO goal_memory VALUES(?,?,?)")
      .run(agent.runId, agent.id, JSON.stringify(memory));
  }
  goalValidation(
    model: string,
    agent: AgentState,
    objective: string,
  ): import("@mlcraft/core").GoalValidation | undefined {
    const row = this.db
      .prepare(
        "SELECT body FROM goal_validation WHERE model_id=? AND run_id=? AND agent_id=? AND objective=?",
      )
      .get(model, agent.runId, agent.id, objective);
    return row && JSON.parse(String(row.body));
  }
  goalValidations(model: string): import("@mlcraft/core").GoalValidation[] {
    return this.db
      .prepare(
        "SELECT body FROM goal_validation WHERE model_id=? ORDER BY updated DESC LIMIT 20",
      )
      .all(model)
      .map((r) => JSON.parse(String(r.body)));
  }
  saveGoalValidation(
    agent: AgentState,
    v: import("@mlcraft/core").GoalValidation,
  ) {
    this.db
      .prepare("INSERT OR REPLACE INTO goal_validation VALUES(?,?,?,?,?,?)")
      .run(v.modelId, v.runId, agent.id, v.objective, v.at, JSON.stringify(v));
  }
  speedrunHistory() {
    const rows = this.db
      .prepare(
        `SELECT id, status, json_extract(body,'$.world.generationId') generation,
              json_extract(body,'$.spec.speedrun') speedrun, json_extract(body,'$.timing.speedrun') clock
       FROM runs WHERE json_extract(body,'$.timing.speedrun') IS NOT NULL`,
      )
      .all();
    return speedrunReport(
      rows.map((row): TimedAttempt => ({
        ...JSON.parse(String(row.clock)),
        id: String(row.id),
        status: row.status as Run["status"],
        speedrun: !!row.speedrun,
        generation: String(row.generation),
      })),
    );
  }
  generationUsed(id: string) {
    return !!this.db
      .prepare(
        "SELECT 1 FROM runs WHERE json_extract(body,'$.world.generationId') = ? LIMIT 1",
      )
      .get(id);
  }
  saveProgress(record: ProgressRecord) {
    const valid = progressRecordSchema.safeParse(record);
    if (!valid.success || record.minecraftVersion !== "1.18.1") return false;
    const eligible = ["survival", "adventure"].includes(record.gameMode)
      ? 1
      : 0;
    if (eligible && record.origin === "live") {
      this.db
        .prepare(
          "INSERT INTO goal_live_evidence VALUES(?,?,?,?,?) ON CONFLICT(run_id,agent_id,milestone_id) DO UPDATE SET episode=excluded.episode,body=excluded.body WHERE excluded.episode > goal_live_evidence.episode",
        )
        .run(
          record.runId,
          record.agentId,
          record.milestoneId,
          record.episode,
          JSON.stringify(valid.data),
        );
    }
    const result = this.db
      .prepare(
        "INSERT INTO progress_evidence VALUES(?,?,?,?,?,?) ON CONFLICT DO NOTHING",
      )
      .run(
        record.runId,
        record.agentId,
        record.milestoneId,
        eligible,
        record.at,
        JSON.stringify(valid.data),
      );
    return result.changes > 0;
  }
  saveProgressAgent(agent: ProgressAgent) {
    const valid = progressAgentSchema.safeParse(agent);
    if (!valid.success) return false;
    this.db
      .prepare(
        "INSERT INTO progress_agents VALUES(?,?,?,?) ON CONFLICT(run_id,agent_id) DO UPDATE SET supported=excluded.supported,body=excluded.body",
      )
      .run(
        agent.runId,
        agent.agentId,
        agent.supported ? 1 : 0,
        JSON.stringify(valid.data),
      );
    return true;
  }
  // Keep raw component evidence for diagnostics and goal validation. Only
  // unrestricted survival training contributes to the public checklist.
  trainingProgress(runId?: string) {
    const scope = `SELECT id FROM runs WHERE json_extract(body,'$.spec.stage')='survival'
      AND json_extract(body,'$.spec.mode')='minecraft'
      AND json_extract(body,'$.spec.component')='pipeline'
      AND COALESCE(json_extract(body,'$.spec.preview'),0)=0
      AND json_extract(body,'$.spec.arena') IS NULL ${runId ? "AND id=?" : ""}`;
    const params = runId ? [runId] : [];
    const tracking = this.db
      .prepare(
        `SELECT COUNT(*) agents, COALESCE(SUM(supported),0) supported
      FROM progress_agents WHERE run_id IN (${scope})`,
      )
      .get(...params)!;
    // A later inventory sample can repeat a starting kit as "live".
    // Keep the first attributed observation per agent and milestone.
    const rows = this.db
      .prepare(
        `WITH eligible_runs AS (${scope}),
      evidence AS (
        SELECT run_id,agent_id,milestone_id,at,body FROM progress_evidence
          WHERE run_id IN eligible_runs AND eligible=1 AND json_extract(body,'$.origin')='live'
      ), ranked AS (
        SELECT *, ROW_NUMBER() OVER (PARTITION BY milestone_id ORDER BY at,run_id,agent_id) AS seq FROM evidence
      )
      SELECT milestone_id, COUNT(DISTINCT agent_id) agents, MAX(CASE WHEN seq=1 THEN body END) first
        FROM ranked GROUP BY milestone_id`,
      )
      .all(...params);
    return {
      trainingOnly: true,
      tracking: {
        agents: Number(tracking.agents),
        supported: Number(tracking.supported),
        unsupported: Number(tracking.agents) - Number(tracking.supported),
      },
      summaries: rows.map((row) => {
        const first: ProgressRecord = JSON.parse(String(row.first));
        return {
          milestoneId: String(row.milestone_id),
          agents: Number(row.agents),
          survivalAgents: Number(row.agents),
          first,
          firstSurvival: first,
        };
      }),
    };
  }
  progress(runId?: string): ProgressSummary[] {
    const params = runId ? [runId] : [];
    const rows = this.db
      .prepare(
        `SELECT milestone_id, COUNT(DISTINCT agent_id) AS agents, COUNT(DISTINCT CASE WHEN eligible=1 THEN agent_id END) AS survival_agents FROM progress_evidence ${runId ? "WHERE run_id=?" : ""} GROUP BY milestone_id`,
      )
      .all(...params);
    return rows.map((row) => {
      const first = this.db
        .prepare(
          `SELECT body FROM progress_evidence WHERE milestone_id=? ${runId ? "AND run_id=?" : ""} ORDER BY at,rowid LIMIT 1`,
        )
        .get(String(row.milestone_id), ...params);
      const firstSurvival = this.db
        .prepare(
          `SELECT body FROM progress_evidence WHERE milestone_id=? AND eligible=1 ${runId ? "AND run_id=?" : ""} ORDER BY at,rowid LIMIT 1`,
        )
        .get(String(row.milestone_id), ...params);
      return {
        milestoneId: String(row.milestone_id),
        agents: Number(row.agents),
        survivalAgents: Number(row.survival_agents),
        ...(first ? { first: JSON.parse(String(first.body)) } : {}),
        ...(firstSurvival
          ? { firstSurvival: JSON.parse(String(firstSurvival.body)) }
          : {}),
      };
    });
  }
  progressTracking(runId?: string) {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) AS agents, COALESCE(SUM(supported),0) AS supported FROM progress_agents ${runId ? "WHERE run_id=?" : ""}`,
      )
      .get(...(runId ? [runId] : []))!;
    return {
      agents: Number(row.agents),
      supported: Number(row.supported),
      unsupported: Number(row.agents) - Number(row.supported),
    };
  }
  progressOwners(username: string): AgentState[] {
    return this.db
      .prepare(
        "SELECT agents.body FROM agents JOIN runs ON agents.run_id=runs.id WHERE json_extract(agents.body,'$.username')=? AND runs.status IN ('running','paused','pausing') AND json_extract(runs.body,'$.spec.simulation') IS NULL AND json_extract(agents.body,'$.status') NOT IN ('stopped','failed') LIMIT 2",
      )
      .all(username)
      .map((row) => JSON.parse(String(row.body)));
  }
  presets(): AgentPreset[] {
    return this.db
      .prepare("SELECT body FROM agent_presets ORDER BY rowid DESC")
      .all()
      .map((row) => JSON.parse(row.body as string));
  }
  getPreset(id: string): AgentPreset | undefined {
    const row = this.db
      .prepare("SELECT body FROM agent_presets WHERE id=?")
      .get(id);
    return row ? JSON.parse(row.body as string) : undefined;
  }
  savePreset(preset: AgentPreset) {
    this.db
      .prepare(
        "INSERT INTO agent_presets VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(preset.id, JSON.stringify(preset));
  }
  deletePreset(id: string) {
    this.db.prepare("DELETE FROM agent_presets WHERE id=?").run(id);
  }
  getRun(id: string): Run | undefined {
    const row = this.db.prepare("SELECT body FROM runs WHERE id=?").get(id);
    return row ? JSON.parse(row.body as string) : undefined;
  }
  arenaPresets(): ArenaPreset[] {
    return this.db
      .prepare("SELECT body FROM arena_presets ORDER BY rowid DESC")
      .all()
      .map((row) => JSON.parse(row.body as string));
  }
  arenaPreset(id: string): ArenaPreset | undefined {
    const row = this.db
      .prepare("SELECT body FROM arena_presets WHERE id=?")
      .get(id);
    return row ? JSON.parse(row.body as string) : undefined;
  }
  saveArenaPreset(preset: ArenaPreset) {
    this.db
      .prepare(
        "INSERT INTO arena_presets VALUES(?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
      )
      .run(preset.id, JSON.stringify(preset));
  }
  deleteArenaPreset(id: string) {
    this.db.prepare("DELETE FROM arena_presets WHERE id=?").run(id);
  }
  simulationCheckpoints(): Run[] {
    return this.db
      .prepare(
        `
      SELECT body FROM runs WHERE json_extract(body,'$.spec.stage') IN ('motor','interaction','pvp','skill')
      AND json_extract(body,'$.spec.component')='pipeline'
      ORDER BY rowid DESC
    `,
      )
      .all()
      .map((r) => JSON.parse(String(r.body)));
  }
  // Large simulation batches must not push training checkpoints out of
  // the dashboard's recent runs. Keep the live worker visible for telemetry.
  dashboardRuns(limit = 100): Run[] {
    const live = "('running','pausing','paused','queued')";
    return this.db
      .prepare(
        `
      SELECT body FROM (SELECT body FROM runs WHERE status IN ${live} ORDER BY rowid DESC)
      UNION ALL
      SELECT body FROM (SELECT body FROM runs WHERE status NOT IN ${live}
        AND json_extract(body,'$.spec.simulation') IS NULL ORDER BY rowid DESC)
      LIMIT ?
    `,
      )
      .all(limit)
      .map((r) => JSON.parse(String(r.body)));
  }
  runs(limit = 100): Run[] {
    return this.db
      .prepare(
        "SELECT body FROM runs ORDER BY CASE WHEN status IN ('running','pausing','paused','queued') THEN 0 ELSE 1 END, rowid DESC LIMIT ?",
      )
      .all(limit)
      .map((r) => JSON.parse(r.body as string));
  }
  queued(pool: "training" | "simulation" = "training"): Run[] {
    return this.db
      .prepare(
        `SELECT body FROM runs WHERE status='queued'
        AND (json_extract(body,'$.spec.simulation') IS NOT NULL) = ? ORDER BY rowid`,
      )
      .all(Number(pool === "simulation"))
      .map((r) => JSON.parse(r.body as string));
  }
  saveAgents(agents: AgentState[]) {
    const stmt = this.db.prepare(
      "INSERT INTO agents VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET body=excluded.body",
    );
    this.db.exec("BEGIN");
    try {
      for (const a of agents) stmt.run(a.id, a.runId, JSON.stringify(a));
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
  agents(runId?: string): AgentState[] {
    return (
      runId
        ? this.db.prepare("SELECT body FROM agents WHERE run_id=?").all(runId)
        : this.db
            .prepare(
              "SELECT agents.body FROM agents JOIN runs ON agents.run_id=runs.id ORDER BY CASE WHEN runs.status IN ('running','pausing','paused') THEN 0 ELSE 1 END, agents.rowid DESC LIMIT 512",
            )
            .all()
    ).map((r) => JSON.parse(r.body as string));
  }
  metric(metric: Metric) {
    this.db
      .prepare("INSERT INTO metrics(run_id,at,body) VALUES(?,?,?)")
      .run(metric.runId, metric.at, JSON.stringify(metric));
  }
  metrics(runId?: string, limit = 180): Metric[] {
    return (
      runId
        ? this.db
            .prepare(
              "SELECT body FROM metrics WHERE run_id=? ORDER BY id DESC LIMIT ?",
            )
            .all(runId, limit)
        : this.db
            .prepare("SELECT body FROM metrics ORDER BY id DESC LIMIT ?")
            .all(limit)
    )
      .reverse()
      .map((r) => JSON.parse(r.body as string));
  }
  log(entry: LogEntry) {
    this.db
      .prepare("INSERT INTO logs(at,run_id,body) VALUES(?,?,?)")
      .run(entry.at, entry.runId ?? null, JSON.stringify(entry));
  }
  logs(runId?: string, limit = 150): LogEntry[] {
    return (
      runId
        ? this.db
            .prepare(
              "SELECT id,body FROM logs WHERE run_id=? ORDER BY id DESC LIMIT ?",
            )
            .all(runId, limit)
        : this.db
            .prepare("SELECT id,body FROM logs ORDER BY id DESC LIMIT ?")
            .all(limit)
    )
      .reverse()
      .map((r) => ({ ...JSON.parse(r.body as string), id: r.id }));
  }
  host(metric: HostMetric) {
    this.db
      .prepare("INSERT INTO host_metrics(body) VALUES(?)")
      .run(JSON.stringify(metric));
  }
  hostMetrics(): HostMetric[] {
    return this.db
      .prepare("SELECT body FROM host_metrics ORDER BY id DESC LIMIT 180")
      .all()
      .reverse()
      .map((r) => JSON.parse(r.body as string));
  }
  recover() {
    for (const row of this.db
      .prepare(
        `SELECT body FROM runs WHERE status IN ('running','pausing','paused')
          OR (status='queued' AND (json_extract(body,'$.spec.simulation') IS NOT NULL OR json_extract(body,'$.spec.stage') IN ('motor','interaction')))`,
      )
      .all()) {
      const run = JSON.parse(row.body as string) as Run;
      if (!run.spec.simulation && !retiredStage(run.spec.stage))
        run.recovery = {
          status: "pending",
          wasPaused: run.status !== "running",
        };
      run.status = "interrupted";
      run.error =
        retiredStage(run.spec.stage)
          ? retiredMessage
          : "Control service restarted; rerun from dashboard.";
      run.updatedAt = new Date().toISOString();
      this.saveRun(run);
      this.saveAgents(
        this.agents(run.id).map((a) => ({ ...a, status: "stopped" })),
      );
      this.archive.artifacts(run.id);
    }
  }
  recoveryRuns(): Run[] {
    return this.db
      .prepare(
        "SELECT body FROM runs WHERE status='interrupted' ORDER BY rowid",
      )
      .all()
      .map((row) => JSON.parse(String(row.body)) as Run)
      .filter((run) => !retiredStage(run.spec.stage) && !run.spec.simulation && run.recovery !== undefined);
  }
  continuationOf(id: string): Run | undefined {
    const row = this.db
      .prepare(
        `SELECT body FROM runs WHERE id != ?
      AND COALESCE(json_extract(body, '$.error'), '') NOT LIKE 'Recovery admission rolled back:%' AND (
      json_extract(body, '$.spec.motorResume') = ? OR
      json_extract(body, '$.spec.combatResume') = ? OR
      json_extract(body, '$.spec.skill.resume') = ? OR json_extract(body, '$.spec.interactionResume') = ?
    ) ORDER BY rowid DESC LIMIT 1`,
      )
      .get(id, id, id, id, id);
    return row ? (JSON.parse(String(row.body)) as Run) : undefined;
  }
  prune() {
    this.db.exec(`DELETE FROM logs WHERE id < (SELECT MAX(id)-100000 FROM logs);
      DELETE FROM metrics WHERE id < (SELECT MAX(id)-100000 FROM metrics);
      DELETE FROM host_metrics WHERE id < (SELECT MAX(id)-3600 FROM host_metrics);
      DELETE FROM agents WHERE run_id IN (SELECT id FROM runs WHERE status NOT IN ('queued','running','paused','pausing') ORDER BY rowid DESC LIMIT -1 OFFSET 100);`);
  }
  close() {
    this.db.close();
  }
}
