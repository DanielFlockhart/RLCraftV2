import { eligibleAttempt, recordSplit, speedrunReward, type SpeedrunClock } from "../../../packages/core/src/speedrun.js";
import { publishPhase3Checkpoint } from "./phase3-checkpoint.js";
import { stageSkillCommit, stageCombatCommit, finishCombatCommit } from "./combat-commit.js";
import {runArbitrated,readSelector} from "./arbitration-runner.js";
import {loadCombatSkill} from "../../../packages/agents/src/combat-neat.js";
import {frozenInference} from "./curriculum-inference.js";
import {randomSurvival} from "./random-survival.js";
import {buildScenario,verifyDelta} from "../../../packages/core/src/curriculum-fixtures.js";
import {operations,type Episode,type DecisionTrace} from "../../../packages/core/src/curriculum.js";
import { skillFixture } from "../../../packages/core/src/skill-arenas.js";
import { mkdir, readFile, writeFile, appendFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";
import { createHash, randomUUID } from "node:crypto";
import { locomotionScenario, locomotionTargets, locomotionReached, locomotionReward, newLocomotionTrace, type LocomotionTrace } from "../../../packages/core/src/locomotion.js";
import type {
  AgentState,
  Environment,
  Run,
  WorkerMessage,
  Policy,
  TrainingTiming,
  PlaybackCommand,
  AgentInputFrame,
  CaptureFrame,
  ArenaPoint,
  RunSpec,
  Action,
  Observation,
  CombatArenaOperation,
  CombatArenaSnapshot,
} from "@mlcraft/core";
import {
  motorDelta,
  motorReachedTarget,
  motorReward,
  motorTarget,
  motorTrialPlan,
  motorNaturalTarget,
  motorContinuousScenario,
} from "../../../packages/core/src/motor.js";
import {
  combatReward,
  mirroredDuelArena,
  combatSkillBonus,
  combatSession,
  combatArena,
  combatDuelArena,
  combatContinuousScenario,
  combatValidationArena,
  combatTrialPlan,
  COMBAT_DAMAGE_REWARD,
  COMBAT_DEFEAT_TRAINING_DAMAGE_REWARD,
  COMBAT_DEFEAT_TRAINING_ZERO_DAMAGE_TIMEOUT_PENALTY,
} from "../../../packages/core/src/combat.js";
import { isSuitableMiningTool, miningToolTier, requiredPickaxeTier, INTERACTION_TARGET_LOAD_TIMEOUT_MS, interactionRequest, interactionTrialArena, interactionContinuousScenario } from "../../../packages/core/src/interaction.js";
import type { SkillResult } from "../../../packages/core/src/interaction.js";
import {
  effectiveStepMs,
  DEFAULT_AGENT_SETUP,
  defaultInputs,
} from "@mlcraft/core";
import { initialPlayback, changePlayback } from "./playback.js";
import { trainingPlugins } from "../../../packages/agents/src/registry.js";
import { prepareStage, reward } from "../../../packages/agents/src/stages.js";
import { inspectModels } from "../../../packages/agents/src/inspection.js";
import { backendRegistry } from "./backends.js";
import { config } from "./config.js";
import { panelArena } from "../../../packages/core/src/combat-review.js";
import { CombatTiming } from "./combat-timing.js";
import { TargetDecisions, visibleFocus } from "../../../packages/core/src/combat-focus.js";
import { combatRehearsal } from "../../../packages/core/src/combat.js";
import { CombatTickStream } from "./combat-tick-stream.js";
import {
  arenaCellOrigin,
  arenaSpawn,
} from "../../../packages/core/src/arenas.js";
const run = JSON.parse(process.env.RUN_PAYLOAD!) as Run;
const spec = run.spec;
import { survivalResult } from "../../../packages/core/src/simulation.js";
let speedClock: SpeedrunClock | undefined;
let simulationClock: SpeedrunClock | undefined;
let simulationDeaths = 0;
const simulationMilestones: Record<string,number> = {};
let inference:ReturnType<typeof frozenInference>|undefined;
const setup =
  spec.setup ?? (spec.mode === "minecraft" ? DEFAULT_AGENT_SETUP : undefined);
const memberSetup = (index: number) =>
  setup && {
    ...setup,
    ...(spec.arena ? { spawn: arenaSpawn(spec.arena, index) } : {}),
  };
let playback = run.playback ?? initialPlayback(spec);
const policyObservation = (
  observation: import("@mlcraft/core").Observation,
  target?: ArenaPoint,
  interaction?: { block: string; tools: string[] },
  combatTargetId?: number,
  combatMode = spec.stage==="pvp",
): import("@mlcraft/core").PolicyObservation => {
  if (!observation.inputs)
    throw new Error("Environment must expose selected agent input channels");
  const cues = observation.combat?.cues;
  const opponents = (observation.combat?.targets ?? []).filter((entry) =>
    cues ? entry.sight?.visible : true);
  const opponent = opponents.find((entry) => entry.id === combatTargetId) ?? opponents[0];
  const lastSeen = cues?.lastSeen?.position;
  const combatFocus = opponent?.position ?? lastSeen;
  return {
    tick: observation.tick,
    inputs: observation.inputs,
    ...(interaction ? { interaction: {
      targetTier: requiredPickaxeTier(interaction.block),
      weakToolTier: miningToolTier(interaction.tools[0] ?? ""),
      strongToolTier: miningToolTier(interaction.tools[1] ?? ""),
      tools: interaction.tools,
    } } : {}),
    ...(target
      ? { motor: motorDelta(observation, target) }
      : combatMode && combatFocus
        ? {
            motor: motorDelta(
              observation,
              combatFocus,
            ),
          }
        : {}),
    ...(combatMode
      ? (() => {
          const nearest = opponent;
          const second = opponents.find((entry) => entry.id !== nearest?.id);
          const projectile = observation.combat?.projectiles?.[0];
          const weapon = observation.combat?.equippedWeapon;
          const armor = observation.combat?.equippedArmor ?? [];
          const armorMaterial = armor[0]?.split("_")[0];
          return {
            combat: {
              health: observation.health,
              food: observation.food,
              targets: opponents.length,
              targetDx: nearest
                ? nearest.position.x - observation.position.x
                : 0,
              targetDy: nearest
                ? nearest.position.y - observation.position.y
                : 0,
              targetDz: nearest
                ? nearest.position.z - observation.position.z
                : 0,
              targetHealth: cues ? 0 : nearest?.health ?? 0,
              attackReady: observation.combat?.attackReady ?? 0,
              sword: weapon?.endsWith("_sword") ? 1 : 0,
              axe: weapon?.endsWith("_axe") ? 1 : 0,
              armor: armor.length / 4,
              shield: observation.combat?.equippedShield ? 1 : 0,
              targetType: nearest?.type,
              targetId: nearest?.id,
              physicsTick: observation.combat?.clock?.physicsTick,
              secondType: second?.type,
              secondDx: second ? second.position.x - observation.position.x : 0,
              secondDy: second ? second.position.y - observation.position.y : 0,
              secondDz: second ? second.position.z - observation.position.z : 0,
              targetVx: nearest?.velocity?.x ?? 0,
              targetVy: nearest?.velocity?.y ?? 0,
              targetVz: nearest?.velocity?.z ?? 0,
              targetOnFire: nearest?.onFire ? 1 : 0,
              targetRecentlyHurt: nearest?.recentlyHurt ? 1 : 0,
              creeperFuse: nearest?.creeperFuse ?? 0,
              creeperCharged: nearest?.creeperCharged ? 1 : 0,
              creeperIgnited: nearest?.creeperIgnited ? 1 : 0,
              weapon,
              ammo: observation.inventory.arrow ?? 0,
              itemUseTicks: observation.combat?.itemUseTicks ?? 0,
              weaponLoaded: observation.combat?.weaponLoaded ? 1 : 0,
              projectileCount: observation.combat?.projectiles?.length ?? 0,
              projectileDx: projectile
                ? projectile.position.x - observation.position.x
                : 0,
              projectileDy: projectile
                ? projectile.position.y - observation.position.y
                : 0,
              projectileDz: projectile
                ? projectile.position.z - observation.position.z
                : 0,
              projectileVx: projectile?.velocity.x ?? 0,
              projectileVy: projectile?.velocity.y ?? 0,
              projectileVz: projectile?.velocity.z ?? 0,
              selfOnFire: observation.combat?.selfOnFire ? 1 : 0,
              poisoned: observation.combat?.poisoned ? 1 : 0,
              slowed: observation.combat?.slowed ? 1 : 0,
              withered: observation.combat?.withered ? 1 : 0,
              targetHealthKnown: cues || nearest?.health === undefined ? 0 : 1,
              targetSight: nearest?.sight,
              cues,
              lastSeenDx: lastSeen ? lastSeen.x - observation.position.x : undefined,
              lastSeenDy: lastSeen ? lastSeen.y - observation.position.y : undefined,
              lastSeenDz: lastSeen ? lastSeen.z - observation.position.z : undefined,
              projectileIntercept: projectile?.intercept,
              armorMaterial,
              shieldRaised: observation.combat?.shieldRaised ? 1 : 0,
              objective: spec.combatObjective ?? "defeat",
              retreatDx: target ? target.x - observation.position.x : undefined,
              retreatDz: target ? target.z - observation.position.z : undefined,
            },
          };
        })()
      : {}),
  };
};
let forceEndGeneration = false;
let playbackJournal: Promise<void> = Promise.resolve();
let inputJournal: Promise<void> = Promise.resolve();
async function recordInputs(
  username: string,
  phase: string,
  frame: AgentInputFrame | undefined,
  episode: number,
) {
  if (!spec.inputs?.record || !frame) return;
  inputJournal = inputJournal.then(() =>
    appendFile(
      resolve(dir, "inputs.jsonl"),
      JSON.stringify({ username, phase, episode, frame }) + "\n",
    ),
  );
  await inputJournal;
}
const send = (m: WorkerMessage) => {
  if (process.connected) process.send?.(m);
};
const setupRequests = new Map<
  string,
  {
    resolve: () => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
const combatStatusRequests = new Map<string, {
  resolve: (status: CombatArenaSnapshot) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}>();
function requestCombatStatus(operation?: CombatArenaOperation): Promise<CombatArenaSnapshot> {
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      combatStatusRequests.delete(requestId);
      reject(new Error("Combat arena status timed out"));
    }, typeof operation === "string" && operation.startsWith("tick:") ? 65000 : 20000);
    combatStatusRequests.set(requestId, { resolve, reject, timer });
    send({ type: "arena-status", requestId, operation });
  });
}
function requestSetup(username: string, setup?: import("@mlcraft/core").AgentSetup) {
  const requestId = randomUUID();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      setupRequests.delete(requestId);
      reject(new Error("Control service did not acknowledge agent setup"));
    }, 15000);
    setupRequests.set(requestId, { resolve, reject, timer });
    send({ type: "agent-setup", requestId, username, setup });
  });
}
function requestNaturalSpawn(username: string, radius: number) {
  const requestId = randomUUID();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      setupRequests.delete(requestId);
      reject(new Error("Natural terrain spawn was not acknowledged"));
    }, 15000);
    setupRequests.set(requestId, { resolve, reject, timer });
    send({ type: "natural-spawn", requestId, username, radius });
  });
}
const targetRequests = new Map<
  string,
  {
    resolve: (target: ArenaPoint) => void;
    reject: (error: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }
>();
function requestNaturalTarget(
  username: string,
  target: ArenaPoint,
): Promise<ArenaPoint> {
  const requestId = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      targetRequests.delete(requestId);
      reject(new Error("Natural terrain target lookup timed out"));
    }, 30000);
    targetRequests.set(requestId, { resolve, reject, timer });
    send({ type: "natural-target", requestId, username, target });
  });
}
function requestRules() {
  const requestId = randomUUID();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      setupRequests.delete(requestId);
      reject(new Error("Training rules acknowledgement timed out"));
    }, 15000);
    setupRequests.set(requestId, { resolve, reject, timer });
    send({ type: "rules-apply", requestId });
  });
}
function requestArena(username?: string, arena?: NonNullable<RunSpec["arena"]>) {
  const requestId = randomUUID();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(
      () => {
        setupRequests.delete(requestId);
        reject(new Error("Arena control acknowledgement timed out"));
      },
      username ? 20000 : 315000,
    );
    setupRequests.set(requestId, { resolve, reject, timer });
    send(
      username
        ? { type: "arena-spawn", requestId, username }
        : { type: "arena-build", requestId, arena },
    );
  });
}
let pilotBusy = false;
let paused = spec.startPaused ?? false,
  stopping = false;
