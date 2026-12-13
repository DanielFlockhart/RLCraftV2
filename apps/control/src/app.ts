import { eligibleAttempt } from "../../../packages/core/src/speedrun.js";
import { combatRecords } from "../../../packages/core/src/combat-lineage.js";
import { checkCombatParent, combatAncestry } from "./combat-fine-tuning.js";
import {networkIds,combatTracks} from "../../../packages/core/src/phase3.js";
import {skillFixture} from "../../../packages/core/src/skill-arenas.js";
import Fastify from "fastify";
import {registerCurriculum} from "./curriculum-control.js";
import {buildScenario} from "../../../packages/core/src/curriculum-fixtures.js";
import {registerPlanning} from "./planning-control.js";
import { registerAnalytics } from "./analytics.js";
import { assessDuels, beginReview, duelTarget, leagueOpponents, panelScore, priorChampion, remember, reviewTask } from "./combat-review.js";
import {validLesson,anchor} from "../../../packages/core/src/generalist.js";
import {createSkillPlan, skillTask, acceptSkillRun} from "./skill-plan.js";
import { reconcileCombat } from "./combat-commit.js";
import { registerLocomotion, locomotionSessionSchema, locomotionSpec } from "./locomotion.js";
import { LOCOMOTION_WORLD } from "../../../packages/core/src/locomotion.js";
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
  type MotorFullRun,
  type MotorFullRunStage,
  type MotorTerrainRun,
  type CombatFullRun,
  type CombatFullRunStage,
  type CombatSession,
  type InteractionSession,
  type InteractionFullRun,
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
  motorArena,
  motorSessions,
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
  combatCatalogAfter,
  combatTrialPlan,
  combatRebatchEpisode,
  COMBAT_CATALOG_MIN_WIN_RATE,
  MAX_COMBAT_POPULATION,
} from "../../../packages/core/src/combat.js";
import {
  interactionArena,
  interactionSessions,
  legacyInteractionSessions,
  interactionSetup,
  skillAffordance,
} from "../../../packages/core/src/interaction.js";
import { summarizeMotorTrials } from "./motor-full-run.js";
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
const skillSchema = z
  .object({
    network: z.enum(networkIds),
    planId:z.uuid().optional(), segment:z.number().int().nonnegative().optional(),
    candidate:z.number().int().nonnegative().optional(),
    panel:z.enum(["screen","confirmA","confirmB","reference","regression"]).optional(),
    recall:z.object({runId:z.uuid(),slot:z.number().int().nonnegative().optional()}).optional(),
    foundationRunId: z.uuid().optional(),
    foundationGeneration: z.number().int().positive().optional(),
    stepStartGeneration: z.number().int().positive().optional(),
    travelVersion:z.union([z.literal(1),z.literal(2)]).optional(),
    generalist:z.boolean().optional(),mixed:z.boolean().optional(),
    step: z.number().int().min(0).max(47),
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
        message: "Choose a specialist network and step",
      });
    if (spec.skill) {
      const t = spec.skill,
        combat = combatTracks[t.network];
      if (
        !validLesson(t) || (combat
          ? spec.stage !== "pvp" || spec.combat !== combat[t.step] ||
            !t.foundationRunId || !t.foundationGeneration || !t.stepStartGeneration ||
            t.stepStartGeneration < t.foundationGeneration ||
            (spec.component === "pipeline"
              ? !t.resume || t.resume !== spec.combatResume || !!t.transfer !== !!spec.combatTransfer
              : !t.source || t.source !== spec.combatSource)
          : spec.stage !== "skill" || (t.generalist && !!t.foundationRunId) ||
            (!!t.foundationRunId!==!!t.foundationGeneration) || (!!t.foundationRunId!==!!t.stepStartGeneration)) ||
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
          message: "Incompatible specialist session",
        });
    }
    if (spec.episodes > 1_000_000_000 && !(spec.combatFullRunId && spec.component === "pipeline"))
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
const fullRunStageSchema = z
  .object({
    session: z.enum(["M0", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]),
    agents: z.number().int().min(1).max(config.MAX_AGENTS),
    episodes: z.number().int().min(1).max(100000),
    ticksPerEpisode: z.number().int().min(1).max(100000),
    tickMs: z.number().int().min(20).max(5000),
    seed: z.number().int().min(0).max(2147483647),
    backend: z.enum(["mineflayer", "fabric"]),
    minSuccessRate: z.number().min(0).max(1).default(0),
    minBestFitness: z.number().finite().optional(),
    maxAttempts: z.number().int().min(1).max(10).default(1),
  })
  .strict();
