import { registerPhaseTraining } from "./phase-training.js";
import {eligible as eligibleRecording, observationCollection, hasJournal} from "./observation-collection.js";
import { skillRebatchEpisode } from "../../../packages/core/src/motor.js";
import { createRotation, type SlotReport } from "./rotation.js";
import { createSlot } from "./rotation-slot.js";
import { rotationSkillTask } from "./rotation-budget.js";
import { rotationPhases, secondaryPhase } from "../../../packages/core/src/training-rotation.js";
import { controlConnection } from "../../../packages/runtime/src/settings.js";
import { fullRunController, controlFullRun, scheduleRetry, activeRun, segmentState } from "./full-run.js";
import type {SkillPlan} from "../../../packages/core/src/skill-plan.js";
import {locomotionSessions} from "../../../packages/core/src/locomotion.js";
import {retiredStage,retiredTraining,retiredMessage} from "./retired-training.js";
import { combatRecords } from "../../../packages/core/src/combat-lineage.js";
import {curriculumSession,skillGeneralistIds} from "../../../packages/core/src/phase3.js";
import { correctiveLayout } from "../../../packages/core/src/skill-sampling.js";
import {skillFixture} from "../../../packages/core/src/skill-arenas.js";
import Fastify from "fastify";
import {registerCurriculum} from "./curriculum-control.js";
import {buildScenario} from "../../../packages/core/src/curriculum-fixtures.js";
import {registerPlanning} from "./planning-control.js";
import { registerAnalytics } from "./analytics.js";
import { assessDuels, beginReview, duelTarget, protectedTransfer, panelScore, nextPractice, priorChampion, remember, reviewTask } from "./combat-review.js";
import {defaultGate,newCourse,skillCourse,skillAgentLimit,savedSession,currentVersions} from "../../../packages/core/src/skill-course.js";
import {validLesson} from "../../../packages/core/src/generalist.js";
import {createSkillPlan, skillTask, acceptSkillRun, resumeSkillReview, nextSkillLesson} from "./skill-plan.js";
import { reconcileCombat } from "./combat-commit.js";
import { timingSafeEqual, randomUUID, randomInt } from "node:crypto";
import { z } from "zod";
import { resolve } from "node:path";
import { stat, readFile } from "node:fs/promises";
import { createReadStream, existsSync } from "node:fs";
import { performance, monitorEventLoopDelay } from "node:perf_hooks";
import {
  stages,
  DEFAULT_AGENT_SETUP,
  DEFAULT_TRAINING_RULES,
  type Snapshot,
  type CombatFullRun,
  type CombatFullRunStage,
  type CombatSession,
  type InteractionSession,
  type Run,
} from "@mlcraft/core";
import {
  trainingRulesSchema,
  validateRulesCompatibility,
} from "./training-rules.js";
import { Store } from "./store.js";
import { progressionCatalog } from "./progress.js";
import { Scheduler } from "./scheduler.js";
import { registerSimulations } from "./simulations.js";
import { createSimulationRuntime } from "./simulation-runtime.js";
import { recoverySpec, recoverRuns, waitForMinecraft } from "./recovery.js";
import { MinecraftServer } from "./server.js";
import { config, token, root } from "./config.js";
import { DatasetManager } from "./datasets.js";
import { liveValidator, remember as rememberGoals } from "./goal-validation.js";
import { GoalModelManager } from "./goal-models.js";
import { SegmentationManager } from "./segmentation.js";
import {
  WorldManager,
  worldCreateSchema,
  worldSettingsSchema,
} from "./worlds.js";
import { isLoopback } from "../../../packages/runtime/src/settings.js";
import {
  agentSetupSchema,
  agentPresetSchema,
  itemCatalog,
} from "./agent-setup.js";
import { ServerPreparation } from "./preparation.js";
import { CloudArchive } from "./archive.js";
import { ModelCatalog, modelCodeVersion } from "./models.js";
import {
  inputConfigSchema,
  captureSchema,
  defaultInputConfig,
} from "./inputs.js";
import { inputCatalog } from "@mlcraft/core";
import { protocolCatalog } from "../../../packages/agents/src/inputs/catalog.js";
import { playbackSchema } from "./playback.js";
import { backendRegistry } from "./backends.js";
import { loadBackendRegistry } from "../../../packages/agents/src/backends/registry.js";
import {
  fabricRoot,
  readFabricManifest,
  renderSchema,
} from "../../../packages/runtime/src/fabric.js";
import { backendIdSchema } from "../../../packages/agents/src/backends/registry.js";
import {
  motorTrialPlan,
} from "../../../packages/core/src/motor.js";
import { MotorNeat } from "../../../packages/agents/src/motor-neat.js";
import { CombatNeat } from "../../../packages/agents/src/combat-neat.js";
import { motorInputConfig } from "./motor-inputs.js";
import { combatInputConfig } from "./combat-inputs.js";
import {
  combatArena,
  combatDuelArena,
  insertCombatDuels,
  combatSession,
  combatSessions,
  combatMeleeSessions,
  combatMeleeContinuationSessions,
  combatSetup,
  combatFullRunTargetEpisodes,
  extendReviewedStage,
  resizeCombatStages,
  combatCatalogAfter,
  combatTrialPlan,
  combatRebatchEpisode,
  COMBAT_CATALOG_MIN_WIN_RATE,
  MAX_COMBAT_POPULATION,
} from "../../../packages/core/src/combat.js";
import {
  interactionSessions,
  legacyInteractionSessions,
  skillAffordance,
} from "../../../packages/core/src/interaction.js";
import { summarizeCombatFitness, type CombatFitnessSegment } from "./combat-fitness.js";
import { clearCombatSavedModels } from "./combat-saved-models.js";
import { clearSavedNeatModels } from "./saved-neat-models.js";
import {
  arenaSpecSchema,
  arenaPresetSchema,
  arenaBlockCatalog,
  validateArenaRun,
  arenaConflict,
} from "./arenas.js";
const locomotionSessionSchema=z.enum(locomotionSessions.map(s=>s.id));
const skillSchema = z
  .object({
    network: z.enum(skillGeneralistIds),
    planId:z.uuid().optional(), segment:z.number().int().nonnegative().optional(),
    candidate:z.number().int().nonnegative().optional(),
    panel:z.enum(["screen","confirmA","confirmB","reference","regression"]).optional(),
    recall:z.object({runId:z.uuid(),slot:z.number().int().nonnegative().optional()}).optional(),
    neatRevision:z.literal(2).optional(),
    screenSlots:z.array(z.number().int().nonnegative()).length(3).optional(),
    skillVersion:z.union([z.literal(1),z.literal(2)]).optional(),
    motorVersion:z.union([z.literal(1),z.literal(2)]).optional(),
    rebatch:z.boolean().optional(), diagnostics:z.boolean().optional(),
    revisionStart:z.number().int().nonnegative().optional(),
    repairs:z.array(z.number().int().min(0).max(95)).max(96).optional(),
    rehearsal:z.array(z.number().int().min(0).max(95)).max(96).optional(),
    travelVersion:z.union([z.literal(1),z.literal(2)]).optional(),
    generalist:z.literal(true),mixed:z.boolean().optional(),
    step: z.number().int().min(0).max(95),
    population: z.number().int().min(8).max(MAX_COMBAT_POPULATION),
    resume: z.uuid().optional(),
    transfer: z.boolean().optional(),
    source: z.uuid().optional(),
  })
  .strict();
