import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { z } from "zod";
import {
  DEFAULT_AGENT_SETUP,
  DEFAULT_TRAINING_RULES,
  type Run,
  type RunSpec,
} from "@mlcraft/core";
import {
  locomotionScenario,
  locomotionSessions,
  LOCOMOTION_WORLD,
  type LocomotionSession,
  type LocomotionFullRun,
} from "../../../packages/core/src/locomotion.js";
import { motorTrialPlan } from "../../../packages/core/src/motor.js";
import { motorInputConfig } from "./motor-inputs.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import type { MinecraftServer } from "./server.js";
import type { WorldManager } from "./worlds.js";

export const locomotionSessionSchema = z.enum(
  locomotionSessions.map((s) => s.id) as [
    LocomotionSession,
    ...LocomotionSession[],
  ],
);
const active = (run?: Run) =>
  !!run && ["queued", "running", "paused", "pausing"].includes(run.status);
const terminal = (run?: Run) =>
  !!run &&
  ["completed", "failed", "interrupted", "cancelled"].includes(run.status);

export function locomotionSpec(
  input: {
    session: LocomotionSession;
    agents: number;
    episodes: number;
    seed: number;
    tickMs: number;
    ticksPerEpisode?: number;
  },
  source?: { id: string; generation: number },
  plan?: { id: string; stage: number },
): RunSpec {
  const evaluation = input.session === "L9";
  return {
    stage: "motor",
    motor: "M7",
    locomotion: input.session,
    mode: "minecraft",
    backend: "mineflayer",
    component: evaluation ? "evaluation" : "pipeline",
    agents: input.agents,
    seed: input.seed,
    tickMs: input.tickMs,
    episodes:
      input.episodes +
      (source && !evaluation
        ? source.generation *
          motorTrialPlan(1, input.agents).episodesPerEvolution
        : 0),
    ticksPerEpisode:
      input.ticksPerEpisode ??
      locomotionSessions.find((s) => s.id === input.session)!.ticks,
    continuous: input.session === "L10",
    ...(source
      ? evaluation
        ? { motorSource: source.id }
        : { motorResume: source.id, motorTransfer: true }
      : {}),
    ...(plan
      ? { locomotionFullRunId: plan.id, locomotionFullRunStage: plan.stage }
      : {}),
    arena: locomotionScenario(input.session, input.seed, 1, input.agents).arena,
    setup: {
      ...structuredClone(DEFAULT_AGENT_SETUP),
      items: [],
      clearInventory: true,
      resetVitals: true,
      applyEachEpisode: true,
    },
    inputs: motorInputConfig(),
    rules: {
      ...structuredClone(DEFAULT_TRAINING_RULES),
      noHungerLoss: true,
      pvp: false,
      fallDamage: true,
      drowningDamage: true,
      difficulty: "peaceful",
      world: {
        doMobSpawning: false,
        doDaylightCycle: false,
        doWeatherCycle: false,
        mobGriefing: false,
        doFireTick: false,
      },
    },
  };
}