process.on(
  "message",
  async (m: {
    type: string;
    pilot?: import("../../../packages/core/src/interaction.js").SkillRequest;
    username?: string;
    frame?: CaptureFrame;
    layer?: import("@mlcraft/core").TerrainLayer;
    requestId?: string;
    muted?: boolean;
    error?: string;
    target?: ArenaPoint;
    status?: CombatArenaSnapshot;
    command?: PlaybackCommand;
  }) => {
    if (m.type === "pilot-request") {
      const member=members.find(a=>a.state.username===m.username);
      if(!spec.preview||!member?.env.executeSkill||!m.pilot||!["MINE","AIM"].includes(m.pilot.skill)||pilotBusy||stopping||paused||member.state.status!=="active"){
        send({type:"pilot-result",requestId:m.requestId!,error:"Pilot requires an active, idle Mineflayer preview"});
        return;
      }
      pilotBusy=true;
      try {
        const result=await member.env.executeSkill(m.pilot);
        send({type:"pilot-result",requestId:m.requestId!,result});
      } catch(err){send({type:"pilot-result",requestId:m.requestId!,error:(err as Error).message})}
      finally {pilotBusy=false}
      return;
    }
    if (m.type === "sound-request") {
      try {
        const member = members.find(
          (member) => member.state.username === m.username,
        );
        if (!member?.env.sound)
          throw new Error("Agent sound control is unavailable");
        const result = await bounded(member.env.sound(m.muted), 4500);
        send({ type: "sound", requestId: m.requestId!, muted: result.muted });
      } catch (error) {
        send({
          type: "sound",
          requestId: m.requestId!,
          error: (error as Error).message,
        });
      }
      return;
    }
    if (m.type === "terrain-request" || m.type === "feed-request") {
      try {
        const member = members.find(
          (member) => member.state.username === m.username,
        );
        if (!member) throw new Error("Agent is not connected");
        if (m.type === "terrain-request" && m.layer) {
          const frame = member.env.terrain
            ? await bounded(member.env.terrain(m.layer), 4500)
            : undefined;
          send({ type: "terrain", requestId: m.requestId!, frame });
          return;
        }
        const frame = member.env.feed
          ? await bounded(member.env.feed(), 4500)
          : undefined;
        send({ type: "feed", requestId: m.requestId!, frame });
      } catch (error) {
        send({
          type: m.type === "terrain-request" ? "terrain" : "feed",
          requestId: m.requestId!,
          error: (error as Error).message,
        });
      }
      return;
    }
    if (m.type === "observation-request" || m.type === "capture") {
      const member = members.find(
        (member) => member.state.username === m.username,
      );
      try {
        if (!member) throw new Error("Agent is not connected");
        if (m.type === "capture") {
          if (!member.env.capture || !m.frame)
            throw new Error("Capture provider is unavailable");
          await bounded(Promise.resolve(member.env.capture(m.frame)), 4500);
        }
        const { inputs } = await bounded(
          Promise.resolve(member.env.observe(member.state.ticks)),
          4500,
        );
        const networkInputs = m.type === "observation-request"
          ? member.policy.inspectInputs?.()
          : undefined;
        send({
          type: "observation",
          requestId: m.requestId!,
          frame: inputs && networkInputs ? { ...inputs, networkInputs } : inputs,
        });
      } catch (error) {
        send({
          type: "observation",
          requestId: m.requestId!,
          error: (error as Error).message,
        });
      }
      return;
    }
    if (m.type === "setup-result" && m.requestId) {
      const combatRequest = combatStatusRequests.get(m.requestId);
      if (combatRequest) {
        clearTimeout(combatRequest.timer);
        combatStatusRequests.delete(m.requestId);
        m.error ? combatRequest.reject(new Error(m.error)) : m.status ? combatRequest.resolve(m.status) : combatRequest.reject(new Error("Combat status missing"));
        return;
      }
      const targetRequest = targetRequests.get(m.requestId);
      if (targetRequest) {
        clearTimeout(targetRequest.timer);
        targetRequests.delete(m.requestId);
        m.error
          ? targetRequest.reject(new Error(m.error))
          : m.target
            ? targetRequest.resolve(m.target)
            : targetRequest.reject(
                new Error("Natural target lookup returned no position"),
              );
        return;
      }
      const request = setupRequests.get(m.requestId);
      if (request) {
        clearTimeout(request.timer);
        setupRequests.delete(m.requestId);
        m.error ? request.reject(new Error(m.error)) : request.resolve();
      }
    }
    if (m.type === "playback" && m.requestId && m.command) {
      try {
        if (
          m.command.action === "end-generation" &&
          (!timingEpisode ||
            timingPhase === "finishing" ||
            timingPhase === "between")
        )
          throw new Error("No active generation to end");
        playback = changePlayback(playback, m.command, spec, paused);
        if (m.command.action === "advance") paused = false;
        if (m.command.action === "end-generation") {
          forceEndGeneration = true;
          paused = true;
        }
        const event = {
          at: Date.now(),
          episode: timingEpisode,
          tick: timingTick,
          command: m.command,
          playback: structuredClone(playback),
        };
        playbackJournal = playbackJournal
          .then(async () => {
            await mkdir(dir, { recursive: true });
            await appendFile(
              resolve(dir, "controls.jsonl"),
              JSON.stringify(event) + "\n",
            );
          })
          .catch((error) => {
            send({
              type: "log",
              level: "error",
              message: `Cannot record playback change: ${error.message}`,
            });
            stopping = true;
          });
        send({
          type: "playback",
          requestId: m.requestId,
          playback: structuredClone(playback),
        });
      } catch (error) {
        send({
          type: "playback",
          requestId: m.requestId,
          playback: structuredClone(playback),
          error: (error as Error).message,
        });
      }
    }
    if (m.type === "pause") {
      paused = true;
      delete playback.manual;
    }
    if (m.type === "resume") {
      paused = false;
      delete playback.manual;
    }
    if (m.type === "cancel") {
      stopping = true;
      paused = false;
    }
  },
);
// Parent loss requests agent cleanup immediately.
process.on("disconnect", () => {
  stopping = true;
  paused = false;
});
process.on("SIGTERM", () => {
  stopping = true;
  paused = false;
});
const dir = resolve(config.artifactDir, run.id);
async function saveCheckpoint(checkpoint: Record<string, unknown>) {
  const path = resolve(dir, "checkpoint.json");
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(checkpoint, null, checkpoint.kind === "neat-rl" ? undefined : 2), {
    flag: "wx",
  });
  if (checkpoint.kind === "neat-rl") await publishPhase3Checkpoint(temporary, path);
  else await rename(temporary, path);
}
const plugin = trainingPlugins[spec.stage];
const trainer = plugin.createTrainer(spec);
const members: Array<{
  state: AgentState;
  env: Environment;
  policy: Policy;
  target?: ArenaPoint;
  motorTrialActive?: boolean;
  motorTrialDone?: boolean;
  motorSuccess?: boolean;
  motorSuccessSteps?: number;
  locomotionTargets?: ArenaPoint[];
  locomotionTrace?: LocomotionTrace;
  locomotionRouteLength?: number;
  locomotionCompletedMs?: number;
  combatInitialTargets?: number;
  combatStatusIndex?: number;
  combatDamage?: number;
  combatSwings?: import("@mlcraft/core").CombatSwings;
  combatTargetId?: number;
  decisions?: TargetDecisions;
  combatBehavior?: {
    tracked: number;
    streak: number;
    trackedStreak: number;
    alignedSteps: number;
    hits: number;
    steps: number;
    openingRange?: number;
    closestRange: number;
    closingDistance: number;
    firstContactStep?: number;
    lastHitStep?: number;
    closeSteps: number;
    lateralSteps: number;
    disengageSteps: number;
  };
}> = [];
function reportAgents() {
  send({ type: "agents", agents: members.map((m) => ({ ...m.state })) });
}
function meanAgentReward() {
  const evaluated =
    spec.stage === "motor" || spec.stage === "pvp"
      ? members.filter((member) => member.motorTrialActive)
      : members;
  return evaluated.length
    ? evaluated.reduce((sum, member) => sum + member.state.reward, 0) /
        evaluated.length
    : 0;
}
let lastModelSample = 0;
async function reportModels(force = false) {
  // Motor genomes only change when assignments rotate or evolution completes.
  if ((spec.stage === "motor" || spec.stage === "pvp") && !force) return;
  if (!force && Date.now() - lastModelSample < 2000) return;
  const snapshot: import("@mlcraft/core").ModelSnapshot = {
    source: "runtime",
    stage: spec.stage,
    runId: run.id,
    episode: timingEpisode,
    tick: timingTick,
    sampledAt: Date.now(),
    variants: await inspectModels(
      spec.stage,
      spec.component === "environment"
        ? []
        : members.map((m) => ({
            username: m.state.username,
            policy: m.policy,
          })),
      spec.component === "pipeline" ? trainer : undefined,
    ),
  };
  const fullJson = JSON.stringify(snapshot);
  if (Buffer.byteLength(fullJson) > 900000) {
    await writeFile(resolve(dir, "models-detail.json.tmp"), fullJson);
    await rename(resolve(dir, "models-detail.json.tmp"), resolve(dir, "models-detail.json"));
    snapshot.variants = snapshot.variants.map((variant) => ({
      ...variant,
      inspection: {
        ...variant.inspection,
        nodes: [],
        edges: [],
        hyperparameters: {
          ...variant.inspection.hyperparameters,
          detailAvailable: true,
          nodeCount: variant.inspection.nodes.length,
          edgeCount: variant.inspection.edges.length,
        },
      },
    }));
  }
  const json = JSON.stringify(snapshot);
  if (Buffer.byteLength(json) > 1048576)
    throw new Error(
      "Combined model metadata exceeds 1 MiB; reduce inspector detail",
    );
  await writeFile(resolve(dir, "models.json.tmp"), json);
  await rename(resolve(dir, "models.json.tmp"), resolve(dir, "models.json"));
  send({ type: "models", snapshot });
  lastModelSample = Date.now();
}
async function updateObservation(member: (typeof members)[number]) {
  const observation = await bounded(
    Promise.resolve(member.env.observe(member.state.ticks)),
    5000,
  );
  Object.assign(member.state, {
    health: observation.health,
    food: observation.food,
    inventory: observation.inventory,
    position: observation.position,
  });
}
// Arena builds can change the spawn between combat trials. Respawns must use
// the arena currently installed on the server, including mid-trial deaths.
let activeArena = spec.arena;
async function respawnMember(member: (typeof members)[number], index: number) {
  if (spec.simulation) simulationDeaths++;
  member.state.status = "dead";
  reportAgents();
  send({
    type: "log",
    level: "warn",
    message: `${member.state.username} died; respawning now.`,
  });
  await bounded(member.env.apply({}), 5000);
  if (!member.env.respawn)
    throw new Error(`Backend cannot respawn ${member.state.username}`);
  member.state.status = "resetting";
  reportAgents();
  await bounded(member.env.respawn(), 20000);
  if (activeArena)
    await bounded(member.env.teleport!(arenaSpawn(activeArena, index)));
  await updateObservation(member);
  if (member.state.health <= 0)
    throw new Error(`${member.state.username} remained dead after respawn`);
  member.state.status = paused ? "paused" : "active";
  reportAgents();
  send({
    type: "log",
    level: "info",
    message: `${member.state.username} respawned.`,
  });
}
const bounded = async <T>(promise: Promise<T>, ms = 30000): Promise<T> => {
  let timeout: ReturnType<typeof setTimeout>;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new Error(`Component exceeded ${ms}ms deadline`)),
          ms,
        );
      }),
    ]);
  } finally {
    clearTimeout(timeout!);
  }
};
const started = performance.now();
let generationStarted = started,
  generationPausedMs = 0;
let timingEpisode = 0,
  timingTick = 0;
let trainingElapsedMs = 0;
let timingPhase: TrainingTiming["phase"] = "preparing";
let timingAdvancing = false,
  lastGenerationMs: number | undefined;