export const runSchema = z
  .object({
    skill:skillSchema.optional(),
    speedrun: z.boolean().optional(),
    stage: z.enum([
      "skill",
      "movement",
      "motor",
      "interaction",
      "wood_collection",
      "block_collection",
      "survival",
      "pvp",
    ]),
    continuous: z.boolean().optional(),
    locomotion: locomotionSessionSchema.optional(),
    locomotionFullRunId: z.uuid().optional(),
    locomotionFullRunStage: z.number().int().min(0).max(10).optional(),
    motor: z
      .enum(["M0", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"])
      .optional(),
    combat: z
      .enum(
        combatSessions.map((session) => session.id) as [
          CombatSession,
          ...CombatSession[],
        ],
      )
      .optional(),
    interaction: z.enum(legacyInteractionSessions.map((session) => session.id) as [InteractionSession, ...InteractionSession[]]).optional(),
    interactionResume: z.uuid().optional(),
    interactionTransfer: z.boolean().optional(),
    interactionFullRunId: z.uuid().optional(),
    interactionFullRunStage: z.number().int().min(0).max(legacyInteractionSessions.length).optional(),
    combatSource: z.uuid().optional(),
    combatPanel: z.enum(["screen","confirmA","confirmB","reference","regression","repeatReference","repeatRegression","league","historical"]).optional(),
    combatOpponent: z.object({runId:z.uuid(),slot:z.number().int().min(0).max(MAX_COMBAT_POPULATION-1).optional(),
      session:z.enum(combatSessions.map(s=>s.id) as [CombatSession,...CombatSession[]])}).optional(),
    combatPractice: z.object({session:z.enum(combatSessions.map(s=>s.id) as [CombatSession,...CombatSession[]]),
      fromGeneration:z.number().int().nonnegative()}).optional(),
    combatCandidate: z.number().int().min(0).max(MAX_COMBAT_POPULATION - 1).optional(),
    combatNeatRevision:z.literal(2).optional(),
    combatMirroredFrom: z.number().int().nonnegative().optional(),
    combatRecall: z.object({runId:z.uuid(), slot:z.number().int().min(0).max(MAX_COMBAT_POPULATION - 1).optional(),
      session:z.enum(combatSessions.map(s=>s.id) as [CombatSession,...CombatSession[]])}).optional(),
    combatBaseline: z.boolean().optional(),
    combatDuel: z.boolean().optional(),
    combatPopulation: z.number().int().min(8).max(MAX_COMBAT_POPULATION).optional(),
    combatObjective: z.enum(["defeat", "defend", "retreat"]).optional(),
    combatResume: z.uuid().optional(),
    combatRebatch: z.boolean().optional(),
    combatTransfer: z.boolean().optional(),
    combatFullRunId: z.uuid().optional(),
    combatFullRunStage: z
      .number()
      .int()
      .min(0)
      // N numbered sessions, N-1 duels, then the continuous stage.
      .max(combatSessions.length * 2 - 1)
      .optional(),
    motorSource: z.uuid().optional(),
    motorResume: z.uuid().optional(),
    motorTransfer: z.boolean().optional(),
    motorFullRunId: z.uuid().optional(),
    motorFullRunStage: z.number().int().min(0).max(9).optional(),
    motorTerrain: z
      .object({
        planId: z.uuid(),
        worldSeed: z.string().regex(/^\d{1,10}$/),
        minDistance: z.number().int().min(4).max(256),
        maxDistance: z.number().int().min(4).max(256),
        spreadRadius: z.number().int().min(32).max(2048),
      })
      .strict()
      .optional(),
    mode: z.enum(["simulator", "minecraft"]).default("minecraft"),
    backend: backendIdSchema.optional(),
    render: renderSchema.optional(),
    component: z
      .enum(["pipeline", "environment", "evaluation"])
      .default("pipeline"),
    agents: z.number().int().min(1).max(128).default(4),
    episodes: z.number().int().min(1).default(10),
    ticksPerEpisode: z.number().int().min(1).max(100000).default(100),
    tickMs: z.number().int().min(20).max(5000).default(100),
    seed: z.number().int().min(0).max(2147483647).default(42),
    speed: z.number().min(0.25).max(8).default(1),
    generationSeconds: z.number().min(0.1).max(86400).optional(),
    startPaused: z.boolean().default(false),
    preview: z.boolean().optional(),
    setup: agentSetupSchema.optional(),
    inputs: inputConfigSchema.optional(),
    arena: arenaSpecSchema.optional(),
    rules: trainingRulesSchema.optional(),
  })
  .strict()
  .superRefine((spec, ctx) => {
    if (spec.stage === "skill" && !spec.skill)
      ctx.addIssue({
        code: "custom",
        path: ["skill"],
        message: "Choose a skill network and step",
      });
    if (spec.skill) {
      const t = spec.skill;
      if (
        !validLesson(t) || spec.stage !== "skill" ||
        spec.mode !== "minecraft" ||
        spec.backend !== "mineflayer" ||
        !spec.arena ||
        !spec.setup ||
        spec.preview ||
        spec.continuous ||
        spec.component === "environment" ||
        t.population < spec.agents ||
        !!t.source !== (spec.component === "evaluation") ||
        (t.source && t.resume) ||
        (t.transfer && !t.resume)
      )
        ctx.addIssue({
          code: "custom",
          path: ["skill"],
          message: "Incompatible skill session",
        });
    }
    if (spec.episodes > 1_000_000_000 && !((spec.combatFullRunId || spec.skill?.planId) && spec.component === "pipeline"))
      ctx.addIssue({ code: "custom", path: ["episodes"], message: "Runs support at most 1,000,000,000 episodes" });
    if (spec.locomotion && (spec.stage !== "motor" || spec.motor !== "M7" || spec.motorTerrain || spec.motorFullRunId))
      ctx.addIssue({ code: "custom", path: ["locomotion"], message: "Locomotion requires its isolated motor runtime" });
    if ((spec.locomotionFullRunId === undefined) !== (spec.locomotionFullRunStage === undefined) ||
        (spec.locomotionFullRunId && !spec.locomotion))
      ctx.addIssue({ code: "custom", path: ["locomotionFullRunId"], message: "Locomotion Full Run ID and substage require each other" });
    if (spec.stage === "motor" && !spec.motor)
      ctx.addIssue({
        code: "custom",
        path: ["motor"],
        message: "Select a motor session M0â€“M8",
      });
    if (spec.stage === "interaction" && !spec.interaction)
      ctx.addIssue({ code: "custom", path: ["interaction"], message: "Select a Phase 3C targeting or mining session" });
    if (spec.interaction && spec.stage !== "interaction")
      ctx.addIssue({ code: "custom", path: ["interaction"], message: "Interaction session requires the interaction stage" });
    if (spec.stage === "interaction" && (spec.mode !== "minecraft" || !spec.arena || spec.arena.layout !== "individual" || !spec.setup))
      ctx.addIssue({ code: "custom", path: ["arena"], message: "Interaction training requires individual Minecraft arenas and agent setup" });
    if (spec.interactionTransfer && !spec.interactionResume)
      ctx.addIssue({ code: "custom", path: ["interactionTransfer"], message: "Interaction transfer requires a population checkpoint" });
    if ((spec.interactionResume || spec.interactionFullRunId || spec.interactionFullRunStage !== undefined) && spec.stage !== "interaction")
      ctx.addIssue({ code: "custom", path: ["interaction"], message: "Interaction continuation requires the interaction stage" });
    if (spec.motor && spec.stage !== "motor")
      ctx.addIssue({
        code: "custom",
        path: ["motor"],
        message: "Motor session requires the motor stage",
      });
    if(spec.skill?.screenSlots && (spec.stage!=="skill" || spec.component!=="evaluation" ||
      !spec.skill.source || spec.skill.panel!=="screen" || spec.agents%3!==0 ||
      spec.skill.candidate!==spec.skill.screenSlots[0] || new Set(spec.skill.screenSlots).size!==3 ||
      spec.skill.screenSlots.some(slot=>slot>=spec.skill!.population)))
      ctx.addIssue({code:"custom",path:["skill","screenSlots"],message:"Shared screens require three distinct frozen candidates and equal cell counts"});
    if (spec.combatOpponent || spec.combatPanel === "league" || spec.combatPanel === "historical") {
      if (!spec.combatOpponent || !spec.combatDuel || !spec.combatSource || spec.component !== "evaluation" ||
          !["league","historical"].includes(spec.combatPanel ?? "") || spec.episodes % 2 ||
          spec.combatSource === spec.combatOpponent.runId || spec.combatCandidate !== undefined)
        ctx.addIssue({code:"custom",path:["combatOpponent"],message:"League games require two frozen opponents and paired seats"});
    } else if ((spec.combatPanel || spec.combatCandidate !== undefined) &&
        (spec.component !== "evaluation" || !spec.combatSource || spec.combatDuel || spec.continuous))
      ctx.addIssue({code:"custom",path:["combatPanel"],message:"Frozen panels require a saved combat source"});
    if (spec.combatPractice && (!spec.combatFullRunId || spec.component !== "pipeline" || spec.combatDuel))
      ctx.addIssue({code:"custom",path:["combatPractice"],message:"Rehearsal requires a non-duel training stage"});
    if (spec.combatRecall && (!spec.combatResume || spec.component !== "pipeline"))
      ctx.addIssue({code:"custom",path:["combatRecall"],message:"Recall requires a combat population checkpoint"});
    if (spec.stage === "pvp" && !spec.combat)
      ctx.addIssue({
        code: "custom",
        path: ["combat"],
        message: `Select a combat session C0-C${combatSessions.length - 1}`,
      });
    if (spec.combat && spec.stage !== "pvp")
      ctx.addIssue({
        code: "custom",
        path: ["combat"],
        message: "Combat session requires the combat stage",
      });
    if (spec.combatPopulation !== undefined && (spec.stage !== "pvp" ||
      spec.component !== "pipeline" || spec.combatPopulation < spec.agents))
      ctx.addIssue({ code: "custom", path: ["combatPopulation"], message: "Combat population must cover all agents per batch in a training run" });
    if (spec.combatDuel && (spec.stage !== "pvp" || spec.continuous ||
      spec.agents < 2 || spec.agents % 2 ||
      (spec.component === "pipeline" && combatTrialPlan(1, spec.agents, spec.combatPopulation).population % spec.agents) ||
      (spec.combatObjective !== undefined && spec.combatObjective !== "defeat")))
      ctx.addIssue({ code: "custom", path: ["combatDuel"], message: "Duels require defeat mode and a full, even agent batch" });
    if (spec.combatRebatch && (!spec.combatResume || spec.combatTransfer))
      ctx.addIssue({ code: "custom", path: ["combatRebatch"], message: "Changing batch size requires a same-stage combat checkpoint" });
    if (spec.combatTransfer && !spec.combatResume)
      ctx.addIssue({
        code: "custom",
        path: ["combatTransfer"],
        message: "Combat transfer requires a population checkpoint",
      });
    if (spec.combatResume && (spec.stage !== "pvp" || spec.combatSource))
      ctx.addIssue({
        code: "custom",
        path: ["combatResume"],
        message:
          "Combat resume requires the combat stage and cannot use a champion source",
      });
    if (
      (spec.combatFullRunId === undefined) !==
        (spec.combatFullRunStage === undefined) ||
      (spec.combatFullRunId && spec.stage !== "pvp")
    )
      ctx.addIssue({
        code: "custom",
        path: ["combatFullRunId"],
        message: "Combat Full Run ID and stage require each other",
      });
    if (spec.motorSource && spec.stage !== "motor")
      ctx.addIssue({
        code: "custom",
        path: ["motorSource"],
        message: "Motor source requires the motor stage",
      });
    if (spec.motorResume && (spec.stage !== "motor" || spec.motorSource))
      ctx.addIssue({
        code: "custom",
        path: ["motorResume"],
        message:
          "Motor resume requires the motor stage and cannot use a champion source",
      });
    if (spec.motorTransfer && !spec.motorResume)
      ctx.addIssue({ code: "custom", path: ["motorTransfer"],
        message: "Motor transfer requires a population checkpoint" });
    if (spec.motorTransfer && (spec.motor === "M8" || spec.component !== "pipeline"))
      ctx.addIssue({ code: "custom", path: ["motorTransfer"],
        message: "Motor population transfer is for M0-M7 training stages" });
    if (
      (spec.motorFullRunId === undefined) !==
        (spec.motorFullRunStage === undefined) ||
      (spec.motorFullRunId && spec.stage !== "motor")
    )
      ctx.addIssue({
        code: "custom",
        path: ["motorFullRunId"],
        message: "Full Run ID and stage require each other and the motor stage",
      });
    if (
      spec.motorTerrain &&
      (spec.stage !== "motor" ||
        spec.motor !== "M7" ||
        spec.component !== "pipeline" ||
        !!spec.arena ||
        !spec.motorResume ||
        spec.motorTerrain.maxDistance < spec.motorTerrain.minDistance)
    )
      ctx.addIssue({
        code: "custom",
        path: ["motorTerrain"],
        message:
          "Natural terrain training requires an M7 population checkpoint and valid distances",
      });
  })
  .transform((spec) => ({
    ...spec,
    backend:
      spec.backend ??
      (spec.mode === "simulator" ? "simulator" : config.MC_AGENT_BACKEND),
    inputs:
      spec.inputs ??
      (spec.stage === "motor"
        ? motorInputConfig()
        : spec.stage === "pvp"
          ? combatInputConfig()
          : structuredClone(defaultInputConfig)),
    ...(spec.mode === "minecraft" && !spec.rules
      ? { rules: structuredClone(DEFAULT_TRAINING_RULES) }
      : {}),
    ...(spec.mode === "minecraft" && !spec.setup
      ? { setup: structuredClone(DEFAULT_AGENT_SETUP) }
      : {}),
  }));
export function createApp(
  store = new Store(resolve(config.dataDir, "control.sqlite")),
) {
  const app = Fastify({ logger: true, bodyLimit: 32768 });
  const firebase = config.ARCHIVE_PROVIDER === "firebase";
  store.archive.configure(
    firebase
      ? JSON.stringify({
          project: config.FIREBASE_PROJECT_ID,
          bucket: config.FIREBASE_STORAGE_BUCKET,
          prefix: config.FIREBASE_ARCHIVE_PREFIX,
        })
      : undefined,
  );
  const archive = new CloudArchive(
    store.archive,
    firebase
      ? async () => {
          const { createFirebaseArchive } =
            await import("./firebase-archive.js");
          return createFirebaseArchive({
            projectId: config.FIREBASE_PROJECT_ID!,
            bucket: config.FIREBASE_STORAGE_BUCKET!,
            prefix: config.FIREBASE_ARCHIVE_PREFIX,
            artifactDir: config.artifactDir,
          });
        }
      : undefined,
  );
  let runtimeBooting = true;
  const startupAbort = new AbortController();
  let startupTask: Promise<void> | undefined;
  let startupError: string | undefined;
  const server = new MinecraftServer(store, () => {});
  const minecraftReady = () => server.state.status === "running" &&
    !!server.state.setupReady && !!server.state.rulesReady;
  const scheduler = new Scheduler(
    store,
    () => {},
    undefined,
    (id, username, setup) => server.setupAgent(id, username, setup),
    {
      build: (id, runId, arena, agents, combat) =>
        server.prepareArena(id, runId, arena, agents, combat),
      spawn: (id, runId, username, index) =>
        server.spawnArenaAgent(id, runId, username, index),
      cancel: (runId) => server.cancelArena(runId),
      status: (id, runId, operation) => server.combatArenaStatus(id, runId, operation),
    },
    {
      apply: (id, runId, rules, agents) =>
        server.applyTrainingRules(id, runId, rules, agents),
      release: (runId) => server.releaseTrainingRules(runId),
    },
    (run) => !startupAbort.signal.aborted && !runtimeBooting && (run.spec.mode !== "minecraft" ||
      (minecraftReady() && (!run.spec.arena || !!server.state.arenaReady))),
  );
  const simulation = createSimulationRuntime(store, runSchema.parse);
  const schedulerFor = (id: string) =>
    store.getRun(id)?.spec.simulation ? simulation.scheduler : scheduler;
  const trainingRuns = () => store.runs(1000).filter(run => !run.spec.simulation);
  const secondary = config.CONTROL_PORT === 4101;
  const peerData = resolve(config.dataDir, "parallel-3c");
  const paired = () => !secondary && isLoopback(config.CONTROL_HOST) &&
    existsSync(resolve(peerData, "control.sqlite"));
  const slot = createSlot({
    store, scheduler, artifacts: config.artifactDir, data: config.dataDir, maxAgents: config.MAX_AGENTS,
    booting: () => runtimeBooting || fullRunClosing,
    drain: async () => { await Promise.all([lessons.drain(), combatPlans.drain()]); },
    accepts: phase => secondary ? secondaryPhase(phase) : !paired() || !secondaryPhase(phase),
  });
  const rotation = createRotation(store, paired, async (remote, target) => {
    if (!remote) return slot.sync(target);
    const peer = controlConnection({CONTROL_PORT:"4101",DATA_DIR:peerData},root);
    const res = await fetch(peer.origin + "/phase3/rotation/slot", {
      method:"POST", headers:{authorization:"Bearer "+peer.token,"content-type":"application/json"},
      body: JSON.stringify({target}), redirect:"error", signal:AbortSignal.timeout(15000),
    });
    if (!res.ok) throw Error((await res.json()).error ?? "Secondary trainer unavailable");
    return await res.json() as SlotReport;
  });
  const preparation = new ServerPreparation(store, () => {
    if (
      server.hasProcess ||
      ["starting", "running", "stopping"].includes(server.state.status)
    )
      return "Stop Minecraft and wait for its save before preparing the server";
    if (worlds.busy) return "World change in progress";
    if (
      scheduler.hasMinecraftWorkers() ||
      store.queued().some((run) => run.spec.mode === "minecraft")
    )
      return "Cancel active and queued Minecraft runs first";
  });
  const worlds = new WorldManager(
    config.serverDir,
    () => {
      if (preparation.running) return "Server preparation in progress";
      if (
        server.hasProcess ||
        ["starting", "running", "stopping"].includes(server.state.status)
      )
        return "Stop Minecraft and wait for its world save before changing worlds";
      if (
        existsSync(
          resolve(
            config.serverDir,
            "plugins/RLCraftViewerGuard/training-world-rules.yml",
          ),
        )
      )
        return "Start Minecraft to restore interrupted experiment rules before changing worlds";
      if (
        scheduler.hasMinecraftWorkers() ||
        store.queued().some((run) => run.spec.mode === "minecraft")
      )
        return "Finish or cancel active and queued Minecraft runs before changing worlds";
    },
    (message) =>
      store.log({ at: Date.now(), level: "info", source: "worlds", message }),
  );

  async function enqueue(
    spec: ReturnType<typeof runSchema.parse>,
    expectedGeneration?: string,
    expectedBackendRevision?: string,
    assignment?: import("../../../packages/core/src/curriculum.js").Assignment,
  ) {
    if (spec.speedrun) {
      throw Error("Consistent full-game finishes are required. Select a qualified agent in Phase 12 to start speed training");
    }
    if (spec.mode === "minecraft")
      assertPlanOwner(spec.skill?.planId, spec.stage === "pvp" ? spec.combatFullRunId : undefined);
    if (spec.skill && !assignment) {
      assertSkillIdle(spec.skill.planId);
      if (spec.stage === "skill") {
        const fixture = skillFixture(
          savedSession(spec.skill),
          spec.seed,
          1,
          spec.agents,
          spec.component === "evaluation",
        );
        if (
          !(await interactionWorldState()).ready ||
          JSON.stringify(spec.arena) !==
            JSON.stringify(arenaSpecSchema.parse(fixture.arena)) ||
          JSON.stringify(spec.setup) !==
            JSON.stringify(agentSetupSchema.parse(fixture.setup))
        )
          throw new Error(
            "Generalists require the managed skill world, arena and loadout",
          );
        if (spec.skill.resume || spec.skill.source)
          new MotorNeat(
            {
              ...spec,
              motorResume: spec.skill.resume,
              motorTransfer: spec.skill.transfer,
              motorSource: spec.skill.source,
            },
            config.artifactDir,
          );
      }
    }
    if(retiredStage(spec.stage)) throw Error(retiredMessage);
    if (spec.stage === "pvp") {
      const activePlan = store
        .combatFullRuns(1000)
        .find((plan) => ["running", "paused"].includes(plan.status));
      if (activePlan && spec.combatFullRunId !== activePlan.id)
        throw new Error(
          "A Combat Full Run is active; pause or stop it before starting a separate combat run",
        );
      if (
        spec.mode !== "minecraft" ||
        (spec.component !== "pipeline" && spec.component !== "evaluation") ||
        (spec.component === "evaluation" && (!!spec.combatSource === !!spec.combatBaseline || spec.combatResume || spec.continuous)) ||
        (spec.component !== "evaluation" && spec.combatBaseline) ||
        (spec.combatDuel && spec.rules?.pvp !== true) ||
        spec.backend !== "mineflayer" ||
        !spec.combat ||
        JSON.stringify(spec.arena) !==
          JSON.stringify((spec.combatDuel ? combatDuelArena : combatArena)(spec.combat, spec.seed)) ||
        JSON.stringify(spec.setup) !== JSON.stringify(combatSetup(spec.combat))
      )
        throw new Error(
          "Combat training requires its managed Minecraft arena, loadout, and Mineflayer combat controls",
        );
      if (
        store
          .runs(1000)
          .some(
            (run) =>
              run.spec.mode === "minecraft" &&
              ["queued", "running", "paused", "pausing"].includes(run.status),
          )
      )
        throw new Error(
          "Combat sessions run alone; finish or cancel the active Minecraft run",
        );
      const context = await worlds.context();
      const catalog = await worlds.catalog();
      const profile = catalog.profiles.find(
        (entry) => entry.id === catalog.active?.profileId,
      );
      if (
        profile?.name !== "MLCraft Combat Superflat" ||
        context?.settings.type !== "flat"
      )
        throw new Error(
          "Prepare the dedicated combat world before starting combat training",
        );
      if (spec.component === "evaluation" && spec.combatSource) {
        const source = store.getRun(spec.combatSource);
        if (!source || source.spec.stage !== "pvp" || source.spec.skill || source.spec.component !== "pipeline")
          throw new Error("Select a combat training checkpoint");
        const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, source.id, "checkpoint.json"), "utf8"));
        if (checkpoint.resumeState?.hasChampion !== true)
          throw new Error("The selected checkpoint has no evaluated champion");
        new CombatNeat(spec, config.artifactDir);
      }
      if (spec.combatResume) {
        const previous = store.getRun(spec.combatResume);
        if (
          !previous ||
          !["completed", "interrupted", "failed", "cancelled"].includes(
            previous.status,
          ) ||
          previous.spec.stage !== "pvp" ||
          previous.spec.skill ||
          previous.spec.component !== "pipeline" ||
          combatTrialPlan(1, previous.spec.agents, previous.spec.combatPopulation).population !==
            combatTrialPlan(1, spec.agents, spec.combatPopulation).population ||
          previous.spec.seed !== spec.seed ||
          previous.spec.backend !== spec.backend ||
          (!spec.combatTransfer &&
            ((!spec.combatRebatch && previous.spec.agents !== spec.agents) || previous.spec.combat !== spec.combat ||
              !!previous.spec.continuous !== !!spec.continuous ||
              !!previous.spec.combatDuel !== !!spec.combatDuel ||
              (previous.spec.combatObjective ?? "defeat") !== (spec.combatObjective ?? "defeat") ||
              previous.spec.ticksPerEpisode !== spec.ticksPerEpisode ||
              previous.spec.tickMs !== spec.tickMs ||
              JSON.stringify(previous.spec.arena) !==
                JSON.stringify(spec.arena)))
        )
          throw new Error(
            "Combat continuation requires a compatible complete population checkpoint",
          );
        const checkpoint = JSON.parse(
          await readFile(
            resolve(config.artifactDir, previous.id, "checkpoint.json"),
            "utf8",
          ),
        );
        const completed = spec.combatTransfer
          ? checkpoint.generation *
            combatTrialPlan(1, spec.agents, spec.combatPopulation).episodesPerEvolution
          : spec.combatRebatch
            ? combatRebatchEpisode(checkpoint.episode, checkpoint.generation, previous.spec.agents, spec.agents,
              combatTrialPlan(1, spec.agents, spec.combatPopulation).population, spec.combatDuel || spec.continuous)
            : checkpoint.episode;
        if (
          checkpoint.kind !== "neat-rl" ||
          !checkpoint.resumeState ||
          !Number.isSafeInteger(completed) ||
          completed >= spec.episodes
        )
          throw new Error(
            "Combat checkpoint or requested continuation is invalid",
          );
        new CombatNeat(spec, config.artifactDir);
      }
    }
    const backend = (await backendRegistry).select(spec, config.MC_VERSION);
    if (backend.descriptor.id === "mineflayer") {
      const current = (await loadBackendRegistry(
        config.AGENT_BACKENDS_FILE ? resolve(root, config.AGENT_BACKENDS_FILE) : undefined,
        config.MC_AGENT_BACKEND,
      )).select(spec, config.MC_VERSION);
      if (current.revision !== backend.revision)
        throw new Error("Mineflayer backend source changed while control was running. Restart the control service before starting or resuming training.");
    }
    if (backend.descriptor.id === "fabric") {
      if (config.MC_AUTH !== "offline")
        throw new Error(
          "Fabric clients currently require offline training-server authentication",
        );
      if (spec.agents > config.MAX_RENDER_CLIENTS)
        throw new Error(
          `Rendered agent count exceeds renderer capacity ${config.MAX_RENDER_CLIENTS}`,
        );
      if (fabricPreparation.running)
        throw new Error("Fabric client preparation is still running");
      await readFabricManifest(fabricRoot(config.dataDir)).catch((error) => {
        throw new Error(
          `Prepare Fabric clients before creating this run. ${error.message}`,
        );
      });
    }
    if (expectedBackendRevision && backend.revision !== expectedBackendRevision)
      throw new Error(
        "This run's backend has changed. Create a new run with the current backend rather than rerunning with different client behavior.",
      );
    validateArenaRun(spec);
    if (
      spec.arena &&
      (!isLoopback(config.MC_HOST) ||
        server.state.status !== "running" ||
        !server.state.arenaReady)
    )
      throw new Error(
        "Training arenas require the managed Minecraft server's arena plugin. Prepare/update server, then start Minecraft.",
      );
    if (spec.mode === "minecraft" && worlds.busy)
      throw new Error("World change in progress");
    if (spec.mode === "minecraft" && preparation.running)
      throw new Error("Server preparation in progress");
    if (
      spec.mode === "minecraft" &&
      spec.setup &&
      (!isLoopback(config.MC_HOST) ||
        server.state.status !== "running" ||
        !server.state.setupReady ||
        !server.state.rulesReady)
    )
      throw new Error(
        "Minecraft agent spawning and generation resets require the managed server's training plugin. Use Prepare/update server, then Start server before launching a run.",
      );
    const world =
      spec.mode === "minecraft" && isLoopback(config.MC_HOST)
        ? await worlds.context()
        : undefined;
    if (spec.mode === "minecraft" && worlds.busy)
      throw new Error("World change in progress");
    if (spec.mode === "minecraft" && preparation.running)
      throw new Error("Server preparation in progress");
    if (expectedGeneration && world?.generationId !== expectedGeneration)
      throw new Error(
        "Select this run's recorded world generation before rerunning it",
      );
    if (spec.mode === "minecraft") arenaConflict(spec, trainingRuns());
    validateRulesCompatibility(spec, trainingRuns());
    if(assignment){
      assertSkillIdle();
      if(!world||!(await interactionWorldState(curriculumWorld)).ready)throw Error("Prepare the Phase 9 world");
    }
    // Direct combat launches and checkpoint continuations need the same durable
    // owner as the curriculum launcher. Frozen evaluations remain finite.
    if (spec.stage === "pvp" && spec.component === "pipeline" && spec.combat &&
        !spec.combatFullRunId && !assignment) {
      const id = randomUUID();
      const { episodesPerEvolution: length } = combatTrialPlan(1, spec.agents, spec.combatPopulation);
      const first: CombatFullRunStage = {
        session: spec.combat, agents: spec.agents, population: spec.combatPopulation,
        seed: spec.seed, tickMs: spec.tickMs, ticksPerEpisode: spec.ticksPerEpisode,
        duel: spec.combatDuel, continuous: spec.continuous, objective: spec.combatObjective,
        startEpisode: 0, episodes: spec.continuous ? length : spec.episodes, runIds: [],
      };
      const stages = [first];
      if (!first.continuous) {
        for (const session of combatCatalogAfter(first.session))
          stages.push({ ...first, session: session.id, duel: false, objective: undefined,
            startEpisode: undefined, episodes: length, runIds: [] });
        stages.push(catalogMixedStage(stages.at(-1)!));
      }
      const run = scheduler.enqueue({ ...spec, combatFullRunId: id, combatFullRunStage: 0 }, world, backend);
      first.runIds.push(run.id);
      const now = new Date().toISOString();
      saveCombatFullRun({
        id, status: spec.startPaused ? "paused" : "running", curriculum: "catalog",
        stageIndex: 0, stages, sourceRunId: spec.combatResume, createdAt: now, updatedAt: now,
      });
      return run;
    }
    return scheduler.enqueue({...spec,...(assignment?{curriculum:assignment}:{})}, world, backend);
  }
  store.recover();
  app.addHook("onReady", async () => {
    await backendRegistry;
  });
  app.addHook("onRequest", async (req, reply) => {
    if (req.url === "/health") return;
    const supplied = Buffer.from(String(req.headers.authorization ?? ""));
    const expected = Buffer.from(`Bearer ${token}`);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      return reply.code(401).send({ error: "Unauthorized" });
    const route=req.url.split("?")[0];
    if (req.method==="POST" && slot.reserved() &&
        /^\/(?:phase3[a-l]?\/|runs(?:\/|$)|server\/|worlds(?:\/|$)|runtime\/recover|curriculum\/)/.test(route) &&
        !route.startsWith("/phase3/rotation") && !/^\/runs\/[^/]+\/(watch|agents\/)/.test(route))
      return reply.code(409).send({error:"Stop breadth-first training before changing this server or its plans."});
  });
  if (secondary) {
    app.post("/phase3/rotation/slot", async req => {
      const {target}=z.object({target:z.enum([...rotationPhases,"hold","release"])}).parse(req.body);
      return slot.sync(target);
    });
  } else {
    app.get("/phase3/rotation", async () => rotation.status());
    app.post("/phase3/rotation", async req => {
      const {action, settings, phase}=z.object({
        action:z.enum(["start","pause","resume","next","stop","configure","retry"]),
        phase:z.enum(rotationPhases).optional(),
        settings:z.object({minutes:z.number().int().min(1).max(1440),parallel:z.union([z.literal(1),z.literal(2)])}).optional(),
      }).strict().parse(req.body);
      return rotation.command(action,settings,phase);
    });
  }
  app.setErrorHandler((err, _req, reply) => {
    const error = err as Error;
    if (error instanceof z.ZodError)
      return reply.code(400).send({
        error: error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      });
    reply.code(400).send({ error: error.message });
  });
  function selectorCheckpoints() {
    const models = store.curriculumRecords<import("../../../packages/core/src/skill-selector.js").SelectorJob>("selector")
      .filter(j => j.kind === "skill-selector" && j.status === "completed");
    return {
      phase7aCheckpoint: models.find(j => j.method !== "reinforce")?.id,
      phase7bCheckpoint: models.find(j => j.stage === "7B")?.id,
      phase12Checkpoint: models.find(j => j.stage === "12")?.id,
      phase10Checkpoint: models.find(j => j.method === "reinforce" && j.stage !== "7B" && j.stage !== "12")?.id,
    };
  }
  const snapshot = (): Snapshot => ({
    ...selectorCheckpoints(),
    runs: store.dashboardRuns(),
    agents: store.agents(),
    metrics: store.metrics(),
    hostMetrics: store.hostMetrics(),
    logs: store.logs(),
    server: server.state,
    preparation: preparation.state,
    archive: archive.snapshot(),
    stages,
    capacity: scheduler.capacity(),
  });
  app.get("/health", async () => ({
    status: "ok",
    service: "rlcraft-control",
  }));
  app.get("/snapshot", async () => snapshot());
  app.get("/runtime", async () => ({
    booting: runtimeBooting,
    error: startupError,
    minecraftAutostart: config.MC_AUTOSTART,
    recoveryMode: config.RUN_RECOVERY,
    recovery: store.recoveryRuns().map(({ id, recovery }) => ({ id, ...recovery })),
  }));
  app.post("/runtime/recover", async () => {
    if (startupTask || startupAbort.signal.aborted) throw new Error("Runtime startup or shutdown is already in progress");
    for (const run of store.recoveryRuns()) {
      if (run.recovery?.status === "blocked") {
        run.recovery = { ...run.recovery, status: "pending", reason: undefined };
        store.saveRun(run);
      }
    }
    startRuntime(true);
    return { booting: true };
  });
  registerAnalytics(app, config);
  const datasets = new DatasetManager(
    resolve(config.artifactDir, "datasets"),
    root,
    config.PYTHON_PATH,
  );
  app.get("/datasets", async () => datasets.snapshot());
  const recordings=observationCollection(config.artifactDir);
  const recordingWorld = (id: string) => {
    const snapshot=recordings.saved.get(id)??recordings.find(id);
    if(snapshot) return {world:snapshot.world, capture:true as const};
    const run = store.getRun(id);
    return run?.spec.inputs?.record && eligibleRecording(run) && ["completed", "cancelled", "interrupted"].includes(run.status)
      ? run.world?.generationId : undefined;
  };
  app.get("/perception/recordings", async () => [
    ...recordings.list(),
    ...store.runs(10000)
      .filter(r => r.spec.inputs?.record && eligibleRecording(r) && ["completed","cancelled","interrupted"].includes(r.status) && hasJournal(config.artifactDir,r.id))
      .map(r => ({id:r.id,world:r.world!.generationId,backend:r.spec.backend,stage:r.spec.stage}))
  ]);
  app.post("/perception/recordings", async req=>{
    const {runId,username}=z.object({runId:z.uuid(),username:z.string().min(1).max(64)}).strict().parse(req.body);
    const run=store.getRun(runId);
    if(!run)throw Error("Unknown run");
    const valid=()=>{
      const current=store.getRun(runId);
      return current?.status==="running" && current.episode===run.episode &&
        current.world?.generationId===run.world?.generationId &&
        store.agents(runId).some(a=>a.username===username && a.status==="active");
    };
    return recordings.capture(run,username,()=>schedulerFor(runId).observeAgent(runId,username),valid);
  });
  app.post("/perception/:id/predict", async req => {
    const {id}=z.object({id:z.uuid()}).parse(req.params);
    const {runId,username}=z.object({runId:z.uuid(),username:z.string().min(1).max(64)}).strict().parse(req.body);
    const {perception}=phaseTraining();
    const model=perception.snapshot().jobs.find(j=>j.id===id);
    const run=store.getRun(runId);
    if(!model?.stage || model.status!=="completed" || run?.status!=="running" || run.spec.mode!=="minecraft")
      throw new Error("Select a completed model and an active Minecraft run");
    const frames=[];
    for (let i=0;i<(model.stage==="2g"?(model.window??3):1);i++){
      if(i) await new Promise(resolve=>setTimeout(resolve,200));
      const frame=await schedulerFor(runId).observeAgent(runId,username);
      if(store.getRun(runId)?.episode!==run.episode || !store.agents(runId).some(a=>a.username===username && a.status==="active"))
        throw new Error("Agent or episode changed during observation");
      frames.push({at:frame.at,tick:frame.tick,channels:frame.channels});
    }
    return perception.predict(id,frames);
  });
  const segmentation = new SegmentationManager(resolve(config.artifactDir, "segmentation"), root, config.PYTHON_PATH);
  app.get("/segmentation", async () => segmentation.snapshot());
  app.post("/segmentation/datasets", async (req) => segmentation.start("dataset", req.body));
  app.post("/segmentation/models", async (req) => segmentation.start("model", req.body));
  app.post("/segmentation/:id/cancel", async (req) => segmentation.cancel((req.params as { id: string }).id));
  app.get("/segmentation/:id/artifacts/:file", async (req, reply) => {
    const { id, file } = req.params as { id: string; file: string };
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    return reply.send(createReadStream(segmentation.artifact(id, file)));
  });
  const goalModels = new GoalModelManager(
    resolve(config.artifactDir, "goal-models"),
    root,
    config.PYTHON_PATH,
    datasets,
  );
  const phaseTraining = registerPhaseTraining(app,root,config.artifactDir,config.PYTHON_PATH,recordingWorld,{goals:goalModels,datasets},false,()=>store.curriculumRecords("run"));
  const closePlanning=registerPlanning(app,store,scheduler,goalModels,root,config.artifactDir,config.PYTHON_PATH);
  const validateGoal = liveValidator(store, scheduler, goalModels);
  app.post("/goal-models/:id/validate", async req =>
    validateGoal((req.params as {id:string}).id, req.body));
  app.get("/goal-models/:id/validation", async req =>
    store.goalValidations(goalModels.get((req.params as {id:string}).id).id));
  app.get("/goal-models", async () => goalModels.snapshot());
  app.get("/goal-models/:id/review", async req => goalModels.review((req.params as {id:string}).id));
  app.get("/goal-models/:id/challenge/:index", async req => {
    const {id,index} = z.object({id:z.uuid(), index:z.coerce.number().int().min(1).max(1024)}).parse(req.params);
    return goalModels.review(id,index);
  });
  app.post("/goal-models/:id/reload", async (req) =>
    goalModels.reload((req.params as { id: string }).id),
  );
  app.post("/goal-models", async (req) => goalModels.start(req.body));
  app.post("/goal-models/:id/cancel", async (req) =>
    goalModels.cancel((req.params as { id: string }).id),
  );
  app.post("/goal-models/:id/rerun", async (req) =>
    goalModels.rerun((req.params as { id: string }).id),
  );
  app.post("/goal-models/:id/predict", async (req) =>
    goalModels.predict((req.params as { id: string }).id, req.body),
  );
  app.get("/goal-models/:id/artifacts/:file", async (req, reply) => {
    const { id, file } = req.params as { id: string; file: string };
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    reply.type(
      file.endsWith(".json")
        ? "application/json"
        : file.endsWith(".jsonl")
          ? "application/x-ndjson"
          : "application/octet-stream",
    );
    return reply.send(createReadStream(goalModels.artifact(id, file)));
  });
  app.get("/datasets/:id/examples", async (req) =>
    datasets.examples((req.params as { id: string }).id, req.query),
  );
  app.post("/datasets", async (req) => datasets.start(req.body));
  app.post("/datasets/:id/rerun", async (req) =>
    datasets.rerun((req.params as { id: string }).id),
  );
  app.post("/datasets/:id/cancel", async (req) =>
    datasets.cancel((req.params as { id: string }).id),
  );
  app.get("/datasets/:id/artifacts/:file", async (req, reply) => {
    const { id, file } = req.params as { id: string; file: string };
    const path = datasets.artifact(id, file);
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    reply.type(
      file.endsWith(".csv")
        ? "text/csv"
        : file.endsWith(".jsonl")
          ? "application/x-ndjson"
          : "application/json",
    );
    return reply.send(createReadStream(path));
  });
  app.get("/progress", async (req) => {
    const query = z
      .object({ runId: z.uuid().optional() })
      .strict()
      .parse(req.query);
    return {
      catalog: progressionCatalog,
      configuredVersion: config.MC_VERSION,
      supportedVersion:
        config.MC_VERSION === progressionCatalog.minecraftVersion,
      attributionReady: !!server.state.progressReady,
      scope: query.runId ? "run" : "all-runs",
      ...(query.runId ? { runId: query.runId } : {}),
      ...store.trainingProgress(query.runId),
    };
  });
  const inputPreparation = new ServerPreparation(
    store,
    () => undefined,
    "prepare-input-assets.ts",
  );
  app.get("/backends", async () => ({
    defaultMinecraft: config.MC_AGENT_BACKEND,
    backends: (await backendRegistry).list(),
  }));
  const fabricPreparation = new ServerPreparation(
    store,
    () =>
      scheduler.hasFabricWorkers()
        ? "Finish or cancel Fabric runs before updating client artifacts"
        : undefined,
    "prepare-fabric-client.ts",
    1200000,
  );
  app.get("/clients", async () => {
    let ready = false,
      reason = "";
    try {
      await readFabricManifest(fabricRoot(config.dataDir));
      ready = true;
    } catch (error) {
      reason = (error as Error).message;
    }
    return {
      ready,
      reason,
      preparation: fabricPreparation.state,
      maxClients: config.MAX_RENDER_CLIENTS,
      activeClients: scheduler.renderClients(),
      version: "1.18.1",
    };
  });
  app.post("/clients/prepare", async () => fabricPreparation.start());
  app.get("/inputs", async () => ({
    catalog: inputCatalog,
    defaults: defaultInputConfig,
    preparation: inputPreparation.state,
  }));
  app.post("/inputs/prepare", async () => inputPreparation.start());
  app.get("/inputs/catalog.json", async (req, reply) => {
    reply.header(
      "content-disposition",
      'attachment; filename="agent-inputs.catalog.json"',
    );
    return protocolCatalog(config.MC_VERSION);
  });
  app.get("/runs/:id/agents/:username/inputs", async (req) => {
    const { id, username } = req.params as { id: string; username: string };
    const frame = await schedulerFor(id).observeAgent(id, username);
    const agent = store.agents(id).find(a => a.username === username);
    const run = store.getRun(id);
    if (!agent || agent.status !== "active" || run?.spec.mode !== "minecraft") return frame;
    const reset = run.spec.arena?.resetEachEpisode;
    const milestones = store.goalEvidence(agent)
      .filter(r => !reset || r.episode === run.episode).map(r => r.milestoneId);
    const goalMemory = rememberGoals(frame, reset ? run.episode : 0, milestones, store.goalMemory(agent));
    if ((store.goalMemory(agent)?.at ?? 0) < frame.at) store.saveGoalMemory(agent, goalMemory);
    return { ...frame, goalMemory };
  });
  app.get("/runs/:id/agents/:username/terrain/:layer", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const { id, username, layer } = z.object({
      id: z.uuid(),
      username: z.string().regex(/^rl_[a-f0-9]{6}_\d{1,3}$/),
      layer: z.enum(["surface", "underground"]),
    }).parse(req.params);
    const frame = await schedulerFor(id).viewTerrain(id, username, layer);
    return frame ? { status: "ready", frame } : { status: "unavailable" };
  });
  app.get("/runs/:id/agents/:username/feed", async (req, reply) => {
    reply.header("cache-control", "no-store");
    const { id, username } = z
      .object({
        id: z.uuid(),
        username: z.string().regex(/^rl_[a-f0-9]{6}_\d{1,3}$/),
      })
      .parse(req.params);
    const frame = await schedulerFor(id).viewAgent(id, username);
    return frame
      ? { status: "ready", frame }
      : {
          status: "unavailable",
          reason:
            "No fresh rendered frame is available for this agent. Use the Fabric client backend.",
        };
  });
  app.get("/runs/:id/agents/:username/sound", async (req) => {
    const { id, username } = z
      .object({
        id: z.uuid(),
        username: z.string().regex(/^rl_[a-f0-9]{6}_\d{1,3}$/),
      })
      .parse(req.params);
    return schedulerFor(id).soundAgent(id, username);
  });
  app.post("/runs/:id/agents/:username/sound", async (req) => {
    const { id, username } = z
      .object({
        id: z.uuid(),
        username: z.string().regex(/^rl_[a-f0-9]{6}_\d{1,3}$/),
      })
      .parse(req.params);
    const { muted } = z.object({ muted: z.boolean() }).strict().parse(req.body);
    return schedulerFor(id).soundAgent(id, username, muted);
  });
  app.post(
    "/runs/:id/agents/:username/capture",
    { bodyLimit: 1100000 },
    async (req) => {
      const { id, username } = req.params as { id: string; username: string };
      return schedulerFor(id).observeAgent(
        id,
        username,
        captureSchema.parse(req.body),
      );
    },
  );
  const models = new ModelCatalog();
  app.get("/models", async () => ({
    stages,
    codeVersion: await modelCodeVersion(),
  }));
  app.get("/models/stage/:stage", async (req, reply) => {
    const stage = (req.params as { stage: string }).stage;
    const item = stages.find((entry) => entry.id === stage);
    if (!item) return reply.code(404).send({ error: "Unknown training stage" });
    return models.preview(
      item.id,
      (req.query as { fresh?: string }).fresh === "1",
    );
  });
  app.get("/models/run/:id", async (req, reply) => {
    const id = (req.params as { id: string }).id;
    if (!z.string().uuid().safeParse(id).success || !store.getRun(id))
      return reply.code(404).send({ error: "Run not found" });
    const current = schedulerFor(id).modelSnapshot(id);
    if (current) return current;
    try {
      return JSON.parse(
        await readFile(resolve(config.artifactDir, id, "models.json"), "utf8"),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return reply.code(404).send({
      error:
        "No model inspection yet. Start a new run; older runs have no model snapshot.",
    });
  });
  app.get("/models/run/:id/variant/:fingerprint", async (req, reply) => {
    const { id, fingerprint } = req.params as { id: string; fingerprint: string };
    if (!z.string().uuid().safeParse(id).success || !store.getRun(id) || !/^[a-f0-9]{64}$/.test(fingerprint))
      return reply.code(404).send({ error: "Model variant not found" });
    try {
      const detail = JSON.parse(await readFile(resolve(config.artifactDir, id, "models-detail.json"), "utf8")) as import("@mlcraft/core").ModelSnapshot;
      const variant = detail.variants.find((entry) => entry.fingerprint === fingerprint);
      if (variant) return variant.inspection;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return reply.code(404).send({ error: "Model variant not found" });
  });
  app.post("/archive/sync", async () => {
    if (!firebase)
      throw new Error(
        "Firebase archiving is disabled. Configure it on the control service first.",
      );
    void archive.sync(true);
    return archive.snapshot();
  });
  app.get("/agent-presets", async () => ({
    presets: store.presets(),
    items: itemCatalog,
    version: "1.18.1",
  }));
  app.get("/arena-presets", async () => ({
    presets: store.arenaPresets(),
    blocks: arenaBlockCatalog,
    items: itemCatalog,
    version: "1.18.1",
  }));
  app.post("/arena-presets", async (req) => {
    if (store.arenaPresets().length >= 100)
      throw new Error("Arena preset limit reached (100)");
    const input = arenaPresetSchema.parse(req.body),
      now = new Date().toISOString();
    const preset = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    store.saveArenaPreset(preset);
    return preset;
  });
  app.post("/arena-presets/:id", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params),
      current = store.arenaPreset(id);
    if (!current) throw new Error("Arena preset not found");
    const preset = {
      ...current,
      ...arenaPresetSchema.parse(req.body),
      updatedAt: new Date().toISOString(),
    };
    store.saveArenaPreset(preset);
    return preset;
  });
  app.post("/arena-presets/:id/delete", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    if (!store.arenaPreset(id)) throw new Error("Arena preset not found");
    store.deleteArenaPreset(id);
    return { deleted: true };
  });
  app.post("/agent-presets", async (req) => {
    if (store.presets().length >= 100)
      throw new Error("Agent preset limit reached (100)");
    const input = agentPresetSchema.parse(req.body);
    const now = new Date().toISOString();
    const preset = {
      ...input,
      id: randomUUID(),
      createdAt: now,
      updatedAt: now,
    };
    store.savePreset(preset);
    return preset;
  });
  app.post("/agent-presets/:id", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const current = store.getPreset(id);
    if (!current) throw new Error("Agent preset not found");
    const preset = {
      ...current,
      ...agentPresetSchema.parse(req.body),
      updatedAt: new Date().toISOString(),
    };
    store.savePreset(preset);
    return preset;
  });
  app.post("/agent-presets/:id/delete", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    if (!store.getPreset(id)) throw new Error("Agent preset not found");
    store.deletePreset(id);
    return { deleted: true };
  });
  app.get("/runs/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const run = store.getRun(id);
    if (!run) return reply.code(404).send({ error: "Run not found" });
    return {
      run,
      agents: store.agents(id),
      metrics: store.metrics(id, 1000),
      logs: store.logs(id, 500),
    };
  });
  for(const stage of ["phase3a","phase3b","phase3c"]){
    for(const path of ["world","sessions","resume","full-runs","full-runs/:id/:action",...(stage==="phase3a"?["terrain-runs","terrain-runs/:id/:action"]:[])])
      app.post("/"+stage+"/"+path,async(_,reply)=>reply.code(410).send({error:retiredMessage}));
  }
  app.get("/phase3a/full-runs", async()=>store.motorFullRuns());
  app.get("/phase3a/terrain-runs",async()=>store.motorTerrainRuns());
  app.get("/phase3b/full-runs",async()=>store.locomotionFullRuns());
  app.get("/phase3c/full-runs",async()=>store.interactionFullRuns());
  app.get("/phase3b/sessions",async()=>locomotionSessions);
  app.get("/phase3b/saved-models", async () => {
    const runs = store
      .runs(100000)
      .filter(
        (r) =>
          r.spec.stage === "motor" &&
          r.spec.component === "pipeline" &&
          ["completed","cancelled","failed","interrupted"].includes(r.status),
      );
    const sources = await Promise.all(
      runs.map(async (r) => {
        try {
          return (
            await stat(resolve(config.artifactDir, r.id, "checkpoint.json"))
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
  app.post("/runs", async (req, reply) => {
    if(retiredStage((req.body as {stage?:string})?.stage))return reply.code(410).send({error:retiredMessage});
    const spec=runSchema.parse(req.body);
    if(spec.skill)throw new Error("Use the managed Phase 3 skill launcher");
    return reply.code(201).send(await enqueue(spec));
  });
  app.post("/phase0/preview", async (req, reply) => {
    const existing = store
      .runs(1000)
      .find(
        (run) =>
          run.spec.preview &&
          ["queued", "running", "paused", "pausing"].includes(run.status),
      );
    if (existing) return existing;
    const { backend } = z
      .object({
        backend: z.enum(["mineflayer", "fabric"]).default("mineflayer"),
      })
      .strict()
      .parse(req.body ?? {});
    const spec = runSchema.parse({
      stage: "movement",
      mode: "minecraft",
      backend,
      component: "environment",
      agents: 1,
      episodes: 1,
      ticksPerEpisode: 1,
      tickMs: 1000,
      seed: 42,
    });
    return reply.code(201).send(await enqueue({ ...spec, preview: true }));
  });
  const motorWorldName = "MLCraft Motor Superflat";
  async function motorWorldState() {
    const catalog = await worlds.catalog();
    const profile = catalog.profiles.find(
      (profile) => profile.id === catalog.active?.profileId,
    );
    const generation = profile?.generations.find(
      (generation) => generation.id === catalog.active?.generationId,
    );
    const ready =
      profile?.name === motorWorldName &&
      generation?.settings.type === "flat" &&
      server.state.status === "running" &&
      !!server.state.arenaReady;
    return {
      ready,
      profile: profile?.name,
      server: server.state.status,
      reason: ready
        ? ""
        : profile?.name !== motorWorldName
          ? "Prepare the dedicated motor superflat world"
          : server.state.status !== "running"
            ? "Start the Minecraft server"
            : "Arena plugin is unavailable",
    };
  }
  app.get("/phase3a/world", motorWorldState);
  const combatWorldName = "MLCraft Combat Superflat";
  async function combatWorldState() {
    const catalog = await worlds.catalog();
    const profile = catalog.profiles.find(
      (entry) => entry.id === catalog.active?.profileId,
    );
    const generation = profile?.generations.find(
      (entry) => entry.id === catalog.active?.generationId,
    );
    const ready =
      profile?.name === combatWorldName &&
      generation?.settings.type === "flat" &&
      server.state.status === "running" &&
      !!server.state.arenaReady;
    return {
      ready,
      profile: profile?.name,
      server: server.state.status,
      reason: ready
        ? ""
        : profile?.name !== combatWorldName
          ? "Prepare the dedicated combat world"
          : server.state.status !== "running"
            ? "Start the Minecraft server"
            : "Arena plugin is unavailable",
    };
  }
  let combatWorldPreparation: Promise<void> | undefined;
  async function prepareCombatWorld(combatFullRunId?: string) {
    assertPlanOwner(undefined, combatFullRunId);
    if ((await combatWorldState()).ready) return;
    if (combatWorldPreparation) return combatWorldPreparation;
    combatWorldPreparation = (async () => {
      if (
        scheduler.hasMinecraftWorkers() ||
        store.queued().some((run) => run.spec.mode === "minecraft")
      )
        throw new Error(
          "Finish or stop active Minecraft training before preparing the combat world",
        );
      const interruptedRules = resolve(config.serverDir, "plugins/RLCraftViewerGuard/training-world-rules.yml");
      if (existsSync(interruptedRules) && server.state.status !== "running") await server.start();
      const recoveryDeadline = Date.now() + 90000;
      while (existsSync(interruptedRules) && Date.now() < recoveryDeadline) {
        if (server.state.status === "failed") throw new Error("Minecraft could not start to restore interrupted combat rules");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      if (existsSync(interruptedRules)) throw new Error("Interrupted Minecraft rules could not be restored");
      if (server.state.status === "running") await server.stop();
      const catalog = await worlds.catalog();
      const existing = catalog.profiles.find(
        (profile) => profile.name === combatWorldName,
      );
      if (existing)
        await worlds.activate(existing.id, existing.generations[0].id);
      else
        await worlds.create({
          name: combatWorldName,
          settings: {
            type: "flat",
            seed: "27182818",
            difficulty: "easy",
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
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        if ((await combatWorldState()).ready) return;
        if (server.state.status === "failed")
          throw new Error("Combat world server failed to start");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error("Combat world server did not become ready");
    })().finally(() => {
      combatWorldPreparation = undefined;
    });
    return combatWorldPreparation;
  }
  app.get("/phase3d/world", combatWorldState);
  app.post("/phase3d/world", async () => {
    await prepareCombatWorld();
    return combatWorldState();
  });
  const interactionWorldName = "MLCraft Interaction Superflat";
  const curriculumWorld="MLCraft Curriculum Superflat";
  async function interactionWorldState(targetWorld=interactionWorldName) {
    const catalog = await worlds.catalog();
    const profile = catalog.profiles.find((entry) => entry.id === catalog.active?.profileId);
    const generation = profile?.generations.find((entry) => entry.id === catalog.active?.generationId);
    const ready = profile?.name === targetWorld &&
      generation?.settings.type === "flat" &&
      server.state.status === "running" && !!server.state.arenaReady;
    return {
      ready,
      profile: profile?.name,
      server: server.state.status,
      reason: ready ? "" : profile?.name !== targetWorld
        ? "Prepare the dedicated interaction world"
        : server.state.status !== "running" ? "Start the Minecraft server"
          : "Arena plugin is unavailable",
    };
  }
  let interactionWorldPreparation: Promise<void> | undefined;
  async function prepareInteractionWorld(targetWorld=interactionWorldName,planId?:string) {
    assertPlanOwner(planId);
    if ((await interactionWorldState(targetWorld)).ready) return;
    if (interactionWorldPreparation) return interactionWorldPreparation;
    interactionWorldPreparation = (async () => {
      if (
        scheduler.hasMinecraftWorkers() ||
        store.queued().some((run) => run.spec.mode === "minecraft") ||
        store.combatFullRuns(1000).some((plan) => plan.status === "running")
      )
        throw new Error("Finish or stop active Minecraft training before preparing the interaction world");
      if (server.state.status === "running") await server.stop();
      const catalog = await worlds.catalog();
      const existing = catalog.profiles.find((profile) => profile.name === targetWorld);
      if (existing) await worlds.activate(existing.id, existing.generations[0].id);
      else await worlds.create({
        name: targetWorld,
        settings: {
          type: "flat", seed: "31415926", difficulty: "peaceful", gamemode: "survival", structures: false,
          flat: { biome: "minecraft:plains", layers: [
            { block: "minecraft:bedrock", height: 1 },
            { block: "minecraft:dirt", height: 2 },
            { block: "minecraft:grass_block", height: 1 },
          ] },
        },
      });
      await server.start();
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        if ((await interactionWorldState(targetWorld)).ready) return;
        if (server.state.status === "failed") throw new Error("Interaction world server failed to start");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error("Interaction world server did not become ready");
    })().finally(() => { interactionWorldPreparation = undefined; });
    return interactionWorldPreparation;
  }
  let gameReserved=false;
  const simulations = registerSimulations(
    app,store,simulation.scheduler,config.artifactDir,simulation.adapter,()=>gameReserved,
  );
  const closeCurriculum = registerCurriculum(
    app,
    store,
    scheduler,
    config.artifactDir,
    async (job, r) => {
      assertSkillIdle();
      const fixture = buildScenario(job, r.seed, 1, r.agents);
      const { curriculumDimension, ...arena } = fixture.arena;
      const task = fixture.steps[0].fixture.session;
      const model = store.getRun(task.source!)?.spec.skill;
      if(!model?.generalist) throw Error("Missing curriculum generalist");

      const inputs = motorInputConfig();
      inputs.limits.blockRadius = 4;
      for (const id of [
        "self.inventory",
        "self.vitals",
        "world.game",
        "world.time",
        "world.blocks",
        "entities.visible",
        "ui.window",
      ] as const) {
        inputs.channels[id].enabled = true;
      }
      const spec = runSchema.parse({
        stage: "skill",
        skill: curriculumSession(task,model),
        mode: "minecraft",
        backend: "mineflayer",
        component: "evaluation",
        agents: r.agents,
        seed: r.seed,
        episodes: r.trials,
        ticksPerEpisode: r.ticks,
        tickMs: 100,
        arena,
        setup: fixture.setup,
        inputs,
        rules: {
          ...DEFAULT_TRAINING_RULES,
          noHungerLoss: !fixture.events && !fixture.steps.some((s) => s.op === "eat"),
          pvp: false,
          difficulty: "easy",
          world: {
            doMobSpawning: false,
            doDaylightCycle: false,
            doWeatherCycle: false,
            mobGriefing: false,
            doFireTick: false,
          },
        },
      });
      if (spec.arena && curriculumDimension)
        Object.assign(spec.arena, { curriculumDimension });
      return enqueue(spec, undefined, undefined, job);
    },
    async (prepare) => {
      if (prepare) {
        assertSkillIdle();
        await prepareInteractionWorld(curriculumWorld);
      }
      const state = await interactionWorldState(curriculumWorld);
      return {
        ...state,
        reason: state.ready ? "" : "Prepare the dedicated curriculum world",
      };
    },
    {adapter:simulation.adapter,scheduler:simulation.scheduler,busy:simulations.busy,
      reserve:value=>{gameReserved=value;}},
  );
  app.get("/phase3c/world", async()=>interactionWorldState());
  app.get("/phase3c/sessions", async () => interactionSessions);
  app.get("/phase3c/saved-models", async () => {
    const runs = store.runs(100000).filter((run) => run.spec.stage === "interaction");
    const checkpointRunIds = (await Promise.all(runs.map(async (run) => {
      try {
        return (await stat(resolve(config.artifactDir, run.id, "checkpoint.json"))).isFile()
          ? run.id : undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    }))).filter((id): id is string => !!id);
    return { checkpointRunIds };
  });
  app.post("/phase3c/saved-models/clear", async (req, reply) => {
    z.object({ confirm: z.literal("CLEAR INTERACTION CHECKPOINTS") }).strict().parse(req.body);
    const runs = store.runs(100000).filter((run) => run.spec.stage === "interaction");
    if (runs.some((run) => ["queued", "running", "pausing", "paused"].includes(run.status)) ||
      store.interactionFullRuns(100000).some((plan) => ["running", "paused"].includes(plan.status)))
      return reply.code(409).send({ error: "Stop active interaction training and Full Runs before clearing saved models" });
    const runIds = runs.map((run) => run.id);
    const result = await clearSavedNeatModels(config.artifactDir, runIds);
    scheduler.clearModelSnapshots(runIds);
    return result;
  });
  app.post("/phase3c/affordances", async (req) => {
    const point = z.object({ x: z.number().finite(), y: z.number().finite(), z: z.number().finite() }).strict();
    const { request, state } = z.object({
      request: z.object({
        skill: z.enum(["AIM", "MINE", "PLACE", "USE", "EAT", "EQUIP", "CRAFT", "OPEN", "STORE", "RETRIEVE", "SMELT"]),
        target: z.object({
          block: z.string().max(80).optional(), item: z.string().max(80).optional(),
          position: point.optional(), container: point.optional(), recipe: z.string().max(80).optional(),
        }).strict(),
        parameters: z.object({ quantity: z.number().int().min(1).max(64).optional(), startYaw: z.number().finite().optional(), startPitch: z.number().finite().optional() }).strict().optional(),
      }).strict(),
      state: z.object({
        inventory: z.record(z.string(), z.number().int().min(0).max(100000)),
        distance: z.number().finite().min(0).optional(), targetExists: z.boolean().optional(),
        workstations: z.array(z.string()).max(32).optional(), containerAvailable: z.boolean().optional(),
        containerInventory: z.record(z.string(), z.number().int().min(0).max(100000)).optional(),
      }).strict(),
    }).strict().parse(req.body);
    return skillAffordance(request, state);
  });
  async function latestFullRunPopulation(
    stages: Array<{ runIds: string[] }>,
    expectedStage: "pvp",
    fallbackRunId?: string,
  ) {
    const ids = stages.flatMap((stage) => stage.runIds);
    if (fallbackRunId) ids.push(fallbackRunId);
    ids.sort((a, b) => (store.getRun(b)?.createdAt ?? "").localeCompare(store.getRun(a)?.createdAt ?? ""));
    for (const id of ids) {
      const run = store.getRun(id);
      if (!run || run.spec.stage !== expectedStage || run.spec.component !== "pipeline") continue;
      try {
        const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, id, "checkpoint.json"), "utf8"));
        if (checkpoint.kind === "neat-rl" && checkpoint.resumeState &&
          Number.isSafeInteger(checkpoint.generation) && checkpoint.generation >= 1 &&
          Array.isArray(checkpoint.population) &&
          checkpoint.population.length === combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation).population)
          return id;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      }
    }
    return undefined;
  }
  function combatSessionSpec(
    settings: {
      session: import("@mlcraft/core").CombatSession;
      agents: number;
      population?: number;
      episodes: number;
      ticksPerEpisode: number;
      tickMs: number;
      seed: number;
      continuous?: boolean;
      duel?: boolean;
      objective?: import("@mlcraft/core").RunSpec["combatObjective"];
    },
    source?: Run,
    transfer = false,
    fullRun?: { id: string; stage: number },
    evaluation?: { sourceRunId?: string; baseline?: boolean; panel?: import("@mlcraft/core").CombatPanel; slot?: number; opponent?: import("@mlcraft/core").CombatChampion },
  ) {
    const session = combatSession(settings.session);
    return runSchema.parse({
      stage: "pvp",
      combat: settings.session,
      mode: "minecraft",
      component: evaluation ? "evaluation" : "pipeline",
      ...(evaluation ? { combatSource: evaluation.sourceRunId, combatBaseline: evaluation.baseline,
        combatCandidate: evaluation.slot, combatPanel: evaluation.panel, combatOpponent:evaluation.opponent } : {}),
      ...(settings.duel ? {combatMirroredFrom:0} : {}),
      ...(!evaluation && !fullRun ? {combatNeatRevision:source && !transfer
        ? source.spec.combatNeatRevision : 2} : {}),
      combatObjective: settings.objective,
      combatDuel: settings.duel,
      combatPopulation: evaluation ? undefined : settings.population,
      backend: "mineflayer",
      agents: settings.agents,
      episodes: settings.episodes,
      ticksPerEpisode: settings.ticksPerEpisode,
      tickMs: settings.tickMs,
      seed: settings.seed,
      continuous: settings.continuous ?? false,
      ...(source ? { combatResume: source.id, combatTransfer: transfer,
        combatRebatch: !transfer && source.spec.agents !== settings.agents } : {}),
      ...(fullRun
        ? { combatFullRunId: fullRun.id, combatFullRunStage: fullRun.stage }
        : {}),
      arena: (settings.duel ? combatDuelArena : combatArena)(settings.session, settings.seed),
      setup: combatSetup(settings.session),
      rules: {
        ...DEFAULT_TRAINING_RULES,
        noHungerLoss: true,
        pvp: !!settings.duel,
        creeperBlockDamage: false,
        fallDamage: false,
        drowningDamage: false,
        difficulty: "difficulty" in session ? session.difficulty : "easy",
        world: {
          doMobSpawning: false,
          doDaylightCycle: false,
          doWeatherCycle: false,
          mobGriefing: false,
          doFireTick: false,
        },
      },
    });
  }
  function assertPlanOwner(id?: string, combatFullRunId?: string) {
    if (slot.reserved()) {
      if (!slot.owns(id ?? combatFullRunId)) throw Error("Breadth-first training owns this server");
      return;
    }
    const owner = store
      .skillPlans()
      .find((p) => p.status==="running" || (p.status==="paused" && !slot.parked(p.id) &&
        !(paired() && p.settings.network==="3C.1")));
    if (!owner && id && slot.parked(id)) return;
    // A paused skill plan can yield to a Combat Full Run once its worker stops.
    if (combatFullRunId && owner?.status === "paused" && store.combatFullRun(combatFullRunId) &&
        !activeRun(store.skillSegment(owner.id, owner.segment))) return;
    if (owner?.id !== id)
      throw Error(
        "A skill Full Run owns the server or is no longer active",
      );
  }
  function assertSkillIdle(id?: string) {
    assertPlanOwner(id);
    if (
      scheduler.hasMinecraftWorkers() ||
      store.queued().some((r) => r.spec.mode === "minecraft") ||
      // A paused Combat plan can yield the world once its worker has exited.
      store.combatFullRuns(1000).some((p) => p.status === "running")
    )
      throw new Error(
        "A Minecraft run or training plan owns the server. Skill training cannot change its world.",
      );
  }
  const skillRequest = skillSchema
    .pick({ network: true, step: true, population: true })
    .extend({
      generalist: z.literal(true).default(true),
      agents: z.number().int().min(1).max(Math.min(128, config.MAX_AGENTS)),
      generations: z.number().int().min(1).max(10000),
      ticksPerEpisode: z.number().int().min(1).max(2000),
      tickMs: z.number().int().min(50).max(1000).default(100),
      seed: z.number().int().min(0).max(2147483647),
      sourceRunId: z.uuid().optional(),
      evaluate: z.boolean().default(false),
    })
    .strict();
  app.post("/phase3/skills", async (req, reply) => {
    const input = skillRequest.extend({travelVersion:skillSchema.shape.travelVersion}).parse(req.body);
    if (input.evaluate) return reply.code(201).send(await launchSkill(input));
    const { evaluate, ...settings } = input;
    const plan = createSkillPlan(randomUUID(), settings, defaultGate);
    await prepareSkill({ ...skillTask(plan), planId: undefined });
    assertSkillIdle();
    store.saveSkillPlan(plan);
    await advanceSkills();
    // Keep returning the first worker for existing clients when it is available.
    return reply.code(201).send(store.skillSegment(plan.id, 0) ?? store.skillPlans().find((p) => p.id === plan.id));
  });
  type SkillLaunch = z.infer<typeof skillRequest> & Partial<ReturnType<typeof skillTask>>;
  async function prepareSkill(input: SkillLaunch) {
    const {
      network,
      step,
      population,
      agents,
      seed,
      ticksPerEpisode,
      tickMs,
      evaluate,
    } = input;
    if (agents > population || (evaluate && !input.sourceRunId))
      throw new Error("Select a valid population and evaluation source");
    assertSkillIdle(input.planId);
    const prior = input.sourceRunId
      ? store.getRun(input.sourceRunId)
      : undefined;
    const rounds = motorTrialPlan(1, agents, population).episodesPerEvolution;
    const { skillVersion, motorVersion, travelVersion } = input.planId
      ? savedSession(input)
      : { ...currentVersions(network), ...input };
    if(skillVersion===2&&prior&&prior.spec.skill?.skillVersion!==2)throw Error("Choose a version 2 player checkpoint or start a new generalist");
    if(skillVersion===2&&agents>skillAgentLimit(network))throw Error("3K supports up to 64 agents for paired animal exercises");
    if(motorVersion===2 && prior && prior.spec.skill?.motorVersion!==2)throw Error("Select a version 2 Phase 3A checkpoint or start a fresh population");
    if(!validLesson({...input,travelVersion,motorVersion,skillVersion}) )throw Error("Unknown lesson or invalid generalist");
    const transfer = !!prior && ((travelVersion && travelVersion!==(prior.spec.skill?.travelVersion??1)) ||prior.spec.skill?.step !== step || !!prior.spec.skill?.mixed!==!!input.mixed);
    const rebatch = !!(input.planId && prior && !evaluate && prior.spec.agents !== agents);
    let base = 0;
    if (input.sourceRunId) {
      if (!prior) throw new Error("Training source not found");
      const matchingSettings =
          prior.spec.seed === seed &&
          prior.spec.skill?.population === population &&
          (prior.spec.agents === agents || rebatch) &&
          (transfer ||
            (prior.spec.tickMs === tickMs &&
              prior.spec.ticksPerEpisode === ticksPerEpisode));
        if (
          prior.spec.stage !== "skill" || !prior.spec.skill?.generalist || prior.spec.skill.network !== network || prior.spec.curriculum || prior.spec.simulation ||
          prior.spec.component !== "pipeline" ||
          !["completed", "failed", "cancelled", "interrupted"].includes(
            prior.status,
          ) ||
          (!evaluate && !matchingSettings)
        )
          throw new Error(
            "Select a finished population for this network with matching seed, batch size and timing",
          );
      await reconcileCombat(config.artifactDir, prior, store);
      const saved = JSON.parse(
        await readFile(
          resolve(config.artifactDir, prior.id, "checkpoint.json"),
          "utf8",
        ),
      );
      if (!saved.generalist || saved.network !== network) throw Error("Choose a generalist checkpoint from the same phase");
      if (
        !saved.resumeState ||
        ((transfer || evaluate) && !saved.resumeState.hasChampion)
      )
        throw new Error(
          "A complete evolved generation is required for transfer or evaluation",
        );
      if (!evaluate)
        base = rebatch ? skillRebatchEpisode(saved, agents, population)
          : transfer ? saved.generation * rounds : saved.episode;
    }
    const revisionStart = input.revising ? correctiveLayout(Math.ceil(base / rounds)) : undefined;
    const skill = {
      network,
      // A partial segment keeps its saved feature and scoring contract.
      neatRevision: evaluate || base % rounds ? prior?.spec.skill?.neatRevision : 2 as const,
      diagnostics: true, rebatch: rebatch || undefined,
      skillVersion,motorVersion,rehearsal:input.rehearsal,repairs:input.repairs,revisionStart,travelVersion, generalist:input.generalist,mixed:input.mixed,
      planId: input.planId,
      segment: input.segment,
      candidate: input.slot,
      screenSlots: input.screenSlots,
      panel: input.panel,
      recall: input.recall,
      step,
      population,
      ...(prior
        ? evaluate
          ? { source: prior.id }
          : { resume: prior.id, transfer }
        : {}),
    };
    const episodes = evaluate
      ? Math.min(skillCourse(skill).evaluationLimit, input.generations)
      : base + rounds * input.generations;
    if (
      !Number.isSafeInteger(episodes) ||
      episodes - base > 100000 ||
      (!input.planId && episodes > 1_000_000_000)
    )
      throw new Error("Choose fewer generations per session");
    return {skill,episodes};
  }
  async function launchSkill(input: SkillLaunch) {
    const {skill,episodes}=await prepareSkill(input);
    const {network,agents,seed,ticksPerEpisode,tickMs,evaluate}=input;
    const fixture = skillFixture(
      skill,
      input.panelSeed ?? seed,
      1,
      agents,
      evaluate,
    );
    const spec = runSchema.parse({
      stage: "skill",
      skill,
      mode: "minecraft",
      backend: "mineflayer",
      component: evaluate ? "evaluation" : "pipeline",
      agents,
      seed: input.panelSeed ?? seed,
      episodes,
      ticksPerEpisode,
      tickMs,
      arena: fixture.arena,
      setup: fixture.setup,
      inputs: motorInputConfig(),
      rules: {
        ...DEFAULT_TRAINING_RULES,
        noHungerLoss: !["3H.1", "3I.1"].includes(network),
        pvp: false,
        difficulty: "easy",
        world: {
          ...(network.startsWith("3C") ? {doTileDrops:true} : {}),
          doMobSpawning: false,
          doDaylightCycle: false,
          doWeatherCycle: false,
          mobGriefing: false,
          doFireTick: false,
        },
      },
    });
    validateArenaRun(spec);
    await prepareInteractionWorld(interactionWorldName, input.planId);
    return enqueue(spec);
  }
  let fullRunClosing = false;
  const plansStopped = () =>
    startupAbort.signal.aborted || runtimeBooting || fullRunClosing;
  const lessons = fullRunController<SkillPlan>({
    stopped: plansStopped,
    ready: plan => slot.canAdvance(plan.id),
    list: () =>
      store
        .skillPlans()
        .filter((plan) => plan.status === "running")
        .slice(0, 1),
    get: (id) => store.skillPlans().find((p) => p.id === id),
    save: (p) => store.saveSkillPlan(p),
    failure: () => "retry",
    async advance(plan) {
      if (plan.retryRequested) {
        plan.retryRequested = undefined;
        plan.retryAt = undefined;
        plan.error = undefined;
      }
      const state = await segmentState(
        config.artifactDir,
        store,
        scheduler,
        store.skillSegment(plan.id, plan.segment),
      );
      if (state.kind === "active") {
        if (state.run.status === "queued" && !minecraftReady()) await server.start();
        plan.current = state.run.id;
        if (state.run.status === "paused") plan.status = "paused";
        return;
      }
      if (state.kind === "waiting") return;
      if (state.kind === "new") {
        if (slot.owns(plan.id) && !plan.mixed && plan.phase==="train" && plan.trained &&
            plan.champions.some(c=>c.step===plan.step)) {
          nextSkillLesson(plan);
          return;
        }
        if ((plan.nextRequested || plan.previousRequested) && plan.trained) {
          nextSkillLesson(plan, plan.previousRequested);
          return;
        }
        if (plan.phase === "train") {
          // Upgrade old plans only between workers, never inside a saved panel.
          plan.adaptivePractice = true;
          if (plan.pendingAgents && plan.source && plan.source !== plan.settings.sourceRunId) {
            plan.settings.agents = plan.pendingAgents;
            plan.pendingAgents = undefined;
          }
        }
        const next = await launchSkill(slot.owns(plan.id) ? rotationSkillTask(plan) : skillTask(plan));
        plan.current = next.id;
        return;
      }
      const { run, committed } = state;
      if (state.complete) await acceptSkillRun(config.artifactDir, plan, run);
      else if (
        (run.status === "failed" || run.status === "interrupted") &&
        (plan.current || !committed)
      ) {
        // Replay uncommitted panels on their original seed. Recover a partial
        // training segment below from its durable checkpoint after backoff.
        if (!committed) plan.segment++;
        plan.current = undefined;
        scheduleRetry(plan, run.error ?? ("Skill worker " + run.status));
      }
      else if (
        ["failed", "interrupted", "cancelled"].includes(run.status) &&
        plan.current === undefined &&
        committed &&
        committed < run.spec.episodes
      ) {
        const saved = JSON.parse(
          await readFile(
            resolve(config.artifactDir, run.id, "checkpoint.json"),
            "utf8",
          ),
        );
        const spec = runSchema.parse(recoverySpec(run, saved));
        assertSkillIdle(plan.id);
        await prepareInteractionWorld(interactionWorldName, plan.id);
        const next = await enqueue(
          spec,
          run.world?.generationId,
          run.backend?.revision,
        );
        plan.current = next.id;
      } else if (run.status === "cancelled") plan.status = "cancelled";
      else
        throw Error(run.error ?? "Interrupted skill segment. Resume to retry.");
    },
  });
  const advanceSkills = lessons.tick;
  // Read beyond the dashboard's recent-run window without loading population JSON on every poll.
  app.get("/phase3/skills/history/:network",async(req)=>{
    const id=z.enum(skillGeneralistIds).parse((req.params as {network:string}).network);
    const rows=store.simulationCheckpoints().filter(r=>r.spec.stage==="skill"&&r.spec.skill?.generalist&&!r.spec.curriculum&&!r.spec.simulation&&r.spec.skill.network===id);
    return Promise.all(rows.map(async r=>{
      const f=r.spec.skill!;
      const generation=Math.floor(r.episode/motorTrialPlan(1,r.spec.agents,f.population).episodesPerEvolution);
      return {run:r,id:r.id,status:r.status,episode:r.episode,updatedAt:r.updatedAt,skill:f,agents:r.spec.agents,seed:r.spec.seed,tickMs:r.spec.tickMs,ticksPerEpisode:r.spec.ticksPerEpisode,
        generation, saved:!!(await stat(resolve(config.artifactDir,r.id,"checkpoint.json")).catch(()=>null))};
    }));
  });
  app.post("/phase3/skills/clear",async req=>{
    const {id,confirm}=z.object({id:z.uuid(),confirm:z.literal("CLEAR CHECKPOINT")}).strict().parse(req.body);
    const run=store.getRun(id);
    if(!run?.spec.skill?.generalist||run.spec.stage!=="skill"||run.spec.curriculum||run.spec.simulation||activeRun(run)||run.spec.component!=="pipeline")throw Error("Select an inactive skill training checkpoint");
    if(store.skillPlans().some(p=>["running","paused"].includes(p.status)&&JSON.stringify(p).includes(id)))throw Error("Checkpoint in use by a training plan");
    if(store.runs(100000).some(r=>activeRun(r)&&JSON.stringify(r.spec).includes(id)))throw Error("Checkpoint in use");
    const result=await clearSavedNeatModels(config.artifactDir,[id]);
    scheduler.clearModelSnapshots([id]);return result;
  });
  app.get("/phase3/skills/full-runs", async () => store.skillPlans().map(p => ({ ...p, controlsVersion: 2 })));
  app.post("/phase3/skills/full-runs", async (req, reply) => {
    const { threshold, ...settings } = skillRequest
      .omit({ evaluate: true })
      .extend({
        threshold: z.number().min(0.01).max(1).optional(),
        examThreshold:z.number().min(.01).max(1).optional(),
        regressionTolerance:z.number().min(0).max(1).optional(),
        lessonGenerations:z.array(z.number().int().min(1).max(10000)).max(96).optional(),
        continueMixed:z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    assertSkillIdle();
    if (
      settings.agents > settings.population ||
      !validLesson({...settings,...currentVersions(settings.network)})
    )
      throw Error("Check population and generalist lesson");
    if (settings.lessonGenerations && settings.lessonGenerations.length !== newCourse(settings.network).steps.length)
      throw Error("Provide one budget per curriculum lesson");
    const plan = createSkillPlan(randomUUID(), settings, threshold ?? defaultGate);
    // Reject missing or incompatible sources before taking ownership of Minecraft.
    await prepareSkill({...skillTask(plan),planId:undefined});
    assertSkillIdle();
    store.saveSkillPlan(plan);
    void advanceSkills();
    return reply.code(201).send(plan);
  });
  app.post("/phase3/skills/full-runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({ id: z.uuid(), action: z.enum(["pause", "resume", "cancel", "next-lesson", "previous-lesson", "resize-batches"]) })
      .parse(req.params);
    const plan = store.skillPlans().find((p) => p.id === id);
    if (plan?.status === "unqualified" && action === "resume") {
      assertSkillIdle();
      resumeSkillReview(plan);
      await prepareSkill({ ...skillTask(plan), planId: undefined });
      assertSkillIdle();
    }
    if (!plan || !["paused", "running"].includes(plan.status) || lessons.busy())
      throw Error("Plan inactive or changing segments");
    const run = store.skillSegment(id, plan.segment);
    if (action === "resize-batches") {
      const limit = Math.min(config.MAX_AGENTS, skillAgentLimit(plan.settings.network), plan.settings.population);
      const { agents } = z.object({ agents: z.number().int().min(1).max(limit) }).strict().parse(req.body);
      plan.pendingAgents = agents === plan.settings.agents ? undefined : agents;
      store.saveSkillPlan(plan);
      return plan;
    }
    if (action === "next-lesson" || action === "previous-lesson") {
      const previous = action === "previous-lesson";
      if (plan.status !== "running" || plan.nextRequested || plan.previousRequested ||
          (previous ? !plan.mixed && plan.step === 0 : plan.mixed))
        throw Error("Cannot change lessons on this plan");
      if (previous) plan.previousRequested = true;
      else plan.nextRequested = true;
      store.saveSkillPlan(plan);
      void advanceSkills();
      return plan;
    }
    if (action === "resume" && plan.status === "paused") {
      if (store.combatFullRuns(1000).some((p) => p.status === "running"))
        throw Error("Pause combat training before resuming a skill plan");
      if (run && ["failed", "interrupted", "cancelled"].includes(run.status)) {
        assertSkillIdle(plan.id);
        const committed = await reconcileCombat(config.artifactDir, run, store);
        assertSkillIdle(plan.id);
        if (!committed) plan.segment++; // Frozen panels restart on the same seed.
        plan.current = undefined;
      }
    }
    controlFullRun(plan,action,[run],store,scheduler);
    store.saveSkillPlan(plan);
    return plan;
  });
  app.get("/phase3d/sessions", async () => combatSessions);
  app.post("/phase3d/evaluate", async (req, reply) => {
    const result = combatFullStageSchema.pick({
      session: true, agents: true, episodes: true, ticksPerEpisode: true, tickMs: true, seed: true,
    }).extend({
      sourceRunId: z.uuid().optional(),
      baseline: z.boolean().optional(),
      duel: z.boolean().optional(),
      objective: z.enum(["defeat", "defend", "retreat"]).optional(),
    }).parse(req.body);
    if (!!result.sourceRunId === !!result.baseline)
      throw new Error("Choose one frozen champion or the scripted baseline");
    if (result.episodes > 40) throw new Error("Use at most 40 evaluation scenarios per run");
    await prepareCombatWorld();
    return reply.code(201).send(await enqueue(combatSessionSpec(
      result, undefined, false, undefined, result,
    )));
  });
  app.post("/phase3d/sessions", async (req, reply) => {
    const input = z
      .object({
        session: z.enum(
          combatSessions.map((session) => session.id) as [
            CombatSession,
            ...CombatSession[],
          ],
        ),
        agents: z
          .number()
          .int()
          .min(1)
          .max(config.MAX_AGENTS)
          .default(Math.min(32, config.MAX_AGENTS)),
        population: z.number().int().min(8).max(MAX_COMBAT_POPULATION).optional(),
        episodes: z.number().int().min(1).max(100000).default(64),
        ticksPerEpisode: z.number().int().min(1).max(100000).default(120),
        tickMs: z.number().int().min(20).max(5000).default(100),
        seed: z.number().int().min(0).max(2147483647).default(42),
        sourceRunId: z.uuid().optional(),
        objective: z.enum(["defeat", "defend", "retreat"]).optional(),
      })
      .strict()
      .parse(req.body ?? {});
    const trial = combatTrialPlan(1, input.agents, input.population);
    if (trial.population < input.agents)
      throw new Error("Population must be at least the number of agents per batch");
    const source = input.sourceRunId
      ? store.getRun(input.sourceRunId)
      : undefined;
    if (
      input.sourceRunId &&
      (!source ||
        source.status !== "completed" ||
        source.spec.skill ||
        source.spec.stage !== "pvp" || source.spec.component !== "pipeline" ||
        combatTrialPlan(1, source.spec.agents, source.spec.combatPopulation).population !== trial.population ||
        source.spec.seed !== input.seed)
    )
      throw new Error(
        "Select a completed combat run with the same population size and seed",
      );
    const checkpoint = source
      ? JSON.parse(
          await readFile(
            resolve(config.artifactDir, source.id, "checkpoint.json"),
            "utf8",
          ),
        )
      : undefined;
    const base = source
      ? checkpoint.generation * trial.episodesPerEvolution
      : 0;
    if (!Number.isSafeInteger(base) || !Number.isSafeInteger(base + input.episodes))
      throw new Error(
        "Combat population checkpoint cannot continue for that many episodes",
      );
    const spec = combatSessionSpec(
      { ...input, episodes: base + input.episodes },
      source,
      !!source,
    );
    await prepareCombatWorld();
    return reply.code(201).send(await enqueue(spec));
  });
  app.post("/phase3d/resume", async (req, reply) => {
    const { runId, additionalEpisodes } = z
      .object({
        runId: z.uuid(),
        additionalEpisodes: z.number().int().min(1).max(100000),
      })
      .strict()
      .parse(req.body);
    const source = store.getRun(runId);
    if (
      !source ||
      source.spec.skill ||
      source.spec.stage !== "pvp" ||
      source.spec.component !== "pipeline" ||
      !["completed", "interrupted", "failed", "cancelled"].includes(
        source.status,
      )
    )
      throw new Error("Select a previous combat training run");
    await reconcileCombat(config.artifactDir,source,store);
    let checkpoint: { episode: number };
    try {
      checkpoint = JSON.parse(
        await readFile(
          resolve(config.artifactDir, runId, "checkpoint.json"),
          "utf8",
        ),
      );
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      const plan = source.spec.combatFullRunId
        ? store.combatFullRun(source.spec.combatFullRunId)
        : undefined;
      const stage = plan?.stages[plan.stageIndex];
      if (
        plan &&
        ["paused", "failed"].includes(plan.status) &&
        stage?.runIds.at(-1) === source.id &&
        ["failed", "cancelled"].includes(source.status)
      ) {
        plan.retryRequested = true;
        plan.status = "running";
        plan.error = undefined;
        saveCombatFullRun(plan);
        void advanceCombatFullRuns();
        return plan;
      }
      throw new Error(
        "This combat run has no population checkpoint. Select a run with completed trials or resume its Combat Full Run.",
      );
    }
    const completed = checkpoint.episode;
    if (
      !Number.isSafeInteger(completed) ||
      completed < 0 ||
      !Number.isSafeInteger(completed + additionalEpisodes)
    )
      throw new Error(
        "Combat checkpoint cannot continue for the requested episodes",
      );
    await prepareCombatWorld();
    const spec = runSchema.parse({
      ...source.spec,
      combatFullRunId: undefined,
      combatFullRunStage: undefined,
      combatResume: runId,
      combatNeatRevision: completed % combatTrialPlan(1, source.spec.agents, source.spec.combatPopulation).episodesPerEvolution
        ? source.spec.combatNeatRevision : 2,
      combatSource: undefined,
      combatTransfer: false,
      combatRebatch: false,
      episodes: completed + additionalEpisodes,
      startPaused: false,
    });
    return reply
      .code(201)
      .send(
        await enqueue(
          spec,
          source.world?.generationId,
          source.backend?.revision,
        ),
      );
  });
  const combatFullStageSchema = z
    .object({
      session: z.enum(
        combatSessions.map((session) => session.id) as [
          CombatSession,
          ...CombatSession[],
        ],
      ),
      agents: z.number().int().min(1).max(config.MAX_AGENTS),
      episodes: z.number().int().min(1).max(100000),
      ticksPerEpisode: z.number().int().min(1).max(100000),
      tickMs: z.number().int().min(20).max(5000),
      seed: z.number().int().min(0).max(2147483647),
      population: z.number().int().min(8).max(MAX_COMBAT_POPULATION).optional(),
      minWinRate: z.number().min(0).max(1).optional(),
      maxAttempts: z.number().int().min(1).max(20).optional(),
    })
    .strict();
  function saveCombatFullRun(plan: CombatFullRun) {
    plan.updatedAt = new Date().toISOString();
    store.saveCombatFullRun(plan);
  }
  function catalogMixedStage(stage: CombatFullRunStage): CombatFullRunStage {
    const { session, agents, population, tickMs, ticksPerEpisode, seed } = stage;
    const { episodesPerEvolution } = combatTrialPlan(1, agents, population);
    return {
      session, agents, population, tickMs, ticksPerEpisode: Math.max(240, ticksPerEpisode), seed,
      episodes: Math.ceil(300 / episodesPerEvolution) * episodesPerEvolution,
      continuous: true, runIds: [],
    };
  }
  function prepareCombatPlans() {
    for (const plan of store.combatFullRuns(1000)) {
      if (plan.curriculum === "catalog") {
        if (plan.status === "running" || plan.status === "paused") {
          let changed = false;
          const final = plan.stages.at(-1);
          if (final && !final.continuous) {
            plan.stages.push(catalogMixedStage(final));
            changed = true;
          }
          for (const stage of plan.stages.slice(plan.stageIndex)) {
            const minWinRate =
              stage.duel || stage.continuous
                ? undefined
                : (plan.catalogMinWinRate ?? COMBAT_CATALOG_MIN_WIN_RATE);
            if (stage.minWinRate === minWinRate) continue;
            stage.minWinRate = minWinRate;
            changed = true;
          }
          if (changed) saveCombatFullRun(plan);
        }
        continue;
      }
      const continuous = plan.stages.find((stage) => stage.continuous);
      if (
        continuous &&
        !continuous.runIds.length &&
        (continuous.ticksPerEpisode < 240 ||
          continuous.lastWinRate !== undefined ||
          continuous.runStartIndex !== 0)
      ) {
        continuous.ticksPerEpisode = 240;
        continuous.lastWinRate = undefined;
        continuous.runStartIndex = 0;
        saveCombatFullRun(plan);
      }
      if (
        ![
          combatMeleeSessions.length,
          combatMeleeContinuationSessions.length,
        ].includes(plan.stages.length) ||
        plan.stages.some((stage) => stage.continuous) ||
        !["running", "paused", "completed"].includes(plan.status)
      )
        continue;
      const final = plan.stages.at(-1)!;
      plan.stages.push({
        ...final,
        continuous: true,
        episodes: 300,
        ticksPerEpisode: Math.max(240, final.ticksPerEpisode),
        runIds: [],
        runStartIndex: 0,
        startEpisode: undefined,
        lastWinRate: undefined,
      });
      if (plan.status === "completed") plan.status = "paused";
      saveCombatFullRun(plan);
    }
  }
  const combatPlans = fullRunController<CombatFullRun>({
    stopped: plansStopped,
    ready: plan => slot.canAdvance(plan.id),
    prepare: prepareCombatPlans,
    list: () => store.combatFullRuns(1000),
    get: (id) => store.combatFullRun(id),
    save: saveCombatFullRun,
    failure: () => "retry",
    async advance(plan, publish) {
      const catalog = plan.curriculum === "catalog";
      if (plan.pendingStageIndex !== undefined) {
        const currentStage =
          plan.stages[Math.min(plan.stageIndex, plan.stages.length - 1)];
        const currentIds = currentStage.runIds.slice(
          currentStage.runStartIndex ?? 0,
        );
        const currentRun = currentIds.length
          ? store.getRun(currentIds.at(-1)!)
          : undefined;
        const evaluationRun = currentStage.evaluationRunId
          ? store.getRun(currentStage.evaluationRunId)
          : undefined;
        if (
          activeRun(currentRun) ||
          activeRun(evaluationRun) ||
          scheduler.hasMinecraftWorkers()
        )
          return;
        const protectedId=protectedTransfer(plan);
        const sourceId = protectedId
          ? await latestFullRunPopulation([], "pvp", protectedId)
          : await latestFullRunPopulation(plan.stages, "pvp", plan.sourceRunId);
        if (!sourceId) {
          plan.error =
            "Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available.";
          plan.pendingStageIndex = undefined;
        } else {
          plan.stageIndex = plan.pendingStageIndex;
          plan.navigationSourceRunId = sourceId;
          plan.pendingStageIndex = undefined;
          plan.retryRequested = false;
          plan.retryAt = undefined;
          plan.error = undefined;
          for (const stage of plan.stages.slice(plan.stageIndex)) {
            stage.runStartIndex = stage.runIds.length;
            stage.startEpisode = undefined;
            stage.lastWinRate = undefined;
            stage.evaluationRunId = undefined;
            stage.evaluationWinRate = undefined;
            stage.review = undefined;
            stage.failedReviews = undefined;
            stage.duelProgress = undefined;
          }
        }
        return;
      }
      if (plan.stageIndex >= plan.stages.length) {
        plan.status = "completed";
        return;
      }
      const stage = plan.stages[plan.stageIndex];
      if (!plan.champions) {
        plan.champions = [];
        const initial = plan.sourceRunId && store.getRun(plan.sourceRunId);
        if (
          initial &&
          initial.spec.combat &&
          !initial.spec.combatDuel &&
          existsSync(resolve(config.artifactDir, initial.id, "checkpoint.json"))
        )
          remember(plan, { runId: initial.id, session: initial.spec.combat });
        for (const prior of plan.stages.slice(0, plan.stageIndex)) {
          if (prior.duel || prior.continuous) continue;
          const id = prior.runIds.at(-1);
          if (
            id &&
            existsSync(resolve(config.artifactDir, id, "checkpoint.json"))
          ) {
            prior.champion ??= { runId: id, session: prior.session };
            remember(plan, prior.champion);
          }
        }
        publish();
      }
      const orphan = store
        .runs(1000)
        .find(
          (run) =>
            run.spec.combatFullRunId === plan.id &&
            run.spec.combatFullRunStage === plan.stageIndex &&
            run.spec.component === "pipeline" &&
            !stage.runIds.includes(run.id),
        );
      if (orphan) {
        stage.runIds.push(orphan.id);
        publish();
      }
      const currentIds = stage.runIds.slice(stage.runStartIndex ?? 0);
      const last = currentIds.length
        ? store.getRun(currentIds.at(-1)!)
        : undefined;
      if (currentIds.length && !last)
        throw new Error("Combat Full Run lost a stage run");
      const state = await segmentState(
        config.artifactDir,
        store,
        scheduler,
        last,
        plan.recovery?.runId,
      );
      if (state.kind === "active") {
        if (state.run.status === "queued" && !minecraftReady())
          await server.start();
        return;
      }
      if (state.kind === "waiting") return;
      if (state.kind === "settled" && state.committed !== undefined) {
        const current = store.combatFullRun(plan.id)!;
        current.recovery = {
          runId: state.run.id,
          episode: state.committed,
          message: "Verified checkpoint and episode logs",
        };
        saveCombatFullRun(current);
        return;
      }
      let finished = state.kind === "settled" && state.complete;
      if (last && !finished && last.episode >= last.spec.episodes) {
        try {
          const checkpoint = JSON.parse(
            await readFile(
              resolve(config.artifactDir, last.id, "checkpoint.json"),
              "utf8",
            ),
          );
          finished =
            checkpoint.kind === "neat-rl" &&
            checkpoint.episode === last.spec.episodes;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      if (
        last &&
        finished &&
        stage.duel &&
        last.spec.combatMirroredFrom !== undefined
      ) {
        await assessDuels(config.artifactDir, plan, last);
      }
      if (
        last &&
        finished &&
        (stage.continuous ||
          stage.duelProgress?.stopped ||
          last.spec.episodes >= (stage.startEpisode ?? 0) + stage.episodes)
      ) {
        const gate = stage.minWinRate;
        if (gate !== undefined || plan.champions?.length) {
          if (stage.review?.source !== last.id) {
            const checkpoint = JSON.parse(
              await readFile(
                resolve(config.artifactDir, last.id, "checkpoint.json"),
                "utf8",
              ),
            );
            if (!checkpoint.resumeState?.hasChampion) {
              const { episodesPerEvolution: n } = combatTrialPlan(
                1, stage.agents, stage.population,
              );
              stage.episodes += n - (last.spec.episodes % n);
              return;
            }
            beginReview(
              plan,
              last.id,
              checkpoint.resumeState.diversity?.finalistSlots,
            );
            return;
          }
          const review = stage.review;
          if (!review.complete) {
            const task = reviewTask(plan);
            if (task) {
              const { candidate, panel, seed, episodes, opponent } = task;
              const matches = (r: Run) =>
                r.spec.combatFullRunId === plan.id &&
                r.spec.combatFullRunStage === plan.stageIndex &&
                r.spec.combatPanel === panel &&
                r.spec.combatSource === candidate.runId &&
                r.spec.combatCandidate === candidate.slot &&
                r.spec.combatOpponent?.runId === opponent?.runId &&
                r.spec.combatOpponent?.slot === opponent?.slot &&
                r.spec.seed === seed &&
                r.spec.combat === candidate.session;
              const saved =
                stage.evaluationRunId && store.getRun(stage.evaluationRunId);
              const active =
                saved && matches(saved)
                  ? saved
                  : store.runs(1000).find(matches);
              if (active && active.status === "completed") {
                try {
                  review.scores.push(
                    await panelScore(config.artifactDir, active),
                  );
                } catch (error) {
                  // Do not keep reading the same invalid results on every retry.
                  plan.reviewCounter = review.round;
                  stage.review = undefined;
                  scheduleRetry(plan, (error as Error).message);
                }
                stage.evaluationRunId = undefined;
                return;
              }
              if (activeRun(active)) {
                if (stage.evaluationRunId !== active!.id) {
                  stage.evaluationRunId = active!.id;
                  publish();
                }
                if (active!.status === "queued" && !minecraftReady())
                  await server.start();
                return;
              }
              if (active && !plan.retryRequested) {
                scheduleRetry(plan, "Frozen panel " + active.status);
                return;
              }
              await prepareCombatWorld(plan.id);
              const current = store.combatFullRun(plan.id);
              if (
                current?.status !== "running" ||
                current.pendingStageIndex !== undefined
              )
                return;
              const run = await enqueue(
                combatSessionSpec(
                  {
                    ...stage,
                    objective: candidate.runId === review.source ? stage.objective : undefined,
                    session: candidate.session,
                    duel: !!opponent,
                    continuous: false,
                    seed,
                    agents: Math.min(8, stage.agents),
                    episodes,
                  },
                  undefined,
                  false,
                  { id: plan.id, stage: plan.stageIndex },
                  {
                    sourceRunId: candidate.runId,
                    slot: candidate.slot,
                    panel,
                    opponent,
                  },
                ),
              );
              const newest = store.combatFullRun(plan.id)!;
              newest.stages[plan.stageIndex].evaluationRunId = run.id;
              newest.retryRequested = false;
              newest.retryAt = undefined;
              newest.error = undefined;
              saveCombatFullRun(newest);
              if (
                newest.status !== "running" ||
                newest.pendingStageIndex !== undefined
              )
                scheduler.action(run.id, "cancel");
              return;
            }
            publish();
          }
        }
        if (stage.continuous) {
          const checkpoint = JSON.parse(
            await readFile(
              resolve(config.artifactDir, last.id, "checkpoint.json"),
              "utf8",
            ),
          );
          stage.startEpisode = checkpoint.episode;
          publish();
        } else {
          const readTrials = async (ids: string[]) => {
            const rows = new Map<string, { trials: number; wins: number }>();
            for (const id of ids) {
              try {
                const spec = store.getRun(id)?.spec;
                const agents = spec?.agents ?? stage.agents;
                const text = await readFile(
                  resolve(config.artifactDir, id, "combat-trials.jsonl"),
                  "utf8",
                );
                for (const line of text.split("\n").filter(Boolean)) {
                  const row = JSON.parse(line);
                  if (
                    row.rehearsal ||
                    !Number.isSafeInteger(row.episode) ||
                    row.episode < 1
                  )
                    continue;
                  const trial = combatTrialPlan(
                    row.episode,
                    agents,
                    spec?.combatPopulation ?? stage.population,
                  );
                  const key =
                    spec?.component === "evaluation"
                      ? `evaluation:${row.episode}`
                      : `${trial.evolution}:${trial.scenario}:${trial.batch * agents}`;
                  rows.set(key, row);
                }
              } catch (error) {
                if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                  throw error;
              }
            }
            const trials = [...rows.values()].reduce(
              (sum, row) => sum + row.trials,
              0,
            );
            return trials
              ? [...rows.values()].reduce((sum, row) => sum + row.wins, 0) /
                  trials
              : 0;
          };
          stage.lastWinRate = await readTrials(currentIds);
          // Manual plans stay here. Rotation plans advance at a completed review.
          const current = store.combatFullRun(plan.id);
          if (
            current?.status !== "running" ||
            current.stageIndex !== plan.stageIndex ||
            current.pendingStageIndex !== undefined
          ) return;
          const next = current.stages[current.stageIndex];
          if (slot.owns(current.id) && current.stageIndex+1<current.stages.length &&
              (next.duel || next.champion || next.review?.passed || next.minWinRate===undefined))
            current.pendingStageIndex=current.stageIndex+1;
          else {
            if (next.review?.complete && next.minWinRate !== undefined && !next.duel)
              next.failedReviews = next.review.passed ? 0 : (next.failedReviews ?? 0) + 1;
            extendReviewedStage(next, last.spec.episodes);
          }
          next.lastWinRate = stage.lastWinRate;
          next.evaluationWinRate = stage.evaluationWinRate;
          next.evaluationRunId = undefined;
          saveCombatFullRun(current);
          return;
        }
      } else if (last && ["failed", "cancelled"].includes(last.status)) {
        const transientFailure = (run?: Run) =>
          run?.status === "failed" &&
          /Minecraft connection ended|Timed out|teleport rejected|did not synchronise|did not receive .*combat opponent/i.test(
            run.error ?? "",
          );
        const recent = currentIds.slice(-3).map((id) => store.getRun(id));
        const autoRetry =
          transientFailure(last) && recent.filter(transientFailure).length < 3;
        if (!plan.retryRequested && !autoRetry) {
          scheduleRetry(plan, stage.session + " worker " + last.status + ".");
          return;
        }
        plan.retryRequested = false;
        publish();
      } else if (last && !["interrupted", "completed"].includes(last.status)) {
        throw new Error(`Unexpected combat run state ${last.status}`);
      }
      const previousStage = plan.stageIndex
        ? plan.stages[plan.stageIndex - 1]
        : undefined;
      const previous = plan.navigationSourceRunId
        ? store.getRun(plan.navigationSourceRunId)
        : previousStage?.runIds.length
          ? store.getRun(previousStage.runIds.at(-1)!)
          : plan.stageIndex === 0 && plan.sourceRunId
            ? store.getRun(plan.sourceRunId)
            : undefined;
      const requiresCheckpoint = !!(
        plan.stageIndex ||
        plan.sourceRunId ||
        plan.navigationSourceRunId
      );
      if (
        requiresCheckpoint &&
        (!previous ||
          (!plan.navigationSourceRunId &&
            (catalog ? activeRun(previous) : previous.status !== "completed")))
      )
        throw new Error(
          "Previous combat stage has no completed population checkpoint",
        );
      let source: Run | undefined;
      let checkpoint: { episode: number; generation: number } | undefined;
      for (const candidate of [...currentIds]
        .reverse()
        .map((id) => store.getRun(id))
        .concat(previous)) {
        if (!candidate) continue;
        try {
          checkpoint = JSON.parse(
            await readFile(
              resolve(config.artifactDir, candidate.id, "checkpoint.json"),
              "utf8",
            ),
          );
          source = candidate;
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
      if (requiresCheckpoint && (!source || !checkpoint))
        throw new Error(
          "Source combat checkpoint is unavailable. Restore the saved population before resuming this Full Run.",
        );
      await prepareCombatWorld(plan.id);
      const currentPlan = store.combatFullRun(plan.id);
      if (
        fullRunClosing ||
        currentPlan?.status !== "running" ||
        currentPlan.pendingStageIndex !== undefined
      )
        return;
      // Stage the resize locally. Publish it only after the new worker has
      // passed population and arena validation and was successfully enqueued.
      const resize = plan.pendingAgents && (!last || finished) &&
        (!source || !checkpoint || checkpoint.episode === checkpoint.generation *
          combatTrialPlan(1, source.spec.agents, source.spec.combatPopulation).episodesPerEvolution)
        ? resizeCombatStages(plan.stages.slice(plan.stageIndex), plan.pendingAgents)
        : undefined;
      if (resize) Object.assign(stage, resize[0]);
      const transfer =
        !!source &&
        (source.spec.combat !== stage.session ||
          !!source.spec.continuous !== !!stage.continuous ||
          !!source.spec.combatDuel !== !!stage.duel);
      const base = !checkpoint
        ? 0
        : transfer
          ? checkpoint.generation *
            combatTrialPlan(1, stage.agents, stage.population)
              .episodesPerEvolution
          : source && source.spec.agents !== stage.agents
            ? combatRebatchEpisode(
                checkpoint.episode,
                checkpoint.generation,
                source.spec.agents,
                stage.agents,
                combatTrialPlan(1, stage.agents, stage.population).population,
                stage.duel || stage.continuous,
              )
            : checkpoint.episode;
      if (stage.startEpisode === undefined) {
        if (!previous) stage.startEpisode = 0;
        else {
          const previousCheckpoint = JSON.parse(
            await readFile(
              resolve(config.artifactDir, previous!.id, "checkpoint.json"),
              "utf8",
            ),
          ) as { generation: number };
          stage.startEpisode =
            previousCheckpoint.generation *
            combatTrialPlan(1, stage.agents, stage.population)
              .episodesPerEvolution;
        }
      }
      const targetEpisodes = stage.continuous
        ? last && !finished && base < last.spec.episodes
          ? last.spec.episodes
          : base + stage.episodes
        : combatFullRunTargetEpisodes(
            stage.episodes,
            base,
            stage.startEpisode,
            Number.MAX_SAFE_INTEGER,
          );
      const length = combatTrialPlan(
        1,
        stage.agents,
        stage.population,
      ).episodesPerEvolution;
      const firstMirror = transfer
        ? 0
        : (source?.spec.combatMirroredFrom ?? Math.ceil(base / length));
      const pilotStart = Math.max(stage.startEpisode, firstMirror * length);
      const spec = combatSessionSpec(
        {
          ...stage,
          episodes: stage.duel
            ? duelTarget(pilotStart, base, targetEpisodes, length)
            : targetEpisodes,
        },
        source,
        transfer,
        { id: plan.id, stage: plan.stageIndex },
      );
      spec.combatNeatRevision=base%length ? source?.spec.combatNeatRevision : 2;
      if (stage.duel) spec.combatMirroredFrom = firstMirror;
      const teacher =
        catalog && stage.duel
          // League opponents may descend from a rejected branch, with
          // incompatible innovation IDs. Use the mob teacher for breeding.
          ? previousStage?.champion
          : transfer && previousStage?.champion
            ? previousStage.champion
            : priorChampion(plan);
      if (source && teacher) spec.combatRecall = teacher;
      if (catalog && !stage.duel) {
        const weak = nextPractice(plan);
        if (weak)
          spec.combatPractice = {
            session: weak.reference.session,
            fromGeneration: Math.ceil(base / length),
          };
        if (source && !transfer && base % length)
          spec.combatPractice = source.spec.combatPractice;
      }
      if (store.combatFullRun(plan.id)?.pendingStageIndex !== undefined) return;
      const partial = slot.owns(plan.id) && last && source?.id===last.id &&
        checkpoint && !finished && checkpoint.episode < last.spec.episodes;
      // A rotation can split a duel or a rehearsal block. Resume its original
      // pairing, teacher, practice schedule and target, including partial batches.
      const run = partial && checkpoint
        ? await enqueue(runSchema.parse(recoverySpec(last,checkpoint)), last.world?.generationId, last.backend?.revision)
        : await enqueue(spec);
      const current = store.combatFullRun(plan.id)!;
      if (resize && current.stageIndex === plan.stageIndex) {
        current.stages.splice(current.stageIndex, resize.length, ...resize);
        current.pendingAgents = undefined;
      }
      current.stages[current.stageIndex].runIds.push(run.id);
      current.stages[current.stageIndex].startEpisode = stage.startEpisode;
      current.stages[current.stageIndex].duelProgress = stage.duelProgress;
      if (
        current.pendingStageIndex !== undefined ||
        current.status !== "running"
      )
        scheduler.action(run.id, "cancel");
      else {
        current.navigationSourceRunId = undefined;
        current.retryRequested = false;
        current.retryAt = undefined;
        current.error = undefined;
      }
      saveCombatFullRun(current);
    },
  });
  const advanceCombatFullRuns = combatPlans.tick;
  app.get("/phase3d/full-runs", async () => store.combatFullRuns().map(p => ({...p, controlsVersion: 2})));
  app.get("/phase3d/saved-models", async () => {
    const runs = store.runs(100000).filter((run) => run.spec.stage === "pvp" && !run.spec.skill);
    const checkpointRunIds = (await Promise.all(runs.map(async (run) => {
      try {
        return (await stat(resolve(config.artifactDir, run.id, "checkpoint.json"))).isFile()
          ? run.id : undefined;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    }))).filter((id): id is string => !!id);
    return { checkpointRunIds, training: combatRecords(runs) };
  });
  app.post("/phase3d/saved-models/clear", async (req, reply) => {
    z.object({ confirm: z.literal("CLEAR COMBAT CHECKPOINTS") }).strict().parse(req.body);
    const runs = store.runs(100000).filter((run) => run.spec.stage === "pvp" && !run.spec.skill);
    if (runs.some((run) => ["queued", "running", "pausing", "paused"].includes(run.status)) ||
      store.combatFullRuns(100000).some((plan) => ["running", "paused"].includes(plan.status)))
      return reply.code(409).send({ error: "Stop active combat training and Full Runs before clearing saved models" });
    const runIds = runs.map((run) => run.id);
    const result = await clearCombatSavedModels(config.artifactDir, runIds);
    scheduler.clearModelSnapshots(runIds);
    return result;
  });
  app.get("/phase3d/full-runs/:id/fitness", async (req, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const plan = store.combatFullRun(id);
    if (!plan) return reply.code(404).send({ error: "Combat Full Run not found" });
    const readRows = async <T,>(runId: string, file: string): Promise<T[]> => {
      try {
        return (await readFile(resolve(config.artifactDir, runId, file), "utf8"))
          .split("\n")
          .filter(Boolean)
          .flatMap((line) => {
            try { return [JSON.parse(line) as T]; }
            catch { return []; }
          });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
        throw error;
      }
    };
    const stages = [] as Array<{ session: CombatSession; points: ReturnType<typeof summarizeCombatFitness> }>;
    for (const stage of plan.stages) {
      const evolutions = await Promise.all(stage.runIds.map((runId) =>
        readRows<CombatFitnessSegment["evolutions"][number]>(runId, "evolution.jsonl")));
      const historical = evolutions.some((rows) => rows.some((row) =>
        !Number.isFinite(row.generationMeanFitness)));
      const episodes = historical
        ? await Promise.all(stage.runIds.map((runId) =>
            readRows<CombatFitnessSegment["episodes"][number]>(runId, "episodes.jsonl")))
        : stage.runIds.map(() => [] as CombatFitnessSegment["episodes"]);
      const segments = stage.runIds.map((runId, index) => ({
        runId,
        agents: store.getRun(runId)?.spec.agents ?? stage.agents,
        population: store.getRun(runId)?.spec.combatPopulation ?? stage.population,
        evolutions: evolutions[index],
        episodes: episodes[index],
      }));
      stages.push({ session: stage.session, points: summarizeCombatFitness(segments) });
    }
    return { id, stages };
  });
  app.post("/phase3d/full-runs", async (req, reply) => {
    assertPlanOwner();
    const { stages: input, sourceRunId, curriculum: mode, duelGenerations } = z
      .object({
        stages: z.array(combatFullStageSchema).min(1),
        sourceRunId: z.uuid().optional(),
        curriculum: z.literal("catalog").optional(),
        duelGenerations: z.number().int().min(1).max(40).optional(),
      })
      .strict()
      .parse(req.body);
    const source = sourceRunId ? store.getRun(sourceRunId) : undefined;
    if (sourceRunId && (!source || source.status !== "completed" ||
      source.spec.stage !== "pvp" || source.spec.skill || !source.spec.combat || source.spec.component !== "pipeline" ||
      (mode !== "catalog" && source.spec.combat !== "C4") ||
      combatTrialPlan(1, source.spec.agents, source.spec.combatPopulation).population !==
        combatTrialPlan(1, input[0].agents, input[0].population).population ||
      source.spec.seed !== input[0].seed))
      throw new Error(mode === "catalog"
        ? "Choose a completed combat run with the same population size and seed"
        : "Choose a completed C4 run with the same population size and seed");
    const curriculum = mode === "catalog"
      ? combatCatalogAfter(source?.spec.combat)
      : sourceRunId ? combatMeleeContinuationSessions : combatMeleeSessions;
    if (
      input.length !== curriculum.length ||
      input.some(
        (stage, index) =>
          stage.session !== curriculum[index].id ||
          stage.agents !== input[0].agents ||
          combatTrialPlan(1, stage.agents, stage.population).population !==
            combatTrialPlan(1, input[0].agents, input[0].population).population ||
          (stage.population !== undefined && stage.population < stage.agents) ||
          stage.seed !== input[0].seed,
      )
    )
      throw new Error(mode === "catalog"
        ? "Combat Full Run requires every remaining catalog stage in order with one population size, batch size and seed"
        : "Combat Full Run requires the melee-only curriculum in order with one population size and seed");
    const trial = combatTrialPlan(1, input[0].agents, input[0].population);
    if (source) {
      let checkpoint: { kind?: string; generation: number; episode?: number; population?: unknown[]; resumeState?: unknown };
      try {
        checkpoint = JSON.parse(await readFile(
          resolve(config.artifactDir, source.id, "checkpoint.json"), "utf8",
        ));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        throw new Error("Source run has no saved population checkpoint");
      }
      if (checkpoint.kind !== "neat-rl" || !checkpoint.resumeState ||
        !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1 ||
        checkpoint.population?.length !== trial.population)
        throw new Error("Source run has no complete population checkpoint");
      if (mode === "catalog" && (checkpoint.episode !== source.spec.episodes ||
        checkpoint.episode !== checkpoint.generation *
          combatTrialPlan(1, source.spec.agents, source.spec.combatPopulation).episodesPerEvolution))
        throw new Error("The ordered curriculum requires a final checkpoint on a generation boundary");
    }
    if (mode === "catalog" && input.some((stage) => stage.episodes % trial.episodesPerEvolution !== 0))
      throw new Error("Use whole generations per stage");
    if (
      store
        .combatFullRuns(1000)
        .some((plan) => ["running", "paused"].includes(plan.status))
    )
      throw new Error("Another Combat Full Run is active");
    if (duelGenerations !== undefined && mode !== "catalog")
      throw new Error("Agent duels are available for the ordered catalog curriculum");
    const numberedStages = input.map((stage) => ({
      ...stage,
      ...(mode === "catalog" ? { minWinRate: COMBAT_CATALOG_MIN_WIN_RATE } : {}),
      runIds: [],
    }));
    const catalogStages = duelGenerations === undefined ? numberedStages : insertCombatDuels(numberedStages, 0, duelGenerations);
    const now = new Date().toISOString();
    const plan: CombatFullRun = {
      id: randomUUID(),
      ...(sourceRunId ? { sourceRunId } : {}),
      ...(mode ? { curriculum: mode } : {}),
      status: "running",
      stageIndex: 0,
      stages: mode === "catalog"
        ? [...catalogStages, catalogMixedStage(catalogStages.at(-1)!)]
        : [...input.map((stage) => ({ ...stage, minWinRate: stage.minWinRate ?? 0.6, runIds: [] })), {
            ...input.at(-1)!, continuous: true, episodes: 300,
            ticksPerEpisode: Math.max(240, input.at(-1)!.ticksPerEpisode), runIds: [],
          }],
      createdAt: now,
      updatedAt: now,
    };
    saveCombatFullRun(plan);
    void advanceCombatFullRuns();
    return reply.code(201).send(plan);
  });
  app.post("/phase3d/full-runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "resume", "cancel", "extend", "extend-current", "next-stage", "previous-stage", "add-duels", "resize-batches"]),
      })
      .parse(req.params);
    const plan = store.combatFullRun(id);
    if (!plan) throw new Error("Combat Full Run not found");
    if (action === "resume") assertPlanOwner(undefined, id);
    if (action === "resize-batches" && (req.body as {defer?: boolean})?.defer === true) {
      if (!["running", "paused"].includes(plan.status) || plan.pendingStageIndex !== undefined || combatPlans.busy())
        throw Error("Wait for a stable combat stage before scheduling a batch change");
      const { agents } = z.object({ agents: z.number().int().min(1).max(config.MAX_AGENTS), defer: z.literal(true) }).strict().parse(req.body);
      const stage = plan.stages[plan.stageIndex];
      if (stage.agents !== agents) {
        for (const entry of resizeCombatStages(plan.stages.slice(plan.stageIndex), agents))
          validateArenaRun(combatSessionSpec(entry));
      }
      plan.pendingAgents = agents === stage.agents ? undefined : agents;
      saveCombatFullRun(plan);
      return plan;
    }
    if (action === "resize-batches") {
      if (plan.curriculum !== "catalog" || plan.status !== "paused" || plan.pendingStageIndex !== undefined)
        throw new Error("Pause the ordered combat curriculum before changing batch size");
      const { agents } = z.object({ agents: z.number().int().min(1).max(config.MAX_AGENTS) }).strict().parse(req.body);
      const remaining = plan.stages.slice(plan.stageIndex);
      const stage = remaining[0];
      if (!stage || remaining.slice(1).some((entry) => entry.runIds.length))
        throw new Error("Batch size changes require unstarted future stages");
      if (scheduler.hasMinecraftWorkers()) throw new Error("Wait for the Minecraft worker to stop before changing batch size");
      const current = stage.runIds.at(-1);
      if (current && agents !== stage.agents) {
        const source = store.getRun(current);
        if (!source || activeRun(source)) throw new Error("Stop the current combat worker before changing batch size");
        const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, current, "checkpoint.json"), "utf8"));
        combatRebatchEpisode(checkpoint.episode, checkpoint.generation, source.spec.agents, agents,
          combatTrialPlan(1, stage.agents, stage.population).population, stage.duel || stage.continuous);
      }
      const replacement = resizeCombatStages(remaining, agents);
      for (const entry of replacement) validateArenaRun(combatSessionSpec(entry));
      plan.pendingAgents = undefined;
      plan.stages.splice(plan.stageIndex, remaining.length, ...replacement);
      saveCombatFullRun(plan);
      return plan;
    }
    if (action === "add-duels") {
      if (plan.curriculum !== "catalog" || plan.status !== "paused" || plan.pendingStageIndex !== undefined)
        throw new Error("Pause the ordered combat curriculum before adding duels");
      if (plan.stages.slice(plan.stageIndex + 1).some((stage) => stage.runIds.length))
        throw new Error("Duel insertion requires unstarted future stages");
      const { generations } = z.object({ generations: z.number().int().min(1).max(40) }).strict().parse(req.body);
      const stages = insertCombatDuels(plan.stages, plan.stageIndex, generations);
      if (stages.length === plan.stages.length) throw new Error("No remaining gaps for new duels");
      plan.stages = stages;
      saveCombatFullRun(plan);
      return plan;
    }
    if (action === "next-stage" || action === "previous-stage") {
      if (!["running", "paused", "completed", "failed"].includes(plan.status) || plan.pendingStageIndex !== undefined)
        throw new Error("This Combat Full Run cannot change stages now");
      const target = action === "next-stage" ? plan.stageIndex + 1 : plan.stageIndex - 1;
      if (target < 0 || target >= plan.stages.length)
        throw new Error("No stage exists in that direction");
      if (!await latestFullRunPopulation(plan.stages, "pvp", plan.sourceRunId))
        throw new Error("Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available");
      const latest = store.combatFullRun(id)!;
      if (latest.stageIndex !== plan.stageIndex || latest.status !== plan.status || latest.pendingStageIndex !== undefined)
        throw new Error("Combat stage changed while preparing navigation; try again");
      const stage = latest.stages[Math.min(latest.stageIndex, latest.stages.length - 1)];
      const ids = stage.runIds.slice(stage.runStartIndex ?? 0);
      const current = ids.length ? store.getRun(ids.at(-1)!) : undefined;
      latest.pendingStageIndex = target;
      latest.status = "running";
      latest.error = undefined;
      saveCombatFullRun(latest);
      if (activeRun(current)) scheduler.action(current!.id, "cancel");
      const evaluation = stage.evaluationRunId ? store.getRun(stage.evaluationRunId) : undefined;
      if (activeRun(evaluation)) scheduler.action(evaluation!.id, "cancel");
      void advanceCombatFullRuns();
      return latest;
    }
    const stage = plan.stages[plan.stageIndex];
    const run = stage?.runIds.length
      ? store.getRun(stage.runIds.at(-1)!)
      : undefined;
    const evaluation = stage?.evaluationRunId ? store.getRun(stage.evaluationRunId) : undefined;
    if (action === "extend-current") {
      if (plan.status !== "paused" || !stage || !run || !["completed", "cancelled", "failed", "interrupted"].includes(run.status) || activeRun(evaluation))
        throw new Error("Pause the current Combat Full Run after its workers stop before adding trials");
      const { additionalEpisodes } = z.object({ additionalEpisodes: z.number().int().min(1).max(10000) }).strict().parse(req.body);
      if (stage.startEpisode === undefined) {
        const previousStage = plan.stages[plan.stageIndex - 1];
        const previous = previousStage?.runIds.length ? store.getRun(previousStage.runIds.at(-1)!) : undefined;
        if (plan.stageIndex > 0 && (!previous || previous.status !== "completed"))
          throw new Error("Previous combat stage checkpoint unavailable");
        const prior = previous ? JSON.parse(await readFile(resolve(config.artifactDir, previous.id, "checkpoint.json"), "utf8")) as { generation: number } : undefined;
        stage.startEpisode = prior ? prior.generation * combatTrialPlan(1, stage.agents, stage.population).episodesPerEvolution : 0;
      }
      const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, run.id, "checkpoint.json"), "utf8")) as { episode: number };
      combatFullRunTargetEpisodes(stage.episodes + additionalEpisodes, checkpoint.episode, stage.startEpisode,
        plan.curriculum === "catalog" ? Number.MAX_SAFE_INTEGER : undefined);
      stage.episodes += additionalEpisodes;
      stage.duelProgress = undefined;
      stage.evaluationRunId = undefined;
      stage.evaluationWinRate = undefined;
      saveCombatFullRun(plan);
      return plan;
    }
    if (action === "extend") {
      if (plan.curriculum === "catalog" || plan.sourceRunId || plan.stages.some((stage, index) =>
        stage.session !== combatSessions[index]?.id))
        throw new Error("Melee-only Full Runs cannot be extended with ranged stages");
      if (!["running", "paused", "completed"].includes(plan.status))
        throw new Error(
          "Finish or resume this Combat Full Run before extending it",
        );
      const missing = combatSessions.slice(plan.stages.length);
      if (!missing.length)
        throw new Error("Combat Full Run already includes every session");
      const { stages } = z
        .object({
          stages: z.array(combatFullStageSchema).length(missing.length),
        })
        .strict()
        .parse(req.body);
      const original = plan.stages[0];
      if (
        !original ||
        stages.some(
          (stage, index) =>
            stage.session !== missing[index].id ||
            stage.agents !== original.agents ||
            combatTrialPlan(1, stage.agents, stage.population).population !==
              combatTrialPlan(1, original.agents, original.population).population ||
            stage.seed !== original.seed,
        )
      )
        throw new Error(
          "New combat stages must follow the curriculum and retain population size and seed",
        );
      plan.stages.push(...stages.map((stage) => ({ ...stage, runIds: [] })));
      if (plan.status === "completed") plan.status = "running";
      saveCombatFullRun(plan);
      if (plan.status === "running") void advanceCombatFullRuns();
      return plan;
    }
    controlFullRun(plan, action, [evaluation, run], store, scheduler);
    if (action === "resume") {
      plan.retryRequested =
        run?.status === "failed" ||
        run?.status === "cancelled" ||
        (!!evaluation &&
          ["failed", "interrupted", "cancelled"].includes(evaluation.status));
    }
    saveCombatFullRun(plan);
    if (action === "resume") void advanceCombatFullRuns();
    return plan;
  });
  app.post("/runs/:id/playback", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    return schedulerFor(id).playback(id, playbackSchema.parse(req.body));
  });
  app.post("/runs/:id/watch", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { username } = z
      .object({ username: z.string().regex(/^rl_[a-f0-9]{6}_\d+$/) })
      .strict()
      .parse(req.body);
    const run = store.getRun(id);
    const agent = store.agents(id).find((agent) => agent.username === username);
    if (
      !run ||
      run.spec.mode !== "minecraft" ||
      !["running", "paused", "pausing"].includes(run.status) ||
      !agent ||
      !["active", "paused"].includes(agent.status)
    )
      throw new Error(
        "Select a spawned, living Minecraft agent from an active run",
      );
    const targetServer = run.spec.simulation ? simulation.server : server;
    targetServer.command(`tp ChilledVibe ${username}`);
    return targetServer.command(`spectate ${username} ChilledVibe`);
  });
  app.post("/runs/:id/:action", async (req,reply) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "resume", "cancel", "rerun"]),
      })
      .parse(req.params);
    if(action!=="cancel"&&retiredTraining(store.getRun(id)?.spec))return reply.code(410).send({error:retiredMessage});
    if (store.getRun(id)?.spec.simulation) throw Error("Control this batch from Simulate");
    if (action === "rerun") {
      const run = store.getRun(id);
      if (!run) throw new Error("Run not found");
      return enqueue(
        runSchema.parse(run.spec),
        run.world?.generationId,
        run.backend?.revision,
      );
    }
    return scheduler.action(id, action);
  });
  app.get("/runs/:id/artifacts/:name", async (req, reply) => {
    const { id, name } = z
      .object({
        id: z.uuid(),
        name: z.enum([
          "config.json",
          "metrics.jsonl",
          "episodes.jsonl",
          "evolution.jsonl",
          "motor-trials.jsonl",
      "locomotion-trials.jsonl",
          "combat-trials.jsonl",
          "interaction-trials.jsonl",
          "skill-results.jsonl",
          "checkpoint.json",
          "models.json",
          "inputs.jsonl",
          "controls.jsonl",
        ]),
      })
      .parse(req.params);
    if (!store.getRun(id))
      return reply.code(404).send({ error: "Run not found" });
    try {
      const path = resolve(config.artifactDir, id, name);
      if (!(await stat(path)).isFile()) throw new Error("Not a file");
      return reply
        .header("content-disposition", `attachment; filename="${name}"`)
        .type(
          name.endsWith("jsonl") ? "application/x-ndjson" : "application/json",
        )
        .send(createReadStream(path));
    } catch {
      return reply.code(404).send({ error: "Artifact not available yet" });
    }
  });
  app.get("/worlds", async () => worlds.catalog());
  app.post("/worlds", async (req) =>
    worlds.create(worldCreateSchema.parse(req.body)),
  );
  app.post("/worlds/:id/activate", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { generationId } = z
      .object({ generationId: z.uuid() })
      .strict()
      .parse(req.body);
    return worlds.activate(id, generationId);
  });
  app.post("/worlds/:id/reset", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const { generationId, randomSeed, settings } = z
      .object({
        generationId: z.uuid(),
        randomSeed: z.boolean().default(false),
        settings: worldSettingsSchema.optional(),
      })
      .strict()
      .parse(req.body);
    return worlds.reset(id, generationId, randomSeed, settings);
  });
  app.post("/server/start", async () => {
    if (worlds.busy) throw new Error("World change in progress");
    if (preparation.running) throw new Error("Server preparation in progress");
    return server.start();
  });
  app.post("/server/prepare", async (req) => {
    const { sourceJar } = z
      .object({
        sourceJar: z
          .string()
          .trim()
          .min(1)
          .max(1000)
          .refine((value) => !/[\r\n\0]/.test(value))
          .optional(),
      })
      .strict()
      .parse(req.body ?? {});
    return preparation.start(sourceJar);
  });
  app.post("/server/stop", async () => {
    if (scheduler.hasMinecraftWorkers())
      throw new Error(
        "Cancel active Minecraft runs and wait for workers to exit before stopping their server",
      );
    void server.stop().catch((error: Error) =>
      store.log({
        at: Date.now(),
        level: "error",
        source: "minecraft",
        message: `Server stop failed: ${error.message}`,
      }),
    );
    return server.state;
  });
  app.post("/server/command", async (req) =>
    server.command(
      z.object({ command: z.string().trim().min(1).max(1000) }).parse(req.body)
        .command,
    ),
  );
  let previousCpu = process.cpuUsage(),
    previousTime = performance.now();
  const lag = monitorEventLoopDelay({ resolution: 20 });
  lag.enable();
  const sample = setInterval(() => {
    const now = performance.now();
    const cpu = process.cpuUsage();
    store.host({
      at: Date.now(),
      cpuPercent:
        ((cpu.user - previousCpu.user + (cpu.system - previousCpu.system)) /
          ((now - previousTime) * 1000)) *
        100,
      memoryMb: process.memoryUsage().rss / 1024 / 1024,
      eventLoopMs: Number.isFinite(lag.mean) ? lag.mean / 1e6 : 0,
    });
    previousCpu = cpu;
    previousTime = now;
    lag.reset();
    scheduler.pump();
  }, 2000);
  const hud = setInterval(() => server.syncViewerHud(), 1000);
  const fullRunTimer = setInterval(() => {
    if (!secondary && !plansStopped())
      void rotation.tick().catch(error => app.log.error(error));
    void advanceCombatFullRuns();
    void advanceSkills();
  }, 2000);
  const prune = setInterval(() => store.prune(), 60000);
  app.addHook("onClose", async () => {
    startupAbort.abort();
    await startupTask;
    fullRunClosing = true;
    clearInterval(fullRunTimer);
    await Promise.allSettled([rotation.drain(), slot.drain()]);
    await Promise.all([lessons.drain(), combatPlans.drain()]);
    clearInterval(hud);
    clearInterval(sample);
    clearInterval(prune);
    lag.disable();
    await closeCurriculum();
    await simulations.close();
    await simulation.scheduler.close();
    await simulation.server.stop();
    await closePlanning();
    await scheduler.close(config.RUN_RECOVERY === "checkpoint");
    await preparation.close();
    await inputPreparation.close();
    await fabricPreparation.close();
    await datasets.close();
    await segmentation.close();
    await goalModels.close();
    await server.stop();
    await archive.close();
    store.close();
  });
  app.addHook("onReady", async () => {
    archive.start();
    startRuntime(false);
    scheduler.pump();
  });
  function startRuntime(manual: boolean) {
    runtimeBooting = true;
    startupError = undefined;
    startupTask = (async () => {
      try {
        if (config.MC_AUTOSTART || ((config.RUN_RECOVERY === "checkpoint" || manual) && store.recoveryRuns().some((r) =>
            r.recovery?.status === "pending" && r.spec.mode === "minecraft"))) {
          if (server.state.status !== "running" && server.state.status !== "starting") server.start();
          await waitForMinecraft(server, startupAbort.signal);
        }
        // Queued work survives a restart, but must still match its recorded runtime.
        for (const run of store.queued()) {
          try {
            runSchema.parse(run.spec);
            const backend = (await backendRegistry).select(run.spec, config.MC_VERSION);
            if (run.backend && backend.revision !== run.backend.revision)
              throw new Error("Queued run backend changed; create a new run with the current backend.");
            if (run.world && (await worlds.context())?.generationId !== run.world.generationId)
              throw new Error("Queued run world generation changed; restore its recorded world before rerunning.");
          } catch (error) {
            run.status = "interrupted";
            run.error = error instanceof Error ? error.message : String(error);
            run.updatedAt = new Date().toISOString();
            store.saveRun(run);
            store.log({ at: Date.now(), level: "warn", source: "recovery", runId: run.id, message: run.error });
          }
        }
        if (config.RUN_RECOVERY === "checkpoint" || manual)
          await recoverRuns({ store, artifactDir: config.artifactDir,
            enqueue: (spec, generation, revision) => enqueue(runSchema.parse(spec), generation, revision),
            stopped: () => startupAbort.signal.aborted });
      } catch (error) {
        if (!startupAbort.signal.aborted) {
          startupError = error instanceof Error ? error.message : String(error);
          store.log({ at: Date.now(), level: "error", source: "recovery", message: startupError });
        }
      } finally {
        runtimeBooting = false;
      }
    })().finally(() => { startupTask = undefined; if (!startupAbort.signal.aborted) scheduler.pump(); });
  }
  return { app, store, scheduler, server, worlds, simulation, advanceSkills };
}
