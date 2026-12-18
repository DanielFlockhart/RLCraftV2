import { createHash, randomUUID, randomInt } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { Run } from "@mlcraft/core";
import type { AgentComposition } from "../../../packages/core/src/curriculum.js";
import {
  simulationActive,
  nextAttempt,
  type Simulation,
  type SimulationSource,
  type SavedController,
  type SimulationTag,
  type SimulationTrial,
  type RandomArchitecture,
  architectureVersion,
} from "../../../packages/core/src/simulation.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";

export type SurvivalAdapter = {
  assertIdle: () => void;
  prepare: (seed: number, signal: AbortSignal) => Promise<string>;
  release?: () => Promise<void>;
  launch: (
    seed: number,
    generation: string,
    tag: SimulationTag,
  ) => Promise<Run>;
};
const start = z
  .object({
    selection: z.enum(["trained", "random"]),
    ids: z.array(z.uuid()).default([]),
    repeats: z.int().positive(),
  })
  .strict();
const batchId = (p: unknown) => z.object({ id: z.uuid() }).parse(p).id;
function randomAgent(): SimulationSource {
  const random: RandomArchitecture = {
    version: architectureVersion,
    seed: randomInt(1, 2147483647),
  };
  const id = randomUUID();
  return { id, name: "Random · " + id.slice(0, 8), random };
}
export function registerSimulations(
  app: FastifyInstance,
  store: Store,
  scheduler: Scheduler,
  root: string,
  adapter: SurvivalAdapter,
  reserved: () => boolean = () => false,
) {
  const db = store.simulations;
  const checkpoint = (id: string) => join(root, id, "checkpoint.json");
  const compositions = () =>
    store.curriculumRecords<AgentComposition>("composition");
  const candidates = () =>
    store.simulationCheckpoints().filter((r) => !simulationActive(r.status) && (!r.spec.skill || r.spec.skill.generalist));
  async function controller(
    id: string,
    expected?: string,
  ): Promise<SavedController> {
    const r = store.getRun(id);
    if (
      !r ||
      r.spec.component !== "pipeline" ||
      (!expected && r.spec.skill && !r.spec.skill.generalist) ||
      simulationActive(r.status) ||
      !["motor", "skill", "pvp", "interaction"].includes(r.spec.stage)
    )
      throw Error("Choose a trained agent");
    const bytes = await readFile(checkpoint(id));
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (expected && hash !== expected)
      throw Error("The saved agent checkpoint changed");
    const data = JSON.parse(bytes.toString());
    if (!data.resumeState?.hasChampion || !data.champion)
      throw Error("Checkpoint has no evaluated champion");
    const { stage, motor, skill, combat, interaction, locomotion } = r.spec;
    return { id, hash, stage, motor, skill, combat, interaction, locomotion };
  }
  const label = (r: Run) =>
    (r.spec.skill?.generalist ? r.spec.skill.network.slice(0,2)+" generalist" : r.spec.skill?.network ??
      r.spec.locomotion ??
      r.spec.combat ??
      r.spec.interaction ??
      r.spec.motor ??
      r.spec.stage) +
    " · " +
    r.id.slice(0, 8);
  async function resolveAgent(id: string): Promise<SimulationSource> {
    const c = compositions().find((a) => a.id === id);
    if (c) {
      const controllers = await Promise.all(
        Object.entries(c.sources)
          .filter(([key]) => key.startsWith("3"))
          .map(([key, run]) => controller(run, c.hashes[key])),
      );
      if (!controllers.length)
        throw Error("This agent has no trained action networks");
      return { id, name: c.name, controllers: [...new Map(controllers.map(c=>[c.id,c])).values()] };
    }
    const frozen = await controller(id);
    return { id, name: label(store.getRun(id)!), controllers: [frozen] };
  }
  let preparation: AbortController | undefined;
  let needsRelease = false;
  let working = false,
    starting = false,
    closing = false;
  for (const b of db.list()) {
    if (!simulationActive(b.status)) continue;
    b.status = "interrupted";
    b.reason = "Service restarted. Retry to finish the remaining attempts.";
    db.save(b);
  }
  const busy = () => !!db.active() || working || starting;
  function idle() {
    if (reserved() || busy() || needsRelease)
      throw Error("Wait for the current simulation to finish saving");
    adapter.assertIdle();
  }
  async function tick() {
    if (working || closing || starting) return;
    const b = db.active();
    if (!b || b.status !== "running") {
      if (needsRelease && !b) {
        working = true;
        try {
          await adapter.release?.();
          needsRelease = false;
        } finally {
          working = false;
        }
      }
      return;
    }
    working = true;
    const stillRunning = () => !closing && db.get(b.id).status === "running";
    try {
      const next = nextAttempt(b);
      if (!next || b.kind !== "survival")
        throw Error("Start a new survival simulation");
      const { seed, tag } = next;
      if (!b.child) {
        if (scheduler.hasMinecraftWorkers()) return;
        if (
          tag.agent.random &&
          tag.agent.random.version !== architectureVersion
        )
          throw Error(
            "This saved random architecture is obsolete. Start a new simulation.",
          );
        adapter.assertIdle();
        for (const saved of tag.agent.controllers ?? [])
          await controller(saved.id, saved.hash);
        if (!stillRunning()) return;
        preparation = new AbortController();
        needsRelease = true;
        const generation = await adapter.prepare(seed, preparation.signal);
        if (!stillRunning()) return;
        const child = await adapter.launch(seed, generation, tag);
        if (!stillRunning()) {
          if (simulationActive(child.status))
            scheduler.action(child.id, "cancel");
          return;
        }
        b.child = child.id;
        db.save(b);
        return;
      }
      const r = store.getRun(b.child);
      if (r && simulationActive(r.status)) return;
      if (
        !r ||
        r.status !== "completed" ||
        r.spec.component !== "evaluation" ||
        r.spec.stage !== "survival" ||
        r.spec.mode !== "minecraft" ||
        r.spec.simulation?.batch !== b.id ||
        r.spec.simulation.source !== tag.source ||
        r.spec.simulation.offset !== tag.offset ||
        r.world?.settings.seed !== String(seed)
      )
        throw Error(r?.error ?? "Survival attempt interrupted");
      const trial: SimulationTrial = JSON.parse(
        await readFile(join(root, b.child, "survival.json"), "utf8"),
      );
      if (
        trial.child !== r.id ||
        trial.generation !== r.world.generationId ||
        trial.agent !== tag.source ||
        trial.seed !== seed ||
        trial.trial !== tag.offset + 1 ||
        typeof trial.success !== "boolean" ||
        !Number.isFinite(trial.ms) ||
        trial.ms < 0 ||
        !Number.isInteger(trial.steps) ||
        !Number.isInteger(trial.deaths) ||
        (trial.success &&
          !(
            trial.endMs !== undefined &&
            trial.dragonMs !== undefined &&
            trial.endMs >= 0 &&
            trial.dragonMs >= trial.endMs &&
            trial.ms >= trial.dragonMs &&
            trial.ms > 0
          ))
      )
        throw Error("Invalid survival result");
      if (!stillRunning()) return;
      delete b.child;
      b.cursor++;
      if (!nextAttempt(b)) b.status = "completed";
      db.commit(b, [trial]);
    } catch (e) {
      if (stillRunning()) {
        b.reason = (e as Error).message;
        b.status = "failed";
        db.save(b);
      }
    } finally {
      preparation = undefined;
      try {
        if (needsRelease && !db.active()) {
          await adapter.release?.();
          needsRelease = false;
        }
      } finally {
        working = false;
      }
    }
  }
  const timer = setInterval(() => void tick(), 1200);
  timer.unref();
  app.get("/simulations/catalog", async () => {
    const agents = compositions()
      .filter((c) => Object.keys(c.sources).some((n) => n.startsWith("3")))
      .map((c) => ({
        id: c.id,
        name: c.name,
        detail: Object.keys(c.sources)
          .filter((n) => n.startsWith("3"))
          .join(" · "),
      }));
    for (const r of candidates()) {
      if ((await stat(checkpoint(r.id)).catch(() => null))?.isFile())
        agents.push({
          id: r.id,
          name: label(r),
          detail: new Date(r.createdAt).toLocaleString(),
        });
    }
    return { agents, dedicatedServer: true };
  });
  app.get("/simulations", async () =>
    db.list().map((b) => ({
      ...b,
      agents: b.agents.map(({ id, name }) => ({ id, name })),
    })),
  );
  app.get("/simulations/:id", async (req) => db.details(batchId(req.params)));
  app.get("/simulations/:id/trials", async (req) => {
    const id = batchId(req.params);
    db.get(id);
    const q = z
      .object({
        limit: z.coerce.number().int().min(1).max(500).default(50),
        offset: z.coerce.number().int().nonnegative().default(0),
        agent: z.string().optional(),
        failed: z.literal("1").optional(),
      })
      .parse(req.query);
    const rows = db.page(id, q.offset, q.limit + 1, q.agent, !!q.failed);
    return { items: rows.slice(0, q.limit), more: rows.length > q.limit };
  });
  app.get("/simulations/:id/export", async (req, reply) => {
    const id = batchId(req.params);
    db.get(id);
    return reply
      .type("text/csv; charset=utf-8")
      .header(
        "Content-Disposition",
        'attachment; filename="simulation-' + id + '.csv"',
      )
      .send(Readable.from(db.csv(id), { objectMode: false }));
  });
  app.post("/simulations", async (req) => {
    const p = start.parse(req.body);
    if (
      p.selection === "trained" &&
      (!p.ids.length || new Set(p.ids).size !== p.ids.length)
    )
      throw Error("Select one or more saved agents");
    if (p.selection === "random" && p.ids.length)
      throw Error("Choose either trained or random agents");
    idle();
    starting = true;
    try {
      const agents =
        p.selection === "random"
          ? [randomAgent()]
          : await Promise.all(p.ids.map(resolveAgent));
      if (!Number.isSafeInteger(agents.length * p.repeats))
        throw Error("Too many attempts");
      const b: Simulation = {
        id: randomUUID(),
        kind: "survival",
        name:
          agents.length === 1
            ? agents[0].name
            : agents.length + " trained agents",
        agents,
        repeats: p.repeats,
        created: Date.now(),
        updated: Date.now(),
        seed: randomInt(1, 2147483647),
        cursor: 0,
        status: "running",
      };
      db.save(b);
      return b;
    } finally {
      starting = false;
    }
  });
  app.post("/simulations/:id/:action", async (req) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "resume", "retry", "cancel"]),
      })
      .parse(req.params);
    const b = db.get(id);
    if (b.kind !== "survival") throw Error("Start a new survival simulation");
    if (action === "retry") {
      if (!["interrupted", "failed"].includes(b.status))
        throw Error("Cannot retry");
      idle();
      if (
        b.status === "failed" ||
        (b.child && store.getRun(b.child)?.status !== "completed")
      )
        delete b.child;
      b.status = "running";
      delete b.reason;
    } else {
      if (
        !simulationActive(b.status) ||
        (action === "pause" && b.status !== "running") ||
        (action === "resume" && b.status !== "paused")
      )
        throw Error("Action unavailable");
      if (action === "cancel") preparation?.abort();
      const child = b.child && store.getRun(b.child);
      if (child && simulationActive(child.status))
        scheduler.action(child.id, action);
      b.status =
        action === "cancel"
          ? "cancelled"
          : action === "pause"
            ? "paused"
            : "running";
    }
    db.save(b);
    return b;
  });
  return {
    tick,
    busy: () => busy() || needsRelease,
    close: async () => {
      closing = true;
      clearInterval(timer);
      preparation?.abort();
      while (working) await new Promise((done) => setTimeout(done, 25));
    },
  };
}