export function registerLocomotion(
  app: FastifyInstance,
  deps: {
    store: Store;
    scheduler: Scheduler;
    server: MinecraftServer;
    worlds: WorldManager;
    artifactDir: string;
    maxAgents: number;
    ready?: () => boolean;
    parse: (spec: unknown) => RunSpec;
    enqueue: (
      spec: RunSpec,
      generation?: string,
      revision?: string,
    ) => Promise<Run>;
  },
) {
  const {
    store,
    scheduler,
    server,
    worlds,
    artifactDir,
    maxAgents,
    parse,
    enqueue,
  } = deps;
  let closing = false,
    advancing = false;
  let preparing: Promise<void> | undefined;
  const settingsSchema = z.object({
    agents: z
      .number()
      .int()
      .min(1)
      .max(Math.min(96, maxAgents))
      .default(Math.min(8, maxAgents)),
    seed: z.number().int().min(0).max(2147483647).default(42),
    tickMs: z.number().int().min(20).max(5000).default(100),
  });
  async function worldState() {
    const catalog = await worlds.catalog();
    const profile = catalog.profiles.find(
      (p) => p.id === catalog.active?.profileId,
    );
    const ready =
      profile?.name === LOCOMOTION_WORLD &&
      server.state.status === "running" &&
      !!server.state.arenaReady;
    return {
      ready,
      profile: profile?.name,
      server: server.state.status,
      reason: ready
        ? ""
        : profile?.name !== LOCOMOTION_WORLD
          ? "Prepare the locomotion world"
          : "Start Minecraft with the training plugin",
    };
  }
  function otherTraining() {
    return (
      scheduler.hasMinecraftWorkers() ||
      store.queued().some((r) => r.spec.mode === "minecraft") ||
      store.skillPlans().some((p) => ["running","paused"].includes(p.status)) ||
      store.motorFullRuns().some((p) => p.status === "running") ||
      store.motorTerrainRuns().some((p) => p.status === "running") ||
      store.interactionFullRuns().some((p) => p.status === "running") ||
      store.combatFullRuns().some((p) => p.status === "running")
    );
  }
  async function prepareWorld() {
    if ((await worldState()).ready) return;
    if (preparing) return preparing;
    preparing = (async () => {
      if (otherTraining())
        throw new Error(
          "Finish or cancel active Minecraft training before preparing Phase 3B",
        );
      if (["starting", "stopping"].includes(server.state.status))
        throw new Error("Wait for Minecraft to finish starting or saving");
      if (server.state.status === "running") await server.stop();
      const catalog = await worlds.catalog();
      const profile = catalog.profiles.find((p) => p.name === LOCOMOTION_WORLD);
      if (profile) await worlds.activate(profile.id, profile.generations[0].id);
      else
        await worlds.create({
          name: LOCOMOTION_WORLD,
          settings: {
            type: "flat",
            seed: "27182818",
            difficulty: "peaceful",
            gamemode: "survival",
            structures: false,
            flat: {
              biome: "minecraft:plains",
              layers: [
                { block: "minecraft:bedrock", height: 1 },
                { block: "minecraft:dirt", height: 2 },
                { block: "minecraft:grass_block", height: 1 },
              ],
            },
          },
        });
      await server.start();
      const deadline = Date.now() + 180000;
      while (!(await worldState()).ready) {
        if (
          closing ||
          Date.now() >= deadline ||
          server.state.status === "failed"
        )
          throw new Error("Locomotion world could not start");
        await new Promise((r) => setTimeout(r, 250));
      }
    })().finally(() => {
      preparing = undefined;
    });
    return preparing;
  }
  async function population(id: string, agents: number) {
    const run = store.getRun(id);
    if (
      !terminal(run) ||
      run!.spec.stage !== "motor" ||
      run!.spec.component !== "pipeline" ||
      run!.spec.agents !== agents
    )
      throw new Error(
        "Choose a finished Phase 3A or 3B training population with the same agent count",
      );
    const checkpoint = JSON.parse(
      await readFile(resolve(artifactDir, id, "checkpoint.json"), "utf8"),
    );
    if (
      checkpoint.kind !== "neat-rl" ||
      !checkpoint.resumeState ||
      !Number.isSafeInteger(checkpoint.generation) ||
      checkpoint.generation < 1 ||
      !Number.isSafeInteger(checkpoint.episode) ||
      checkpoint.population?.length !== Math.max(8, agents)
    )
      throw new Error(
        "A complete evolved NEAT population checkpoint is required",
      );
    return {
      id,
      generation: checkpoint.generation as number,
      episode: checkpoint.episode as number,
    };
  }
  async function latestSource(plan: LocomotionFullRun, before: number) {
    const ids = plan.stages
      .slice(0, before)
      .flatMap((s) => s.runIds)
      .reverse();
    if (plan.navigationSourceRunId) ids.unshift(plan.navigationSourceRunId);
    if (plan.sourceRunId) ids.push(plan.sourceRunId);
    for (const id of ids) {
      const run = store.getRun(id);
      if (run?.spec.component !== "pipeline") continue;
      try {
        return await population(id, plan.agents);
      } catch (error) {
        if (
          (error as NodeJS.ErrnoException).code !== "ENOENT" &&
          run?.status === "completed"
        )
          throw error;
      }
    }
    return undefined;
  }
  async function checkpointContinuation(run: Run, episodes: number) {
    const cp = JSON.parse(
      await readFile(resolve(artifactDir, run.id, "checkpoint.json"), "utf8"),
    );
    if (
      !cp.resumeState ||
      cp.kind !== "neat-rl" ||
      !Number.isSafeInteger(cp.episode) ||
      cp.episode < 1
    )
      throw new Error("This run has no complete population checkpoint");
    return parse({
      ...run.spec,
      motorSource: undefined,
      motorResume: run.id,
      motorTransfer: false,
      episodes,
      startPaused: false,
    });
  }
  async function advance() {
    if (deps.ready && !deps.ready()) return;
    if (advancing || closing) return;
    advancing = true;
    try {
      for (const plan of store
        .locomotionFullRuns()
        .filter((p) => p.status === "running")) {
        try {
          if (plan.pendingStageIndex !== undefined) {
            if (scheduler.hasMinecraftWorkers()) continue;
            plan.stageIndex = plan.pendingStageIndex;
            plan.pendingStageIndex = undefined;
            for (const s of plan.stages.slice(plan.stageIndex))
              s.runStartIndex = s.runIds.length;
            store.saveLocomotionFullRun(plan);
          }
          const stage = plan.stages[plan.stageIndex];
          if (!stage) {
            plan.status = "completed";
            store.saveLocomotionFullRun(plan);
            continue;
          }
          const orphan = store
            .runs(1000)
            .find(
              (r) =>
                r.spec.locomotionFullRunId === plan.id &&
                r.spec.locomotionFullRunStage === plan.stageIndex &&
                !stage.runIds.includes(r.id),
            );
          if (orphan) {
            stage.runIds.push(orphan.id);
            store.saveLocomotionFullRun(plan);
          }
          const last = stage.runIds.slice(stage.runStartIndex ?? 0).at(-1);
          const run = last ? store.getRun(last) : undefined;
          if (active(run)) continue;
          if (run?.status === "completed" && stage.session !== "L10") {
            const rows = (
              await readFile(
                resolve(artifactDir, run.id, "locomotion-trials.jsonl"),
                "utf8",
              )
            )
              .trim()
              .split("\n")
              .filter(Boolean)
              .map((line) => JSON.parse(line))
              .filter((r) => r.heldOut);
            const trials = rows.reduce((sum, r) => sum + r.trials, 0);
            const successRate = trials
              ? rows.reduce((sum, r) => sum + r.successes, 0) / trials
              : 0;
            if (successRate >= plan.minSuccessRate) {
              plan.stageIndex++;
              plan.attempts = 0;
              plan.retryRequested = false;
              plan.updatedAt = new Date().toISOString();
              store.saveLocomotionFullRun(plan);
              continue;
            }
            if (
              !plan.retryRequested &&
              (stage.session === "L9" || plan.attempts >= plan.maxAttempts)
            ) {
              plan.status = "paused";
              plan.error = `${stage.session} held-out success ${(successRate * 100).toFixed(1)}% is below ${(plan.minSuccessRate * 100).toFixed(1)}%. Resume to retry or return to an earlier stage.`;
              store.saveLocomotionFullRun(plan);
              continue;
            }
          }
          if (run && run.status !== "completed" && !plan.retryRequested) {
            plan.status = "paused";
            plan.error = `${stage.session} ${run.status}. Resume to continue the last checkpoint.`;
            store.saveLocomotionFullRun(plan);
            continue;
          }
          if (otherTraining()) continue;
          await prepareWorld();
          if (closing || store.locomotionFullRun(plan.id)?.status !== "running")
            continue;
          const episodes =
            stage.generations *
            motorTrialPlan(1, plan.agents).episodesPerEvolution;
          let spec: RunSpec | undefined;
          if (run?.spec.component === "pipeline" && terminal(run)) {
            try {
              const cp = JSON.parse(
                await readFile(
                  resolve(artifactDir, run.id, "checkpoint.json"),
                  "utf8",
                ),
              );
              spec = await checkpointContinuation(
                run,
                run.status === "completed"
                  ? cp.episode + episodes
                  : Math.max(run.spec.episodes, cp.episode + 1),
              );
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
            }
          }
          if (!spec) {
            const source = await latestSource(plan, plan.stageIndex);
            if (stage.session === "L9" && !source)
              throw new Error(
                "Generalisation requires an evolved locomotion population",
              );
            spec = parse(
              locomotionSpec(
                {
                  session: stage.session,
                  agents: plan.agents,
                  episodes,
                  seed: plan.seed,
                  tickMs: plan.tickMs,
                  ticksPerEpisode: stage.ticksPerEpisode,
                },
                source,
                { id: plan.id, stage: plan.stageIndex },
              ),
            );
          }
          const created = await enqueue(spec);
          const latest = store.locomotionFullRun(plan.id)!;
          latest.stages[plan.stageIndex].runIds.push(created.id);
          if (latest.status !== "running")
            scheduler.action(created.id, "cancel");
          latest.navigationSourceRunId = undefined;
          latest.attempts++;
          latest.retryRequested = false;
          latest.error = undefined;
          latest.updatedAt = new Date().toISOString();
          store.saveLocomotionFullRun(latest);
        } catch (error) {
          const latest = store.locomotionFullRun(plan.id)!;
          latest.status = "paused";
          latest.error = (error as Error).message;
          latest.updatedAt = new Date().toISOString();
          store.saveLocomotionFullRun(latest);
        }
      }
    } finally {
      advancing = false;
    }
  }
  app.get("/phase3b/world", worldState);
  app.post("/phase3b/world", async () => {
    await prepareWorld();
    return worldState();
  });
  app.get("/phase3b/sessions", async () => locomotionSessions);
  app.get("/phase3b/saved-models", async () => {
    const runs = store
      .runs(100000)
      .filter(
        (r) =>
          r.spec.stage === "motor" &&
          r.spec.component === "pipeline" &&
          terminal(r),
      );
    const sources = await Promise.all(
      runs.map(async (r) => {
        try {
          return (
            await stat(resolve(artifactDir, r.id, "checkpoint.json"))
          ).isFile()
            ? {
                id: r.id,
                session: r.spec.locomotion ?? r.spec.motor,
                agents: r.spec.agents,
                phase: r.spec.locomotion ? "3B" : "3A",
              }
            : undefined;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === "ENOENT")
            return undefined;
          throw error;
        }
      }),
    );
    return { sources: sources.filter(Boolean) };
  });
  app.post("/phase3b/sessions", async (req, reply) => {
    const input = settingsSchema
      .extend({
        session: locomotionSessionSchema,
        generations: z.number().int().min(1).max(10000).default(8),
        ticksPerEpisode: z.number().int().min(1).max(100000).optional(),
        sourceRunId: z.uuid().optional(),
      })
      .strict()
      .parse(req.body ?? {});
    if (
      store
        .locomotionFullRuns()
        .some((p) => ["running", "paused"].includes(p.status))
    )
      throw new Error("Resume or cancel the active Phase 3B Full Run first");
    const source = input.sourceRunId
      ? await population(input.sourceRunId, input.agents)
      : undefined;
    if (input.session === "L9" && !source)
      throw new Error("Choose a trained population before held-out evaluation");
    if (input.session === "L10") {
      const now = new Date().toISOString();
      const plan: LocomotionFullRun = {
        id: randomUUID(),
        status: "running",
        stageIndex: 10,
        agents: input.agents,
        seed: input.seed,
        tickMs: input.tickMs,
        sourceRunId: source?.id,
        minSuccessRate: 0,
        maxAttempts: 1,
        attempts: 0,
        createdAt: now,
        updatedAt: now,
        stages: locomotionSessions.map((s) => ({
          session: s.id,
          generations: input.generations,
          ticksPerEpisode: input.ticksPerEpisode,
          runIds: [],
        })),
      };
      if (otherTraining())
        throw new Error(
          "Finish or cancel active Minecraft training before starting continuous locomotion",
        );
      store.saveLocomotionFullRun(plan);
      void advance();
      return reply.code(201).send(plan);
    }
    const spec = parse(
      locomotionSpec(
        {
          ...input,
          episodes:
            input.generations *
            motorTrialPlan(1, input.agents).episodesPerEvolution,
        },
        source,
      ),
    );
    await prepareWorld();
    return reply.code(201).send(await enqueue(spec));
  });
  app.post("/phase3b/resume", async (req, reply) => {
    const { runId, additionalGenerations } = z
      .object({
        runId: z.uuid(),
        additionalGenerations: z.number().int().min(1).max(10000).default(8),
      })
      .strict()
      .parse(req.body);
    const run = store.getRun(runId);
    if (
      !terminal(run) ||
      !run?.spec.locomotion ||
      run.spec.component !== "pipeline"
    )
      throw new Error("Choose a finished Phase 3B training run");
    const cp = JSON.parse(
      await readFile(resolve(artifactDir, runId, "checkpoint.json"), "utf8"),
    );
    const spec = await checkpointContinuation(
      run,
      cp.episode +
        additionalGenerations *
          motorTrialPlan(1, run.spec.agents).episodesPerEvolution,
    );
    spec.locomotionFullRunId = undefined;
    spec.locomotionFullRunStage = undefined;
    await prepareWorld();
    return reply
      .code(201)
      .send(
        await enqueue(spec, run.world?.generationId, run.backend?.revision),
      );
  });
  app.get("/phase3b/full-runs", async () => store.locomotionFullRuns());
  app.post("/phase3b/full-runs", async (req, reply) => {
    const input = settingsSchema
      .extend({
        sourceRunId: z.uuid().optional(),
        minSuccessRate: z.number().min(0).max(1).default(0.6),
        maxAttempts: z.number().int().min(1).max(100).default(3),
        stages: z
          .array(
            z
              .object({
                session: locomotionSessionSchema,
                generations: z.number().int().min(1).max(10000),
                ticksPerEpisode: z.number().int().min(1).max(100000).optional(),
              })
              .strict(),
          )
          .length(locomotionSessions.length),
      })
      .strict()
      .parse(req.body);
    if (!input.stages.every((s, i) => s.session === locomotionSessions[i].id))
      throw new Error(
        "Include every locomotion substage L0-L10 once in curriculum order",
      );
    if (
      store
        .locomotionFullRuns()
        .some((p) => ["running", "paused"].includes(p.status))
    )
      throw new Error("A Phase 3B Full Run is already active");
    if (otherTraining())
      throw new Error(
        "Finish or cancel active Minecraft training before starting Phase 3B",
      );
    if (input.sourceRunId) await population(input.sourceRunId, input.agents);
    const now = new Date().toISOString();
    const plan: LocomotionFullRun = {
      ...input,
      id: randomUUID(),
      status: "running",
      stageIndex: 0,
      attempts: 0,
      stages: input.stages.map((s) => ({ ...s, runIds: [] })),
      createdAt: now,
      updatedAt: now,
    };
    store.saveLocomotionFullRun(plan);
    void advance();
    return reply.code(201).send(plan);
  });
  app.post("/phase3b/full-runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum([
          "pause",
          "resume",
          "cancel",
          "next-stage",
          "previous-stage",
        ]),
      })
      .parse(req.params);
    const plan = store.locomotionFullRun(id);
    if (!plan) throw new Error("Locomotion Full Run not found");
    if (!["running", "paused"].includes(plan.status))
      throw new Error("This Full Run has finished");
    const stage = plan.stages[plan.stageIndex];
    const run = stage?.runIds.length
      ? store.getRun(stage.runIds.at(-1)!)
      : undefined;
    if (action === "pause") {
      if (run?.status === "queued")
        throw new Error("Wait for the queued run to start before pausing");
      plan.status = "paused";
      if (run?.status === "running") scheduler.action(run.id, "pause");
    }
    if (action === "cancel") {
      plan.status = "cancelled";
      if (active(run)) scheduler.action(run!.id, "cancel");
    }
    if (action === "resume") {
      if (run?.status === "pausing")
        throw new Error("Wait for the current trial to pause");
      plan.status = "running";
      plan.error = undefined;
      plan.retryRequested = true;
      plan.attempts = 0;
      if (run?.status === "paused") scheduler.action(run.id, "resume");
    }
    if (action === "next-stage" || action === "previous-stage") {
      if (plan.pendingStageIndex !== undefined)
        throw new Error("A substage change is already pending");
      const next = plan.stageIndex + (action === "next-stage" ? 1 : -1);
      if (next < 0 || next >= plan.stages.length)
        throw new Error("No substage exists in that direction");
      let source;
      const candidates = plan.stages.flatMap((s) => s.runIds).reverse();
      if (plan.sourceRunId) candidates.push(plan.sourceRunId);
      for (const candidate of candidates) {
        const prior = store.getRun(candidate);
        if (!prior || prior.spec.component !== "pipeline") continue;
        try {
          const cp = JSON.parse(
            await readFile(
              resolve(artifactDir, candidate, "checkpoint.json"),
              "utf8",
            ),
          );
          if (
            cp.kind === "neat-rl" &&
            cp.resumeState &&
            cp.generation >= 1 &&
            cp.population?.length === Math.max(8, plan.agents)
          ) {
            source = candidate;
            break;
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      if (!source)
        throw new Error("Finish a NEAT generation before changing substages");
      const latest = store.locomotionFullRun(id)!;
      if (
        latest.stageIndex !== plan.stageIndex ||
        latest.status !== plan.status
      )
        throw new Error(
          "Training changed while loading the checkpoint; try again",
        );
      plan.navigationSourceRunId = source;
      plan.pendingStageIndex = next;
      plan.attempts = 0;
      plan.retryRequested = true;
      plan.error = undefined;
      plan.status = "running";
      if (active(run)) scheduler.action(run!.id, "cancel");
    }
    plan.updatedAt = new Date().toISOString();
    store.saveLocomotionFullRun(plan);
    if (plan.status === "running") void advance();
    return plan;
  });
  const timer = setInterval(() => void advance(), 2000);
  app.addHook("onReady", async () => {
    void advance();
  });
  async function close() {
    closing = true;
    clearInterval(timer);
    while (advancing) await new Promise((r) => setTimeout(r, 25));
  }
  app.addHook("onClose", close);
  return { worldState, close };
}
