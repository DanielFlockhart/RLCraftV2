import type { FastifyInstance } from "fastify";
import { randomUUID, createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { readFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type {
  AgentMemory,
  Experience,
  PlanStep,
  OutcomePrediction,
} from "../../../packages/core/src/planning.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import type { GoalModelManager } from "./goal-models.js";
import { SegmentationManager } from "./segmentation.js";
import {
  emptyMemory,
  event,
  observeMemory,
  retrieve,
  coord,
  nearbyRisk,
} from "./spatial-memory.js";
import { previewAllowed } from "../../../packages/core/src/preview.js";
import {
  validateSelector,
  type SelectorModel,
} from "../../../packages/core/src/skill-selector.js";
import {
  requestFor,
  verifyStep,
  recentOutcomes,
  objectiveProgress,
  choosePreview,
} from "./preview-planning.js";
import {
  projectedInputs,
  actionContext,
  goalLabel,
  features,
  failureKey,
  generatePlans,
  milestones,
} from "./planner.js";
import { progressionInput } from "./goal-validation.js";

const uuid = z.uuid(),
  item = z
    .string()
    .regex(/^(?:item:)?[a-z][a-z0-9_-]{0,90}$/)
    .refine(
      (v) => !["constructor", "prototype"].includes(v.replace(/^item:/, "")),
    );
const settings = z.object({
  objective: item,
  operation: z.enum(["STORE", "RETRIEVE"]).optional(),
  previewMode: z.enum(["mining", "skills"]).default("mining"),
  selector: uuid.optional(),
  amount: z.int().min(1).max(4096).default(1),
  retries: z.int().min(1).max(8).default(2),
  weights: z
    .array(z.number().min(0).max(100))
    .length(6)
    .refine((a) => a.some((v) => v > 0))
    .optional(),
  goalModel: uuid.optional(),
  model: uuid.optional(),
});
const idParam = (params: unknown) => z.object({ id: uuid }).parse(params).id;
const jobspec = z.object({
  seed: z.int().min(0).max(2147483647).default(42),
  family: z.enum([
    "spatial",
    "retrieval",
    "retention",
    "transition",
    "plans",
    "recovery",
  ]),
  mode: z.enum(["recorded", "synthetic", "hybrid"]),
  runs: z.array(uuid).max(64).default([]),
  sessions: z.array(uuid).max(32).default([]),
  size: z.int().min(40).max(20000).default(500),
});
const training = z.object({
  datasetId: uuid,
  epochs: z.int().min(1).max(500).default(5),
  seed: z.int().min(0).max(2147483647).default(42),
  device: z.enum(["cpu", "cuda"]).default("cpu"),
  ensemble: z.union([z.literal(1), z.literal(3)]).default(1),
});
function local(m: AgentMemory) {
  const p = m.map.position;
  return Array.from({ length: 125 }, (_, i) =>
    p
      ? (m.map.cells[
          coord({
            x: p.x + (i % 5) - 2,
            y: p.y + Math.floor(i / 25) - 2,
            z: p.z + (Math.floor(i / 5) % 5) - 2,
          })
        ] ?? -1)
      : -1,
  );
}
function compare(m: AgentMemory, h: Experience[]) {
  const first = m.plans[0]?.steps[0];
  return retrieve(
    h,
    {
      objective: m.objective,
      item: first?.item,
      target: first?.target,
      skill: first?.skill,
    },
    m.at,
  );
}
export function registerPlanning(
  app: FastifyInstance,
  store: Store,
  scheduler: Scheduler,
  goals: GoalModelManager,
  root: string,
  artifacts: string,
  python: string,
) {
  const jobs = new SegmentationManager(
    join(artifacts, "memory-models"),
    root,
    python,
  );
  const selectors = new Map<string, SelectorModel>();
  async function loadSelector(id?: string) {
    if (!id || selectors.has(id)) return;
    const job = store
      .curriculumRecords<{ id: string; status: string; hash?: string }>(
        "selector",
      )
      .find((j) => j.id === id && j.status === "completed");
    if (!job?.hash) throw Error("Select a completed Phase 7 selector");
    const bytes = await readFile(
      join(artifacts, "arbitration", id, "model.json"),
    );
    if (createHash("sha256").update(bytes).digest("hex") !== job.hash)
      throw Error("Selector changed");
    const model = JSON.parse(bytes.toString()) as SelectorModel;
    if (model.version !== 2) throw Error("Select a Phase 7 skill classifier");
    validateSelector(model);
    selectors.set(id, model);
  }
  const active = new Map<string, AgentMemory>(),
    busy = new Set<string>();
  const lastPrediction = new Map<string, number>();
  let closing = false;
  const get = (id: string) => {
    const m = active.get(id) ?? store.memory(id);
    if (m && !active.has(id)) {
      m.watch = false;
      m.pilot = false;
    }
    if (!m) throw Error("Memory session unavailable");
    return m;
  };
  const save = (m: AgentMemory) => store.saveMemory(m);
  function refresh(m: AgentMemory) {
    const h = store.experiences(m.id, m.episode, 256);
    m.plans = generatePlans(m, h, !!m.model && !!m.learned);
    const first = m.plans[0]?.steps[0];
    if (
      !["executing", "verifying", "paused", "stopped"].includes(
        m.execution.state,
      )
    ) {
      const state = first ? (first.blocked ? "blocked" : "ready") : "completed";
      if (
        m.execution.state !== state ||
        first?.target !== m.execution.step?.target ||
        first?.item !== m.execution.step?.item
      )
        event(
          m,
          first
            ? state + " · " + first.skill + " " + first.item
            : "Objective satisfied",
        );
      m.execution = { state, step: first, since: m.at, reason: first?.blocked };
    }
    return h;
  }
  async function attempt(
    m: AgentMemory,
    s: PlanStep,
    goalInput?: Record<string, unknown>,
    observedAt = m.at,
  ) {
    const request = requestFor(m, s, Date.now());
    const origin = m.map.position;
    if (
      !request ||
      !origin ||
      !m.watch ||
      !m.pilot ||
      (m.pilotSteps ?? 0) >= 32
    ) {
      m.pilot = false;
      m.execution.state = "paused";
      event(m, "Pilot paused for evidence or unsupported skill");
      return;
    }
    m.pilotSteps = (m.pilotSteps ?? 0) + 1;
    const context = actionContext(m, s);
    const id = randomUUID(),
      before = m.inventory,
      health = m.health,
      food = m.food,
      start = m.at,
      vector = features(m, s),
      map = local(m),
      sequence = m.history.slice(-8);
    m.execution = { state: "executing", step: s, attempt: id, since: start };
    event(m, "Attempt " + s.item);
    save(m);
    const result = await scheduler.pilot(m.runId, m.username, request);
    if (closing) return;
    if (m.pilot) m.execution.state = "verifying";
    save(m);
    // A successful block break can precede the inventory pickup by several ticks.
    const deadline = Date.now() + 2000;
    let observed = false,
      confirmed = false;
    do {
      const frame = await scheduler.observeAgent(m.runId, m.username);
      if (closing) return;
      const agent = store
        .agents(m.runId)
        .find((a) => a.username === m.username);
      if (!agent) break;
      if (observeMemory(m, frame, agent, m.episode, m.goal?.milestones ?? [])) {
        observed =
          m.known &&
          m.map.dimension === request.dimension &&
          (frame.channels["self.inventory"]?.sampledAt ?? 0) > start;
        if (observed) {
          confirmed = verifyStep(m, s, before, origin, request, result);
          if (confirmed || result.status !== "SUCCESS") break;
        }
      }
      if (!m.watch || Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 200));
      if (closing) return;
    } while (Date.now() < deadline);
    const verified =
      observed &&
      result.status !== "TIMEOUT" &&
      result.status !== "INTERRUPTED" &&
      (result.status !== "SUCCESS" || confirmed);
    if (!observed) event(m, "Missing postcondition observation");
    const success = verified && result.status === "SUCCESS";
    const progress = objectiveProgress(m, s, before, success);
    if (success && m.operation === s.skill)
      m.transferred = (m.transferred ?? 0) + s.quantity;
    const record: Experience = {
      context,
      goalInput,
      observedAt,
      goalLabel: goalLabel(s),
      memoryInput:
        m.model && m.embedding
          ? { model: m.model, features: m.embedding }
          : undefined,
      id,
      at: m.at,
      episode: m.episode,
      world: m.world,
      objective: m.objective,
      skill: s.skill,
      item: s.item,
      target: s.target,
      result,
      progress,
      before,
      after: m.inventory,
      health,
      verified,
      prediction: s.prediction,
      features: vector,
      sequence,
      map,
      source: m.runId,
      checkpoint: m.model,
      utility: Math.max(
        0,
        progress -
          result.duration_ms / 120000 -
          Math.max(0, (health ?? 20) - (m.health ?? health ?? 20)) / 20,
      ),
      healthDelta:
        health !== undefined && m.health !== undefined
          ? m.health - health
          : undefined,
      foodDelta:
        food !== undefined && m.food !== undefined ? m.food - food : undefined,
    };
    store.experience(m.id, record);

    const key = failureKey(s);
    if (verified) m.failures[key] = success ? 0 : (m.failures[key] ?? 0) + 1;
    event(
      m,
      verified
        ? result.status + " · " + (result.reason ?? s.item)
        : "Unconfirmed action · reobserve",
    );
    if (!verified || m.failures[key] >= m.retries) {
      m.pilot = false;
      event(m, "Replan around unconfirmed or failed target");
    }
    if (
      m.execution.attempt === id &&
      m.execution.state !== "paused" &&
      m.execution.state !== "stopped"
    )
      m.execution.state = "replanning";
    delete m.learned;
    delete m.recommendation;
    delete m.goalScores;
    delete m.goalEstimate;
    delete m.embedding;
    delete m.retrieved;
    lastPrediction.delete(m.id);
    refresh(m);
    if (!m.plans[0]?.steps.length || m.plans[0].steps[0].blocked)
      m.pilot = false;
    save(m);
    await appendFile(
      join(artifacts, m.runId, "planner-experiences.jsonl"),
      JSON.stringify(record) + "\n",
    );
  }
  async function tick(m: AgentMemory) {
    if (closing || busy.has(m.id) || !m.watch) return;
    busy.add(m.id);
    try {
      const run = store.getRun(m.runId),
        agent = store.agents(m.runId).find((a) => a.username === m.username);
      if (
        !run ||
        !agent ||
        !["running", "paused", "pausing"].includes(run.status)
      ) {
        m.watch = false;
        m.pilot = false;
        active.delete(m.id);
        lastPrediction.delete(m.id);
        event(m, "Observation ended");
        save(m);
        return;
      }
      if (run.status !== "running" || agent.status !== "active") {
        if (m.pilot) {
          m.pilot = false;
          m.execution.state = "paused";
          event(m, "Agent unavailable");
          save(m);
        }
        return;
      }
      const frame = await scheduler.observeAgent(m.runId, m.username);
      if (closing || !m.watch || store.getRun(m.runId)?.episode !== run.episode)
        return;
      const reset =
        run.spec.arena?.resetEachEpisode ||
        run.spec.component === "evaluation" ||
        !!run.spec.skill ||
        !!run.spec.interaction;
      const episode = reset ? run.episode : 0;
      if (
        !observeMemory(
          m,
          frame,
          agent,
          episode,
          store
            .goalEvidence(agent)
            .filter((r) => !reset || r.episode === episode)
            .map((r) => r.milestoneId),
        )
      )
        return;
      delete m.error;
      if (m.learned && Date.now() - (lastPrediction.get(m.id) ?? 0) > 10000) {
        delete m.learned;
        delete m.embedding;
        delete m.retrieved;
      }
      const history = refresh(m),
        first = m.plans[0]?.steps[0];
      if (first) {
        m.history.push(features(m, first));
        m.history = m.history.slice(-128);
      }
      const goalInput =
        m.known &&
        m.goal &&
        (Object.hasOwn(milestones, m.objective) ||
          m.objective === "survival_complete")
          ? progressionInput(
              frame,
              agent,
              m.objective,
              m.goal,
              recentOutcomes(m, history),
            )
          : undefined;
      if (m.pilot || Date.now() - (lastPrediction.get(m.id) ?? 0) > 5000) {
        lastPrediction.set(m.id, Date.now());
        if (m.model && first && !closing && m.watch) {
          const memories = compare(m, history);
          const steps = [
            ...new Map(
              m.plans
                .flatMap((p) => projectedInputs(m, p.steps))
                .map((row) => [row.key, row] as const),
            ).values(),
          ];
          const values = (await jobs.predict(
            m.model,
            steps.map(({ s, x, context }) => ({
              item: s.item,
              features: x,
              context,
              sequence: m.history.slice(-8),
              map: local(m),
              memories: memories.map((v) => v.e.features),
            })),
            true,
          )) as (OutcomePrediction & {
            similarity: number[];
            embedding: number[];
          })[];
          if (closing || !m.watch) return;
          m.embedding = values[0].embedding;
          m.learned = Object.fromEntries(
            steps.map(({ s, key }, i) => {
              const { embedding, similarity, ...value } = values[i];
              return [
                key,
                {
                  ...s.prediction,
                  ...value,
                  risk: Math.max(
                    value.risk ?? s.prediction.risk,
                    features(m, s)[3],
                  ),
                  samples: s.prediction.samples,
                },
              ];
            }),
          );
          m.retrieved = memories
            .map(({ e }, i) => ({
              id: e.id,
              score: values[0].similarity[8 - memories.length + i],
            }))
            .sort((a, b) => b.score - a.score)
            .map((v) => v.id);
        }
        delete m.recommendation;
        delete m.goalEstimate;
        delete m.goalScores;
        if (m.goalModel && goalInput && m.watch && !closing) {
          const decision = await goals.predict(m.goalModel, {
            example: {
              ...goalInput,
              memory:
                m.model && m.embedding
                  ? { model: m.model, features: m.embedding }
                  : undefined,
            },
          });
          if (closing || !m.watch) return;
          m.recommendation = decision.goal ?? undefined;
          m.goalScores = decision.probabilities;
          if (
            decision.feasibility !== undefined &&
            decision.expected_progress !== undefined
          )
            m.goalEstimate = {
              feasibility: decision.feasibility,
              progress: decision.expected_progress,
            };
        }
        refresh(m);
      }
      if (m.pilot && m.watch && !closing) {
        if (Date.now() - m.at > 1000) {
          const before = JSON.stringify([
            m.inventory,
            m.health,
            m.food,
            m.map.dimension,
            m.map.position,
          ]);
          const fresh = await scheduler.observeAgent(m.runId, m.username);
          if (closing || !m.watch || !m.pilot) return;
          if (
            !observeMemory(
              m,
              fresh,
              agent,
              episode,
              m.goal?.milestones ?? [],
            ) ||
            !m.known ||
            JSON.stringify([
              m.inventory,
              m.health,
              m.food,
              m.map.dimension,
              m.map.position,
            ]) !== before
          ) {
            delete m.learned;
            delete m.embedding;
            delete m.recommendation;
            delete m.goalEstimate;
            refresh(m);
            save(m);
            return;
          }
          refresh(m);
        }
        const selected = choosePreview(
          m,
          m.selector ? selectors.get(m.selector) : undefined,
          local(m),
          Date.now(),
        );
        if (
          !previewAllowed(run.spec) ||
          !selected ||
          store.getRun(m.runId)?.episode !== run.episode
        ) {
          m.pilot = false;
          m.execution.state = "paused";
          event(m, "Pilot stopped at plan boundary or stale observation");
        } else {
          if (selected !== m.plans[0])
            event(m, "Arbitration selected plan " + selected.id);
          await attempt(m, selected.steps[0], goalInput, frame.at);
        }
      }
      if (!closing) save(m);
    } catch (err) {
      if (!closing) {
        m.error = (err as Error).message;
        m.pilot = false;
        if (["executing", "verifying"].includes(m.execution.state))
          m.execution = {
            ...m.execution,
            state: "paused",
            reason: "Outcome unknown",
          };
        save(m);
      }
    } finally {
      busy.delete(m.id);
    }
  }
  const timer = setInterval(() => {
    for (const m of active.values()) void tick(m);
  }, 500);
  timer.unref();
  app.get("/planning", async () => ({
    sessions: store
      .memorySessions()
      .map((m) => ({ ...m, watch: active.has(String(m.id)) })),
    jobs: jobs.snapshot().jobs,
    selectors: store
      .curriculumRecords<{
        id: string;
        status: string;
        kind?: string;
        hash?: string;
      }>("selector")
      .filter(
        (j) =>
          j.kind === "skill-selector" && j.status === "completed" && j.hash,
      )
      .map((j) => j.id),
  }));
  app.post("/planning/watch", async (req) => {
    const p = settings
      .extend({
        runId: uuid,
        username: z.string().min(1).max(64),
        link: uuid.optional(),
      })
      .parse(req.body);
    const run = store.getRun(p.runId),
      agent = store.agents(p.runId).find((a) => a.username === p.username);
    if (
      run?.status !== "running" ||
      run.spec.mode !== "minecraft" ||
      !run.world ||
      agent?.status !== "active"
    )
      throw Error("Choose a running agent in a managed world");
    if (
      active.size >= 8 ||
      [...active.values()].some(
        (m) => m.runId === run.id && m.username === p.username,
      )
    )
      throw Error("Already observing this agent or at observer capacity");
    const profile = createHash("sha256")
      .update(JSON.stringify([run.spec.backend, run.spec.inputs]))
      .digest("hex");
    const m = emptyMemory(
      randomUUID(),
      run.id,
      p.username,
      run.world.generationId,
      profile,
    );
    await loadSelector(p.selector);
    if (p.operation && !p.objective.startsWith("item:"))
      throw Error("Storage operations need an item objective");
    if (p.link) {
      const old = get(p.link),
        prior = store.getRun(old.runId);
      if (
        old.world !== m.world ||
        old.profile !== profile ||
        old.username.replace(/^rl_[a-f0-9]{6}_/, "") !==
          p.username.replace(/^rl_[a-f0-9]{6}_/, "") ||
        !run.spec.preview ||
        !prior?.spec.preview ||
        active.has(old.id) ||
        old.runId === m.runId
      )
        throw Error(
          "Only a previous preview for the same agent, profile and world can be linked",
        );
      m.map = structuredClone(old.map);
      delete m.map.last;
      delete m.map.position;
      m.map.cells = {};
      m.goal = structuredClone(old.goal);
      if (m.goal) {
        m.goal.storage = m.goal.storage
          .filter((s) => s.id !== "last-open-storage")
          .map((s) => ({ ...s, accessible: false }));
        m.goal.milestones = [];
      }
      for (const e of store.experiences(old.id, 0))
        store.experience(m.id, {
          ...e,
          id: randomUUID(),
          origin: e.origin ?? e.id,
        });
    }
    Object.assign(m, settings.parse(p));
    active.set(m.id, m);
    save(m);
    void tick(m);
    return { id: m.id };
  });
  app.get("/planning/:id", async (req) => {
    const m = get(idParam(req.params)),
      history = store.experiences(m.id, m.episode);
    const ranked = compare(m, history);
    return {
      ...m,
      watch: active.has(m.id),
      pilot: active.has(m.id) && m.pilot,
      episodes: history.slice(0, 64),
      count: history.length,
      summary: store.memorySummary(m.id, m.episode),
      retrieval: ranked,
      bytes: Buffer.byteLength(JSON.stringify(m)),
    };
  });
  app.post("/planning/:id/action", async (req) => {
    const m = get(idParam(req.params));
    const body = z
      .discriminatedUnion("action", [
        settings.extend({ action: z.literal("plan") }),
        z.object({
          action: z.literal("pin"),
          label: z.string().trim().max(64),
          location: z.string().max(256),
        }),
        z.object({ action: z.enum(["start", "pause", "stop", "unwatch"]) }),
      ])
      .parse(req.body);
    if (
      body.action === "stop" ||
      body.action === "pause" ||
      body.action === "unwatch"
    ) {
      m.pilot = false;
      m.execution.state = body.action === "pause" ? "paused" : "stopped";
      if (body.action === "unwatch") {
        lastPrediction.delete(m.id);
        active.delete(m.id);
        m.watch = false;
      }
    } else {
      if (busy.has(m.id))
        throw Error("Observation in progress. Retry after it completes.");
      if (body.action === "pin") {
        const l = m.map.locations.find((l) => l.id === body.location);
        if (!l) throw Error("Unknown location");
        l.label = body.label || undefined;
      } else if (body.action === "plan") {
        if (body.operation && !body.objective.startsWith("item:"))
          throw Error("Storage operations need an item objective");
        await loadSelector(body.selector);
        if (busy.has(m.id)) throw Error("Observation in progress");
        m.previewMode = body.previewMode;
        m.selector = body.selector;
        m.operation = body.operation;
        delete m.transferred;
        delete m.goalEstimate;
        delete m.goalScores;
        m.objective = body.objective;
        m.amount = body.amount;
        m.retries = body.retries;
        m.weights = body.weights ?? m.weights;
        m.goalModel = body.goalModel;
        m.model = body.model;
        delete m.learned;
        delete m.embedding;
        delete m.retrieved;
        lastPrediction.delete(m.id);
        delete m.recommendation;
        m.pilot = false;
        m.execution = { state: "proposed", since: Date.now() };
      } else {
        const run = store.getRun(m.runId);
        if (
          m.pilot ||
          !active.has(m.id) ||
          run?.status !== "running" ||
          !previewAllowed(run.spec) ||
          !choosePreview(
            m,
            m.selector ? selectors.get(m.selector) : undefined,
            local(m),
            Date.now(),
          )
        )
          throw Error(
            "Pilot requires a fresh, supported step in an idle Mineflayer preview",
          );
        m.pilotSteps = 0;
        m.execution.state = "ready";
        m.pilot = true;
      }
      refresh(m);
    }
    event(m, body.action);
    save(m);
    return { id: m.id };
  });
  app.post("/planning/datasets", async (req) => {
    const p = jobspec.parse(req.body);
    const runs =
      p.mode === "synthetic"
        ? []
        : p.runs.map((id) => {
            const run = store.getRun(id);
            if (
              !run?.world ||
              run.spec.component === "evaluation" ||
              run.spec.simulation ||
              !["skill", "interaction"].includes(run.spec.stage) ||
              run.status !== "completed" ||
              !existsSync(join(artifacts, id, "skill-results.jsonl"))
            )
              throw Error("Select completed skill training runs");
            return { id, world: run.world.generationId };
          });
    const records =
      p.mode === "synthetic"
        ? []
        : p.sessions.flatMap((id) => {
            const m = get(id);
            if (store.getRun(m.runId)?.spec.component === "evaluation")
              throw Error(
                "Evaluation sessions cannot supply training examples",
              );
            return store
              .experiences(id, m.episode, Math.ceil(p.size / p.sessions.length))
              .reverse();
          });
    return jobs.startMemory({ ...p, runs }, records);
  });
  app.post("/planning/models", async (req) =>
    jobs.startMemory({ ...training.parse(req.body), stage: "memory" }, []),
  );
  app.post("/planning/:id/cancel", async (req) =>
    jobs.cancel(idParam(req.params)),
  );
  app.get("/planning/:id/artifacts/:file", async (req, reply) => {
    const { id, file } = z
      .object({ id: uuid, file: z.string() })
      .parse(req.params);
    const path = jobs.artifact(id, file);
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    return reply.send(createReadStream(path));
  });
  return async () => {
    closing = true;
    clearInterval(timer);
    for (const m of active.values()) {
      m.watch = false;
      m.pilot = false;
      save(m);
    }
    await jobs.close();
  };
}