const fullRunRequestSchema = z
  .object({
    stages: z.array(fullRunStageSchema).length(9),
  })
  .strict()
  .superRefine(({ stages: configured }, ctx) => {
    configured.forEach((stage, index) => {
      if (stage.session !== motorSessions[index].id)
        ctx.addIssue({
          code: "custom",
          path: ["stages", index, "session"],
          message: `Expected ${motorSessions[index].id}`,
        });
      if (
        index < 8 &&
        stage.episodes < motorTrialPlan(1, stage.agents).episodesPerEvolution
      )
        ctx.addIssue({
          code: "custom",
          path: ["stages", index, "episodes"],
          message: "Complete at least one full NEAT evolution",
        });
      if (index > 0 && index < 8 && stage.agents !== configured[0].agents)
        ctx.addIssue({ code: "custom", path: ["stages", index, "agents"],
          message: "M0-M7 must use the same population size to transfer every genome" });
      if (
        index === 8 &&
        (stage.maxAttempts !== 1 || stage.minBestFitness !== undefined)
      )
        ctx.addIssue({
          code: "custom",
          path: ["stages", index],
          message:
            "M8 is frozen evaluation and runs once without a fitness gate",
        });
    });
    if (configured[7]?.seed === configured[8]?.seed)
      ctx.addIssue({
        code: "custom",
        path: ["stages", 8, "seed"],
        message: "M8 needs a different terrain seed from M7",
      });
  });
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
  const plansReady = () => !startupAbort.signal.aborted && !runtimeBooting && (!config.MC_AUTOSTART || minecraftReady());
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
    (username, radius) => {
      server.command(`spreadplayers 0 0 16 ${radius} false ${username}`);
    },
    (requestId, username, target) =>
      server.resolveNaturalTarget(requestId, username, target),
    (run) => !startupAbort.signal.aborted && !runtimeBooting && (run.spec.mode !== "minecraft" ||
      (minecraftReady() && (!run.spec.arena || !!server.state.arenaReady))),
  );
  const simulation = createSimulationRuntime(store, runSchema.parse);
  const schedulerFor = (id: string) =>
    store.getRun(id)?.spec.simulation ? simulation.scheduler : scheduler;
  const trainingRuns = () => store.runs(1000).filter(run => !run.spec.simulation);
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
  function speedrunStatus() {
    return {
      ...store.speedrunHistory(),
      trainerAvailable: stages.some(s => s.id === "survival" && s.policy !== "placeholder"),
    };
  }
  app.get("/speedruns", async () => speedrunStatus());
  async function enqueue(
    spec: ReturnType<typeof runSchema.parse>,
    expectedGeneration?: string,
    expectedBackendRevision?: string,
    assignment?: import("../../../packages/core/src/curriculum.js").Assignment,
  ) {
    if (spec.speedrun) {
      const status = speedrunStatus();
      if (!status.ready) throw Error("Consistent full-game finishes are required for speedrunning");
      if (!status.trainerAvailable) throw Error("Full-game training is unavailable");
    }
    if(spec.mode==="minecraft") assertPlanOwner(spec.skill?.planId);
    if (spec.skill && !assignment) {
      assertSkillIdle(spec.skill.planId);
      if (spec.stage === "skill") {
        const fixture = skillFixture(
          spec.skill,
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
            "Specialists require the managed skill world, arena and loadout",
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
    const locomotionPlan = store.locomotionFullRuns().find((plan) => ["running", "paused"].includes(plan.status));
    if (spec.mode === "minecraft" && locomotionPlan && spec.locomotionFullRunId !== locomotionPlan.id)
      throw new Error("Finish or cancel the Phase 3B Full Run before starting separate Minecraft training");
    if (spec.locomotion) {
      if (trainingRuns().some((r) => r.spec.mode === "minecraft" && ["queued", "running", "paused", "pausing"].includes(r.status)))
        throw new Error("Locomotion sessions run alone; finish or cancel active Minecraft training");
      if (store.interactionFullRuns().some((p) => p.status === "running") || store.combatFullRuns().some((p) => p.status === "running") ||
          store.motorFullRuns().some((p) => p.status === "running") || store.motorTerrainRuns().some((p) => p.status === "running"))
        throw new Error("Finish or pause other Full Runs before starting locomotion training");
      const catalog = await worlds.catalog();
      const profile = catalog.profiles.find((p) => p.id === catalog.active?.profileId);
      const expected = runSchema.parse(locomotionSpec({ session: spec.locomotion, agents: spec.agents, episodes: spec.episodes, tickMs: spec.tickMs, seed: spec.seed }));
      if (profile?.name !== LOCOMOTION_WORLD || spec.mode !== "minecraft" || spec.backend !== "mineflayer" ||
          spec.component !== expected.component || !!spec.continuous !== !!expected.continuous || JSON.stringify(spec.arena) !== JSON.stringify(expected.arena) ||
          JSON.stringify(spec.setup) !== JSON.stringify(expected.setup) || JSON.stringify(spec.rules) !== JSON.stringify(expected.rules) ||
          JSON.stringify(spec.inputs) !== JSON.stringify(expected.inputs) || (spec.locomotion === "L9" && !spec.motorSource))
        throw new Error("Locomotion requires its dedicated Minecraft world, arena, inputs, survival loadout and evaluation source");
      const sourceId = spec.motorResume ?? spec.motorSource;
      if (sourceId) {
        const previous = store.getRun(sourceId);
        if (!previous || previous.spec.stage !== "motor" || previous.spec.component !== "pipeline" ||
            !["completed", "failed", "cancelled", "interrupted"].includes(previous.status) ||
            previous.spec.agents !== spec.agents ||
            (spec.motorResume && !spec.motorTransfer && (previous.spec.locomotion !== spec.locomotion ||
              previous.spec.seed !== spec.seed || previous.spec.ticksPerEpisode !== spec.ticksPerEpisode || previous.spec.tickMs !== spec.tickMs)))
          throw new Error("Locomotion checkpoint needs a compatible finished movement population");
        const cp = JSON.parse(await readFile(resolve(config.artifactDir, sourceId, "checkpoint.json"), "utf8"));
        if (spec.motorResume && (spec.motorTransfer ? cp.generation * motorTrialPlan(1, spec.agents).episodesPerEvolution : cp.episode) >= spec.episodes)
          throw new Error("Locomotion continuation must extend beyond the saved checkpoint");
        new MotorNeat(spec, config.artifactDir);
      }
    }
    if (spec.stage === "motor" && !spec.locomotion) {
      if (store.interactionFullRuns(1000).some((plan) => ["running", "paused"].includes(plan.status)))
        throw new Error("Finish or cancel the Phase 3C Full Run before starting motor training");
      const activePlan = store
        .motorFullRuns()
        .find((plan) => ["running", "paused"].includes(plan.status));
      if (activePlan && spec.motorFullRunId !== activePlan.id)
        throw new Error(
          "A Phase 3A Full Run is active; pause or stop it before starting a separate motor run",
        );
      const terrainPlan = store
        .motorTerrainRuns()
        .find((plan) => plan.status === "running");
      if (terrainPlan && spec.motorTerrain?.planId !== terrainPlan.id)
        throw new Error(
          "A natural terrain continuation is active; stop it before starting another motor run",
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
          "Motor sessions run alone; finish or cancel other Minecraft runs first",
        );
      const source = spec.motorSource
        ? store.getRun(spec.motorSource)
        : undefined;
      if (spec.motorResume) {
        const previous = store.getRun(spec.motorResume);
        const terrainTransfer =
          !!spec.motorTerrain &&
          (previous?.spec.motorTerrain?.planId === spec.motorTerrain.planId ||
            (previous?.spec.motor === "M7" && !previous.spec.motorTerrain));
        if (
          !previous ||
          !["completed", "interrupted", "failed", "cancelled"].includes(
            previous.status,
          ) ||
          previous.spec.stage !== "motor" ||
          previous.spec.component !== "pipeline" || previous.spec.locomotion !== undefined ||
          (!spec.motorTransfer && previous.spec.motor !== spec.motor) ||
          previous.spec.agents !== spec.agents ||
          (!spec.motorTransfer && previous.spec.seed !== spec.seed) ||
          (!spec.motorTransfer && previous.spec.backend !== spec.backend) ||
          (!terrainTransfer && !spec.motorTransfer &&
            previous.spec.ticksPerEpisode !== spec.ticksPerEpisode) ||
          (!spec.motorTransfer && previous.spec.tickMs !== spec.tickMs) ||
          (!spec.motorTransfer && previous.spec.speed !== spec.speed) ||
          (!spec.motorTransfer && previous.spec.generationSeconds !== spec.generationSeconds) ||
          (!terrainTransfer && !spec.motorTransfer &&
            JSON.stringify(previous.spec.arena) !==
              JSON.stringify(spec.arena)) ||
          (!spec.motorTransfer && JSON.stringify(previous.spec.inputs) !==
            JSON.stringify(spec.inputs)) ||
          (!spec.motorTransfer && JSON.stringify(previous.spec.rules) !== JSON.stringify(spec.rules)) ||
          (!spec.motorTransfer && JSON.stringify(previous.spec.setup) !== JSON.stringify(spec.setup)) ||
          (!spec.motorTransfer && JSON.stringify(previous.spec.render) !== JSON.stringify(spec.render))
        )
          throw new Error(
            "Resume requires a finished run with the same session, population, seed, backend, and training settings",
          );
        const checkpoint = JSON.parse(
          await readFile(
            resolve(config.artifactDir, previous.id, "checkpoint.json"),
            "utf8",
          ),
        );
        const completedEpisodes = checkpoint.resumeState
          ? spec.motorTransfer
            ? checkpoint.generation * motorTrialPlan(1, spec.agents).episodesPerEvolution
            : checkpoint.episode
          : checkpoint.generation *
            motorTrialPlan(1, spec.agents).episodesPerEvolution;
        if (
          checkpoint.kind !== "neat-rl" ||
          (checkpoint.session !== spec.motor && !spec.motorTransfer) ||
          (checkpoint.seed !== spec.seed && !spec.motorTransfer) ||
          !Number.isSafeInteger(completedEpisodes) ||
          completedEpisodes < 0 ||
          completedEpisodes >= spec.episodes
        )
          throw new Error(
            "Run has no compatible population checkpoint or no new episodes to train",
          );
        new MotorNeat(spec, config.artifactDir);
      }
      if (spec.motorSource) {
        if (!source || !["completed", "failed", "cancelled", "interrupted"].includes(source.status) ||
          source.spec.stage !== "motor")
          throw new Error("Motor source must be a finished motor run with a population checkpoint");
      }
      if (spec.motor === "M8") {
        if (source?.spec.motor !== "M7" || source.spec.seed === spec.seed)
          throw new Error(
            "M8 requires a completed M7 source and a different terrain seed",
          );
        const checkpoint = JSON.parse(
          await readFile(
            resolve(config.artifactDir, source.id, "checkpoint.json"),
            "utf8",
          ),
        );
        if (checkpoint.kind !== "neat-rl" || checkpoint.generation < 1)
          throw new Error("M8 requires an evolved M7 champion");
      }
      const catalog = await worlds.catalog();
      const profile = catalog.profiles.find(
        (profile) => profile.id === catalog.active?.profileId,
      );
      if (
        spec.mode !== "minecraft" ||
        spec.component !== (spec.motor === "M8" ? "evaluation" : "pipeline") ||
        (spec.motor === "M8" && !spec.motorSource) ||
        !spec.motor ||
        (spec.motorTerrain
          ? (await worlds.context())?.settings.type !== "survival" ||
            (await worlds.context())?.settings.seed !==
              spec.motorTerrain.worldSeed ||
            !!spec.arena
          : profile?.name !== "MLCraft Motor Superflat" ||
            (await worlds.context())?.settings.type !== "flat" ||
            JSON.stringify(spec.arena) !==
              JSON.stringify(motorArena(spec.motor, spec.seed)))
      )
        throw new Error(
          spec.motorTerrain
            ? "Natural training requires its recorded generated survival world"
            : "Motor sessions require the dedicated superflat world and their isolated stage arena",
        );
    }
    if (spec.stage === "pvp") {
      if (store.interactionFullRuns(1000).some((plan) => ["running", "paused"].includes(plan.status)))
        throw new Error("Finish or cancel the Phase 3C Full Run before starting combat training");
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
          .motorTerrainRuns(1000)
          .some((plan) => plan.status === "running") ||
        store
          .motorFullRuns(1000)
          .some((plan) => ["running", "paused"].includes(plan.status))
      )
        throw new Error(
          "Stop Phase 3A training before starting combat training",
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
        if (!source || source.spec.stage !== "pvp" || source.spec.component !== "pipeline")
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
          (previous.spec.skill && previous.spec.skill.network !== spec.skill?.network) ||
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
    if (spec.stage === "interaction") {
      if (store.motorFullRuns(1000).some((plan) => plan.status === "running") ||
        store.combatFullRuns(1000).some((plan) => plan.status === "running") ||
        store.motorTerrainRuns(1000).some((plan) => plan.status === "running"))
        throw new Error("Finish or cancel other Minecraft training plans before starting Phase 3C");
      const activePlan = store.interactionFullRuns(1000)
        .find((plan) => ["running", "paused"].includes(plan.status));
      if (activePlan && spec.interactionFullRunId !== activePlan.id)
        throw new Error("A Phase 3C Full Run is active; finish or cancel it before starting a separate session");
      if (trainingRuns().some((run) => run.spec.mode === "minecraft" &&
        ["queued", "running", "paused", "pausing"].includes(run.status)))
        throw new Error("Interaction sessions run alone; finish or cancel the active Minecraft run");
      if (spec.backend !== "mineflayer" || spec.component !== "pipeline" || !spec.interaction ||
        ![interactionArena(spec.interaction), interactionArena(spec.interaction, true)]
          .some((arena) => JSON.stringify(spec.arena) === JSON.stringify(arena)) ||
        JSON.stringify(spec.setup) !== JSON.stringify(interactionSetup(spec.interaction)) ||
        !(await interactionWorldState()).ready)
        throw new Error("Interaction training requires its dedicated world, isolated arena, loadout, and Mineflayer controls");
      if (spec.interactionResume) {
        const previous = store.getRun(spec.interactionResume);
        if (!previous || previous.spec.stage !== "interaction" ||
          !["completed", "interrupted", "failed", "cancelled"].includes(previous.status) ||
          previous.spec.agents !== spec.agents ||
          (!spec.interactionTransfer && (previous.spec.interaction !== spec.interaction ||
            previous.spec.seed !== spec.seed || previous.spec.ticksPerEpisode !== spec.ticksPerEpisode ||
            previous.spec.tickMs !== spec.tickMs)))
          throw new Error("Interaction continuation requires a compatible finished population run");
        const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, previous.id, "checkpoint.json"), "utf8"));
        const completed = spec.interactionTransfer
          ? checkpoint.generation * motorTrialPlan(1, spec.agents).episodesPerEvolution
          : checkpoint.episode;
        if (checkpoint.kind !== "neat-rl" || !checkpoint.resumeState ||
          !Number.isSafeInteger(completed) || completed >= spec.episodes)
          throw new Error("Interaction checkpoint or requested continuation is invalid");
        new MotorNeat(spec, config.artifactDir);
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
    if (spec.speedrun) {
      if (!world || !eligibleAttempt(spec, world) || store.generationUsed(world.generationId))
        throw Error("Speedrunning requires one unassisted survival attempt in a fresh world");
      if (config.MC_VERSION !== "1.18.1" || backend.descriptor.id !== "mineflayer")
        throw Error("Speedrunning requires verified Mineflayer progression events");
    }
    if (expectedGeneration && world?.generationId !== expectedGeneration)
      throw new Error(
        "Select this run's recorded world generation before rerunning it",
      );
    if (
      spec.motorResume &&
      !spec.motorTransfer &&
      !spec.motorTerrain &&
      store.getRun(spec.motorResume)?.world?.generationId !==
        world?.generationId
    )
      throw new Error(
        "Select the checkpoint run's recorded world generation before continuing training",
      );
    if (spec.mode === "minecraft") arenaConflict(spec, trainingRuns());
    validateRulesCompatibility(spec, trainingRuns());
    if(assignment){
      assertSkillIdle();
      if(!world||!(await interactionWorldState(curriculumWorld)).ready)throw Error("Prepare the Phase 9 world");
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
  });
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
  const snapshot = (): Snapshot => ({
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
  const perception = new SegmentationManager(resolve(config.artifactDir, "perception"), root, config.PYTHON_PATH);
  const recordingWorld = (id: string) => {
    const run = store.getRun(id);
    return run?.spec.inputs?.record && ["completed", "cancelled", "interrupted"].includes(run.status)
      ? run.world?.generationId : undefined;
  };
  app.get("/perception", async () => perception.snapshot());
  app.get("/perception/recordings", async () => store.runs(10000)
    .filter(r => r.spec.inputs?.record && r.world && ["completed","cancelled","interrupted"].includes(r.status))
    .map(r => ({id:r.id, world:r.world!.generationId, backend:r.spec.backend, stage:r.spec.stage})));
  for (const kind of ["dataset","model"] as const)
    app.post(`/perception/${kind}s`, async req => perception.startPerception(kind,req.body,recordingWorld));
  app.post("/perception/:id/predict", async req => {
    const {id}=z.object({id:z.uuid()}).parse(req.params);
    const {runId,username}=z.object({runId:z.uuid(),username:z.string().min(1).max(64)}).strict().parse(req.body);
    const model=perception.snapshot().jobs.find(j=>j.id===id);
    const run=store.getRun(runId);
    if(!model?.stage || model.status!=="completed" || run?.status!=="running" || run.spec.mode!=="minecraft")
      throw new Error("Select a completed model and an active Minecraft run");
    const frames=[];
    for (let i=0;i<(model.stage==="2g"?3:1);i++){
      if(i) await new Promise(resolve=>setTimeout(resolve,200));
      const frame=await schedulerFor(runId).observeAgent(runId,username);
      if(store.getRun(runId)?.episode!==run.episode || !store.agents(runId).some(a=>a.username===username && a.status==="active"))
        throw new Error("Agent or episode changed during observation");
      frames.push({at:frame.at,tick:frame.tick,channels:frame.channels});
    }
    return perception.predict(id,frames);
  });
  app.post("/perception/:id/cancel", async req => perception.cancel((req.params as {id:string}).id));
  app.get("/perception/:id/artifacts/:file", async (req,reply) => {
    const {id,file}=req.params as {id:string;file:string};
    const path=perception.artifact(id,file);
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    return reply.send(createReadStream(path));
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
  app.post("/runs", async (req, reply) => {
    const spec=runSchema.parse(req.body);
    if(spec.skill)throw new Error("Use the managed Phase 3 specialist launcher");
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
  let motorWorldPreparation: Promise<void> | undefined;
  async function prepareMotorWorld() {
    assertPlanOwner();
    if ((await motorWorldState()).ready) return;
    if (motorWorldPreparation) return motorWorldPreparation;
    if (store.motorTerrainRuns(1000).some((plan) => plan.status === "running"))
      throw new Error(
        "Stop natural terrain training before switching to the motor superflat world",
      );
    if (store.interactionFullRuns(1000).some((plan) => ["running", "paused"].includes(plan.status)))
      throw new Error("Finish or cancel the Phase 3C Full Run before switching worlds");
    motorWorldPreparation = (async () => {
      if (
        store.locomotionFullRuns().some((plan) => plan.status === "running") ||
        scheduler.hasMinecraftWorkers() ||
        store.queued().some((run) => run.spec.mode === "minecraft")
      )
        throw new Error(
          "Finish or cancel active Minecraft runs before switching to the motor world",
        );
      if (server.state.status === "running") await server.stop();
      const catalog = await worlds.catalog();
      const existing = catalog.profiles.find(
        (profile) => profile.name === motorWorldName,
      );
      if (existing)
        await worlds.activate(existing.id, existing.generations[0].id);
      else
        await worlds.create({
          name: motorWorldName,
          settings: {
            type: "flat",
            seed: "31415926",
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
      const deadline = Date.now() + 90000;
      while (Date.now() < deadline) {
        const state = await motorWorldState();
        if (state.ready) return;
        if (server.state.status === "failed")
          throw new Error("Motor world server failed to start");
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      throw new Error("Motor world server did not become ready");
    })().finally(() => {
      motorWorldPreparation = undefined;
    });
    return motorWorldPreparation;
  }
  app.post("/phase3a/world", async () => {
    await prepareMotorWorld();
    return motorWorldState();
  });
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
  async function prepareCombatWorld(planId?:string) {
    assertPlanOwner(planId);
    if ((await combatWorldState()).ready) return;
    if (combatWorldPreparation) return combatWorldPreparation;
    combatWorldPreparation = (async () => {
      if (
        store.locomotionFullRuns().some((plan) => ["running", "paused"].includes(plan.status)) ||
        store.interactionFullRuns(1000).some((plan) => ["running", "paused"].includes(plan.status)) ||
        store
          .motorTerrainRuns(1000)
          .some((plan) => plan.status === "running") ||
        store
          .motorFullRuns(1000)
          .some((plan) => ["running", "paused"].includes(plan.status)) ||
        store.locomotionFullRuns().some((plan) => plan.status === "running") ||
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
        store.locomotionFullRuns().some((plan) => plan.status === "running") ||
        scheduler.hasMinecraftWorkers() ||
        store.queued().some((run) => run.spec.mode === "minecraft") ||
        store.combatFullRuns(1000).some((plan) => plan.status === "running") ||
        store.motorFullRuns(1000).some((plan) => plan.status === "running") ||
        store.motorTerrainRuns(1000).some((plan) => plan.status === "running")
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
  const closeCurriculum = registerCurriculum(
    app,
    store,
    scheduler,
    config.artifactDir,
    async (job, r) => {
      assertSkillIdle();
      const fixture = buildScenario(job, r.seed, 1, r.agents);
      const { curriculumDimension, ...arena } = fixture.arena;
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
        skill: fixture.steps[0].fixture.session,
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
  );
  const simulations = registerSimulations(
    app, store, simulation.scheduler, config.artifactDir, simulation.adapter,
  );
  app.get("/phase3c/world", async()=>interactionWorldState());
  app.post("/phase3c/world", async () => {
    await prepareInteractionWorld();
    return interactionWorldState();
  });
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
  function interactionSessionSpec(settings: {
    session: InteractionSession; agents: number; episodes: number;
    ticksPerEpisode: number; tickMs: number; seed: number; continuous?: boolean;
  }, source?: { id: string; generation: number }, fullRun?: { id: string; stage: number }, legacy = false) {
    return runSchema.parse({
      stage: "interaction", interaction: settings.session, mode: "minecraft", component: "pipeline",
      backend: "mineflayer", agents: settings.agents,
      episodes: settings.episodes + (source && fullRun
        ? source.generation * motorTrialPlan(1, settings.agents).episodesPerEvolution : 0),
      ticksPerEpisode: settings.ticksPerEpisode, tickMs: settings.tickMs, seed: settings.seed,
      continuous: settings.continuous ?? false,
      ...(source ? { interactionResume: source.id, interactionTransfer: !!fullRun } : {}),
      ...(fullRun ? { interactionFullRunId: fullRun.id, interactionFullRunStage: fullRun.stage } : {}),
      inputs: motorInputConfig(),
      arena: interactionArena(settings.session, legacy), setup: interactionSetup(settings.session),
      rules: { ...DEFAULT_TRAINING_RULES, noHungerLoss: true, pvp: false,
        world: { doMobSpawning: false, doDaylightCycle: false, doWeatherCycle: false, mobGriefing: false, doFireTick: false } },
    });
  }
  app.post("/phase3c/sessions", async (req, reply) => {
    const input = z.object({
      session: z.enum(interactionSessions.map((session) => session.id) as [InteractionSession, ...InteractionSession[]]),
      agents: z.number().int().min(1).max(config.MAX_AGENTS).default(Math.min(8, config.MAX_AGENTS)),
      episodes: z.number().int().min(1).max(100000).default(32),
      ticksPerEpisode: z.number().int().min(1).max(1000).default(60),
      tickMs: z.number().int().min(20).max(5000).default(100),
      seed: z.number().int().min(0).max(2147483647).default(42),
    }).strict().parse(req.body ?? {});
    await prepareInteractionWorld();
    return reply.code(201).send(await enqueue(interactionSessionSpec(input)));
  });
  app.post("/phase3c/resume", async (req, reply) => {
    const { runId, additionalEpisodes } = z.object({
      runId: z.uuid(), additionalEpisodes: z.number().int().min(1).max(100000),
    }).strict().parse(req.body);
    const source = store.getRun(runId);
    if (!source || source.spec.stage !== "interaction" || source.spec.component !== "pipeline" ||
      !["completed", "interrupted", "failed", "cancelled"].includes(source.status))
      throw new Error("Select a finished Phase 3C training run");
    const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, runId, "checkpoint.json"), "utf8"));
    if (checkpoint.kind !== "neat-rl" || !checkpoint.resumeState ||
      !Number.isSafeInteger(checkpoint.episode) || checkpoint.episode < 1)
      throw new Error("This run has no complete NEAT population checkpoint");
    await prepareInteractionWorld();
    const spec = runSchema.parse({ ...source.spec, interactionResume: runId,
      interactionTransfer: false, interactionFullRunId: undefined,
      interactionFullRunStage: undefined,
      episodes: checkpoint.episode + additionalEpisodes, startPaused: false });
    return reply.code(201).send(await enqueue(spec));
  });
  async function latestFullRunPopulation(
    stages: Array<{ runIds: string[] }>,
    expectedStage: "motor" | "interaction" | "pvp",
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
          checkpoint.population.length === (expectedStage === "pvp"
            ? combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation).population
            : Math.max(8, run.spec.agents)))
          return id;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      }
    }
    return undefined;
  }
  const activeRun = (run?: Run) => !!run && ["queued", "running", "paused", "pausing"].includes(run.status);
  let interactionFullRunTicking = false;
  async function advanceInteractionFullRuns() {
    if (!plansReady()) return;
    if (interactionFullRunTicking || fullRunClosing) return;
    interactionFullRunTicking = true;
    try {
      for (const plan of store.interactionFullRuns(1000)) {
        const continuous = plan.stages.find((stage) => stage.continuous);
        if (continuous && !continuous.runIds.length &&
          (continuous.ticksPerEpisode < 240 || continuous.runStartIndex !== 0)) {
          continuous.ticksPerEpisode = 240;
          continuous.runStartIndex = 0;
          plan.updatedAt = new Date().toISOString();
          store.saveInteractionFullRun(plan);
        }
        if ((plan.stages.length !== interactionSessions.length &&
          plan.stages.length !== legacyInteractionSessions.length) ||
          plan.stages.some((stage) => stage.continuous) ||
          !["running", "paused", "completed"].includes(plan.status)) continue;
        const final = plan.stages.at(-1)!;
        plan.stages.push({ ...final, continuous: true, episodes: 300,
          ticksPerEpisode: Math.max(240, final.ticksPerEpisode), runIds: [], runStartIndex: 0 });
        if (plan.status === "completed") plan.status = "paused";
        plan.updatedAt = new Date().toISOString();
        store.saveInteractionFullRun(plan);
      }
      for (const plan of store.interactionFullRuns(1000).filter((entry) => entry.status === "running")) {
        try {
          if (plan.pendingStageIndex !== undefined) {
            const currentStage = plan.stages[Math.min(plan.stageIndex, plan.stages.length - 1)];
            const currentIds = currentStage.runIds.slice(currentStage.runStartIndex ?? 0);
            const currentRun = currentIds.length ? store.getRun(currentIds.at(-1)!) : undefined;
            if (activeRun(currentRun) || scheduler.hasMinecraftWorkers()) continue;
            const sourceId = await latestFullRunPopulation(plan.stages, "interaction");
            if (!sourceId) {
              plan.status = "paused";
              plan.error = "Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available.";
              plan.pendingStageIndex = undefined;
            } else {
              plan.stageIndex = plan.pendingStageIndex;
              plan.navigationSourceRunId = sourceId;
              plan.pendingStageIndex = undefined;
              plan.retryRequested = false;
              plan.error = undefined;
              for (const stage of plan.stages.slice(plan.stageIndex))
                stage.runStartIndex = stage.runIds.length;
            }
            plan.updatedAt = new Date().toISOString();
            store.saveInteractionFullRun(plan);
            continue;
          }
          if (plan.stageIndex >= plan.stages.length) {
            plan.status = "completed";
            plan.updatedAt = new Date().toISOString();
            store.saveInteractionFullRun(plan);
            continue;
          }
          const stage = plan.stages[plan.stageIndex];
          const orphan = store.runs(1000).find((run) =>
            run.spec.interactionFullRunId === plan.id &&
            run.spec.interactionFullRunStage === plan.stageIndex &&
            !stage.runIds.includes(run.id));
          if (orphan) {
            stage.runIds.push(orphan.id);
            store.saveInteractionFullRun(plan);
          }
          const currentIds = stage.runIds.slice(stage.runStartIndex ?? 0);
          const last = currentIds.length ? store.getRun(currentIds.at(-1)!) : undefined;
          if (last && ["queued", "running", "paused", "pausing"].includes(last.status)) continue;
          if (last?.status === "completed" && !stage.continuous) {
            plan.stageIndex++;
            if (plan.stageIndex >= plan.stages.length) plan.status = "completed";
            plan.updatedAt = new Date().toISOString();
            store.saveInteractionFullRun(plan);
            continue;
          }
          if (last && !["failed", "cancelled", "interrupted", ...(stage.continuous ? ["completed"] : [])].includes(last.status))
            throw new Error(`Unexpected interaction run state ${last.status}`);
          const transientFailure = !!last && last.status === "failed" &&
            /Minecraft connection ended|Timed out|teleport rejected|Arena teleport was not synchronised/i.test(last.error ?? "");
          const consecutiveTransientFailures = [...currentIds].reverse().findIndex((id) => {
            const run = store.getRun(id);
            return run?.status !== "failed" ||
              !/Minecraft connection ended|Timed out|teleport rejected|Arena teleport was not synchronised/i.test(run.error ?? "");
          });
          const autoRetry = transientFailure &&
            (consecutiveTransientFailures < 0 ? currentIds.length : consecutiveTransientFailures) < 3;
          if (last && last.status !== "completed" && !plan.retryRequested && !autoRetry) {
            plan.status = "paused";
            plan.error = `${stage.session} run ${last.id.slice(0, 8)} ${last.status}. Resume the Full Run to retry this stage.`;
            plan.updatedAt = new Date().toISOString();
            store.saveInteractionFullRun(plan);
            continue;
          }
          if (scheduler.hasMinecraftWorkers()) continue;
          const prior = plan.navigationSourceRunId ??
            (stage.continuous && last?.status === "completed" ? last.id :
              plan.stageIndex ? plan.stages[plan.stageIndex - 1].runIds.at(-1) : undefined);
          let source: { id: string; generation: number } | undefined;
          if (prior) {
            const run = store.getRun(prior);
            if (!plan.navigationSourceRunId && run?.status !== "completed")
              throw new Error("Previous interaction stage is not complete");
            const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, prior, "checkpoint.json"), "utf8"));
            if (checkpoint.kind !== "neat-rl" || !checkpoint.resumeState ||
              !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 1)
              throw new Error("Previous interaction stage has no evolved population checkpoint");
            source = { id: prior, generation: checkpoint.generation };
          }
          await prepareInteractionWorld();
          const currentPlan = store.interactionFullRun(plan.id);
          if (fullRunClosing || currentPlan?.status !== "running" || currentPlan.pendingStageIndex !== undefined) continue;
          const partialCheckpoint = last ? await readFile(
            resolve(config.artifactDir, last.id, "checkpoint.json"), "utf8",
          ).then((body) => JSON.parse(body)).catch(() => undefined) : undefined;
          const continuePartial = partialCheckpoint?.kind === "neat-rl" &&
            partialCheckpoint.resumeState && Number.isSafeInteger(partialCheckpoint.episode) &&
            partialCheckpoint.episode > 0 && partialCheckpoint.episode < last!.spec.episodes;
          const spec = continuePartial
            ? runSchema.parse({ ...last!.spec, interactionResume: last!.id,
                interactionTransfer: false, startPaused: false })
            : interactionSessionSpec(stage, source, { id: plan.id, stage: plan.stageIndex },
                plan.stages.length === legacyInteractionSessions.length);
          if (store.interactionFullRun(plan.id)?.pendingStageIndex !== undefined) continue;
          const run = await enqueue(spec);
          const latest = store.interactionFullRun(plan.id)!;
          latest.stages[plan.stageIndex].runIds.push(run.id);
          if (latest.pendingStageIndex !== undefined || latest.status !== "running")
            scheduler.action(run.id, "cancel");
          else {
            latest.navigationSourceRunId = undefined;
            latest.error = undefined;
            latest.retryRequested = false;
          }
          latest.updatedAt = new Date().toISOString();
          store.saveInteractionFullRun(latest);
        } catch (error) {
          plan.status = "paused";
          plan.error = (error as Error).message;
          plan.updatedAt = new Date().toISOString();
          store.saveInteractionFullRun(plan);
        }
      }
    } finally {
      interactionFullRunTicking = false;
    }
  }
  app.get("/phase3c/full-runs", async () => store.interactionFullRuns());
  app.post("/phase3c/full-runs", async (req, reply) => {
    const input = z.object({
      agents: z.number().int().min(1).max(config.MAX_AGENTS),
      episodesPerStage: z.number().int().min(1).max(100000).optional(),
      stages: z.array(z.object({
        session: z.enum(interactionSessions.map((session) => session.id) as [InteractionSession, ...InteractionSession[]]),
        generations: z.number().int().min(1),
      }).strict()).length(interactionSessions.length).optional(),
      ticksPerEpisode: z.number().int().min(1).max(1000),
      tickMs: z.number().int().min(20).max(5000),
      seed: z.number().int().min(0).max(2147483647),
    }).strict().parse(req.body);
    const episodesPerEvolution = motorTrialPlan(1, input.agents).episodesPerEvolution;
    if ((input.stages === undefined) === (input.episodesPerStage === undefined))
      throw new Error("Provide stage generations or episodes per stage");
    if (input.episodesPerStage !== undefined && input.episodesPerStage % episodesPerEvolution !== 0)
      throw new Error("Episodes per stage must complete whole NEAT evolutions");
    if (input.stages?.some((stage, index) =>
      stage.session !== interactionSessions[index].id ||
      stage.generations * episodesPerEvolution > 100000))
      throw new Error("Provide ordered Phase 3C stages with at most 100,000 trial episodes each");
    const stageEpisodes = interactionSessions.map((session, index) => ({
      session: session.id,
      episodes: input.stages ? input.stages[index].generations * episodesPerEvolution : input.episodesPerStage!,
    }));
    if (store.interactionFullRuns(1000).some((plan) => ["running", "paused"].includes(plan.status)))
      throw new Error("Finish or cancel the existing Phase 3C Full Run first");
    if (store.motorFullRuns(1000).some((plan) => plan.status === "running") ||
      store.combatFullRuns(1000).some((plan) => plan.status === "running") ||
      store.motorTerrainRuns(1000).some((plan) => plan.status === "running"))
      throw new Error("Finish or cancel other Minecraft training plans before starting Phase 3C");
    if (trainingRuns().some((run) => run.spec.mode === "minecraft" &&
      ["queued", "running", "paused", "pausing"].includes(run.status)))
      throw new Error("Finish or cancel the active Minecraft run first");
    for (const stage of stageEpisodes)
      validateArenaRun(interactionSessionSpec({
        session: stage.session, agents: input.agents, episodes: stage.episodes,
        ticksPerEpisode: input.ticksPerEpisode, tickMs: input.tickMs, seed: input.seed,
      }));
    await prepareInteractionWorld();
    const now = new Date().toISOString();
    const plan: InteractionFullRun = {
      id: randomUUID(), status: "running", stageIndex: 0,
      stages: [...stageEpisodes.map((stage) => ({
        session: stage.session, agents: input.agents, episodes: stage.episodes,
        ticksPerEpisode: input.ticksPerEpisode, tickMs: input.tickMs, seed: input.seed, runIds: [],
      })), {
        session: stageEpisodes.at(-1)!.session, agents: input.agents, episodes: 300,
        ticksPerEpisode: Math.max(240, input.ticksPerEpisode), tickMs: input.tickMs, seed: input.seed,
        continuous: true, runIds: [],
      }],
      createdAt: now, updatedAt: now,
    };
    store.saveInteractionFullRun(plan);
    void advanceInteractionFullRuns();
    return reply.code(201).send(plan);
  });
  app.post("/phase3c/full-runs/:id/:action", async (req) => {
    const { id, action } = z.object({ id: z.uuid(), action: z.enum(["pause", "resume", "cancel", "next-stage", "previous-stage"]) }).parse(req.params);
    const plan = store.interactionFullRun(id);
    if (!plan) throw new Error("Interaction Full Run not found");
    if (action === "next-stage" || action === "previous-stage") {
      if (!["running", "paused", "completed"].includes(plan.status) || plan.pendingStageIndex !== undefined)
        throw new Error("This Phase 3C Full Run cannot change stages now");
      const target = action === "next-stage" ? plan.stageIndex + 1 : plan.stageIndex - 1;
      if (target < 0 || target >= plan.stages.length)
        throw new Error("No stage exists in that direction");
      if (!await latestFullRunPopulation(plan.stages, "interaction"))
        throw new Error("Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available");
      const latest = store.interactionFullRun(id)!;
      if (latest.stageIndex !== plan.stageIndex || latest.status !== plan.status || latest.pendingStageIndex !== undefined)
        throw new Error("Phase 3C stage changed while preparing navigation; try again");
      const stage = latest.stages[Math.min(latest.stageIndex, latest.stages.length - 1)];
      const ids = stage.runIds.slice(stage.runStartIndex ?? 0);
      const current = ids.length ? store.getRun(ids.at(-1)!) : undefined;
      latest.pendingStageIndex = target;
      latest.status = "running";
      latest.error = undefined;
      latest.updatedAt = new Date().toISOString();
      store.saveInteractionFullRun(latest);
      if (activeRun(current)) scheduler.action(current!.id, "cancel");
      void advanceInteractionFullRuns();
      return latest;
    }
    if (action === "pause" && plan.status === "running") plan.status = "paused";
    if (action === "resume" && plan.status === "paused") {
      plan.status = "running";
      plan.error = undefined;
      const stage = plan.stages[plan.stageIndex];
      const last = stage?.runIds.length ? store.getRun(stage.runIds.at(-1)!) : undefined;
      plan.retryRequested = !!last && ["failed", "cancelled", "interrupted"].includes(last.status);
    }
    if (action === "cancel" && ["running", "paused"].includes(plan.status)) {
      plan.status = "cancelled";
      const stage = plan.stages[plan.stageIndex];
      const run = stage?.runIds.length ? store.getRun(stage.runIds.at(-1)!) : undefined;
      if (run && ["queued", "running", "paused", "pausing"].includes(run.status))
        scheduler.action(run.id, "cancel");
    }
    plan.updatedAt = new Date().toISOString();
    store.saveInteractionFullRun(plan);
    if (action === "resume") void advanceInteractionFullRuns();
    return plan;
  });
  function motorSessionSpec(
    settings: Pick<
      MotorFullRunStage,
      | "session"
      | "agents"
      | "episodes"
      | "ticksPerEpisode"
      | "tickMs"
      | "seed"
      | "backend"
      | "continuous"
    >,
    sourceRunId?: string,
    fullRun?: { id: string; stage: number },
    transferGeneration?: number,
  ) {
    const transfer = sourceRunId !== undefined && transferGeneration !== undefined &&
      settings.session !== "M8";
    return runSchema.parse({
      stage: "motor",
      motor: settings.session,
      mode: "minecraft",
      component: settings.session === "M8" ? "evaluation" : "pipeline",
      ...(sourceRunId ? transfer
        ? { motorResume: sourceRunId, motorTransfer: true }
        : { motorSource: sourceRunId } : {}),
      ...(fullRun
        ? { motorFullRunId: fullRun.id, motorFullRunStage: fullRun.stage }
        : {}),
      agents: settings.agents,
      episodes: settings.episodes + (transfer
        ? transferGeneration * motorTrialPlan(1, settings.agents).episodesPerEvolution
        : 0),
      ticksPerEpisode: settings.ticksPerEpisode,
      tickMs: settings.tickMs,
      seed: settings.seed,
      continuous: settings.continuous ?? false,
      backend: settings.backend,
      arena: motorArena(settings.session, settings.seed),
      rules: {
        ...DEFAULT_TRAINING_RULES,
        noHungerLoss: true,
        pvp: false,
        fallDamage: false,
        drowningDamage: false,
        difficulty: "peaceful",
        world: {
          doMobSpawning: false,
          doDaylightCycle: false,
          doWeatherCycle: false,
        },
      },
    });
  }
  async function motorTransferGeneration(sourceRunId: string | undefined,
    session: import("@mlcraft/core").MotorSession, agents: number) {
    if (!sourceRunId || session === "M8") return undefined;
    const source = store.getRun(sourceRunId);
    if (!source || source.spec.stage !== "motor" ||
        source.spec.component !== "pipeline" || source.spec.agents !== agents)
      throw new Error("Motor stage transfer requires the same population size as the completed source stage");
    const checkpoint = JSON.parse(await readFile(
      resolve(config.artifactDir, sourceRunId, "checkpoint.json"), "utf8",
    ));
    if (checkpoint.kind !== "neat-rl" || !checkpoint.resumeState ||
        !Number.isSafeInteger(checkpoint.generation) || checkpoint.generation < 0)
      throw new Error("Motor stage transfer requires a complete population checkpoint");
    return checkpoint.generation as number;
  }
  app.post("/phase3a/sessions", async (req, reply) => {
    const {
      session,
      agents,
      episodes,
      ticksPerEpisode,
      tickMs,
      seed,
      backend,
    } = z
      .object({
        session: z.enum(["M0", "M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8"]),
        agents: z
          .number()
          .int()
          .min(1)
          .max(config.MAX_AGENTS)
          .default(Math.min(32, config.MAX_AGENTS)),
        episodes: z.number().int().min(1).max(100000).default(64),
        ticksPerEpisode: z.number().int().min(1).max(100000).default(80),
        tickMs: z.number().int().min(20).max(5000).default(100),
        seed: z.number().int().min(0).max(2147483647).default(42),
        backend: z.enum(["mineflayer", "fabric"]).default("mineflayer"),
      })
      .strict()
      .parse(req.body ?? {});
    await prepareMotorWorld();
    if (!motorSessions.some((entry) => entry.id === session))
      throw new Error("Unknown motor session");
    const previous = Number(session.slice(1)) - 1;
    const priorRuns = previous >= 0
      ? store.runs(1000).filter((run) =>
          run.status === "completed" && run.spec.stage === "motor" && !run.spec.locomotion &&
          run.spec.motor === `M${previous}`)
      : [];
    const source = priorRuns.find((run) =>
      session === "M8" || run.spec.agents === agents);
    if (session !== "M8" && priorRuns.length && !source)
      throw new Error("Use the previous motor stage's agent count to carry its complete population forward");
    if (session === "M8" && !source)
      throw new Error("Complete an M7 run before testing generalisation on M8");
    const spec = motorSessionSpec(
      { session, agents, episodes, ticksPerEpisode, tickMs, seed, backend },
      source?.id,
      undefined,
      await motorTransferGeneration(source?.id, session, agents),
    );
    return reply.code(201).send(await enqueue(spec));
  });
  app.post("/phase3a/resume", async (req, reply) => {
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
      source.spec.stage !== "motor" || source.spec.locomotion !== undefined ||
      source.spec.component !== "pipeline"
    )
      throw new Error("Select a previous M0-M7 training run");
    const checkpoint = JSON.parse(
      await readFile(
        resolve(config.artifactDir, runId, "checkpoint.json"),
        "utf8",
      ),
    );
    const completedEpisodes = checkpoint.resumeState
      ? checkpoint.episode
      : checkpoint.generation *
        motorTrialPlan(1, source.spec.agents).episodesPerEvolution;
    if (
      !Number.isSafeInteger(completedEpisodes) ||
      completedEpisodes < 0 ||
      completedEpisodes + additionalEpisodes > 100000
    )
      throw new Error(
        "Checkpoint cannot continue for the requested number of episodes",
      );
    const spec = runSchema.parse({
      ...source.spec,
      motorSource: undefined,
      motorResume: runId,
      motorTransfer: false,
      episodes: completedEpisodes + additionalEpisodes,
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
  function assertPlanOwner(id?: string) {
    const owner = store
      .skillPlans()
      .find((p) => ["running", "paused"].includes(p.status));
    if (owner?.id !== id)
      throw Error(
        "A specialist Full Run owns the server or is no longer active",
      );
  }
  function assertSkillIdle(id?: string) {
    assertPlanOwner(id);
    if (
      scheduler.hasMinecraftWorkers() ||
      store.queued().some((r) => r.spec.mode === "minecraft") ||
      // A paused Combat plan can yield the world once its worker has exited.
      store.combatFullRuns(1000).some((p) => p.status === "running") ||
      [
        store.motorFullRuns(1000),
        store.motorTerrainRuns(1000),
        store.locomotionFullRuns(),
        store.interactionFullRuns(1000),
      ].some((plans) =>
        plans.some((p) => ["running", "paused", "pausing"].includes(p.status)),
      )
    )
      throw new Error(
        "A Minecraft run or training plan owns the server. Specialist training cannot change its world.",
      );
  }
  const skillRequest = skillSchema
    .pick({ network: true, step: true, population: true,generalist:true })
    .extend({
      agents: z.number().int().min(1).max(Math.min(128, config.MAX_AGENTS)),
      generations: z.number().int().min(1).max(10000),
      ticksPerEpisode: z.number().int().min(1).max(2000),
      tickMs: z.number().int().min(50).max(1000).default(100),
      seed: z.number().int().min(0).max(2147483647),
      sourceRunId: z.uuid().optional(),
      evaluate: z.boolean().default(false),
    })
    .strict();
  app.post("/phase3/skills", async (req, reply) =>
    reply.code(201).send(await launchSkill(skillRequest.extend({travelVersion:skillSchema.shape.travelVersion}).parse(req.body))),
  );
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
    const travelVersion=network.startsWith("3B") ? input.travelVersion ?? (input.planId?1:2) : undefined;
    if(!validLesson({...input,travelVersion}) || (input.travelVersion && !network.startsWith("3B")))throw Error("Unknown lesson or invalid generalist");
    const combat = combatTracks[network]?.[step];
    const branch=!combat&&!input.generalist&&!!prior?.spec.skill?.generalist;
    if(!combat&&!input.generalist&&!branch&&!prior?.spec.skill?.foundationRunId)throw Error("Select a trained stage generalist before fine-tuning");
    if(branch && (evaluate||prior?.spec.skill?.network!==anchor(network)))throw Error("Invalid generalist parent");
    if (combat) checkCombatParent(prior, input);
    const transfer = !!prior && (branch|| (travelVersion && travelVersion!==(prior.spec.skill?.travelVersion??1)) ||prior.spec.skill?.step !== step || !!prior.spec.skill?.mixed!==!!input.mixed);
    let ancestry: ReturnType<typeof combatAncestry> | undefined;
    let base = 0;
    if (input.sourceRunId) {
      if (!prior) throw new Error("Training source not found");
      if (!combat) {
        const matchingSettings =
          prior.spec.seed === seed &&
          prior.spec.skill?.population === population &&
          prior.spec.agents === agents &&
          (transfer ||
            (prior.spec.tickMs === tickMs &&
              prior.spec.ticksPerEpisode === ticksPerEpisode));
        if (
          !prior.spec.skill || (!branch && (prior.spec.skill.network !== network || !!prior.spec.skill.generalist!==!!input.generalist)) ||
          prior.spec.component !== "pipeline" ||
          !["completed", "failed", "cancelled", "interrupted"].includes(
            prior.status,
          ) ||
          (!evaluate && !matchingSettings)
        )
          throw new Error(
            "Select a finished population for this network with matching seed, batch size and timing",
          );
      }
      await reconcileCombat(config.artifactDir, prior, store);
      const saved = JSON.parse(
        await readFile(
          resolve(config.artifactDir, prior.id, "checkpoint.json"),
          "utf8",
        ),
      );
      if (
        !saved.resumeState ||
        ((transfer || evaluate) && !saved.resumeState.hasChampion)
      )
        throw new Error(
          "A complete evolved generation is required for transfer or evaluation",
        );
      if (combat) ancestry = combatAncestry(prior, step, saved);
      else if(branch || prior.spec.skill?.foundationRunId){
        if(branch && (!saved.generalist || !saved.resumeState.hasChampion || !(saved.generation>=1)))throw Error("An evolved generalist is required");
        ancestry={foundationRunId:branch?prior.id:prior.spec.skill!.foundationRunId!,
          foundationGeneration:branch?saved.generation:prior.spec.skill!.foundationGeneration!,
          stepStartGeneration:transfer?saved.generation:prior.spec.skill!.stepStartGeneration!};
      }
      if (!evaluate)
        base = transfer ? saved.generation * rounds : saved.episode;
    }
    const skill = {
      network,
      travelVersion, generalist:input.generalist,mixed:input.mixed,
      planId: input.planId,
      segment: input.segment,
      candidate: input.slot,
      panel: input.panel,
      recall: input.recall,
      step,
      population,
      ...ancestry,
      ...(prior
        ? evaluate
          ? { source: prior.id }
          : { resume: prior.id, transfer }
        : {}),
    };
    const episodes = evaluate
      ? Math.min(travelVersion===2?42:40, input.generations)
      : base + rounds * input.generations;
    if (
      !Number.isSafeInteger(episodes) ||
      episodes - base > 100000 ||
      episodes > 1_000_000_000
    )
      throw new Error("Choose fewer generations per session");
    return {prior,combat,skill,episodes,transfer};
  }
  async function launchSkill(input: SkillLaunch) {
    const {prior,combat,skill,episodes,transfer}=await prepareSkill(input);
    const {network,step,population,agents,seed,ticksPerEpisode,tickMs,evaluate}=input;
    if (combat) {
      const spec = combatSessionSpec(
        {
          session: combat,
          seed: input.panelSeed ?? seed,
          agents,
          population,
          episodes,
          ticksPerEpisode,
          tickMs,
          objective:
            network === "3D.3" ? (step < 2 ? "defend" : "retreat") : "defeat",
        },
        evaluate ? undefined : prior,
        transfer && !evaluate,
        undefined,
        evaluate
          ? { sourceRunId: prior!.id, slot: input.slot, panel: input.panel }
          : undefined,
      );
      const fineTune = runSchema.parse({
        ...spec,
        skill,
        combatRecall: input.recall
          ? {
              ...input.recall,
              session: store.getRun(input.recall.runId)?.spec.combat,
            }
          : undefined,
      });
      // Check population and I/O compatibility before any world preparation.
      new CombatNeat(fineTune, config.artifactDir);
      assertSkillIdle(input.planId);
      await prepareCombatWorld(input.planId);
      return enqueue(fineTune);
    }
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
        noHungerLoss: !["3H.1", "3I.2"].includes(network) && !(input.generalist&&network==="3I.1"),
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
  let skillTicking = false;
  async function advanceSkills() {
    if (skillTicking || runtimeBooting || fullRunClosing) return;
    const plan = store.skillPlans().find((p) => p.status === "running");
    if (!plan) return;
    skillTicking = true;
    const previous = JSON.stringify(plan);
    try {
      const run = store.skillSegment(plan.id, plan.segment);
      if (
        run &&
        ["queued", "running", "paused", "pausing"].includes(run.status)
      ) {
        plan.current = run.id;
        if (run.status === "paused") plan.status = "paused";
        return;
      }
      if (scheduler.hasMinecraftWorkers()) return;
      if (!run) {
        const next = await launchSkill(skillTask(plan));
        plan.current = next.id;
      } else {
        const committed = await reconcileCombat(config.artifactDir, run, store);
        if (run.status === "completed" || committed === run.spec.episodes) {
          await acceptSkillRun(config.artifactDir, plan, run);
        } else if (
          ["failed", "interrupted"].includes(run.status) &&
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
          const next = await enqueue(
            runSchema.parse(recoverySpec(run, saved)),
            run.world?.generationId,
            run.backend?.revision,
          );
          plan.current = next.id;
        } else if (run.status === "cancelled") plan.status = "cancelled";
        else
          throw Error(
            run.error ?? "Interrupted specialist segment. Resume to retry.",
          );
      }
    } catch (error) {
      plan.status = "paused";
      plan.error = error instanceof Error ? error.message : String(error);
    } finally {
      skillTicking = false;
      if (JSON.stringify(plan) !== previous) store.saveSkillPlan(plan);
    }
  }
  // Read beyond the dashboard's recent-run window without loading population JSON on every poll.
  app.get("/phase3/skills/history/:network",async(req)=>{
    const id=z.enum(networkIds).parse((req.params as {network:string}).network);
    const rows=store.simulationCheckpoints().filter(r=>r.spec.stage==="skill"&&r.spec.skill&&!r.spec.curriculum&&!r.spec.simulation&&anchor(r.spec.skill.network)===anchor(id));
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
    if(!run?.spec.skill||run.spec.stage!=="skill"||run.spec.curriculum||run.spec.simulation||activeRun(run)||run.spec.component!=="pipeline")throw Error("Select an inactive skill training checkpoint");
    if(store.skillPlans().some(p=>["running","paused"].includes(p.status)&&JSON.stringify(p).includes(id)))throw Error("Checkpoint in use by a training plan");
    if(store.runs(100000).some(r=>activeRun(r)&&JSON.stringify(r.spec).includes(id)))throw Error("Checkpoint in use");
    const result=await clearSavedNeatModels(config.artifactDir,[id]);
    scheduler.clearModelSnapshots([id]);return result;
  });
  app.get("/phase3/skills/full-runs", async () => store.skillPlans());
  app.post("/phase3/skills/full-runs", async (req, reply) => {
    const { threshold, ...settings } = skillRequest
      .omit({ evaluate: true })
      .extend({
        threshold: z.number().min(0.01).max(1).optional(),
        examThreshold:z.number().min(.01).max(1).optional(),
        regressionTolerance:z.number().min(0).max(1).optional(),
        lessonGenerations:z.array(z.number().int().min(1).max(10000)).length(48).optional(),
        continueMixed:z.boolean().optional(),
      })
      .strict()
      .parse(req.body);
    assertSkillIdle();
    if (
      settings.agents > settings.population ||
      !validLesson(settings) || (!settings.generalist&&!settings.sourceRunId)
    )
      throw Error("Check population, lesson and required stage parent");
    if(settings.lessonGenerations && !(settings.generalist && settings.network==="3B.1"))throw Error("Lesson budgets require Phase 3B generalist");
    if(settings.continueMixed && (!settings.generalist||settings.step!==0))
      throw Error("Mixed practice requires a full generalist run from the first lesson");
    const plan = createSkillPlan(randomUUID(), settings, threshold ?? (settings.generalist ? 0.8 : 0.7));
    // Reject missing or incompatible sources before taking ownership of Minecraft.
    await prepareSkill({...skillTask(plan),planId:undefined});
    assertSkillIdle();
    store.saveSkillPlan(plan);
    void advanceSkills();
    return reply.code(201).send(plan);
  });
  app.post("/phase3/skills/full-runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({ id: z.uuid(), action: z.enum(["pause", "resume", "cancel"]) })
      .parse(req.params);
    const plan = store.skillPlans().find((p) => p.id === id);
    if (!plan || !["paused", "running"].includes(plan.status) || skillTicking)
      throw Error("Plan inactive or changing segments");
    const run = store.skillSegment(id, plan.segment);
    if (action === "resume" && plan.status === "paused") {
      if (run?.status === "pausing")
        throw Error("Wait for the current trial to pause");
      if (run?.status === "queued" && run.spec.startPaused) {
        run.spec.startPaused = false;
        store.saveRun(run);
      }
      if (run?.status === "failed" || run?.status === "interrupted") {
        const committed = await reconcileCombat(config.artifactDir, run, store);
        if (!committed) plan.segment++; // Frozen panels restart on the same seed.
        plan.current = undefined;
      }
      plan.status = "running";
      plan.error = undefined;
    } else if (action === "pause") {
      plan.status = "paused";
      if (run?.status === "queued") {
        run.spec.startPaused = true;
        store.saveRun(run);
      }
    } else if (action === "cancel") plan.status = "cancelled";
    else throw Error("Invalid plan action");
    if (
      run &&
      ["queued", "running", "pausing", "paused"].includes(run.status) &&
      (action === "cancel" ||
        (action === "pause" && run.status === "running") ||
        (action === "resume" && run.status === "paused"))
    )
      scheduler.action(run.id, action);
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
    if (!Number.isSafeInteger(base) || base + input.episodes > 100000)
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
      completed + additionalEpisodes > 100000
    )
      throw new Error(
        "Combat checkpoint cannot continue for the requested episodes",
      );
    await prepareCombatWorld();
    const spec = runSchema.parse({
      ...source.spec,
      combatResume: runId,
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
  function retryCatalogCombatRun(plan: CombatFullRun, reason: string) {
    plan.retryAt = Date.now() + 30_000;
    plan.retryRequested = true;
    plan.error = `${reason} Retrying in 30 seconds.`;
    saveCombatFullRun(plan);
  }
  let combatFullRunTicking = false;
  async function advanceCombatFullRuns() {
    if (startupAbort.signal.aborted || runtimeBooting) return;
    if (combatFullRunTicking || fullRunClosing) return;
    combatFullRunTicking = true;
    try {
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
              const minWinRate = stage.duel || stage.continuous
                ? undefined : plan.catalogMinWinRate ?? COMBAT_CATALOG_MIN_WIN_RATE;
              if (stage.minWinRate === minWinRate) continue;
              stage.minWinRate = minWinRate;
              changed = true;
            }
            if (changed) saveCombatFullRun(plan);
          }
          continue;
        }
        if (!plansReady()) continue;
        const continuous = plan.stages.find((stage) => stage.continuous);
        if (continuous && !continuous.runIds.length &&
          (continuous.ticksPerEpisode < 240 || continuous.lastWinRate !== undefined ||
            continuous.runStartIndex !== 0)) {
          continuous.ticksPerEpisode = 240;
          continuous.lastWinRate = undefined;
          continuous.runStartIndex = 0;
          saveCombatFullRun(plan);
        }
        if (![combatMeleeSessions.length, combatMeleeContinuationSessions.length].includes(plan.stages.length) ||
          plan.stages.some((stage) => stage.continuous) ||
          !["running", "paused", "completed"].includes(plan.status)) continue;
        const final = plan.stages.at(-1)!;
        plan.stages.push({ ...final, continuous: true, episodes: 300,
          ticksPerEpisode: Math.max(240, final.ticksPerEpisode), runIds: [], runStartIndex: 0,
          startEpisode: undefined, lastWinRate: undefined });
        if (plan.status === "completed") plan.status = "paused";
        saveCombatFullRun(plan);
      }
      for (const plan of store
        .combatFullRuns(1000)
        .filter((entry) => entry.status === "running")) {
        const catalog = plan.curriculum === "catalog";
        if ((!catalog && !plansReady()) || (plan.retryAt ?? 0) > Date.now()) continue;
        try {
          if (plan.pendingStageIndex !== undefined) {
            const currentStage = plan.stages[Math.min(plan.stageIndex, plan.stages.length - 1)];
            const currentIds = currentStage.runIds.slice(currentStage.runStartIndex ?? 0);
            const currentRun = currentIds.length ? store.getRun(currentIds.at(-1)!) : undefined;
            const evaluationRun = currentStage.evaluationRunId ? store.getRun(currentStage.evaluationRunId) : undefined;
            if (activeRun(currentRun) || activeRun(evaluationRun) || scheduler.hasMinecraftWorkers()) continue;
            const sourceId = await latestFullRunPopulation(plan.stages, "pvp", plan.sourceRunId);
            if (!sourceId) {
              if (!catalog) plan.status = "paused";
              plan.error = "Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available.";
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
                stage.duelProgress = undefined;
              }
            }
            saveCombatFullRun(plan);
            continue;
          }
          if (plan.stageIndex >= plan.stages.length) {
            plan.status = "completed";
            saveCombatFullRun(plan);
            continue;
          }
          const stage = plan.stages[plan.stageIndex];
          if (!plan.champions) {
            plan.champions = [];
            const initial = plan.sourceRunId && store.getRun(plan.sourceRunId);
            if (initial && initial.spec.combat && !initial.spec.combatDuel &&
                existsSync(resolve(config.artifactDir,initial.id,"checkpoint.json")))
              remember(plan,{runId:initial.id,session:initial.spec.combat});
            for (const prior of plan.stages.slice(0,plan.stageIndex)) {
              if (prior.duel || prior.continuous) continue;
              const id = prior.runIds.at(-1);
              if (id && existsSync(resolve(config.artifactDir,id,"checkpoint.json"))) {
                prior.champion ??= {runId:id, session:prior.session};
                remember(plan,prior.champion);
              }
            }
            saveCombatFullRun(plan);
          }
          const orphan = store
            .runs(1000)
            .find(
              (run) =>
                run.spec.combatFullRunId === plan.id &&
                run.spec.combatFullRunStage === plan.stageIndex &&
                run.spec.component === "pipeline" && !stage.runIds.includes(run.id),
            );
          if (orphan) {
            stage.runIds.push(orphan.id);
            saveCombatFullRun(plan);
          }
          const currentIds = stage.runIds.slice(stage.runStartIndex ?? 0);
          const last = currentIds.length
            ? store.getRun(currentIds.at(-1)!)
            : undefined;
          if (currentIds.length && !last)
            throw new Error("Combat Full Run lost a stage run");
          if (
            last &&
            ["queued", "running", "paused", "pausing"].includes(last.status)
          ) {
            if (catalog && last.status === "queued" && !minecraftReady()) await server.start();
            continue;
          }
          if (scheduler.hasMinecraftWorkers()) continue;
          let finished = last?.status === "completed";
          if (last && !finished && plan.recovery?.runId !== last.id) {
            const episode = await reconcileCombat(config.artifactDir,last,store);
            if (episode !== undefined) {
              const current = store.combatFullRun(plan.id)!;
              current.recovery = {runId:last.id,episode,message:"Verified checkpoint and episode logs"};
              saveCombatFullRun(current);
              continue;
            }
          }
          if (catalog && last && !finished && last.episode >= last.spec.episodes) {
            try {
              const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, last.id, "checkpoint.json"), "utf8"));
              finished = checkpoint.kind === "neat-rl" && checkpoint.episode === last.spec.episodes;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
          }
          if (last && finished && stage.duel && last.spec.combatMirroredFrom !== undefined) {
            await assessDuels(config.artifactDir, plan, last);
          }
          if (last && finished && (stage.continuous || stage.duelProgress?.stopped ||
            last.spec.episodes >= (stage.startEpisode ?? 0) + stage.episodes)) {
            const gate = stage.minWinRate;
            if (gate !== undefined || plan.champions?.length) {
              if (stage.review?.source !== last.id) {
                const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir,last.id,"checkpoint.json"),"utf8"));
                if (!checkpoint.resumeState?.hasChampion) {
                  if (!catalog) {
                    plan.status = "paused";
                    plan.error = "Complete a generation before evaluating a champion.";
                  } else {
                    const {episodesPerEvolution:n} = combatTrialPlan(1,stage.agents,stage.population);
                    stage.episodes += n - last.spec.episodes % n;
                  }
                  saveCombatFullRun(plan);
                  continue;
                }
                beginReview(plan,last.id,checkpoint.resumeState.diversity?.finalistSlots);
                saveCombatFullRun(plan);
                continue;
              }
              const review = stage.review;
              if (!review.complete) {
                const task = reviewTask(plan);
                if (task) {
                  const {candidate, panel, seed, episodes, opponent} = task;
                  const matches = (r: Run) => r.spec.combatFullRunId === plan.id &&
                    r.spec.combatFullRunStage === plan.stageIndex && r.spec.combatPanel === panel &&
                    r.spec.combatSource === candidate.runId && r.spec.combatCandidate === candidate.slot &&
                    r.spec.combatOpponent?.runId === opponent?.runId && r.spec.combatOpponent?.slot === opponent?.slot &&
                    r.spec.seed === seed && r.spec.combat === candidate.session;
                  const saved = stage.evaluationRunId && store.getRun(stage.evaluationRunId);
                  const active = saved && matches(saved) ? saved : store.runs(1000).find(matches);
                  if (active && active.status === "completed") {
                    try {
                      review.scores.push(await panelScore(config.artifactDir,active));
                    } catch (error) {
                      plan.status = "paused";
                      plan.error = (error as Error).message;
                    }
                    stage.evaluationRunId = undefined;
                    saveCombatFullRun(plan);
                    continue;
                  }
                  if (activeRun(active)) {
                    if (stage.evaluationRunId !== active!.id) {
                      stage.evaluationRunId = active!.id;
                      saveCombatFullRun(plan);
                    }
                    if (active!.status === "queued" && !minecraftReady()) await server.start();
                    continue;
                  }
                  if (active && !plan.retryRequested) {
                    if (catalog) retryCatalogCombatRun(plan, "Frozen panel " + active.status);
                    else {
                      plan.status = "paused";
                      plan.error = "Resume to retry the interrupted panel.";
                      saveCombatFullRun(plan);
                    }
                    continue;
                  }
                  await prepareCombatWorld();
                  const current = store.combatFullRun(plan.id);
                  if (current?.status !== "running" || current.pendingStageIndex !== undefined) continue;
                  const run = await enqueue(combatSessionSpec({
                    ...stage, session:candidate.session, duel:!!opponent, continuous:false, seed,
                    agents: Math.min(8, stage.agents), episodes,
                  }, undefined, false, { id: plan.id, stage: plan.stageIndex },
                    { sourceRunId:candidate.runId, slot:candidate.slot, panel, opponent }));
                  const newest = store.combatFullRun(plan.id)!;
                  newest.stages[plan.stageIndex].evaluationRunId = run.id;
                  newest.retryRequested = false;
                  newest.retryAt = undefined;
                  newest.error = undefined;
                  saveCombatFullRun(newest);
                  if (newest.status !== "running" || newest.pendingStageIndex !== undefined)
                    scheduler.action(run.id,"cancel");
                  continue;
                }
                saveCombatFullRun(plan);
              }
            }
            if (stage.continuous) {
              const checkpoint = JSON.parse(await readFile(resolve(config.artifactDir, last.id, "checkpoint.json"), "utf8"));
              stage.startEpisode = checkpoint.episode;
              saveCombatFullRun(plan);
            } else {
            const readTrials = async (ids: string[]) => {
              const rows = new Map<string, { trials: number; wins: number }>();
              for (const id of ids) {
                try {
                  const spec = store.getRun(id)?.spec;
                  const agents = spec?.agents ?? stage.agents;
                  const text = await readFile(resolve(config.artifactDir, id, "combat-trials.jsonl"), "utf8");
                  for (const line of text.split("\n").filter(Boolean)) {
                    const row = JSON.parse(line);
                    if (row.rehearsal || !Number.isSafeInteger(row.episode) || row.episode < 1) continue;
                    const trial = combatTrialPlan(row.episode, agents, spec?.combatPopulation ?? stage.population);
                    const key = spec?.component === "evaluation" ? `evaluation:${row.episode}`
                      : `${trial.evolution}:${trial.scenario}:${trial.batch * agents}`;
                    rows.set(key, row);
                  }
                } catch (error) {
                  if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
                }
              }
              const trials = [...rows.values()].reduce((sum, row) => sum + row.trials, 0);
              return trials ? [...rows.values()].reduce((sum, row) => sum + row.wins, 0) / trials : 0;
            };
            stage.lastWinRate = await readTrials(currentIds);
            if (!stage.duel && stage.minWinRate !== undefined) {
              if (!stage.review?.passed || (stage.evaluationWinRate ?? 0) < stage.minWinRate) {
                if (catalog) {
                  const current = store.combatFullRun(plan.id);
                  if (current?.status !== "running" || current.stageIndex !== plan.stageIndex ||
                    current.pendingStageIndex !== undefined) continue;
                  const next = current.stages[current.stageIndex];
                  const start = next.startEpisode ?? 0;
                  const { episodesPerEvolution } = combatTrialPlan(1, next.agents, next.population);
                  const generationsUntilEvaluation = next.session === "C5" ? 5 : 1;
                  const target = (Math.floor(last.spec.episodes / episodesPerEvolution) + generationsUntilEvaluation) * episodesPerEvolution;
                  combatFullRunTargetEpisodes(target - start, last.spec.episodes, start, Number.MAX_SAFE_INTEGER);
                  next.episodes = target - start;
                  next.lastWinRate = stage.lastWinRate;
                  next.evaluationWinRate = stage.evaluationWinRate;
                  next.evaluationRunId = undefined;
                  saveCombatFullRun(current);
                  continue;
                }
                plan.status = "paused";
                plan.error = `Frozen champion won ${Math.round((stage.evaluationWinRate ?? 0) * 100)}% of trials. The stage requires ${Math.round(stage.minWinRate * 100)}%. Extend training or advance manually.`;
                saveCombatFullRun(plan);
                continue;
              }
            }
            if (store.combatFullRun(plan.id)?.pendingStageIndex !== undefined) continue;
            plan.stageIndex++;
            plan.retryAt = undefined;
            plan.retryRequested = false;
            plan.error = undefined;
            if (plan.stageIndex === plan.stages.length)
              plan.status = "completed";
            saveCombatFullRun(plan);
            continue;
            }
          } else if (last && ["failed", "cancelled"].includes(last.status)) {
            const transientFailure = (run?: Run) => run?.status === "failed" &&
              /Minecraft connection ended|Timed out|teleport rejected|did not synchronise|did not receive .*combat opponent/i.test(run.error ?? "");
            const recent = currentIds.slice(-3).map((id) => store.getRun(id));
            const autoRetry = transientFailure(last) && recent.filter(transientFailure).length < 3;
            if (!plan.retryRequested && !autoRetry) {
              if (catalog) {
                retryCatalogCombatRun(plan, `${stage.session} worker ${last.status}.`);
                continue;
              }
              plan.status = "paused";
              plan.error = `${stage.session} run ${last.id.slice(0, 8)} ${last.status}. Resume the Full Run to retry.`;
              saveCombatFullRun(plan);
              continue;
            }
            plan.retryRequested = false;
            saveCombatFullRun(plan);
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
          const requiresCheckpoint = !!(plan.stageIndex || plan.sourceRunId || plan.navigationSourceRunId);
          if (requiresCheckpoint && (!previous ||
            (!plan.navigationSourceRunId && (catalog ? activeRun(previous) : previous.status !== "completed"))))
            throw new Error(
              "Previous combat stage has no completed population checkpoint",
            );
          let source: Run | undefined;
          let checkpoint: { episode: number; generation: number } | undefined;
          for (const candidate of [...currentIds].reverse().map((id) => store.getRun(id)).concat(previous)) {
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
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
            }
          }
          if (requiresCheckpoint && (!source || !checkpoint))
            throw new Error("Source combat checkpoint is unavailable. Restore the saved population before resuming this Full Run.");
          await prepareCombatWorld();
          const currentPlan = store.combatFullRun(plan.id);
          if (
            fullRunClosing ||
            currentPlan?.status !== "running" || currentPlan.pendingStageIndex !== undefined
          )
            continue;
          const transfer = !!source && (source.spec.combat !== stage.session ||
            !!source.spec.continuous !== !!stage.continuous || !!source.spec.combatDuel !== !!stage.duel);
          const base = !checkpoint
            ? 0
            : transfer
              ? checkpoint.generation *
                combatTrialPlan(1, stage.agents, stage.population).episodesPerEvolution
              : source && source.spec.agents !== stage.agents
                ? combatRebatchEpisode(checkpoint.episode, checkpoint.generation, source.spec.agents, stage.agents,
                  combatTrialPlan(1, stage.agents, stage.population).population, stage.duel || stage.continuous)
                : checkpoint.episode;
          if (stage.startEpisode === undefined) {
            if (!previous) stage.startEpisode = 0;
            else {
              const previousCheckpoint = JSON.parse(await readFile(
                resolve(config.artifactDir, previous!.id, "checkpoint.json"), "utf8",
              )) as { generation: number };
              stage.startEpisode = previousCheckpoint.generation * combatTrialPlan(1, stage.agents, stage.population).episodesPerEvolution;
            }
          }
          const targetEpisodes = stage.continuous
            ? catalog && last && !finished && base < last.spec.episodes ? last.spec.episodes : base + stage.episodes
            :
            combatFullRunTargetEpisodes(stage.episodes, base, stage.startEpisode, catalog ? Number.MAX_SAFE_INTEGER : undefined);
          const length = combatTrialPlan(1,stage.agents,stage.population).episodesPerEvolution;
          const firstMirror = transfer ? 0 : source?.spec.combatMirroredFrom ?? Math.ceil(base/length);
          const pilotStart = Math.max(stage.startEpisode,firstMirror*length);
          const spec = combatSessionSpec(
            { ...stage, episodes: stage.duel ? duelTarget(pilotStart,base,targetEpisodes,length) : targetEpisodes },
            source,
            transfer,
            { id: plan.id, stage: plan.stageIndex },
          );
          if (stage.duel) spec.combatMirroredFrom = firstMirror;
          const teacher = catalog && stage.duel
            ? leagueOpponents(plan).at(-1)
            : transfer && previousStage?.champion ? previousStage.champion : priorChampion(plan);
          if (source && teacher) spec.combatRecall = teacher;
          if (catalog && !stage.duel) {
            const weak = Object.values(plan.retention ?? {}).filter(r=>r.practice &&
              (stage.continuous || r.reference.session !== stage.session)).sort((a,b)=>a.round-b.round)[0];
            if (weak) spec.combatPractice = {session:weak.reference.session,fromGeneration:Math.ceil(base/length)};
            if (source && !transfer && base % length) spec.combatPractice = source.spec.combatPractice;
          }
          if (store.combatFullRun(plan.id)?.pendingStageIndex !== undefined) continue;
          const run = await enqueue(spec);
          const current = store.combatFullRun(plan.id)!;
          current.stages[current.stageIndex].runIds.push(run.id);
          current.stages[current.stageIndex].startEpisode = stage.startEpisode;
          current.stages[current.stageIndex].duelProgress = stage.duelProgress;
          if (current.pendingStageIndex !== undefined || current.status !== "running")
            scheduler.action(run.id, "cancel");
          else {
            current.navigationSourceRunId = undefined;
            current.retryRequested = false;
            current.retryAt = undefined;
            current.error = undefined;
          }
          saveCombatFullRun(current);
        } catch (error) {
          const current = store.combatFullRun(plan.id)!;
          if (current.status === "running") {
            if (catalog) retryCatalogCombatRun(current, (error as Error).message);
            else {
              current.status = "failed";
              current.error = (error as Error).message;
              saveCombatFullRun(current);
            }
          }
        }
      }
    } finally {
      combatFullRunTicking = false;
    }
  }
  app.get("/phase3d/full-runs", async () => store.combatFullRuns());
  app.get("/phase3d/saved-models", async () => {
    const runs = store.runs(100000).filter((run) => run.spec.stage === "pvp");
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
    const runs = store.runs(100000).filter((run) => run.spec.stage === "pvp");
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
    if (
      store.motorTerrainRuns(1000).some((plan) => plan.status === "running") ||
      store
        .motorFullRuns(1000)
        .some((plan) => ["running", "paused"].includes(plan.status))
    )
      throw new Error("Stop Phase 3A training before starting combat training");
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
    if (action === "resume") assertPlanOwner();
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
      const replacement = remaining.map((entry) => {
        const before = combatTrialPlan(1, entry.agents, entry.population);
        const population = before.population;
        if (agents > population || entry.duel && (agents < 2 || agents % 2 || population % agents))
          throw new Error("Batch size must fit the population and divide it into even duel batches");
        const next = combatTrialPlan(1, agents, population);
        const episodes = entry.episodes / before.episodesPerEvolution * next.episodesPerEvolution;
        const startEpisode = entry.startEpisode === undefined ? undefined
          : entry.startEpisode / before.episodesPerEvolution * next.episodesPerEvolution;
        if (!Number.isSafeInteger(episodes) || startEpisode !== undefined && !Number.isSafeInteger(startEpisode))
          throw new Error("Resizing requires whole-generation stage budgets");
        validateArenaRun(combatSessionSpec({ ...entry, agents, population, episodes }));
        return { ...entry, agents, population, episodes, startEpisode };
      });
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
    if (action === "pause" && plan.status === "running") {
      plan.status = "paused";
      if (run && run.status === "running") scheduler.action(run.id, "pause");
      if (evaluation?.status === "running") scheduler.action(evaluation.id, "pause");
    } else if (
      action === "resume" &&
      ["paused", "failed"].includes(plan.status)
    ) {
      plan.retryRequested =
        run?.status === "failed" || run?.status === "cancelled" ||
        !!evaluation && ["failed", "interrupted", "cancelled"].includes(evaluation.status);
      plan.status = "running";
      plan.error = undefined;
      plan.retryAt = undefined;
      if (run && run.status === "paused") scheduler.action(run.id, "resume");
      if (evaluation?.status === "paused") scheduler.action(evaluation.id, "resume");
    } else if (
      action === "cancel" &&
      ["running", "paused"].includes(plan.status)
    ) {
      plan.status = "cancelled";
      if (activeRun(evaluation)) scheduler.action(evaluation!.id, "cancel");
      if (
        run &&
        ["running", "paused", "queued", "pausing"].includes(run.status)
      )
        scheduler.action(run.id, "cancel");
    } else throw new Error(`Cannot ${action} a ${plan.status} Combat Full Run`);
    saveCombatFullRun(plan);
    if (action === "resume") void advanceCombatFullRuns();
    return plan;
  });
  function saveFullRun(plan: MotorFullRun) {
    plan.updatedAt = new Date().toISOString();
    store.saveMotorFullRun(plan);
  }
  async function fullRunOutcome(run: Run, stage: MotorFullRunStage) {
    const priorCompleted = stage.runIds
      .slice(0, -1)
      .findLastIndex((id) => store.getRun(id)?.status === "completed");
    const segments = [] as Array<
      Array<{ episode: number; trials: number; successes: number }>
    >;
    for (const id of stage.runIds.slice(priorCompleted + 1)) {
      const body = await readFile(
        resolve(config.artifactDir, id, "motor-trials.jsonl"),
        "utf8",
      );
      segments.push(
        body
          .split("\n")
          .filter(Boolean)
          .map((line) => JSON.parse(line)),
      );
    }
    const { episodeCount, successRate } = summarizeMotorTrials(
      segments,
      stage.episodes,
    );
    const checkpoint = JSON.parse(
      await readFile(
        resolve(config.artifactDir, run.id, "checkpoint.json"),
        "utf8",
      ),
    );
    const bestFitness = Number(checkpoint.bestFitness);
    if (!Number.isFinite(bestFitness) || episodeCount !== stage.episodes)
      throw new Error(
        `Stage ${stage.session} has no usable trial or fitness results`,
      );
    return { successRate, bestFitness };
  }
  async function fullRunContinuation(
    run: Run,
    stage: MotorFullRunStage,
    interrupted: boolean,
  ) {
    if (stage.session === "M8") return undefined;
    try {
      const checkpoint = JSON.parse(
        await readFile(
          resolve(config.artifactDir, run.id, "checkpoint.json"),
          "utf8",
        ),
      );
      const completed = checkpoint.resumeState
        ? checkpoint.episode
        : checkpoint.generation *
          motorTrialPlan(1, stage.agents).episodesPerEvolution;
      if (!Number.isSafeInteger(completed) || completed < 0)
        throw new Error("Checkpoint has no recoverable episode");
      const target = interrupted
        ? Math.max(run.spec.episodes, completed + 1)
        : completed + stage.episodes;
      if (target > (stage.continuous ? 1000000000 : 100000))
        throw new Error("Full Run exceeds the 100,000 episode limit");
      return runSchema.parse({
        ...run.spec,
        motorSource: undefined,
        motorResume: run.id,
        motorTransfer: false,
        episodes: target,
        startPaused: false,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  }
  let fullRunTicking = false;
  let fullRunClosing = false;
  async function advanceFullRuns() {
    if (!plansReady()) return;
    if (fullRunTicking || fullRunClosing) return;
    fullRunTicking = true;
    try {
      for (const plan of store.motorFullRuns(1000)) {
        const continuous = plan.stages.find((stage) => stage.continuous);
        if (continuous && !continuous.runIds.length &&
          (continuous.ticksPerEpisode < 120 || continuous.lastSuccessRate !== undefined ||
            continuous.runStartIndex !== 0)) {
          continuous.ticksPerEpisode = 120;
          continuous.lastSuccessRate = undefined;
          continuous.lastBestFitness = undefined;
          continuous.runStartIndex = 0;
          saveFullRun(plan);
        }
        if (plan.stages.length !== motorSessions.length ||
          plan.stages.some((stage) => stage.continuous) ||
          !["running", "paused", "completed"].includes(plan.status)) continue;
        const source = plan.stages.find((stage) => stage.session === "M7")!;
        plan.stages.push({ ...source, continuous: true, episodes: 300,
          ticksPerEpisode: Math.max(120, source.ticksPerEpisode),
          minSuccessRate: 0, minBestFitness: undefined, maxAttempts: 1, runIds: [], runStartIndex: 0,
          lastSuccessRate: undefined, lastBestFitness: undefined });
        if (plan.status === "completed") plan.status = "paused";
        saveFullRun(plan);
      }
      for (const plan of store
        .motorFullRuns(1000)
        .filter((entry) => entry.status === "running")) {
        try {
          if (plan.pendingStageIndex !== undefined) {
            const currentStage = plan.stages[Math.min(plan.stageIndex, plan.stages.length - 1)];
            const currentIds = currentStage.runIds.slice(currentStage.runStartIndex ?? 0);
            const currentRun = currentIds.length ? store.getRun(currentIds.at(-1)!) : undefined;
            if (activeRun(currentRun) || scheduler.hasMinecraftWorkers()) continue;
            const sourceId = await latestFullRunPopulation(plan.stages, "motor");
            if (!sourceId) {
              plan.status = "paused";
              plan.error = "Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available.";
              plan.pendingStageIndex = undefined;
            } else {
              plan.stageIndex = plan.pendingStageIndex;
              plan.navigationSourceRunId = sourceId;
              plan.pendingStageIndex = undefined;
              plan.retryRequested = false;
              plan.error = undefined;
              for (const stage of plan.stages.slice(plan.stageIndex)) {
                stage.runStartIndex = stage.runIds.length;
                stage.lastSuccessRate = undefined;
                stage.lastBestFitness = undefined;
              }
            }
            saveFullRun(plan);
            continue;
          }
          if (plan.stageIndex >= plan.stages.length) {
            plan.status = "completed";
            saveFullRun(plan);
            continue;
          }
          const stage = plan.stages[plan.stageIndex];
          const orphan = store
            .runs(1000)
            .find(
              (run) =>
                run.spec.motorFullRunId === plan.id &&
                run.spec.motorFullRunStage === plan.stageIndex &&
                !stage.runIds.includes(run.id),
            );
          if (orphan) {
            stage.runIds.push(orphan.id);
            saveFullRun(plan);
          }
          const currentIds = stage.runIds.slice(stage.runStartIndex ?? 0);
          const last = currentIds.length
            ? store.getRun(currentIds.at(-1)!)
            : undefined;
          if (currentIds.length && !last)
            throw new Error(
              `Full Run stage ${stage.session} lost its recorded run`,
            );
          if (
            last &&
            ["queued", "running", "paused", "pausing"].includes(last.status)
          )
            continue;
          if (scheduler.hasMinecraftWorkers()) continue;
          if (last?.status === "completed") {
            plan.retryRequested = false;
            if (stage.continuous) {
              const spec = await fullRunContinuation(last, stage, false);
              if (!spec) throw new Error("Continuous stage has no complete population checkpoint");
              await prepareMotorWorld();
              const run = await enqueue(spec);
              const current = store.motorFullRun(plan.id)!;
              current.stages[current.stageIndex].runIds.push(run.id);
              saveFullRun(current);
              continue;
            }
            const outcome = await fullRunOutcome(last, stage);
            if (store.motorFullRun(plan.id)?.pendingStageIndex !== undefined) continue;
            stage.lastSuccessRate = outcome.successRate;
            stage.lastBestFitness = outcome.bestFitness;
            saveFullRun(plan);
            if (
              outcome.successRate >= stage.minSuccessRate &&
              (stage.minBestFitness === undefined ||
                outcome.bestFitness >= stage.minBestFitness)
            ) {
              plan.stageIndex++;
              if (plan.stageIndex === plan.stages.length)
                plan.status = "completed";
              saveFullRun(plan);
              continue;
            }
            const completedAttempts = currentIds.filter(
              (id) => store.getRun(id)?.status === "completed",
            ).length;
            if (completedAttempts >= stage.maxAttempts) {
              plan.status = "failed";
              plan.error = `${stage.session} did not meet its conditions after ${completedAttempts} attempt${completedAttempts === 1 ? "" : "s"}: success ${(outcome.successRate * 100).toFixed(1)}%, best fitness ${outcome.bestFitness.toFixed(2)}`;
              saveFullRun(plan);
              continue;
            }
          } else if (
            last &&
            last.status !== "interrupted" &&
            last.status !== "failed" &&
            last.status !== "cancelled"
          ) {
            throw new Error(`Unexpected run state ${last.status}`);
          } else if (
            last?.status === "failed" ||
            last?.status === "cancelled"
          ) {
            const transient = last.status === "failed" &&
              /Minecraft connection ended|Timed out|teleport rejected|Arena teleport was not synchronised/i.test(last.error ?? "");
            const recent = currentIds.slice(-3).map((id) => store.getRun(id));
            const autoRetry = transient && recent.filter((run) => run?.status === "failed" &&
              /Minecraft connection ended|Timed out|teleport rejected|Arena teleport was not synchronised/i.test(run.error ?? "")).length < 3;
            if (!plan.retryRequested && !autoRetry) {
              plan.status = "paused";
              plan.error = `${stage.session} run ${last.id.slice(0, 8)} ${last.status}. Resume the Full Run to retry this stage.`;
              saveFullRun(plan);
              continue;
            }
            plan.retryRequested = false;
            saveFullRun(plan);
          }
          const previous = plan.navigationSourceRunId ?? (stage.continuous && !last
            ? plan.stages.find((row) => row.session === "M7" && !row.continuous)?.runIds.at(-1)
            : plan.stageIndex
            ? plan.stages[plan.stageIndex - 1].runIds.at(-1)
            : undefined);
          if (
            plan.stageIndex && !plan.navigationSourceRunId &&
            (!previous || store.getRun(previous)?.status !== "completed")
          )
            throw new Error(
              `Previous stage checkpoint for ${stage.session} is unavailable`,
            );
          await prepareMotorWorld();
          if (fullRunClosing) return;
          const currentPlan = store.motorFullRun(plan.id);
          if (currentPlan?.status !== "running" || currentPlan.pendingStageIndex !== undefined) continue;
          const transferGeneration = await motorTransferGeneration(
            previous, stage.session, stage.agents);
          const spec = last
            ? ((await fullRunContinuation(
                last,
                stage,
                last.status !== "completed",
              )) ??
              motorSessionSpec(stage, previous, {
                id: plan.id,
                stage: plan.stageIndex,
              }, transferGeneration))
            : motorSessionSpec(stage, previous, {
                id: plan.id,
                stage: plan.stageIndex,
              }, transferGeneration);
          if (store.motorFullRun(plan.id)?.pendingStageIndex !== undefined) continue;
          const run = await enqueue(spec);
          const latest = store.motorFullRun(plan.id)!;
          latest.stages[plan.stageIndex].runIds.push(run.id);
          if (latest.pendingStageIndex !== undefined || latest.status !== "running")
            scheduler.action(run.id, "cancel");
          else {
            latest.navigationSourceRunId = undefined;
            latest.error = undefined;
          }
          saveFullRun(latest);
        } catch (error) {
          plan.status = "paused";
          plan.error = (error as Error).message;
          saveFullRun(plan);
        }
      }
    } finally {
      fullRunTicking = false;
    }
  }
  app.get("/phase3a/full-runs", async () => store.motorFullRuns());
  app.post("/phase3a/full-runs", async (req, reply) => {
    assertPlanOwner();
    const { stages: configured } = fullRunRequestSchema.parse(req.body);
    if (store.motorTerrainRuns(1000).some((plan) => plan.status === "running"))
      throw new Error(
        "Stop natural terrain training before starting a Full Run",
      );
    if (
      store
        .motorFullRuns(1000)
        .some((plan) => ["running", "paused"].includes(plan.status))
    )
      throw new Error("Finish or stop the existing Phase 3A Full Run first");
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
        "Finish or cancel active Minecraft runs before starting a Full Run",
      );
    configured.forEach((stage) => {
      validateArenaRun(motorSessionSpec(stage));
      if (
        stage.backend === "fabric" &&
        stage.agents > config.MAX_RENDER_CLIENTS
      )
        throw new Error(
          `${stage.session} exceeds the rendered-client limit ${config.MAX_RENDER_CLIENTS}`,
        );
    });
    const now = new Date().toISOString();
    const plan: MotorFullRun = {
      id: randomUUID(),
      status: "running",
      stageIndex: 0,
      stages: [...configured.map((stage) => ({ ...stage, runIds: [] })), {
        ...configured[7], continuous: true, episodes: 300,
        ticksPerEpisode: Math.max(120, configured[7].ticksPerEpisode), minSuccessRate: 0,
        minBestFitness: undefined, maxAttempts: 1, runIds: [],
      }],
      createdAt: now,
      updatedAt: now,
    };
    store.saveMotorFullRun(plan);
    void advanceFullRuns();
    return reply.code(201).send(plan);
  });
  app.post("/phase3a/full-runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "resume", "cancel", "next-stage", "previous-stage"]),
      })
      .parse(req.params);
    const plan = store.motorFullRun(id);
    if (!plan) throw new Error("Full Run not found");
    if (action === "next-stage" || action === "previous-stage") {
      if (!["running", "paused", "completed", "failed"].includes(plan.status) || plan.pendingStageIndex !== undefined)
        throw new Error("This Motor Full Run cannot change stages now");
      const target = action === "next-stage" ? plan.stageIndex + 1 : plan.stageIndex - 1;
      if (target < 0 || target >= plan.stages.length)
        throw new Error("No stage exists in that direction");
      if (!await latestFullRunPopulation(plan.stages, "motor"))
        throw new Error("Finish at least one NEAT generation before changing stages; no transferable population checkpoint is available");
      const latest = store.motorFullRun(id)!;
      if (latest.stageIndex !== plan.stageIndex || latest.status !== plan.status || latest.pendingStageIndex !== undefined)
        throw new Error("Motor stage changed while preparing navigation; try again");
      const stage = latest.stages[Math.min(latest.stageIndex, latest.stages.length - 1)];
      const ids = stage.runIds.slice(stage.runStartIndex ?? 0);
      const current = ids.length ? store.getRun(ids.at(-1)!) : undefined;
      latest.pendingStageIndex = target;
      latest.status = "running";
      latest.error = undefined;
      saveFullRun(latest);
      if (activeRun(current)) scheduler.action(current!.id, "cancel");
      void advanceFullRuns();
      return latest;
    }
    if (action === "pause" && plan.status === "running") {
      plan.status = "paused";
      plan.error = undefined;
    } else if (action === "resume" && plan.status === "paused") {
      plan.status = "running";
      plan.error = undefined;
      const stage = plan.stages[plan.stageIndex];
      const last = stage?.runIds.length
        ? store.getRun(stage.runIds.at(-1)!)
        : undefined;
      plan.retryRequested =
        last?.status === "failed" || last?.status === "cancelled";
    } else if (
      action === "cancel" &&
      ["running", "paused"].includes(plan.status)
    ) {
      plan.status = "cancelled";
      saveFullRun(plan);
      const stage = plan.stages[plan.stageIndex];
      const run = stage?.runIds.length
        ? store.getRun(stage.runIds.at(-1)!)
        : undefined;
      if (
        run &&
        ["queued", "running", "paused", "pausing"].includes(run.status)
      ) {
        try {
          scheduler.action(run.id, "cancel");
        } catch (error) {
          if (store.getRun(run.id)?.status !== "completed") throw error;
        }
      }
      return plan;
    } else throw new Error(`Cannot ${action} a ${plan.status} Full Run`);
    saveFullRun(plan);
    if (action === "resume") void advanceFullRuns();
    return plan;
  });
  function saveTerrainPlan(plan: MotorTerrainRun) {
    plan.updatedAt = new Date().toISOString();
    store.saveMotorTerrainRun(plan);
  }
  let terrainTicking = false;
  async function advanceTerrainRuns() {
    if (!plansReady()) return;
    if (terrainTicking || fullRunClosing) return;
    terrainTicking = true;
    try {
      for (const plan of store
        .motorTerrainRuns(1000)
        .filter((entry) => entry.status === "running")) {
        try {
          const last = plan.runIds.length
            ? store.getRun(plan.runIds.at(-1)!)
            : undefined;
          if (plan.runIds.length && !last)
            throw new Error("Natural training segment is missing");
          if (
            last &&
            ["queued", "running", "paused", "pausing"].includes(last.status)
          )
            continue;
          if (
            last &&
            !["completed", "interrupted", "cancelled", "failed"].includes(
              last.status,
            )
          )
            throw new Error(
              `Natural training segment ${last.id.slice(0, 8)} ${last.status}`,
            );
          if (
            scheduler.hasMinecraftWorkers() ||
            store.queued().some((run) => run.spec.mode === "minecraft")
          )
            continue;
          let source: Run | undefined;
          let checkpoint:
            | { resumeState?: unknown; episode: number; generation: number }
            | undefined;
          for (const id of [...plan.runIds]
            .reverse()
            .concat(plan.sourceRunId)) {
            const candidate = store.getRun(id);
            if (!candidate) continue;
            try {
              checkpoint = JSON.parse(
                await readFile(
                  resolve(config.artifactDir, id, "checkpoint.json"),
                  "utf8",
                ),
              );
              source = candidate;
              break;
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT")
                throw error;
            }
          }
          if (!source || !checkpoint)
            throw new Error("No saved M7 population checkpoint is available");
          const completed = checkpoint.resumeState
            ? checkpoint.episode
            : checkpoint.generation *
              motorTrialPlan(1, source.spec.agents).episodesPerEvolution;
          if (
            !Number.isSafeInteger(completed) ||
            completed < 0 ||
            completed + plan.episodesPerWorld > 1000000000
          )
            throw new Error("Population episode counter has reached its limit");
          if (server.state.status === "running") await server.stop();
          if (
            store.motorTerrainRun(plan.id)?.status !== "running" ||
            fullRunClosing
          )
            continue;
          const worldSeed = String(randomInt(0, 2147483647));
          const settings = {
            type: "survival" as const,
            seed: worldSeed,
            difficulty: "peaceful" as const,
            gamemode: "survival" as const,
            structures: true,
            flat: {
              biome: "minecraft:plains",
              layers: [
                { block: "minecraft:bedrock", height: 1 },
                { block: "minecraft:dirt", height: 2 },
                { block: "minecraft:grass_block", height: 1 },
              ],
            },
          };
          const catalog = await worlds.catalog();
          const profile = catalog.profiles.find(
            (entry) =>
              entry.name.startsWith("MLCraft Natural Terrain") &&
              entry.generations.length < 500,
          );
          if (profile)
            await worlds.reset(
              profile.id,
              profile.generations.at(-1)!.id,
              false,
              settings,
            );
          else
            await worlds.create({
              name: `MLCraft Natural Terrain ${plan.id.slice(0, 8)} ${catalog.profiles.length + 1}`,
              settings,
            });
          await server.start();
          const deadline = Date.now() + 180000;
          while (
            server.state.status !== "running" ||
            !server.state.setupReady ||
            !server.state.rulesReady
          ) {
            if (server.state.status === "failed" || Date.now() > deadline)
              throw new Error("Generated survival world did not become ready");
            await new Promise((resolve) => setTimeout(resolve, 500));
          }
          if (
            store.motorTerrainRun(plan.id)?.status !== "running" ||
            fullRunClosing
          )
            continue;
          const spec = runSchema.parse({
            ...source.spec,
            motor: "M7",
            component: "pipeline",
            motorSource: undefined,
            motorResume: source.id,
            motorFullRunId: undefined,
            motorFullRunStage: undefined,
            motorTerrain: {
              planId: plan.id,
              worldSeed,
              minDistance: plan.minDistance,
              maxDistance: plan.maxDistance,
              spreadRadius: Math.max(
                32,
                Math.min(
                  2048,
                  Math.round((plan.spreadRadius * randomInt(70, 131)) / 100),
                ),
              ),
            },
            arena: undefined,
            episodes: completed + plan.episodesPerWorld,
            ticksPerEpisode: Math.max(300, source.spec.ticksPerEpisode),
            startPaused: false,
          });
          const run = await enqueue(spec);
          const currentPlan = store.motorTerrainRun(plan.id)!;
          currentPlan.runIds.push(run.id);
          currentPlan.error = undefined;
          saveTerrainPlan(currentPlan);
          if (currentPlan.status !== "running")
            scheduler.action(run.id, "cancel");
        } catch (error) {
          const currentPlan = store.motorTerrainRun(plan.id)!;
          if (currentPlan.status === "running") {
            currentPlan.status = "failed";
            currentPlan.error = (error as Error).message;
            saveTerrainPlan(currentPlan);
          }
        }
      }
    } finally {
      terrainTicking = false;
    }
  }
  app.get("/phase3a/terrain-runs", async () => store.motorTerrainRuns());
  app.post("/phase3a/terrain-runs", async (req, reply) => {
    const input = z
      .object({
        fullRunId: z.uuid(),
        episodesPerWorld: z.number().int().min(3).max(300).default(12),
        minDistance: z.number().int().min(4).max(256).default(12),
        maxDistance: z.number().int().min(4).max(256).default(80),
        spreadRadius: z.number().int().min(32).max(2048).default(128),
      })
      .strict()
      .parse(req.body ?? {});
    if (input.minDistance > input.maxDistance)
      throw new Error("Minimum target distance exceeds maximum distance");
    if (input.episodesPerWorld % 3 !== 0)
      throw new Error("Episodes per world must be a multiple of three trials");
    const fullRun = store.motorFullRun(input.fullRunId);
    if (fullRun?.status !== "completed")
      throw new Error("Select a completed Full Run");
    const sourceRunId = fullRun.stages[7]?.runIds.at(-1);
    const source = sourceRunId ? store.getRun(sourceRunId) : undefined;
    if (!source || source.status !== "completed" || source.spec.motor !== "M7")
      throw new Error("Completed Full Run has no usable M7 population");
    if (
      store
        .motorTerrainRuns(1000)
        .some((entry) => entry.status === "running") ||
      store
        .motorFullRuns(1000)
        .some((entry) => ["running", "paused"].includes(entry.status)) ||
      store
        .runs(1000)
        .some(
          (run) =>
            run.spec.mode === "minecraft" &&
            ["queued", "running", "paused", "pausing"].includes(run.status),
        )
    )
      throw new Error(
        "Finish or stop active training before starting natural terrain training",
      );
    const checkpoint = JSON.parse(
      await readFile(
        resolve(config.artifactDir, source.id, "checkpoint.json"),
        "utf8",
      ),
    );
    if (
      checkpoint.kind !== "neat-rl" ||
      checkpoint.session !== "M7" ||
      !Array.isArray(checkpoint.population) ||
      !checkpoint.population.length
    )
      throw new Error("M7 checkpoint has no complete NEAT population");
    if (
      store
        .motorTerrainRuns(1000)
        .some((entry) => entry.status === "running") ||
      store
        .motorFullRuns(1000)
        .some((entry) => ["running", "paused"].includes(entry.status)) ||
      scheduler.hasMinecraftWorkers() ||
      store.queued().some((run) => run.spec.mode === "minecraft")
    )
      throw new Error(
        "Another training run started while the M7 checkpoint was loading",
      );
    const now = new Date().toISOString();
    const plan: MotorTerrainRun = {
      id: randomUUID(),
      sourceFullRunId: fullRun.id,
      sourceRunId: source.id,
      status: "running",
      runIds: [],
      episodesPerWorld: input.episodesPerWorld,
      minDistance: input.minDistance,
      maxDistance: input.maxDistance,
      spreadRadius: input.spreadRadius,
      createdAt: now,
      updatedAt: now,
    };
    saveTerrainPlan(plan);
    void advanceTerrainRuns();
    return reply.code(201).send(plan);
  });
  app.post("/phase3a/terrain-runs/:id/stop", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const plan = store.motorTerrainRun(id);
    if (!plan || plan.status !== "running")
      throw new Error("Natural training is not running");
    plan.status = "stopped";
    saveTerrainPlan(plan);
    const last = plan.runIds.length
      ? store.getRun(plan.runIds.at(-1)!)
      : undefined;
    if (
      last &&
      ["queued", "running", "paused", "pausing"].includes(last.status)
    )
      scheduler.action(last.id, "cancel");
    return plan;
  });
  app.post("/phase3a/terrain-runs/:id/resume", async (req) => {
    const { id } = z.object({ id: z.uuid() }).parse(req.params);
    const plan = store.motorTerrainRun(id);
    if (!plan || !["stopped", "failed"].includes(plan.status))
      throw new Error("Select a stopped natural training plan");
    if (
      store
        .motorTerrainRuns(1000)
        .some((entry) => entry.status === "running") ||
      store
        .motorFullRuns(1000)
        .some((entry) => ["running", "paused"].includes(entry.status))
    )
      throw new Error(
        "Stop other Phase 3A training before resuming natural training",
      );
    plan.status = "running";
    plan.error = undefined;
    saveTerrainPlan(plan);
    void advanceTerrainRuns();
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
  app.post("/runs/:id/:action", async (req) => {
    const { id, action } = z
      .object({
        id: z.uuid(),
        action: z.enum(["pause", "resume", "cancel", "rerun"]),
      })
      .parse(req.params);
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
  const locomotionControl = registerLocomotion(app, { store, scheduler, server, worlds, artifactDir: config.artifactDir,
    maxAgents: config.MAX_AGENTS, ready: plansReady, parse: runSchema.parse, enqueue: (spec, generation, revision) => enqueue(runSchema.parse(spec), generation, revision) });
  const fullRunTimer = setInterval(() => void advanceFullRuns(), 2000);
  const combatFullRunTimer = setInterval(
    () => void advanceCombatFullRuns(),
    2000,
  );
  const specialistTimer=setInterval(()=>void advanceSkills(),2000);
  const interactionFullRunTimer = setInterval(() => void advanceInteractionFullRuns(), 2000);
  const terrainTimer = setInterval(() => void advanceTerrainRuns(), 2000);
  const prune = setInterval(() => store.prune(), 60000);
  app.addHook("onClose", async () => {
    startupAbort.abort();
    await startupTask;
    fullRunClosing = true;
    clearInterval(specialistTimer);
    while (skillTicking || fullRunTicking || combatFullRunTicking || interactionFullRunTicking || terrainTicking)
      await new Promise((done) => setTimeout(done, 25));
    await locomotionControl.close();
    clearInterval(fullRunTimer);
    clearInterval(combatFullRunTimer);
    clearInterval(interactionFullRunTimer);
    clearInterval(terrainTimer);
    clearInterval(hud);
    clearInterval(sample);
    clearInterval(prune);
    lag.disable();
    closeCurriculum();
    await simulations.close();
    await simulation.scheduler.close();
    await simulation.server.stop();
    await closePlanning();
    await scheduler.close(config.RUN_RECOVERY === "checkpoint");
    await preparation.close();
    await inputPreparation.close();
    await fabricPreparation.close();
    await datasets.close();
    await perception.close();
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
    void advanceFullRuns();
    void advanceInteractionFullRuns();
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