function reportTiming() {
  send({
    type: "timing",
    episode: timingEpisode,
    timing: {
      ...(speedClock ? { speedrun: speedClock } : {}),
      sampledAt: Date.now(),
      totalElapsedMs: performance.now() - started,
      generationElapsedMs:
        (timingPhase === "finishing" || timingPhase === "between") &&
        lastGenerationMs !== undefined
          ? lastGenerationMs
          : timingEpisode === 0
            ? 0
            : Math.max(
                0,
                performance.now() - generationStarted - generationPausedMs,
              ),
      lastGenerationMs,
      tick: timingTick,
      ticks: playback.ticksPerGeneration,
      trainingElapsedMs,
      phase: timingPhase,
      advancing: timingAdvancing,
    },
  });
  send({
    type: "playback",
    requestId: "",
    playback: structuredClone(playback),
  });
}
async function runSkillTrial(
  member: (typeof members)[number],
  index: number,
  fixture: ReturnType<typeof skillFixture>,
  episode: number,
) {
  const { env, state, policy } = member;
  let inferenceMs=0;
  const started = Date.now();
  const trial = await bounded(env.createSkillTrial!(fixture, index), 15000);
  let actions = 0,
    failures = 0;
  const observe = async () => {
    const raw = await bounded(Promise.resolve(env.observe(state.ticks)), 5000);
    const skill = trial.inspect();
    return {
      raw,
      observation: { ...policyObservation(raw, skill.target), skill },
    };
  };
  try {
    await policy.reset(spec.seed + episode * 31 + index);
    const initial = await observe();
    let current = initial;
    for (let tick = 1; tick <= spec.ticksPerEpisode && !stopping; tick++) {
      timingTick = tick;
      const { observation } = current;
      const inferenceStart=performance.now();
      const action = await bounded(policy.act(observation), 5000);
      inferenceMs+=performance.now()-inferenceStart;
      await bounded(trial.apply(action), 15000);
      actions++;
      await sleep(spec.tickMs);
      state.ticks++;
      current = await observe();
      const after = current.observation.skill;
      if (spec.curriculum) {
        const {health,food,inventory,position} = current.raw;
        Object.assign(state,{health,food,inventory,position});
        if(tick%10===0)reportAgents();
      }
      if (after.error) failures++;
      const range = (o: typeof observation) =>
        Math.hypot(o.motor!.targetDx, o.motor!.targetDy, o.motor!.targetDz);
      const progress = Math.max(
        -1,
        Math.min(1, range(observation) - range(current.observation)),
      );
      const reward = after.travel?.reward ?? (
        (after.done ? 5 : 0) +
        (after.health <= 0 ? -3 : 0) +
        (after.progress - observation.skill.progress) * 2 +
        progress * 0.12 +
        (Number(after.aligned) - Number(observation.skill.aligned)) * 0.25 -
        (after.error ? 0.1 : 0) -
        (after.miningInputs? Math.max(0,observation.skill.health-after.health)*.25+
          Number(action.miningSlot!==undefined && !observation.skill.miningInputs?.[16+action.miningSlot*3])*.01:0) -
        0.003);
      state.reward += reward;
      const done =
        after.done || !!after.travel?.failure || after.health <= 0 || tick === spec.ticksPerEpisode;
      if (spec.component === "pipeline")
        await trainer.observe(state.id, {
          observation,
          action,
          nextObservation: current.observation,
          reward,
          won: after.done,
          done,
        });
      if (done) break;
    }
    const last = current.observation.skill;
    const before = initial.raw.inventory,
      after = current.raw.inventory;
    const inventory = Object.fromEntries(
      [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .map((key) => [key, (after[key] ?? 0) - (before[key] ?? 0)])
        .filter(([, delta]) => delta !== 0),
    );
    const travelFailure = last.travel && !last.done && !stopping
      ? last.travel.failure ?? (last.travel.blocked ? "BLOCKED" : last.progress>0 ? "INCOMPLETE_ROUTE" : "TIMEOUT")
      : undefined;
    const result: SkillResult = {
      status: last.done
        ? "SUCCESS"
        : stopping
          ? "INTERRUPTED"
          : last.health <= 0 || last.travel?.failure
            ? "FAILURE"
            : "TIMEOUT",
      ...(!last.done
        ? {
            reason: travelFailure ?? (
              last.health <= 0
                ? ("AGENT_DIED" as const)
                : stopping
                  ? ("INTERACTION_FAILED" as const)
                  : ("TIMEOUT" as const)),
          }
        : {}),
      duration_ms: Date.now() - started,
      metrics: { actions },
      state_delta: { inventory },
    };
    return {
      username: state.username,
      ...(spec.curriculum?{before,after,inferenceMs,target:last.target}:{}),
      request: fixture.session,
      result,
      mining:last.miningStats,
      travel:last.travel && {...last.travel.stats,lesson:fixture.travel!.lesson,
        failure:travelFailure},
      progress: last.progress,
      failures,
      lastError: last.error,
      beforeHealth: initial.raw.health,
      afterHealth: current.raw.health,
      beforeFood: initial.raw.food,
      afterFood: current.raw.food,
    };
  } finally {
    await bounded(trial.close(), 5000);
    await updateObservation(member);
    state.status = "active";
  }
}
async function main() {
  let hierarchy:ReturnType<typeof randomSurvival>|undefined;
  let combatStream: CombatTickStream | undefined;
  let streamAvailable = true;
  reportTiming();
  await mkdir(dir, { recursive: true });
  await writeFile(resolve(dir, "controls.jsonl"), "", { flag: "wx" }).catch(
    (error) => {
      if (error.code !== "EEXIST") throw error;
    },
  );
  const combatPluginRevision = spec.stage === "pvp"
    ? createHash("sha256").update(await readFile(resolve(config.serverDir, "plugins", "RLCraftViewerGuard.jar"))).digest("hex")
    : undefined;
  await writeFile(resolve(dir, "config.json"), JSON.stringify({ ...run, combatPluginRevision }, null, 2));
  send({
    type: "log",
    level: "info",
    message:
      spec.simulation ? "Survival simulation · "+spec.simulation.agent.name+" · reach the End, defeat the dragon and reach credits." : spec.stage === "motor"
        ? `Minecraft ${spec.locomotion ? "locomotion" : "motor"} session ${spec.locomotion ?? spec.motor}: NEAT population evolves from target-reaching rewards.`
        : spec.stage === "pvp"
          ? `Minecraft combat ${spec.combat}: ${spec.component === "evaluation" ? "frozen evaluation" : "NEAT population training"}.`
        : spec.stage === "skill" ? "Phase 3 specialist "+spec.skill?.network+" in isolated Minecraft cells." : spec.stage === "interaction"
          ? `Minecraft interaction session ${spec.interaction}: NEAT population evolves from aiming and mining outcomes.`
        : `${spec.mode} Â· ${spec.component} Â· ${spec.stage}. Policy and trainer are placeholders; no learning is performed.`,
  });
  try {
    if (spec.simulation?.agent.random) {
      hierarchy=randomSurvival(spec.simulation.agent.random.seed,run.world!.generationId);
      await bounded(hierarchy.ready,90000);
    }
    const registry = await backendRegistry;
    const backend =
      run.backend ??
      registry.select(
        {
          ...spec,
          backend:
            spec.backend ??
            (spec.mode === "simulator" ? "simulator" : "mineflayer"),
        },
        config.MC_VERSION,
      );
    // Legacy runs acquire a runtime snapshot while retaining their original default backend.
    run.backend = backend;
    await writeFile(resolve(dir, "config.json"), JSON.stringify({ ...run, combatPluginRevision }, null, 2));
    send({
      type: "log",
      level: "info",
      message: `Agent backend: ${backend.descriptor.label} ${backend.descriptor.version} (${backend.revision.slice(0, 12)}).`,
    });
    if (spec.mode === "minecraft" && spec.rules) await bounded(requestRules());
    if (spec.arena) await bounded(requestArena(), 320000);
    for (let i = 0; i < spec.agents && !stopping; i++) {
      const username = `rl_${run.id.slice(0, 6)}_${i}`;
      const env: Environment = await bounded(
        registry.create(backend, {
          mode: spec.mode,
          runId: run.id,
          username,
          skillTrial: spec.stage==="skill" || !!spec.simulation,
          connection: {
            host: config.MC_HOST,
            port: config.MC_PORT,
            version: config.MC_VERSION,
            auth: config.MC_AUTH,
          },
          inputs: spec.inputs ?? structuredClone(defaultInputs),
          render: spec.render,
          assetDirectory: resolve(config.dataDir, "observation-assets"),
          ...((spec.stage === "pvp" || spec.curriculum?.lesson.match(/^(4|9G)/)) && spec.arena
            ? (() => {
                const origin = arenaCellOrigin(spec.arena, i);
                return {
                  ...(spec.combatDuel ? { combatOpponent: `rl_${run.id.slice(0, 6)}_${i ^ 1}` } : {}),
                  combatBounds: {
                    minX: origin.x + 1,
                    maxX: origin.x + spec.arena.blueprint.width + 1,
                    minZ: origin.z + 1,
                    maxZ: origin.z + spec.arena.blueprint.depth + 1,
                  },
                };
              })()
            : {}),
          managed: {
            applySetup: (setup) => requestSetup(username, setup),
            moveToArena: () => requestArena(username),
          },
        }),
      );
      const state: AgentState = {
        id: `${run.id}:${i}`,
        runId: run.id,
        username,
        status: "connecting",
        ticks: 0,
        reward: 0,
        health: 20,
      };
      const member = {
        state,
        env,
        policy: spec.simulation
          ? env.createSurvivalPolicy!(spec.simulation.agent,config.artifactDir)
          : plugin.createPolicy(username, spec),
      };
      members.push(member);
      if (spec.simulation) {
        if (!env.watchProgress || !run.world || config.MC_VERSION!=="1.18.1") throw Error("Missing Minecraft survival evidence");
        env.watchProgress(evidence=>{
          if (!simulationClock || timingPhase !== "training" || paused || stopping ||
            evidence.origin !== "live" || evidence.gameMode !== "survival") return;
          const elapsed = evidence.at - simulationClock.startedAt;
          if (elapsed < 0) return;
          recordSplit(simulationClock, evidence);
          simulationMilestones[evidence.milestoneId] ??= elapsed;
        });
      } else if (spec.mode === "minecraft") {
        const supported = !!env.watchProgress && config.MC_VERSION === "1.18.1";
        send({
          type: "progress-tracker",
          agent: {
            runId: run.id,
            agentId: state.id,
            username,
            backend: backend.descriptor.id,
            minecraftVersion: config.MC_VERSION,
            supported,
            startedAt: Date.now(),
            ...(!supported
              ? {
                  reason:
                    "This backend/version does not supply the 1.18.1 progress evidence hook.",
                }
              : {}),
          },
        });
        if (supported)
          env.watchProgress!((evidence) => {
            if (speedClock && timingPhase === "training" && !stopping)
              recordSplit(speedClock, evidence);
            send({
              type: "game-progress",
              record: {
                ...evidence,
                runId: run.id,
                agentId: state.id,
                username,
                episode: timingEpisode,
                minecraftVersion: config.MC_VERSION,
              },
            });
          });
      }
      reportAgents();
      await bounded(
        env.connect(),
        backend.descriptor.id === "fabric" ? 120000 : 30000,
      );
      state.status = "resetting";
      await updateObservation(member);
      reportAgents();
      if(spec.curriculum&&spec.arena?.curriculumDimension)await bounded(env.teleport!(arenaSpawn(spec.arena,i)));
      if (setup && env.reset) await bounded(env.reset(memberSetup(i)!));
      if (spec.arena) await bounded(env.teleport!(arenaSpawn(spec.arena, i)));
      state.status = "active";
      await updateObservation(member);
      reportAgents();
      send({
        type: "log",
        level: "info",
        message: `${username} spawned and ready at ${Object.values(
          state.position!,
        )
          .map((value) => value.toFixed(1))
          .join(", ")}.`,
      });
    }
    if (stopping) return;
    if (spec.curriculum) {
      const job = spec.curriculum;
      inference = frozenInference(job);
      const loaded = new Map<string, Policy[]>();
      const selector = await readSelector(job.composition,config.artifactDir)
      const getPolicy = async(skill:NonNullable<RunSpec['skill']>,index:number)=>{
        const key=skill.network+'.'+skill.step
        if(!loaded.has(key)){
          const frozen={...spec,skill}
          const bytes=await readFile(resolve(config.artifactDir,skill.source!,"checkpoint.json"))
          if(createHash('sha256').update(bytes).digest('hex')!==job.composition.hashes[skill.network])throw Error('Source checkpoint changed')
          if(!loaded.has(key)){
            if(skill.network.startsWith('3D'))loaded.set(key,members.map(()=>loadCombatSkill(skill.source!,config.artifactDir,skill.network==='3D.1'?'C3':'C5')))
            else{
              frozen.skill={...skill,foundationRunId:JSON.parse(bytes.toString()).foundationRunId};
              plugin.createTrainer(frozen)
              loaded.set(key,members.map(m=>plugin.createPolicy(m.state.username,frozen)))
            }
          }
        }
        return loaded.get(key)![index]
      }
      for (let episode = 1; episode <= spec.episodes && !stopping; episode++) {
        if (paused) {
          send({ type: "paused" });
          while (paused && !stopping) await sleep(100);
          if (!stopping) send({ type: "resumed" });
        }
        if (stopping) return;
        const scenario = buildScenario(job, spec.seed, episode, members.length);
        activeArena = scenario.arena;
        timingEpisode = episode;
        timingPhase = "preparing";
        reportTiming();
        await bounded(requestArena(undefined, scenario.arena), 320000);
        for (const [index, member] of members.entries()) {
          if (member.state.health <= 0) await respawnMember(member, index);
          const spawn = arenaSpawn(scenario.arena, index);
          await bounded(member.env.reset!({ ...scenario.setup, spawn }));
          await bounded(member.env.teleport!(spawn));
          member.state.reward = 0;
        }
        timingPhase = "training";
        reportTiming();
        const outcomes = await Promise.all(
          members.map(async (member, index) => {
            if(scenario.events)return runArbitrated({job,scenario,episode,index,member,spec,dir,child:run.id,selector,policy:getPolicy,status:requestCombatStatus,observe:policyObservation,report:reportAgents,stop:()=>stopping,inspect:inference!.episode(member.state,episode,index)})
            const start = Date.now(),
              trace: DecisionTrace[] = [];
            const inspect = inference!.episode(member.state, episode, index);
            for (const { op, fixture } of scenario.steps) {
              if (stopping) return;
              const skill = fixture.session;
              member.policy=await getPolicy(skill,index)
              const observation = await bounded(
                Promise.resolve(member.env.observe(member.state.ticks)),
              );
              member.state.curriculum = {
                episode,
                lesson: job.lesson,
                network: skill.network,
                objective: operations[op][2],
                completed: trace.length,
                total: scenario.steps.length,
                status: "Running",
              };
              reportAgents();
              const context = await bounded(
                inspect(observation, op, fixture),
                60000,
              );
              const row =
                context.recall && !context.recalled
                  ? undefined
                  : await runSkillTrial(
                      member,
                      index,
                      context.recalled
                        ? { ...fixture, targets: context.recalled }
                        : fixture,
                      episode,
                    );
              const ok =
                row?.result.status === "SUCCESS" &&
                verifyDelta(op, fixture, row.before!, row.after!);
              const decision: DecisionTrace = {
                ...context,
                skill: op,
                network: skill.network,
                goal: operations[op][2],
                target: row?.target,
                before: row?.before ?? observation.inventory,
                after: row?.after ?? observation.inventory,
                health: row?.afterHealth ?? observation.health,
                food: row?.afterFood ?? observation.food,
                ms: row?.result.duration_ms ?? 0,
                ticks: row?.result.metrics.actions ?? 0,
                calls: row?.result.metrics.actions ?? 0,
                inferenceMs: row?.inferenceMs ?? 0,
                status: ok
                  ? "Verified"
                  : !row || row.result.status === "SUCCESS"
                    ? "Unverified"
                    : row.result.status,
                reason: ok
                  ? undefined
                  : !row
                    ? "Missing remembered target"
                    : (row.lastError ??
                      row.result.reason ??
                      "Missing inventory change"),
              };
              member.state.curriculum.status = decision.status;
              if (ok) member.state.curriculum.completed++;
              trace.push(decision);
              await appendFile(
                resolve(dir, "decisions.jsonl"),
                JSON.stringify({
                  episode,
                  lesson: job.lesson,
                  child: run.id,
                  agent: member.state.username,
                  seed: scenario.seed,
                  heldOut: job.heldOut,
                  composition: job.composition.id,
                  ...decision,
                }) + "\n",
              );
              reportAgents();
              if (!ok) break;
            }
            if (stopping) return;
            const last = trace.at(-1)!;
            const success =
              trace.length === scenario.steps.length &&
              last.status === "Verified";
            const survived = last.health > 0,
              ms = Date.now() - start;
            const ticks = trace.reduce((n, t) => n + t.ticks, 0);
            const efficiency = Math.max(
              0,
              1 - ticks / (spec.ticksPerEpisode * scenario.steps.length),
            );
            const outcome: Episode = {
              agent: member.state.username,
              child: run.id,
              composition: job.composition.id,
              lesson: job.lesson,
              episode,
              seed: scenario.seed,
              replaySeed: scenario.replaySeed,
              heldOut: job.heldOut,
              success,
              survived,
              ms,
              steps: trace.filter((t) => t.status === "Verified").length,
              score:
                (100 *
                  (40 * Number(success) +
                    20 * Number(survived) +
                    15 * efficiency)) /
                75,
              failure: success ? undefined : last.network,
              reason: last.reason,
            };
            return outcome;
          }),
        );
        if (stopping) return;
        await appendFile(
          resolve(dir, "curriculum.jsonl"),
          outcomes.map((o) => JSON.stringify(o)).join("\n") + "\n",
        );
        send({ type: "progress", episode, progress: episode / spec.episodes });
      }
      if (!stopping)
        await new Promise<void>((ok, fail) =>
          process.send?.(
            { type: "done", checkpoint: { kind: "curriculum", runId: run.id } },
            (err) => (err ? fail(err) : ok()),
          ),
        );
      return;
    }
    if (spec.preview) {
      send({
        type: "log",
        level: "info",
        message:
          "Phase 0 preview ready. Agent is idle; no training steps or checkpoints will run.",
      });
      while (!stopping) {
        await sleep(500);
        for (const [index, member] of members.entries()) {
          try {
            await updateObservation(member);
            reportAgents();
          } catch (error) {
            send({
              type: "log",
              level: "warn",
              message: `Preview observation unavailable: ${(error as Error).message}`,
            });
            continue;
          }
          if (member.state.health <= 0) await respawnMember(member, index);
        }
      }
      return;
    }
    if (spec.stage === "interaction" || spec.stage==="skill") {
      if (!spec.arena || (!spec.interaction&&!spec.skill))
        throw new Error("Interaction run requires a session and isolated arena");
      if (members.some((member) => spec.skill ? !member.env.createSkillTrial : !member.env.prepareInteraction || !member.env.inspectInteraction))
        throw new Error("Selected backend does not expose Phase 3C player controls and target feedback");
      const firstEpisode = spec.interactionResume || spec.skill?.resume
        ? Number((await bounded(trainer.checkpoint())).episode) + 1 : 1;
      if (firstEpisode > 1)
        send({ type: "progress", episode: firstEpisode - 1, progress: (firstEpisode - 1) / spec.episodes });
      for (let episode = firstEpisode; episode <= spec.episodes && !stopping; episode++) {
        if (paused) {
          send({ type: "paused" });
          while (paused && !stopping) await sleep(100);
          if (!stopping) send({ type: "resumed" });
        }
        if (stopping) break;
        timingEpisode = episode;
        timingTick = 0;
        timingPhase = "preparing";
        reportTiming();
        const mixed = spec.continuous
          ? interactionContinuousScenario(episode, spec.agents, spec.seed) : undefined;
        const fixture = spec.skill
          ? skillFixture(
              spec.skill.network.startsWith("3B") && !spec.skill.travelVersion ? {...spec.skill,travelVersion:1} : spec.skill,
              spec.seed,
              episode,
              spec.agents,
              spec.component === "evaluation",
            )
          : undefined;
        const trialArena = fixture?.arena ?? mixed?.arena ?? interactionTrialArena(
          spec.interaction!, spec.arena, episode, spec.agents, spec.seed,
        );
        activeArena = trialArena;
        await bounded(requestArena(undefined, trialArena), 320000);
        for (let index = 0; index < members.length; index++) {
          const member = members[index];
          member.state.status = "resetting";
          member.state.reward = 0;
          if(fixture && member.state.health<=0)await respawnMember(member,index);
          await bounded(member.env.reset!(fixture ? {...fixture.setup,spawn:arenaSpawn(trialArena,index)} : mixed
            ? { ...mixed.setup, spawn: arenaSpawn(trialArena, index) }
            : memberSetup(index)!));
          await bounded(member.env.teleport!(arenaSpawn(trialArena, index)));
        }
        const trial = motorTrialPlan(episode, spec.agents,spec.skill?.population);
        const heldOut = spec.component==="evaluation" || trial.scenario === 2;
        const activeMembers = members.map((member, index) => ({ member, index }))
          .filter(({ index }) => spec.component==="evaluation" || trial.batch * spec.agents + index < trial.population);
        timingPhase = "training";
        reportTiming();
        const trialStart=performance.now();
        const results = await Promise.all(activeMembers.map(async ({ member, index }) => {
          if(fixture)return runSkillTrial(member,index,fixture,episode);
          const request = interactionRequest(
            spec.interaction!, trialArena, index, episode,
            spec.seed + trial.evolution * 101 + trial.scenario * 17 + (heldOut ? 1000003 : 0),
            !!spec.continuous,
          );
          const interactionContext = { block: request.target.block!,
            tools: mixed?.tools ?? spec.setup?.items.map((item) => item.item.replace(/^minecraft:/, "")) ?? [] };
          await bounded(member.env.prepareInteraction!(request), INTERACTION_TARGET_LOAD_TIMEOUT_MS + 10000);
          await bounded(member.policy.reset(spec.seed + episode * 31 + index), 5000);
          const started = Date.now();
          const initial = await bounded(Promise.resolve(member.env.observe(member.state.ticks)), 5000);
          let before = await bounded(member.env.inspectInteraction!(request), 5000);
          let actions = 0, wrongBlockBreaks = 0, won = false, toolCorrect = false,
            wrongToolAttempt = false, actionFailure = false;
          for (let tick = 1; tick <= spec.ticksPerEpisode && !stopping; tick++) {
            timingTick = tick;
            const observation = await bounded(Promise.resolve(member.env.observe(member.state.ticks)), 5000);
            await recordInputs(member.state.username, "before", observation.inputs, episode);
            const action = await bounded(member.policy.act(policyObservation(observation, request.target.position, interactionContext)), 5000);
            actions += Number(!!action.look) + Number(!!action.dig) + Number(!!action.equip) +
              Object.values(action.controls ?? {}).filter(Boolean).length;
            const prematureDig = !!spec.continuous && !!action.dig &&
              (!before.aimed || before.distance > 4.4 ||
                !isSuitableMiningTool(request.target.block!, action.equip ?? before.heldItem));
            try {
              await bounded(member.env.apply(prematureDig ? { ...action, dig: false } : action), 15000);
            } catch (error) {
              actionFailure = true;
              member.state.reward -= 1;
              await bounded(trainer.observe(member.state.id, {
                observation: policyObservation(observation, request.target.position, interactionContext),
                action, reward: -1,
                nextObservation: policyObservation(observation, request.target.position, interactionContext),
                done: true,
              }), 5000);
              send({ type: "log", level: "warn",
                message: `${member.state.username} interaction action failed: ${(error as Error).message}` });
              break;
            }
            await sleep(spec.tickMs);
            const after = await bounded(member.env.inspectInteraction!(request), 5000);
            const digTarget = after.lastDigTarget;
            const intendedTarget = request.target.position!;
            const dugTarget = !!digTarget && digTarget.x === intendedTarget.x &&
              digTarget.y === intendedTarget.y && digTarget.z === intendedTarget.z;
            if (digTarget && !dugTarget) wrongBlockBreaks++;
            toolCorrect = request.skill !== "MINE" || isSuitableMiningTool(request.target.block!, after.heldItem);
            if (action.dig && !toolCorrect) wrongToolAttempt = true;
            won = request.skill === "AIM"
              ? after.aimed && after.targetExists
              : dugTarget && !after.targetExists && toolCorrect && wrongBlockBreaks === 0;
            const interactionAimProgress = (before.aimErrorDegrees - after.aimErrorDegrees) / 90;
            const reward = Math.max(-0.25, Math.min(0.25,
              interactionAimProgress)) +
              (after.aimed ? 0.03 : 0) + (won ? 2 : 0) -
              (action.dig && !dugTarget ? 0.2 : 0) -
              (request.skill === "MINE" && action.dig && !toolCorrect ? 0.25 : 0);
            await bounded(trainer.observe(member.state.id, {
              observation: policyObservation(observation, request.target.position, interactionContext), action, reward, won, interactionAimProgress,
              nextObservation: policyObservation(await bounded(Promise.resolve(member.env.observe(++member.state.ticks)), 5000), request.target.position, interactionContext),
              done: won || tick === spec.ticksPerEpisode || !after.targetExists,
            }), 5000);
            member.state.reward += reward;
            before = after;
            if (won || !after.targetExists) break;
          }
          await bounded(member.env.apply({}), 5000);
          const final = await bounded(Promise.resolve(member.env.observe(member.state.ticks)), 5000);
          const inventory = Object.fromEntries([...new Set([...Object.keys(initial.inventory), ...Object.keys(final.inventory)])]
            .map((item) => [item, (final.inventory[item] ?? 0) - (initial.inventory[item] ?? 0)] as const)
            .filter(([, count]) => count !== 0));
          const failureReason = actionFailure ? "INTERACTION_FAILED" :
            wrongToolAttempt ? "MISSING_TOOL" :
            wrongBlockBreaks ? "INTERACTION_FAILED" :
            !before.targetExists ? "TARGET_LOST" :
            before.distance > 4.4 ? "TARGET_UNREACHABLE" : "TIMEOUT";
          const result: SkillResult = {
            status: won ? "SUCCESS" : stopping ? "INTERRUPTED" : failureReason === "TIMEOUT" ? "TIMEOUT" : "FAILURE",
            ...(!won ? { reason: stopping ? "INTERACTION_FAILED" : failureReason } : {}),
            state_delta: { inventory, ...(request.skill === "MINE" ? { targetRemoved: !before.targetExists } : {}) },
            duration_ms: Date.now() - started,
            metrics: { actions, aimErrorDegrees: before.aimErrorDegrees, wrongBlockBreaks,
              ...(request.skill === "MINE" ? { toolCorrect } : {}) },
          };
          await updateObservation(member);
          member.state.status = "active";
          return { username: member.state.username, request, result, beforeHealth:initial.health,afterHealth:final.health,beforeFood:initial.food,afterFood:final.food };
        }));
        const elapsedMs=Math.max(1,performance.now()-trialStart);
        const decisions=results.reduce((sum,row)=>sum+row.result.metrics.actions,0);
        const report = await bounded(trainer.endEpisode(episode));
        const successes = results.filter(({ result }) => result.status === "SUCCESS").length;
        const failures: Record<string, number> = {};
        for (const { result } of results)
          if (result.reason) failures[result.reason] = (failures[result.reason] ?? 0) + 1;
        const mining:Record<string,number|string>={trials:results.length,successes,duration:0};
        if(fixture?.mining)for(const row of results){
          if(!("mining" in row)||!row.mining)continue;
          mining.duration=Number(mining.duration)+row.result.duration_ms;
          for(const [key,value] of Object.entries(row.mining))
            mining[key]=key!=="lesson"&&typeof value==="number"?Number(mining[key]??0)+value:String(value);
        }
        const travel:Record<string,number>={};
        if(fixture?.travel)for(const row of results){
          if(!("travel" in row)||!row.travel)continue;
          for(const [key,v] of Object.entries(row.travel)){
            if(key==="failure"&&typeof v==="string") travel[v]=(travel[v]??0)+1;
            if(key!=="lesson"&&typeof v==="number")travel[key]=(travel[key]??0)+v;
          }
        }
        const outcome = {
          ...(fixture?.travel?{travel:{...travel,lesson:fixture.travel.lesson}}:{}),
          ...(fixture?.mining?{mining}:{}),
          trials: results.length,
          successes,
          successRate: results.length ? successes / results.length : 0,
          meanReward: activeMembers.length
            ? activeMembers.reduce((sum, { member }) => sum + member.state.reward, 0) / activeMembers.length
            : 0,
          meanDurationMs: results.length
            ? results.reduce((sum, row) => sum + row.result.duration_ms, 0) / results.length
            : 0,
          failures,
          heldOut,
        };
        const metric: import("@mlcraft/core").Metric = {
          kind: "interaction-trial", at: Date.now(), runId: run.id,
          episode, reward: outcome.meanReward, stepsPerSecond: fixture?1000*decisions/elapsedMs:0,
          tickMs: fixture?elapsedMs*results.length/Math.max(1,decisions):0, workerMemoryMb: process.memoryUsage().rss / 1024 / 1024,
          interaction: outcome,
          neat: {
            generation: report.generation ?? 0, species: report.species ?? 1,
            bestFitness: report.bestFitness ?? 0, generationBestFitness: report.generationBestFitness ?? 0,
            population: report.population ?? trial.population,
            bestWins: report.bestWins ?? 0, generationBestWins: report.generationBestWins ?? 0,
            heldoutPopulationMeanReward: report.heldoutPopulationMeanReward ?? 0,
          },
        };
        const trialLine =
          JSON.stringify({
            episode,
            seed: spec.seed,
            at: metric.at,
            ...outcome,
            generation: report.generation ?? 0,
            species: report.species ?? 1,
            bestFitness: report.bestFitness ?? 0,
          }) + "\n";
        const resultLines =
          results
            .map((row) => JSON.stringify({ episode, heldOut, ...row }))
            .join("\n") + "\n";
        const checkpoint = {
          ...(await bounded(trainer.checkpoint())),
          runId: run.id,
          stage: spec.stage,
          seed: spec.seed,
          episode,
          createdAt: new Date().toISOString(),
        };
        const evolution =
          report.generation && episode % trial.episodesPerEvolution === 0
            ? JSON.stringify({ episode, at: metric.at, ...report }) + "\n"
            : undefined;
        if (fixture && spec.component === "pipeline") {
          if (
            stopping ||
            results.some((row) => row.result.status === "INTERRUPTED")
          )
            break;
          await finishCombatCommit(
            dir,
            await stageSkillCommit(
              dir,
              checkpoint,
              metric,
              trialLine,
              resultLines,
              evolution,
            ),
          );
        } else {
          await appendFile(
            resolve(dir, "metrics.jsonl"),
            JSON.stringify(metric) + "\n",
          );
          await appendFile(resolve(dir, "interaction-trials.jsonl"), trialLine);
          await appendFile(resolve(dir, "skill-results.jsonl"), resultLines);
          await saveCheckpoint(checkpoint);
          if (evolution)
            await appendFile(resolve(dir, "evolution.jsonl"), evolution);
        }
        send({
          type: "metric",
          metric,
          agents: members.map((member) => ({ ...member.state })),
        });
        send({ type: "progress", episode, progress: episode / spec.episodes });
        await reportModels(true);
      }
      if (!stopping) {
        timingPhase = "finishing";
        reportTiming();
        const checkpoint = await bounded(trainer.checkpoint());
        await new Promise<void>((resolve, reject) => {
          if (!process.connected)
            return reject(new Error("Control service disconnected before completion"));
          process.send?.(
            { type: "done", checkpoint: { ...checkpoint, runId: run.id } },
            (error) => error ? reject(error) : resolve(),
          );
        });
      }
      return;
    }
    if (spec.component === "environment") {
      await prepareStage(spec.stage, 1);
      send({
        type: "log",
        level: "info",
        message:
          "Environment connectivity check completed; configured starting state and arena placement are applied. Task-specific preparation is an extension hook.",
      });
    }
    let lastSample = performance.now(),
      sampleSteps = 0,
      tickTotal = 0,
      tickCount = 0;
    async function hold() {
      if (!paused) return;
      for (const m of members) {
        await bounded(m.env.apply({}));
        if (m.state.status !== "dead") m.state.status = "paused";
      }
      reportAgents();
      const pauseStarted = performance.now();
      timingAdvancing = false;
      reportTiming();
      send({ type: "paused" });
      const limitReached = () =>
        timingPhase === "training" &&
        (timingTick >= playback.ticksPerGeneration ||
          (playback.generationSeconds !== undefined &&
            trainingElapsedMs >= playback.generationSeconds * 1000));
      let lastDeathCheck = 0;
      while (paused && !stopping && !forceEndGeneration && !limitReached()) {
        await reportModels();
        if (Date.now() - lastDeathCheck >= 500) {
          for (const [index, member] of members.entries()) {
            await updateObservation(member);
            if (member.state.health <= 0) await respawnMember(member, index);
          }
          lastDeathCheck = Date.now();
        }
        await sleep(50);
      }
      const pauseMs = performance.now() - pauseStarted;
      generationPausedMs += pauseMs;
      if (simulationClock) simulationClock.startedAt += Math.round(pauseMs);
      if (stopping || forceEndGeneration || (paused && limitReached())) return;
      for (const m of members)
        if (m.state.status !== "dead") m.state.status = "active";
      reportAgents();
      timingAdvancing = timingPhase !== "between";
      reportTiming();
      send({ type: "resumed" });
      lastSample = performance.now();
      sampleSteps = 0;
      tickTotal = 0;
      tickCount = 0;
    }
    const firstEpisode =
      spec.motorResume || spec.combatResume
        ? Number((await bounded(trainer.checkpoint())).episode) + 1
        : 1;
    if (firstEpisode > 1)
      send({
        type: "progress",
        episode: firstEpisode - 1,
        progress: (firstEpisode - 1) / spec.episodes,
      });
    let retriedCombatEpisode = false;
    for (
      let episode = firstEpisode;
      episode <= spec.episodes && !stopping;
      episode++
    ) {
      if (episode > firstEpisode) await hold();
      if (stopping) break;
      const rehearsal = combatRehearsal(spec,episode);
      const combatMixed = rehearsal ?? (spec.stage === "pvp" && spec.continuous
        ? combatContinuousScenario(episode, spec.agents, spec.seed, spec.combatPopulation) : undefined);
      const locomotionTrial = spec.locomotion ? locomotionScenario(spec.locomotion, spec.seed, episode, spec.agents) : undefined;
      const motorMixed = spec.stage === "motor" && !spec.locomotion && spec.continuous
        ? motorContinuousScenario(episode, spec.agents, spec.seed) : undefined;
      const combatTrial = combatTrialPlan(episode, spec.agents, spec.combatPopulation);
      const combatEvaluation = spec.stage === "pvp" && spec.component === "evaluation";
      const combatObjective = spec.combatObjective ?? "defeat";
      const combatDefeatTraining =
        spec.stage === "pvp" && spec.component === "pipeline" && combatObjective === "defeat";
      const combatDamageReward = combatDefeatTraining
        ? COMBAT_DEFEAT_TRAINING_DAMAGE_REWARD
        : COMBAT_DAMAGE_REWARD;
      const combatHeldOut = combatEvaluation || combatTrial.scenario === 2;
      const mirror = !combatEvaluation && spec.combatDuel && combatTrial.scenario === 1 &&
        combatTrial.evolution >= (spec.combatMirroredFrom ?? Infinity);
      const combatScenarioSeed = combatEvaluation ? spec.seed + (spec.combatOpponent ? Math.ceil(episode/2) : episode) * 37 :
        spec.seed + combatTrial.evolution * 17 + (mirror ? 0 : combatTrial.scenario * 7);
      const combatTrialArena = spec.stage === "pvp"
        ? mirror ? mirroredDuelArena(spec.combat!, combatScenarioSeed)
          : combatEvaluation && spec.combatPanel && !spec.combatDuel ? panelArena(spec.combat!, combatScenarioSeed, spec.combatPanel)
          : spec.combatDuel ? combatDuelArena(spec.combat!, combatScenarioSeed, combatHeldOut)
          : combatMixed?.arena ?? (combatHeldOut
          ? combatValidationArena(spec.combat!, combatScenarioSeed, combatEvaluation)
          : combatArena(spec.combat!, combatScenarioSeed))
        : undefined;
      const expectedCombatTargets = spec.combatDuel ? 1 :
        combatTrialArena?.blueprint.entities.reduce((sum, entity) => sum + entity.count, 0) ?? 0;
      if (combatMixed && combatHeldOut) combatTrialArena!.blueprint.spawn.z = 16;
      activeArena = combatTrialArena ?? locomotionTrial?.arena ?? motorMixed?.arena ?? spec.arena;
      timingEpisode = episode;
      timingTick = 0;
      generationStarted = performance.now();
      generationPausedMs = 0;
      trainingElapsedMs = 0;
      timingPhase = "preparing";
      timingAdvancing = true;
      reportTiming();
      send({
        type: "log",
        level: "info",
        message: `Preparing ${spec.stage === "motor" || spec.stage === "pvp" ? "trial episode" : "generation"} ${episode}/${spec.episodes}.`,
      });
      await bounded(prepareStage(spec.stage, episode));
      if (episode > firstEpisode) {
        await Promise.all(members.map(async (member) => {
          member.state.status = "resetting";
          await bounded(member.env.apply({}));
          await bounded(member.env.respawn?.() ?? Promise.resolve());
        }));
        reportAgents();
      }
      // Combat mobs placed before clients connect can be lost when their chunks
      // unload. Rebuild once all clients are present before the first trial.
      if (
        activeArena?.resetEachEpisode &&
        (episode > firstEpisode || spec.stage === "pvp" || !!spec.continuous || !!spec.locomotion)
      ) {
        for (const member of members) await bounded(member.env.apply({}));
        await bounded(requestArena(undefined, activeArena), 320000);
      }
      if (setup?.applyEachEpisode && (episode > firstEpisode || spec.stage === "pvp")) {
        if (spec.stage === "pvp") {
          for (let offset = 0; offset < members.length; offset += 8) {
            await Promise.all(members.slice(offset, offset + 8).map(async (member, index) => {
              const i = offset + index;
              const trialSetup = { ...(combatMixed?.setup ?? memberSetup(i)!), spawn: arenaSpawn(activeArena!, i) };
              try {
                await bounded(member.env.reset!(trialSetup));
              } catch {
                await bounded(member.env.respawn?.() ?? Promise.resolve());
                await bounded(member.env.reset!(trialSetup));
              }
            }));
          }
        } else {
          for (let i = 0; i < members.length; i++)
            await bounded(members[i].env.reset!(memberSetup(i)!));
        }
      }
      if (spec.stage === "motor")
        for (const member of members) await bounded(member.env.apply({}));
      // Spawn placement resets every generation even when terrain is preserved.
      if (episode > 1 && activeArena && spec.stage !== "pvp")
        for (let i = 0; i < members.length; i++)
          await bounded(members[i].env.teleport!(arenaSpawn(activeArena, i)));
      if (spec.motorTerrain) {
        const previous = members.map((member) => member.state.position);
        await Promise.all(
          members.map((member) =>
            bounded(
              requestNaturalSpawn(
                member.state.username,
                spec.motorTerrain!.spreadRadius,
              ),
            ),
          ),
        );
        await Promise.all(
          members.map(async (member, index) => {
            const deadline = Date.now() + 45000;
            while (!stopping && Date.now() < deadline) {
              const position = (
                await bounded(
                  Promise.resolve(member.env.observe(member.state.ticks)),
                  5000,
                )
              ).position;
              if (
                !previous[index] ||
                Math.hypot(
                  position.x - previous[index]!.x,
                  position.z - previous[index]!.z,
                ) > 4
              )
                return;
              await sleep(250);
            }
            if (!stopping)
              throw new Error(
                `${member.state.username} did not reach a natural terrain spawn`,
              );
          }),
        );
      }
      if (spec.stage === "pvp") {
        const expected = expectedCombatTargets;
        const missingOpponents = async (timeoutMs: number) => {
          const visible = await Promise.all(
            members.map(async (member) => {
              const deadline = Date.now() + timeoutMs;
              while (!stopping && Date.now() < deadline) {
                const observation = await bounded(
                  Promise.resolve(member.env.observe(member.state.ticks)),
                  5000,
                );
                if ((observation.combat?.targets.length ?? 0) >= expected)
                  return true;
                await sleep(100);
              }
              return false;
            }),
          );
          return members.filter((_, index) => !visible[index]);
        };
        let missing = await missingOpponents(10000);
        if (missing.length && !stopping) {
          const status = await requestCombatStatus();
          const absent = missing.filter((member) => {
            const index = Number(member.state.id.slice(member.state.id.lastIndexOf(":") + 1));
            return (status.cells[index]?.alive ?? 0) < expected;
          });
          send({
            type: "log",
            level: "warn",
            message: `${missing.length} combat agent${missing.length === 1 ? "" : "s"} had no visible opponent; ${absent.length ? "rebuilding missing server opponents" : "refreshing client positions"}.`,
          });
          for (const member of absent)
            if (!spec.combatDuel) await requestCombatStatus(members.indexOf(member));
          for (const member of missing) {
            await bounded(member.env.respawn?.() ?? Promise.resolve());
            await bounded(member.env.teleport!(arenaSpawn(combatTrialArena!, members.indexOf(member))));
          }
          missing = await missingOpponents(20000);
        }
        if (missing.length && !stopping) {
          await appendFile(resolve(dir, "combat-invalid-trials.jsonl"), JSON.stringify({
            episode, scenario: combatMixed?.session ?? spec.combat, failedCells: missing.map((member) => member.state.username),
          }) + "\n");
          if (retriedCombatEpisode) throw new Error("Combat trial preparation timed out after cell recovery and a trial retry");
          retriedCombatEpisode = true;
          episode--;
          continue;
        }
        retriedCombatEpisode = false;
      }
      const naturalTargets = spec.motorTerrain
        ? await Promise.all(
            members.map(async (member) => {
              const index = Number(
                member.state.id.slice(member.state.id.lastIndexOf(":") + 1),
              );
              let spawn = (
                await bounded(
                  Promise.resolve(member.env.observe(member.state.ticks)),
                )
              ).position;
              for (let placement = 0; placement < 4; placement++) {
                for (let attempt = 0; attempt < 24; attempt++) {
                  const candidate = motorNaturalTarget(
                    spawn,
                    spec.seed,
                    spec.motorTerrain!.worldSeed,
                    episode,
                    index + (placement * 24 + attempt) * spec.agents,
                    spec.motorTerrain!.minDistance,
                    spec.motorTerrain!.maxDistance,
                  );
                  try {
                    const target = await requestNaturalTarget(
                      member.state.username,
                      candidate,
                    );
                    return { spawn, target };
                  } catch (error) {
                    if (
                      !(error instanceof Error) ||
                      !error.message.includes(
                        "No standable surface near target",
                      )
                    )
                      throw error;
                  }
                }
                if (placement === 3) break;
                const previous = spawn;
                await requestNaturalSpawn(
                  member.state.username,
                  spec.motorTerrain!.spreadRadius,
                );
                const deadline = Date.now() + 45000;
                while (!stopping && Date.now() < deadline) {
                  spawn = (
                    await bounded(
                      Promise.resolve(member.env.observe(member.state.ticks)),
                      5000,
                    )
                  ).position;
                  if (
                    Math.hypot(spawn.x - previous.x, spawn.z - previous.z) > 4
                  )
                    break;
                  await sleep(250);
                }
                if (
                  stopping ||
                  Math.hypot(spawn.x - previous.x, spawn.z - previous.z) <= 4
                )
                  throw new Error(
                    `${member.state.username} did not reach a new natural terrain spawn`,
                  );
                send({
                  type: "log",
                  level: "warn",
                  message: `${member.state.username} moved to a new spawn because nearby targets were all unsuitable.`,
                });
              }
              throw new Error(
                `${member.state.username} found no standable target after four natural terrain spawn locations`,
              );
            }),
          )
        : undefined;
      for (const m of members) {
        if (
          (spec.stage === "motor" || spec.stage === "pvp") &&
          (spec.arena || spec.motorTerrain)
        ) {
          const index = Number(
            m.state.id.slice(m.state.id.lastIndexOf(":") + 1),
          );
          const trial = spec.stage === "pvp" ? combatTrial : motorTrialPlan(episode, spec.agents);
          m.motorTrialActive = combatEvaluation ||
            trial.batch * spec.agents + index < trial.population;
          m.motorTrialDone = !m.motorTrialActive;
          m.motorSuccess = false;
          m.motorSuccessSteps = undefined;
          m.state.targetReached = false;
          m.state.targetSteps = undefined;
          if (spec.stage === "pvp") {
            m.combatInitialTargets = expectedCombatTargets;
            if (spec.combatDuel) await bounded(m.env.apply({ look: { yaw: index % 2 ? Math.PI : 0, pitch: 0 } }));
            m.state.combatKills = 0;
            m.combatDamage = 0;
            m.combatSwings = undefined;
            m.combatTargetId = undefined;
            m.decisions = expectedCombatTargets > 1 ? new TargetDecisions() : undefined;
            m.combatBehavior = combatDefeatTraining && !combatHeldOut ? {
              tracked: 0, streak: 0, trackedStreak: 0, alignedSteps: 0, hits: 0,
              steps: 0, closestRange: Infinity, closingDistance: 0,
              closeSteps: 0, lateralSteps: 0, disengageSteps: 0,
            } : undefined;
            m.combatStatusIndex = Number(m.state.id.slice(m.state.id.lastIndexOf(":") + 1));
          }
          const natural = naturalTargets?.[index];
          if (locomotionTrial) {
            m.locomotionTargets = locomotionTargets(activeArena!, locomotionTrial.points, index);
            m.locomotionTrace = newLocomotionTrace();
            m.locomotionCompletedMs = undefined;
            let previous = arenaSpawn(activeArena!, index);
            m.locomotionRouteLength = m.locomotionTargets.reduce((sum, point) => {
              const length = Math.hypot(point.x - previous.x, point.y - previous.y, point.z - previous.z);
              previous = point; return sum + length;
            }, 0);
            await bounded(m.env.apply({ look: { yaw: locomotionTrial.yaw, pitch: 0 } }));
          }
          m.target = locomotionTrial ? m.locomotionTargets![0] :
            spec.stage === "motor"
              ? natural
                ? natural.target
                : motorTarget(
                    activeArena!,
                    motorMixed?.session ?? spec.motor!,
                    index,
                    episode,
                    spec.continuous ? (spec.seed ^ episode) >>> 0 : spec.seed,
                    spec.agents,
                  )
              : undefined;
          if (spec.stage === "pvp" && combatObjective === "retreat") {
            const spawn = arenaSpawn(activeArena!, index);
            const local = activeArena!.blueprint.spawn;
            m.target = { x: spawn.x - local.x + (local.x < 9 ? 16 : 1), y: spawn.y, z: spawn.z - local.z + 16 };
          }
          m.state.motorSpawn = natural?.spawn ?? (spec.locomotion ? arenaSpawn(activeArena!, index) : undefined);
          m.state.motorTarget = m.target;
        }
        await bounded(m.policy.reset(spec.seed + episode));
        m.state.reward = 0;
        m.state.status = "active";
        await updateObservation(m);
      }
      reportAgents();
      timingPhase = "training";
      await reportModels(true);
      lastSample = performance.now();
      sampleSteps = 0;
      tickTotal = 0;
      tickCount = 0;
      reportTiming();
      send({
        type: "log",
        level: "info",
        message:
          spec.stage === "motor" || spec.stage === "pvp"
            ? `Trial episode ${episode} ready: ${members.filter((member) => member.motorTrialActive).length} genomes are being evaluated.`
            : spec.simulation ? "Survival attempt started." : `Generation ${episode} ready: ${members.length} agents. Waiting for policy actions (placeholder policies remain idle).`,
      });
      let motorAllDone = false;
      let combatTiming: CombatTiming | undefined;
      let combatTimingProtocol: "stream" | "console" = "console";
      let latestCombatStatus: CombatArenaSnapshot | undefined;
      const nextCombatObservations = new Map<(typeof members)[number], Observation>();
      if (spec.stage === "pvp" && !stopping) {
        await hold();
        if (!stopping) {
          latestCombatStatus = await requestCombatStatus("release");
          if (latestCombatStatus.serverTick !== undefined && streamAvailable) {
            try {
              if (!combatStream) {
                combatStream = new CombatTickStream();
                await combatStream.bind();
              }
              const { port, token } = combatStream.newTrial();
              const subscribed = await requestCombatStatus(`stream:${port}:${token}`);
              if (subscribed.serverTick === undefined) throw new Error("Minecraft tick stream has no server tick");
              latestCombatStatus = subscribed;
              combatTimingProtocol = "stream";
            } catch (error) {
              combatStream?.close();
              combatStream = undefined;
              streamAvailable = false;
              send({ type: "log", level: "warn", message: `Combat tick stream unavailable; using the console barrier. ${(error as Error).message}` });
            }
          }
          if (latestCombatStatus.serverTick !== undefined) combatTiming = new CombatTiming(latestCombatStatus.serverTick);
        }
      }
      for (let tick = 1; !stopping; tick++) {
        const reanchor = paused;
        await hold();
        if (
          stopping ||
          forceEndGeneration ||
          tick > playback.ticksPerGeneration ||
          (playback.generationSeconds !== undefined &&
            trainingElapsedMs >= playback.generationSeconds * 1000)
        )
          break;
        if (
          tick === 1 &&
          (spec.simulation || eligibleAttempt(spec, run.world)) &&
          members[0].env.watchProgress &&
          config.MC_VERSION === "1.18.1"
        ) {
          if(spec.simulation)simulationClock={startedAt:Date.now(),splits:{}};
          else speedClock = { startedAt: Date.now(), splits: {} };
          reportTiming();
        }
        const began = performance.now();
        const stepMs = effectiveStepMs(spec, playback.speed);
        let completedSteps = 0;
        let combatStatusForTick: Promise<CombatArenaSnapshot> | undefined;
        const combatFrames = combatTiming ? new Map<(typeof members)[number], {
          before: Observation;
          snapshotAt: number;
          action?: Action;
          after?: Observation;
        }>() : undefined;
        if (combatTiming && combatFrames) {
          if (reanchor) {
            const current = combatTimingProtocol === "stream" && combatStream
              ? await combatStream.waitFor(0, performance.now()) : await requestCombatStatus();
            if (current.serverTick === undefined) throw new Error("Server combat tick unavailable");
            combatTiming.reanchor(current.serverTick);
            nextCombatObservations.clear();
          }
          const timing = combatTiming;
          const active = members.filter((member) => !member.motorTrialDone);
          for (const member of active) {
            const started = performance.now();
            const before = nextCombatObservations.get(member) ??
              await bounded(Promise.resolve(member.env.observe(member.state.ticks)), 5000);
            const clock = before.combat?.clock;
            const snapshotAt = clock?.sampledAtMs ?? started;
            if (clock?.lastPhysicsAtMs !== undefined)
              timing.record("observationFrameAgeMs", snapshotAt - clock.lastPhysicsAtMs);
            if (clock?.lastOpponentUpdateMs !== undefined)
              timing.record("opponentUpdateAgeMs", snapshotAt - clock.lastOpponentUpdateMs);
            combatFrames.set(member, { before, snapshotAt });
            member.combatTargetId = member.decisions ? member.decisions.choose(before) : visibleFocus(before);
          }
          const acting = active.filter((member) => combatFrames.get(member)!.before.health > 0);
          await Promise.all(acting.map(async (member) => {
            const frame = combatFrames.get(member)!;
            frame.action = spec.component === "environment" ? {} :
              await bounded(member.policy.act(policyObservation(frame.before, member.target, undefined, member.combatTargetId)), 5000);
          }));
          const dispatches = await Promise.all(acting.map(async (member) => {
            const frame = combatFrames.get(member)!;
            const dispatch = performance.now();
            timing.record("observationToActionMs", dispatch - frame.snapshotAt);
            await bounded(member.env.apply(frame.action!), 10000);
            timing.record("actionApplyMs", performance.now() - dispatch);
            return dispatch;
          }));
          if (dispatches.length)
            timing.record("dispatchSpreadMs", Math.max(...dispatches) - Math.min(...dispatches));
          const cadence = Math.max(1, Math.round(stepMs / 50));
          const target = timing.targetTick(cadence, playback.ticksPerGeneration);
          const requested = performance.now();
          if (combatTimingProtocol === "stream" && combatStream) {
            try {
              latestCombatStatus = await combatStream.waitFor(target, requested, Math.max(3000, cadence * 100 + 2000));
              timing.record("scoreWaitMs", performance.now() - requested);
            } catch (error) {
              combatStream.close();
              combatStream = undefined;
              streamAvailable = false;
              combatTimingProtocol = "console";
              send({ type: "log", level: "warn", message: `Combat tick stream interrupted; using the console barrier. ${(error as Error).message}` });
            }
          }
          if (combatTimingProtocol === "console") {
            latestCombatStatus = await requestCombatStatus(`tick:${target}`);
            timing.record("scoreRoundTripMs", performance.now() - requested);
          }
          if (latestCombatStatus?.serverTick === undefined) throw new Error("Server combat tick unavailable");
          timing.score(latestCombatStatus.serverTick, target, cadence);
          combatStatusForTick = Promise.resolve(latestCombatStatus);
          for (const member of acting) {
            const frame = combatFrames.get(member)!;
            frame.after = await bounded(Promise.resolve(member.env.observe(++member.state.ticks)), 5000);
            nextCombatObservations.set(member, frame.after);
            const start = frame.before.combat?.clock?.physicsTick, end = frame.after.combat?.clock?.physicsTick;
            if (start !== undefined && end !== undefined) timing.record("observationPhysicsTicks", end - start);
          }
        }
        await Promise.all(
          members.map(async (m, index) => {
            if (
              (spec.stage === "motor" || spec.stage === "pvp") &&
              m.motorTrialDone
            )
              return;
            const frame = combatFrames?.get(m);
            const stepStarted = performance.now();
            const before = frame?.before ?? await bounded(
              Promise.resolve(m.env.observe(m.state.ticks)),
              5000,
            );
            if (before.health <= 0) {
              if (spec.stage === "motor" || spec.stage === "pvp") {
                m.motorTrialDone = true;
                m.state.status = "dead";
                reportAgents();
              } else await respawnMember(m, index);
              return;
            }
            await recordInputs(m.state.username, "before", before.inputs, episode);
            const stepTarget = m.target;
            if (!frame && spec.stage === "pvp") m.combatTargetId = m.decisions ? m.decisions.choose(before) : visibleFocus(before);
            const survival = hierarchy
              ? await bounded(hierarchy.observe(before, m.state, Object.keys(simulationMilestones)), 10000)
              : undefined;
            const action = frame?.action ?? (
              spec.component === "environment"
                ? {}
                : await bounded(
                    m.policy.act({...policyObservation(before, m.target, undefined, m.combatTargetId, !!spec.simulation || spec.stage==="pvp"),survival}),
                    5000,
                  ));
            if (!frame) {
              await bounded(m.env.apply(action), 10000);
              const remainingMs = stepMs - (performance.now() - stepStarted);
              if (remainingMs > 0) await sleep(remainingMs);
            }
            const after = frame?.after ?? await bounded(
              Promise.resolve(m.env.observe(++m.state.ticks)),
              5000,
            );
            await recordInputs(m.state.username, "after", after.inputs, episode);
            let verifiedKills = 0;
            let verifiedWin = false;
            let verifiedLoss = false;
            let verifiedDamage = 0;
            if (spec.stage === "pvp") {
              const { cells: status } = await (combatStatusForTick ??= requestCombatStatus());
              const cell = status[m.combatStatusIndex ?? index];
              if (!cell) throw new Error("Combat arena status missing agent cell");
              verifiedKills = Math.max(0, cell.kills - (m.state.combatKills ?? 0));
              m.state.combatKills = cell.kills;
              verifiedDamage = Math.max(0, cell.damage - (m.combatDamage ?? 0));
              m.combatDamage = cell.damage;
              m.decisions?.record(tick,verifiedKills,verifiedDamage);
              const alive = !spec.combatDuel || status[(m.combatStatusIndex ?? index) ^ 1]?.alive === 1;
              verifiedWin = alive && cell.alive === 0 && cell.kills >= (m.combatInitialTargets ?? 0);
              verifiedLoss = combatObjective === "defeat" && cell.alive === 0 && !verifiedWin;
            }
            const retreatDistance = (observation: import("@mlcraft/core").Observation) => stepTarget
              ? Math.hypot(observation.position.x - stepTarget.x, observation.position.z - stepTarget.z)
              : Infinity;
            const retreatReached = combatObjective === "retreat" &&
              retreatDistance(after) <= 1.5 &&
              (after.combat?.targets ?? []).every((target) => Math.hypot(
                after.position.x - target.position.x, after.position.z - target.position.z,
              ) >= 5);
            const behavior = m.combatBehavior;
            if (behavior) {
              behavior.steps++;
              if (verifiedDamage > 0) {
                behavior.firstContactStep ??= tick;
                behavior.lastHitStep = tick;
                behavior.hits++;
              }
              const opponent = before.combat?.targets.find((target) => target.id === m.combatTargetId);
              const sight = opponent?.sight;
              const tracking = sight?.visible && Math.abs(sight.yawError) < 0.2 && Math.abs(sight.pitchError) < 0.2;
              behavior.streak = tracking ? behavior.streak + 1 : 0;
              if (tracking) behavior.tracked++;
              behavior.trackedStreak = Math.max(behavior.trackedStreak, behavior.streak);
              if (before.combat?.cues?.crosshairOnTarget && before.combat.cues.targetWithinReach) behavior.alignedSteps++;
              if (opponent) {
                const dx = opponent.position.x - before.position.x;
                const dz = opponent.position.z - before.position.z;
                const distance = Math.hypot(dx, dz);
                const movementX = after.position.x - before.position.x;
                const movementZ = after.position.z - before.position.z;
                behavior.openingRange ??= distance;
                behavior.closestRange = Math.min(behavior.closestRange, distance);
                const toward = (dx * movementX + dz * movementZ) / Math.max(distance, 0.01);
                if (toward > 0.03 && (action.controls?.forward || action.controls?.back ||
                  action.controls?.left || action.controls?.right)) behavior.closingDistance += toward;
                if (distance <= 3.2 && Math.abs(opponent.position.y - before.position.y) < 2) {
                  behavior.closeSteps++;
                  behavior.firstContactStep ??= tick;
                }
                if (distance <= 5 && (action.controls?.left || action.controls?.right) &&
                  Math.abs(dx * movementZ - dz * movementX) > distance * 0.03) behavior.lateralSteps++;
                if (behavior.lastHitStep !== undefined && tick - behavior.lastHitStep <= 10 &&
                  toward < -0.03) behavior.disengageSteps++;
              }
            }
            const speedReward = spec.simulation ? Number(!!simulationClock?.splits.credits) : spec.speedrun ? speedrunReward(speedClock?.splits.credits) : undefined;
            const value = speedReward ?? (
              spec.stage === "pvp"
                ? combatObjective === "defeat"
                  ? combatReward(before, after, action, verifiedKills, verifiedDamage, spec.combatDuel, combatDamageReward, m.combatTargetId)
                  : -Math.max(0, before.health - after.health) * 1.5 +
                    (combatObjective === "defend" ? 0.02
                      : retreatReached ? 20 : Math.max(-0.4, Math.min(0.4, retreatDistance(before) - retreatDistance(after))))
                : spec.locomotion && stepTarget && m.locomotionTrace
                  ? locomotionReward(before, after, stepTarget, m.locomotionTrace, locomotionTrial?.course === "L8")
                  : m.target
                  ? motorReward(
                      before,
                      after,
                      m.target,
                      m.motorSuccess,
                      !!spec.motorTerrain,
                    )
                  : reward(spec.stage, before, after));
            const waypointReached = !!spec.locomotion && !!stepTarget && locomotionReached(after, stepTarget);
            if (waypointReached) {
              m.locomotionTrace!.waypointsReached++;
              m.target = m.locomotionTargets![m.locomotionTrace!.waypointsReached] ?? stepTarget;
              m.state.motorTarget = m.target;
            }
            const reached =
              after.health > 0 &&
              (spec.stage === "pvp"
                ? combatObjective === "defeat" ? verifiedWin : retreatReached
                : spec.locomotion ? waypointReached && m.locomotionTrace!.waypointsReached === m.locomotionTargets!.length
                : !!m.target &&
                  motorReachedTarget(after, m.target, !!spec.motorTerrain));
            m.state.reward += value;
            m.state.health = after.health;
            m.state.food = after.food;
            m.state.inventory = after.inventory;
            m.state.position = after.position;
            if (spec.component === "pipeline")
              await bounded(
                trainer.observe(m.state.id, {
                  observation: policyObservation(before, stepTarget, undefined, m.combatTargetId),
                  action,
                  reward: value,
                  won: !!speedReward || ((spec.stage === "pvp" || spec.stage === "motor") && reached),
                  nextObservation: policyObservation(after, stepTarget, undefined, m.combatTargetId),
                  done:
                    !!speedReward || reached ||
                    verifiedLoss ||
                    tick >= playback.ticksPerGeneration ||
                    combatTiming?.exhausted(playback.ticksPerGeneration) ||
                    (playback.generationSeconds !== undefined &&
                      trainingElapsedMs + performance.now() - began >=
                        playback.generationSeconds * 1000) ||
                    forceEndGeneration ||
                    after.health <= 0,
                }),
                5000,
              );
            completedSteps++;
            if (speedReward) m.state.targetReached = true;
            if ((spec.stage === "motor" || spec.stage === "pvp") && reached) {
              m.motorTrialDone = true;
              m.motorSuccess = true;
              m.motorSuccessSteps = tick;
              m.locomotionCompletedMs = trainingElapsedMs + performance.now() - began;
              m.state.targetReached = true;
              m.state.targetSteps = tick;
              await bounded(m.env.apply({}), 5000);
            }
            if (spec.stage === "pvp" && verifiedLoss) {
              m.motorTrialDone = true;
              await bounded(m.env.apply({}), 5000);
            }
            if (after.health <= 0) {
              if (spec.stage === "motor" || spec.stage === "pvp") {
                m.motorTrialDone = true;
                m.state.status = "dead";
                reportAgents();
              } else await respawnMember(m, index);
            }
          }),
        );
        sampleSteps += completedSteps;
        const stepDuration = performance.now() - began;
        trainingElapsedMs += stepDuration;
        tickTotal += stepDuration;
        tickCount++;
        const now = performance.now();
        timingTick = tick;
        motorAllDone =
          (spec.stage === "motor" || spec.stage === "pvp") &&
          members.every((member) => member.motorTrialDone);
        const generationDone =
          !!simulationClock?.splits.credits ||
          (spec.speedrun && members[0].state.targetReached) ||
          tick >= playback.ticksPerGeneration ||
          combatTiming?.exhausted(playback.ticksPerGeneration) ||
          (playback.generationSeconds !== undefined &&
            trainingElapsedMs >= playback.generationSeconds * 1000) ||
          forceEndGeneration ||
          motorAllDone;
        if (playback.manual && playback.manual.kind !== "generation") {
          playback.manual.remaining -=
            playback.manual.kind === "steps" ? 1 : stepDuration / 1000;
          if (playback.manual.remaining <= 0) {
            delete playback.manual;
            paused = true;
          }
        }
        if (now - lastSample >= 1000 || generationDone || paused) {
          await reportModels();
          reportTiming();
          const metric = {
            at: Date.now(),
            runId: run.id,
            episode,
            reward: meanAgentReward(),
            stepsPerSecond: sampleSteps / ((now - lastSample) / 1000),
            tickMs: tickTotal / tickCount,
            workerMemoryMb: process.memoryUsage().rss / 1024 / 1024,
          };
          send({
            type: "metric",
            metric,
            agents: members.map((m) => ({ ...m.state })),
          });
          send({
            type: "progress",
            episode,
            progress:
              (episode -
                1 +
                (playback.generationSeconds !== undefined
                  ? Math.min(
                      1,
                      trainingElapsedMs / (playback.generationSeconds * 1000),
                    )
                  : Math.min(1, tick / playback.ticksPerGeneration))) /
              spec.episodes,
          });
          await appendFile(
            resolve(dir, "metrics.jsonl"),
            JSON.stringify(metric) + "\n",
          );
          sampleSteps = 0;
          tickTotal = 0;
          tickCount = 0;
          lastSample = now;
        }
        if (generationDone) break;
      }
      let zeroDamageTimeouts = 0;
      if (!stopping) {
        if (spec.stage === "pvp") {
          const { cells: status } = combatTiming && latestCombatStatus
            ? latestCombatStatus : await requestCombatStatus();
          for (const member of members.filter((candidate) => candidate.motorTrialActive)) {
            const cell = status[member.combatStatusIndex!];
            if (!cell) throw new Error("Combat arena status missing agent cell at trial end");
            const final = nextCombatObservations.get(member) ?? member.env.observe(member.state.ticks);
            const observation = await Promise.resolve(final);
            member.combatSwings = observation.combat?.swings;
            const win = combatObjective === "defeat"
              ? observation.health > 0 && (!spec.combatDuel || status[member.combatStatusIndex! ^ 1]?.alive === 1) &&
                cell.alive === 0 && cell.kills >= (member.combatInitialTargets ?? 0)
              : combatObjective === "defend" && !forceEndGeneration && observation.health >= 10;
            const zeroDamageTimeout = combatDefeatTraining && !forceEndGeneration &&
              !member.motorTrialDone && !member.motorSuccess && !win &&
              observation.health > 0 && cell.damage === 0;
            if (zeroDamageTimeout) zeroDamageTimeouts++;
            const behavior = member.combatBehavior;
            if (behavior && cell.damage > (member.combatDamage ?? 0)) behavior.hits++;
            member.decisions?.record(timingTick,cell.kills - (member.state.combatKills ?? 0),cell.damage - (member.combatDamage ?? 0));
            const reward = combatObjective === "defeat"
              ? (behavior ? combatSkillBonus(behavior) : 0) + 20 * Math.max(0, cell.kills - (member.state.combatKills ?? 0)) +
                combatDamageReward * Math.max(0, cell.damage - (member.combatDamage ?? 0)) -
                (zeroDamageTimeout ? COMBAT_DEFEAT_TRAINING_ZERO_DAMAGE_TIMEOUT_PENALTY : 0)
              : win && !member.motorSuccess ? 20 : 0;
            member.state.combatKills = cell.kills;
            member.combatDamage = cell.damage;
            member.state.reward += reward;
            if (win && !member.motorSuccess) {
              member.motorSuccess = true;
              member.motorSuccessSteps = timingTick;
              member.state.targetReached = true;
              member.state.targetSteps = timingTick;
            }
            if (spec.component === "pipeline" && (reward !== 0 || win || behavior)) {
              const input = policyObservation(observation, member.target);
              const steps = Math.max(1, behavior?.steps ?? 0);
              await bounded(trainer.observe(member.state.id, {
                observation: input, action: {}, reward, nextObservation: input, won: win, done: true,
                ...(behavior ? { combatBehavior: {
                  tracking: behavior.tracked / steps, aligned: behavior.alignedSteps / steps, hits: behavior.hits,
                  approach: behavior.firstContactStep === undefined ? 0 :
                    Math.max(0, 1 - (behavior.firstContactStep - 1) / playback.ticksPerGeneration),
                  inReach: behavior.closeSteps / steps,
                  lateral: behavior.lateralSteps / steps,
                  disengage: behavior.disengageSteps / steps,
                  engaged: cell.damage > 0 || (behavior.firstContactStep !== undefined && behavior.closingDistance >= 0.8 &&
                    (behavior.openingRange ?? 0) - behavior.closestRange >= 0.8),
                } } : {}),
              }));
            }
          }
        }
        const report =
          spec.component === "pipeline" || spec.stage === "motor" || combatEvaluation
            ? await bounded(trainer.endEpisode(episode))
            : {};
        const successful = members.filter((member) => member.motorSuccess);
        const activeTrials = members.filter(
          (member) => member.motorTrialActive,
        ).length;
        const motorOutcome =
          spec.stage === "motor"
            ? {
                trials: activeTrials,
                successes: successful.length,
                successRate: activeTrials
                  ? successful.length / activeTrials
                  : 0,
                meanSuccessSteps: successful.length
                  ? successful.reduce(
                      (sum, member) => sum + (member.motorSuccessSteps ?? 0),
                      0,
                    ) / successful.length
                  : null,
                evolutionGeneration: report.generation ?? 0,
                species: report.species ?? 1,
                bestFitness: report.bestFitness ?? 0,
                generationBestFitness: report.generationBestFitness ?? 0,
              }
            : undefined;
        const combatOutcome =
          spec.stage === "pvp"
            ? {
                trials: activeTrials,
                wins: successful.length,
                winRate: activeTrials ? successful.length / activeTrials : 0,
                meanWinSteps: successful.length
                  ? successful.reduce(
                      (sum, member) => sum + (member.motorSuccessSteps ?? 0),
                      0,
                    ) / successful.length
                  : null,
                kills: members.reduce(
                  (sum, member) => sum + (member.state.combatKills ?? 0),
                  0,
                ),
                heldOut: combatHeldOut,
                evaluation: combatEvaluation,
                scenario: combatMixed?.session ?? spec.combat,
                ...(rehearsal ? {rehearsal:true} : {}),
                ...(expectedCombatTargets > 1 ? {targeting:members.reduce((sum,m)=>{
                  if (m.motorTrialActive && m.decisions) {
                    sum.switches += m.decisions.switches;
                    sum.replacements += m.decisions.replacements;
                    if (m.decisions.secondHitDelay !== undefined) {
                      sum.secondHits++;
                      sum.delaySteps += m.decisions.secondHitDelay;
                    }
                  }
                  return sum;
                },{switches:0,replacements:0,secondHits:0,delaySteps:0})} : {}),
                scenarioSeed: combatMixed?.scenarioSeed ?? combatScenarioSeed,
                ...(spec.combatPanel ? { panel: spec.combatPanel } : {}),
                ...(mirror ? { mirrored: true } : {}),
                damagingTrials: members.filter(m => (m.combatDamage ?? 0) > 0).length,
                skillBonus: members.reduce((v,m) => v + (m.combatBehavior ? combatSkillBonus(m.combatBehavior) : 0), 0),
                ...(spec.combatDuel ? { duel: true, draws: activeTrials / 2 - successful.length } : {}),
                ...(spec.combatOpponent ? { league: {
                  seat:(episode-1)%2, draws:activeTrials/2-successful.length,
                  wins:successful.filter(m=>m.combatStatusIndex!%2===(episode-1)%2).length,
                  losses:successful.filter(m=>m.combatStatusIndex!%2!== (episode-1)%2).length,
                }} : {}),
                ...(!spec.combatOpponent && report.duelPopulationPairingFrom !== undefined ? {
                  duelMatchmaking: episode >= report.duelPopulationPairingFrom ? "population" as const : "batch" as const,
                } : {}),
                damageDealt: members.reduce((sum, member) => sum + (member.combatDamage ?? 0), 0),
                ...(members.some((member) => member.combatSwings) ? {
                  swings: members.reduce((sum, member) => {
                    const swings = member.combatSwings;
                    if (!swings) return sum;
                    sum.attempted += swings.attempted;
                    sum.executed += swings.executed;
                    sum.cooldown += swings.cooldown;
                    sum.aim += swings.aim;
                    sum.range += swings.range;
                    return sum;
                  }, { attempted: 0, executed: 0, cooldown: 0, aim: 0, range: 0 }),
                } : {}),
                ...(combatDefeatTraining ? {
                  damageRewardWeight: combatDamageReward,
                  zeroDamageTimeoutPenalty: COMBAT_DEFEAT_TRAINING_ZERO_DAMAGE_TIMEOUT_PENALTY,
                  zeroDamageTimeouts,
                } : {}),
                ...(combatEvaluation ? {} : {
                  generation: combatTrial.evolution + 1,
                  batch: combatTrial.batch + 1,
                  batches: combatTrial.batches,
                  scenarioIndex: combatTrial.scenario + 1,
                }),
                objective: combatObjective,
                difficulty: spec.rules?.difficulty,
                ticks: timingTick,
                backendRevision: run.backend?.revision,
                pluginRevision: combatPluginRevision,
                ...(combatTiming ? { timing: { ...combatTiming.summary(), protocol: combatTimingProtocol } } : {}),
                deaths: members.filter((m) => m.motorTrialActive && m.state.status === "dead").length,
                timeouts: members.filter((m) => m.motorTrialActive && !m.motorTrialDone && !m.motorSuccess).length,
                partialClears: members.filter((m) => m.motorTrialActive && !m.motorSuccess && (m.state.combatKills ?? 0) > 0).length,
              }
            : undefined;
        let motorCheckpoint: Record<string, unknown> | undefined;
        const pendingMetrics: import("@mlcraft/core").Metric[] = [];
        if (spec.stage === "motor" || spec.stage === "pvp" && !combatEvaluation) {
          motorCheckpoint = await bounded(trainer.checkpoint());
          if (spec.stage === "motor") await saveCheckpoint({
            ...motorCheckpoint,
            runId: run.id,
            stage: spec.stage,
            seed: spec.seed,
            episode,
            createdAt: new Date().toISOString(),
          });
        }
        if (motorOutcome) {
          const trialMetric: import("@mlcraft/core").Metric = {
            kind: "motor-trial",
            at: Date.now(),
            runId: run.id,
            episode,
            reward: meanAgentReward(),
            stepsPerSecond: 0,
            tickMs: 0,
            workerMemoryMb: process.memoryUsage().rss / 1024 / 1024,
            motor: {
              trials: motorOutcome.trials,
              successes: motorOutcome.successes,
              successRate: motorOutcome.successRate,
              meanSuccessSteps: motorOutcome.meanSuccessSteps,
            },
          };
          send({
            type: "metric",
            metric: trialMetric,
            agents: members.map((m) => ({ ...m.state })),
          });
          await appendFile(
            resolve(dir, "metrics.jsonl"),
            JSON.stringify(trialMetric) + "\n",
          );
          await appendFile(
            resolve(dir, "motor-trials.jsonl"),
            JSON.stringify({ episode, at: trialMetric.at, ...motorOutcome }) +
              "\n",
          );
        }
        if (spec.locomotion && locomotionTrial) {
          const evaluated = members.filter((m) => m.motorTrialActive);
          const completed = evaluated.filter((m) => m.motorSuccess);
          const failures: Record<string, number> = {};
          const outcomes = evaluated.map((m) => {
            const trace = m.locomotionTrace!;
            const reason = m.motorSuccess ? undefined : m.state.health <= 0 ? "DIED" :
              trace.collisions > Math.max(10, timingTick / 3) ? "BLOCKED" : "TIMEOUT";
            if (reason) failures[reason] = (failures[reason] ?? 0) + 1;
            return { agent: m.state.username, success: !!m.motorSuccess, reason,
              waypointsReached: trace.waypointsReached, waypointCount: m.locomotionTargets!.length,
              pathLength: trace.pathLength, collisions: trace.collisions, falls: trace.falls, damage: trace.damage,
              exploredCells: trace.visited.size, durationMs: m.locomotionCompletedMs ?? trainingElapsedMs,
              pathEfficiency: m.motorSuccess ? Math.min(1, (m.locomotionRouteLength ?? 0) / Math.max(0.001, trace.pathLength)) : null };
          });
          const mean = (key: "pathLength" | "collisions" | "falls" | "damage" | "exploredCells") =>
            outcomes.reduce((sum, o) => sum + o[key], 0) / Math.max(1, outcomes.length);
          await appendFile(resolve(dir, "locomotion-trials.jsonl"), JSON.stringify({
            episode, at: Date.now(), session: spec.locomotion, course: locomotionTrial.course, scenarioSeed: locomotionTrial.seed,
            ...motorOutcome, heldOut: locomotionTrial.heldOut,
            meanCompletionMs: completed.length ? completed.reduce((sum, m) => sum + (m.locomotionCompletedMs ?? 0), 0) / completed.length : null,
            meanPathEfficiency: completed.length ? outcomes.filter((o) => o.success).reduce((sum, o) => sum + (o.pathEfficiency ?? 0), 0) / completed.length : null,
            meanPathLength: mean("pathLength"), collisionTicks: mean("collisions"), falls: mean("falls"), damage: mean("damage"), exploredCells: mean("exploredCells"), failures, outcomes,
          }) + "\n");
        }
        if (combatOutcome) {
          const trialMetric: import("@mlcraft/core").Metric = {
            kind: "combat-trial",
            at: Date.now(),
            runId: run.id,
            episode,
            reward: meanAgentReward(),
            stepsPerSecond: 0,
            tickMs: 0,
            workerMemoryMb: process.memoryUsage().rss / 1024 / 1024,
            combat: combatOutcome,
          };
          if (!combatEvaluation) pendingMetrics.push(trialMetric);
          else {
          send({
            type: "metric",
            metric: trialMetric,
            agents: members.map((m) => ({ ...m.state })),
          });
          await appendFile(
            resolve(dir, "metrics.jsonl"),
            JSON.stringify(trialMetric) + "\n",
          );
          await appendFile(
            resolve(dir, "combat-trials.jsonl"),
            JSON.stringify({ episode, at: trialMetric.at, ...combatOutcome }) +
              "\n",
          );
          }
        }
        if (
          (spec.stage === "motor" || spec.stage === "pvp") &&
          report.generation
        ) {
          const previous = spec.stage === "pvp" ? combatTrial.evolution : motorTrialPlan(episode, spec.agents).evolution;
          if (report.generation > previous) {
            const speciesHistory = motorCheckpoint?.speciesHistory as
              | Array<{
                  species: NonNullable<
                    import("@mlcraft/core").Metric["neat"]
                  >["speciesDetails"];
                }>
              | undefined;
            const evolutionMetric: import("@mlcraft/core").Metric = {
              kind: "evolution",
              at: Date.now(),
              runId: run.id,
              episode,
              reward: meanAgentReward(),
              stepsPerSecond: 0,
              tickMs: 0,
              workerMemoryMb: process.memoryUsage().rss / 1024 / 1024,
              neat: {
                generation: report.generation,
                species: report.species ?? 1,
                bestFitness: report.bestFitness ?? 0,
                population: report.population ?? Math.max(8, spec.agents),
                generationBestFitness: report.generationBestFitness ?? 0,
                generationMeanFitness: report.generationMeanFitness,
                ...(spec.stage === "pvp" ? {
                  behaviorNiches: report.behaviorNiches,
                  behaviorPreserved: report.behaviorPreserved,
                  overflowImmigrants: report.overflowImmigrants,
                } : {}),
                ...((spec.stage === "pvp" || spec.stage === "motor") ? {
                  bestWins: report.bestWins ?? 0,
                  generationBestWins: report.generationBestWins ?? 0,
                } : {}),
                ...((spec.stage === "pvp" || spec.stage === "motor")
                  ? { heldoutPopulationMeanReward: report.heldoutPopulationMeanReward ?? 0 }
                  : {}),
                speciesDetails: speciesHistory?.at(-1)?.species,
              },
            };
            if (spec.stage === "pvp" && !combatEvaluation) pendingMetrics.push(evolutionMetric);
            else {
            send({
              type: "metric",
              metric: evolutionMetric,
              agents: members.map((m) => ({ ...m.state })),
            });
            await appendFile(
              resolve(dir, "metrics.jsonl"),
              JSON.stringify(evolutionMetric) + "\n",
            );
            await appendFile(
              resolve(dir, "evolution.jsonl"),
              JSON.stringify({
                runId: run.id,
                episode,
                at: evolutionMetric.at,
                ...evolutionMetric.neat,
              }) + "\n",
            );
            }
          }
        }
        if (spec.simulation) {
          if (!simulationClock || !run.world) throw Error("No playable survival attempt recorded");
          const trial=survivalResult(spec.simulation,run.id,run.world.generationId,spec.seed,simulationClock,
            Math.round(trainingElapsedMs),simulationDeaths,timingTick);
          trial.milestones = simulationMilestones;
          await writeFile(resolve(dir,"survival.json"),JSON.stringify(trial));
        }
        const episodeRow = JSON.stringify({
            episode,
            steps: timingTick,
            trainingElapsedMs,
            playback: structuredClone(playback),
            ...(speedClock ? { speedrun: speedClock } : {}),
            endedBy: simulationClock?.splits.credits || (spec.speedrun && speedClock?.splits.credits) ? "victory" : forceEndGeneration
              ? "manual"
              : motorAllDone && motorOutcome?.successes === motorOutcome?.trials
                ? "targets-reached"
                : motorAllDone
                  ? "trials-finished"
                  : "limit",
            durationMs:
              performance.now() - generationStarted - generationPausedMs,
            totalElapsedMs: performance.now() - started,
            report,
            ...(motorOutcome ? { motor: motorOutcome } : {}),
            ...(combatOutcome ? { combat: combatOutcome } : {}),
            ...(spec.motorTerrain
              ? {
                  terrain: {
                    worldSeed: spec.motorTerrain.worldSeed,
                    spreadRadius: spec.motorTerrain.spreadRadius,
                    targets: members.map((m) => ({
                      username: m.state.username,
                      spawn: m.state.motorSpawn,
                      target: m.state.motorTarget,
                    })),
                  },
                }
              : {}),
            agents: members.map((m) => m.state),
            at: Date.now(),
          }) + "\n";
        if (pendingMetrics.length) {
          const intent = await stageCombatCommit(dir,{...motorCheckpoint,runId:run.id,stage:spec.stage,
            seed:spec.seed,episode,createdAt:new Date().toISOString()},pendingMetrics,episodeRow);
          await finishCombatCommit(dir,intent);
          for (const metric of pendingMetrics) send({type:"metric",metric,agents:members.map(m=>({...m.state}))});
        } else await appendFile(resolve(dir,"episodes.jsonl"),episodeRow);
        await reportModels(true);
        lastGenerationMs =
          performance.now() - generationStarted - generationPausedMs;
        if (playback.manual?.kind === "generation") {
          delete playback.manual;
          paused = true;
        }
        if (forceEndGeneration) {
          forceEndGeneration = false;
          paused = true;
        }
        timingPhase = "between";
        timingAdvancing = false;
        reportTiming();
        send({ type: "progress", episode, progress: episode / spec.episodes });
        send({
          type: "log",
          level: "info",
          message: `${spec.stage === "motor" ? "Trial episode" : "Generation"} ${episode} finished after ${timingTick} steps.`,
        });
      }
    }
    if (!stopping) {
      await playbackJournal;
      timingPhase = "finishing";
      timingAdvancing = false;
      reportTiming();
      const checkpoint: Record<string, unknown> = {
        ...(await bounded(trainer.checkpoint())),
        runId: run.id,
        stage: spec.stage,
        seed: spec.seed,
        createdAt: new Date().toISOString(),
      };
      // The final combat episode was already committed with its log entries.
      if (!spec.simulation && spec.stage !== "pvp") await saveCheckpoint(checkpoint);
      await reportModels(true);
      // The full NEAT population is stored on disk. Keep IPC completion small and
      // wait for the send callback before the worker disconnects.
      await new Promise<void>((resolve, reject) => {
        if (!process.connected)
          return reject(
            new Error("Control service disconnected before completion"),
          );
        process.send?.(
          {
            type: "done",
            checkpoint: {
              kind: checkpoint.kind,
              generation: checkpoint.generation,
              bestFitness: checkpoint.bestFitness,
              runId: run.id,
            },
          },
          (error) => (error ? reject(error) : resolve()),
        );
      });
    }
  } finally {
    hierarchy?.close();
    combatStream?.close();
    delete playback.manual;
    timingAdvancing = false;
    reportTiming();
    await Promise.allSettled(
      members.map(async (m) => {
        await bounded(m.env.close(), 2000);
        await bounded(m.policy.close(), 2000);
        m.state.status = "stopped";
      }),
    );
    reportAgents();
  }
}
main()
  .catch((error) => {
    send({
      type: "failed",
      error: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  })
  .finally(() => {
    inference?.close();
    for (const request of setupRequests.values()) clearTimeout(request.timer);
    setupRequests.clear();
    if (process.connected) process.disconnect();
  });
