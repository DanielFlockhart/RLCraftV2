import type { RenderSettings } from "./rendering.js";
export type { RenderSettings } from "./rendering.js";
export const DEFAULT_RENDER_SETTINGS: RenderSettings = {
  width: 256,
  height: 192,
  fps: 10,
  viewDistance: 4,
  showHud: true,
  visibleWindow: false,
};
export type {
  BackendDescriptor,
  BackendSnapshot,
  InputSupport,
} from "./backends.js";
export type {
  ProgressRule,
  ProgressStep,
  ProgressEvidence,
  ProgressRecord,
  ProgressAgent,
  ProgressSummary,
  ProgressSnapshot,
} from "./progression.js";
export type {
  InputValue,
  InputChannelConfig,
  AgentInputConfig,
  InputSample,
  AgentInputFrame,
  AgentInputInspection,
  PolicyObservation,
  CaptureFrame,
} from "./inputs.js";
export { default as inputCatalog } from "./input-catalog.json" with { type: "json" };
export { default as defaultInputs } from "./input-defaults.json" with { type: "json" };
export type RunStatus =
  | "queued"
  | "running"
  | "pausing"
  | "paused"
  | "completed"
  | "cancelled"
  | "failed"
  | "interrupted";
export type Mode = "simulator" | "minecraft";
export const DEFAULT_VIEWERS = ["ChilledVibe"] as const;
export function isViewerUsername(
  username: string | undefined,
  viewers: readonly string[] = DEFAULT_VIEWERS,
): boolean {
  return (
    username !== undefined &&
    viewers.some((name) => name.toLowerCase() === username.toLowerCase())
  );
}
export type StageId =
  | "skill"
  | "movement"
  | "motor"
  | "interaction"
  | "wood_collection"
  | "block_collection"
  | "survival"
  | "pvp";
export type MotorSession =
  "M0" | "M1" | "M2" | "M3" | "M4" | "M5" | "M6" | "M7" | "M8";
export type CombatSession = import("./combat.js").CombatSession;
export type InteractionSession = import("./interaction.js").InteractionSession;
export type CombatPanel = import("./neat-review.js").ReviewPanel
  | "repeatReference" | "repeatRegression" | "league" | "historical";
export interface CombatChampion {
  runId: string;
  slot?: number;
  session: CombatSession;
}
export interface CombatPanelScore {
  draws?: number;
  panel: CombatPanel;
  runId: string;
  slot?: number;
  wins: number;
  trials: number;
  layouts: number;
}
export interface CombatReview {
  repeatDelta?: number;
  opponents?: CombatChampion[];
  source: string;
  round: number;
  candidates: number[];
  selected?: number;
  prior?: CombatChampion;
  scores: CombatPanelScore[];
  interval?: [number, number];
  spread?: number;
  regressionDelta?: number;
  passed?: boolean;
  complete?: boolean;
}
export interface CombatFullRunStage {
  failedReviews?: number;
  review?: CombatReview;
  champion?: CombatChampion;
  duelProgress?: { generations: number; contact: number; decisive: number; improving: boolean; stopped: boolean };
  session: CombatSession;
  duel?: boolean;
  continuous?: boolean;
  agents: number;
  population?: number;
  episodes: number;
  ticksPerEpisode: number;
  tickMs: number;
  seed: number;
  objective?: RunSpec["combatObjective"];
  /** Frozen champion win rate required for qualification. */
  minWinRate?: number;
  maxAttempts?: number;
  runIds: string[];
  evaluationRunId?: string;
  evaluationWinRate?: number;
  /** Runs before this index belong to an earlier curriculum pass. */
  runStartIndex?: number;
  /** Absolute episode number at which this stage begins in the transferred population. */
  startEpisode?: number;
  lastWinRate?: number;
}
export interface CombatFullRun {
  pendingAgents?: number;
  controlsVersion?: 2;
  retention?: Partial<Record<CombatSession, {
    round: number; delta: number; repeat?: number; practice: boolean; reference: CombatChampion;
  }>>;
  league?: {
    players: Record<string, CombatChampion & {rating: number; wins: number; draws: number; losses: number}>;
    results: {runId: string; session: CombatSession; challenger: string; opponent: string;
      wins: number; draws: number; losses: number; change: number}[];
  };
  recovery?: {runId: string; episode: number; message: string};
  id: string;
  /** The entire numbered catalog, or the legacy melee curriculum when omitted. */
  curriculum?: "catalog";
  /** Frozen champion win rate required for the remaining catalog mob stages. */
  catalogMinWinRate?: number;
  reviewCounter?: number;
  champions?: CombatChampion[];
  /** Full-population checkpoint used to begin the first selected stage. */
  sourceRunId?: string;
  status: "running" | "paused" | "completed" | "failed" | "cancelled";
  stageIndex: number;
  stages: CombatFullRunStage[];
  error?: string;
  retryRequested?: boolean;
  /** Earliest time to retry a failed ordered combat worker or evaluation. */
  retryAt?: number;
  pendingStageIndex?: number;
  navigationSourceRunId?: string;
  createdAt: string;
  updatedAt: string;
}
export interface MotorFullRunStage {
  session: MotorSession;
  continuous?: boolean;
  agents: number;
  episodes: number;
  ticksPerEpisode: number;
  tickMs: number;
  seed: number;
  backend: "mineflayer" | "fabric";
  minSuccessRate: number;
  minBestFitness?: number;
  maxAttempts: number;
  runIds: string[];
  /** Runs before this index belong to an earlier curriculum pass. */
  runStartIndex?: number;
  lastSuccessRate?: number;
  lastBestFitness?: number;
}
export interface MotorFullRun {
  id: string;
  status: "running" | "paused" | "completed" | "failed" | "cancelled";
  stageIndex: number;
  stages: MotorFullRunStage[];
  error?: string;
  retryRequested?: boolean;
  pendingStageIndex?: number;
  navigationSourceRunId?: string;
  createdAt: string;
  updatedAt: string;
}
export interface MotorTerrainRun {
  id: string;
  sourceFullRunId: string;
  sourceRunId: string;
  status: "running" | "stopped" | "failed";
  runIds: string[];
  episodesPerWorld: number;
  minDistance: number;
  maxDistance: number;
  spreadRadius: number;
  error?: string;
  createdAt: string;
  updatedAt: string;
}
export interface InteractionFullRun {
  id: string;
  status: "running" | "paused" | "completed" | "failed" | "cancelled";
  stageIndex: number;
  pendingStageIndex?: number;
  navigationSourceRunId?: string;
  stages: Array<{
    session: InteractionSession;
    continuous?: boolean;
    agents: number;
    episodes: number;
    ticksPerEpisode: number;
    tickMs: number;
    seed: number;
    runIds: string[];
    /** Runs before this index belong to an earlier curriculum pass. */
    runStartIndex?: number;
  }>;
  error?: string;
  retryRequested?: boolean;
  createdAt: string;
  updatedAt: string;
}
export type Component = "pipeline" | "environment" | "evaluation";
export interface RunSpec {
  /** Internal frozen evaluation. Never admitted by the general run schema. */
  simulation?: import("./simulation.js").SimulationTag;
  /** Phase 12 uses only the time to a verified full-game finish. */
  speedrun?: boolean;
  curriculum?: import("./curriculum.js").Assignment;
  skill?: import("./phase3.js").SkillSession;
  /** Historical standalone locomotion identifier. Current stage populations are independent. */
  locomotion?: import("./locomotion.js").LocomotionSession;
  locomotionFullRunId?: string;
  locomotionFullRunStage?: number;
  /** Keep one connected agent idle for Phase 0 inspection. */
  preview?: boolean;
  render?: RenderSettings;
  /** Registered backend ID. Omitted legacy runs retain their original default. */
  backend?: string;
  inputs?: import("./inputs.js").AgentInputConfig;
  stage: StageId;
  /** Final Full Run phase: seeded scenarios change every trial and runs roll forward until stopped. */
  continuous?: boolean;
  motor?: MotorSession;
  combat?: CombatSession;
  combatDuel?: boolean;
  /** Evolutionary population, evaluated in groups of at most agents. */
  combatPopulation?: number;
  interaction?: InteractionSession;
  interactionResume?: string;
  interactionTransfer?: boolean;
  interactionFullRunId?: string;
  interactionFullRunStage?: number;
  combatSource?: string;
  combatCandidate?: number;
  combatPanel?: CombatPanel;
  combatRecall?: CombatChampion;
  combatOpponent?: CombatChampion;
  combatPractice?: {session: CombatSession; fromGeneration: number};
  combatMirroredFrom?: number;
  combatNeatRevision?: 2;
  combatBaseline?: boolean;
  combatObjective?: "defeat" | "defend" | "retreat";
  combatResume?: string;
  /** Resume on an equivalent trial boundary with a different batch size. */
  combatRebatch?: boolean;
  /** Carry the complete population to the next combat curriculum session. */
  combatTransfer?: boolean;
  combatFullRunId?: string;
  combatFullRunStage?: number;
  motorSource?: string;
  /** Continue the complete NEAT state from a terminal run checkpoint. */
  motorResume?: string;
  /** Carry the complete population to the next motor curriculum session. */
  motorTransfer?: boolean;
  motorFullRunId?: string;
  motorFullRunStage?: number;
  /** Natural-world continuation, preserving a complete M7 NEAT population. */
  motorTerrain?: {
    planId: string;
    worldSeed: string;
    minDistance: number;
    maxDistance: number;
    spreadRadius: number;
  };
  mode: Mode;
  component: Component;
  agents: number;
  episodes: number;
  ticksPerEpisode: number;
  tickMs: number;
  seed: number;
  speed?: number;
  generationSeconds?: number;
  startPaused?: boolean;
  setup?: AgentSetup;
  arena?: ArenaSpec;
  rules?: TrainingRules;
}
export interface TrainingRules {
  keepInventory: boolean;
  noHungerLoss: boolean;
  creeperBlockDamage: boolean;
  creeperEntityDamage: boolean;
  pvp: boolean;
  fallDamage: boolean;
  drowningDamage: boolean;
  fireDamage: boolean;
  difficulty: "world" | "peaceful" | "easy" | "normal" | "hard";
  world: Partial<
    Record<
      | "doDaylightCycle"
      | "doWeatherCycle"
      | "doMobSpawning"
      | "mobGriefing"
      | "doFireTick"
      | "naturalRegeneration"
      | "doMobLoot"
      | "doTileDrops"
      | "doEntityDrops"
      | "doInsomnia"
      | "doPatrolSpawning"
      | "doTraderSpawning",
      boolean
    >
  > & { randomTickSpeed?: number; spawnRadius?: number };
}
export const DEFAULT_TRAINING_RULES: TrainingRules = {
  keepInventory: true,
  noHungerLoss: false,
  creeperBlockDamage: true,
  creeperEntityDamage: true,
  pvp: true,
  fallDamage: true,
  drowningDamage: true,
  fireDamage: true,
  difficulty: "world",
  world: {},
};
export interface ArenaPoint {
  x: number;
  y: number;
  z: number;
}
export interface ArenaBlueprint {
  playerPractice?: boolean;
  drops?: {position:ArenaPoint;item:string;count:number}[];
  width: number;
  depth: number;
  height: number;
  floor: string;
  walls: string;
  roof: string;
  spawn: ArenaPoint;
  regions: { from: ArenaPoint; to: ArenaPoint; block: string }[];
  containers: {
    position: ArenaPoint;
    block: "minecraft:chest" | "minecraft:barrel";
    items: { slot: number; item: string; count: number }[];
  }[];
  entities: {
    position: ArenaPoint;
    /** Validated against the versioned arena mob whitelist at the control boundary. */
    type: string;
    count: number;
  }[];
}
export interface ArenaSpec {
  /** Internal, applied only to managed curriculum arenas after schema validation. */
  curriculumDimension?: "nether" | "end";
  blueprint: ArenaBlueprint;
  origin: ArenaPoint;
  layout: "individual" | "shared" | "paired";
  columns: number;
  gap: number;
  resetEachEpisode: boolean;
}
export interface ArenaPreset {
  id: string;
  name: string;
  blueprint: ArenaBlueprint;
  createdAt: string;
  updatedAt: string;
}
export const DEFAULT_ARENA_BLUEPRINT: ArenaBlueprint = {
  width: 7,
  depth: 7,
  height: 4,
  floor: "minecraft:stone",
  walls: "minecraft:glass",
  roof: "minecraft:glass",
  spawn: { x: 3, y: 0, z: 3 },
  regions: [],
  containers: [],
  entities: [],
};
export const DEFAULT_ARENA_SPEC: ArenaSpec = {
  blueprint: DEFAULT_ARENA_BLUEPRINT,
  origin: { x: 1000, y: 64, z: 1000 },
  layout: "individual",
  columns: 4,
  gap: 4,
  resetEachEpisode: true,
};
export interface AgentSetup {
  items: { remainingUses?: number; slot: number; item: string; count: number }[];
  clearInventory: boolean;
  resetVitals: boolean;
  health: number;
  food: number;
  experienceLevel: number;
  heldSlot: number;
  gamemode: "world" | "survival" | "creative" | "adventure";
  applyEachEpisode: boolean;
  spawn?: { x: number; y: number; z: number };
}
export const DEFAULT_AGENT_SETUP: AgentSetup = {
  items: [],
  clearInventory: true,
  resetVitals: true,
  health: 20,
  food: 20,
  experienceLevel: 0,
  heldSlot: 0,
  gamemode: "world",
  applyEachEpisode: true,
};
export interface AgentPreset {
  id: string;
  name: string;
  setup: AgentSetup;
  createdAt: string;
  updatedAt: string;
}
export interface PreparationState {
  status: "idle" | "running" | "completed" | "failed";
  error?: string;
}
export interface Run {
  /** Durable restart intent. Recovery creates a new run and keeps this history. */
  recovery?: {
    status: "pending" | "resumed" | "blocked";
    wasPaused: boolean;
    replacementRunId?: string;
    reason?: string;
  };
  backend?: import("./backends.js").BackendSnapshot;
  id: string;
  spec: RunSpec;
  status: RunStatus;
  createdAt: string;
  updatedAt: string;
  episode: number;
  progress: number;
  error?: string;
  world?: WorldRunContext;
  timing?: TrainingTiming;
  playback?: RunPlayback;
}
export interface RunPlayback {
  speed: number;
  ticksPerGeneration: number;
  generationSeconds?: number;
  manual?: { kind: "steps" | "seconds" | "generation"; remaining: number };
}
export type PlaybackCommand =
  | { action: "speed"; speed: number }
  | { action: "length"; unit: "steps" | "seconds"; value: number }
  | { action: "extend"; seconds: number }
  | {
      action: "advance";
      unit: "steps" | "seconds" | "generation";
      value: number;
    }
  | { action: "end-generation" };
export function effectiveStepMs(
  spec: Pick<RunSpec, "mode" | "tickMs">,
  speed = 1,
) {
  return Math.max(spec.mode === "minecraft" ? 50 : 1, spec.tickMs / speed);
}
export interface TrainingTiming {
  speedrun?: import("./speedrun.js").SpeedrunClock;
  sampledAt: number;
  totalElapsedMs: number;
  generationElapsedMs: number;
  lastGenerationMs?: number;
  tick: number;
  ticks: number;
  phase: "preparing" | "training" | "between" | "finishing";
  advancing: boolean;
  trainingElapsedMs?: number;
}
export interface WorldSettings {
  type: "survival" | "flat" | "large_biomes" | "amplified";
  seed: string;
  difficulty: "peaceful" | "easy" | "normal" | "hard";
  gamemode: "survival" | "creative" | "adventure";
  structures: boolean;
  flat: { biome: string; layers: { block: string; height: number }[] };
}
export interface WorldGeneration {
  id: string;
  levelName: string;
  createdAt: string;
  settings: WorldSettings;
  /** Original settings for an adopted world, preserved when returning to it. */
  properties?: Record<string, string>;
}
export interface WorldProfile {
  id: string;
  name: string;
  generations: WorldGeneration[];
}
export interface WorldRunContext {
  profileId: string;
  generationId: string;
  levelName: string;
  settings: WorldSettings;
}
export interface WorldCatalog {
  profiles: WorldProfile[];
  active?: { profileId: string; generationId: string; levelName: string };
  busy: boolean;
  canChange: boolean;
  reason?: string;
}
export interface AgentState {
  curriculum?: {
    episode: number;
    lesson: string;
    network: string;
    objective: string;
    completed: number;
    total: number;
    status: string;
  };
  id: string;
  runId: string;
  username: string;
  status:
    | "connecting"
    | "resetting"
    | "active"
    | "paused"
    | "dead"
    | "stopped"
    | "failed";
  ticks: number;
  reward: number;
  health: number;
  food?: number;
  inventory?: Record<string, number>;
  position?: ArenaPoint;
  motorControls?:string[];
  motorSpawn?: ArenaPoint;
  motorTarget?: ArenaPoint;
  targetReached?: boolean;
  targetSteps?: number;
  combatKills?: number;
  error?: string;
}
export interface Metric {
  kind?: "evolution" | "motor-trial" | "combat-trial" | "interaction-trial";
  at: number;
  runId: string;
  episode: number;
  reward: number;
  stepsPerSecond: number;
  tickMs: number;
  workerMemoryMb: number;
  neat?: {
    generation: number;
    species: number;
    bestFitness: number;
    generationBestFitness: number;
    generationMeanFitness?: number;
    population: number;
    bestWins?: number;
    generationBestWins?: number;
    heldoutPopulationMeanReward?: number;
    behaviorNiches?: number;
    behaviorPreserved?: number;
    overflowImmigrants?: number;
    speciesDetails?: {
      id: number;
      size: number;
      bestFitness: number;
      bestWins?: number;
      offspring: number;
      stagnant: boolean;
    }[];
  };
  motor?: {
    trials: number;
    successes: number;
    successRate: number;
    meanSuccessSteps: number | null;
  };
  combat?: {
    trials: number;
    wins: number;
    winRate: number;
    meanWinSteps: number | null;
    kills: number;
    heldOut?: boolean;
    evaluation?: boolean;
    scenario?: CombatSession;
    scenarioSeed?: number;
    generation?: number;
    batch?: number;
    batches?: number;
    scenarioIndex?: number;
    duel?: boolean;
    draws?: number;
    league?: {wins: number; draws: number; losses: number; seat: number};
    rehearsal?: boolean;
    targeting?: {switches: number; replacements: number; secondHits: number; delaySteps: number};
    duelMatchmaking?: "population" | "batch";
    panel?: CombatPanel;
    mirrored?: boolean;
    damagingTrials?: number;
    skillBonus?: number;
    damageDealt?: number;
    damageRewardWeight?: number;
    zeroDamageTimeoutPenalty?: number;
    zeroDamageTimeouts?: number;
    swings?: CombatSwings;
    timing?: CombatTrialTiming;
    objective?: RunSpec["combatObjective"];
    difficulty?: string;
    ticks?: number;
    backendRevision?: string;
    pluginRevision?: string;
    deaths?: number;
    timeouts?: number;
    partialClears?: number;
  };
  interaction?: {
    timing?: SkillTrialTiming;
    player?:Pick<import("./player-fixtures.js").PlayerTask,"lesson"|"seed"|"partition"|"branch">;
    motorSkills?: Record<string,number>;
    travel?: Record<string,number>;
    mining?: Record<string,number|string>;
    trials: number;
    successes: number;
    successRate: number;
    meanReward?: number;
    meanDurationMs: number;
    failures: Record<string, number>;
    heldOut: boolean;
  };
}
export interface LogEntry {
  id?: number;
  at: number;
  level: "info" | "warn" | "error";
  source: string;
  message: string;
  runId?: string;
}
export interface HostMetric {
  at: number;
  cpuPercent: number;
  memoryMb: number;
  eventLoopMs: number;
}
export interface ServerState {
  progressReady?: boolean;
  status: "stopped" | "starting" | "running" | "stopping" | "failed";
  pid?: number;
  startedAt?: string;
  error?: string;
  tps?: number;
  setupReady?: boolean;
  arenaReady?: boolean;
  hudReady?: boolean;
  rulesReady?: boolean;
}
export interface Snapshot {
  phase7aCheckpoint?: string;
  phase7bCheckpoint?: string;
  phase10Checkpoint?: string;
  phase12Checkpoint?: string;
  archive?: ArchiveState;
  runs: Run[];
  agents: AgentState[];
  metrics: Metric[];
  hostMetrics: HostMetric[];
  logs: LogEntry[];
  server: ServerState;
  preparation?: PreparationState;
  stages: StageDefinition[];
  capacity: {
    activeRuns: number;
    maxRuns: number;
    activeAgents: number;
    maxAgents: number;
  };
}
export interface ArchiveState {
  provider: "local" | "firebase";
  mode: "local" | "archive";
  runtimeId: string;
  pending: number;
  syncing: boolean;
  lastSyncedAt?: string;
  nextRetryAt?: string;
  error?: string;
}
export interface StageDefinition {
  id: StageId;
  name: string;
  description: string;
  policy: "placeholder" | "neat-rl" | "deterministic";
  readiness: string;
}
export const stages: StageDefinition[] = [
  {id:"skill",name:"Phase 3 generalists",description:"Goal-conditioned player skills in individual arenas.",policy:"neat-rl",readiness:"Phase 3 training sessions"},
  {
    id: "movement",
    name: "Movement",
    description: "Position observations and displacement rewards.",
    policy: "placeholder",
    readiness: "Observation + reward adapter",
  },
  {
    id: "motor",
    name: "Primitive motor skills",
    description:
      "Target reaching across M0–M8 arena curricula using evolved control graphs.",
    policy: "neat-rl",
    readiness:
      "NEAT evolutionary reinforcement learning in isolated Minecraft arenas",
  },
  {
    id: "wood_collection",
    name: "Wood collection",
    description: "Inventory observations and log collection rewards.",
    policy: "placeholder",
    readiness: "Observation + reward adapter",
  },
  {
    id: "block_collection",
    name: "Block collection",
    description: "Inventory observations and block collection rewards.",
    policy: "placeholder",
    readiness: "Observation + reward adapter",
  },
  {
    id: "survival",
    name: "Survival",
    description: "Health and food observations; add progression milestones.",
    policy: "placeholder",
    readiness: "Environment scaffold",
  },
  {
    id: "pvp",
    name: "Combat",
    description: "Mob combat curriculum with evolved attack and defence controls.",
    policy: "neat-rl",
    readiness: "NEAT training in isolated Minecraft combat arenas",
  },
  {
    id: "interaction",
    name: "Interaction skills",
    description: "Learned targeting and mining controls with structured outcomes.",
    policy: "neat-rl",
    readiness: "NEAT evolutionary reinforcement learning in isolated Minecraft arenas",
  },
];
export interface Observation {
  inputs?: import("./inputs.js").AgentInputFrame;
  position: { x: number; y: number; z: number };
  health: number;
  food: number;
  inventory: Record<string, number>;
  tick: number;
  combat?: {
    targets: {
      id: number;
      type: string;
      position: ArenaPoint;
      velocity?: ArenaPoint;
      health?: number;
      onFire?: boolean;
      recentlyHurt?: boolean;
      creeperFuse?: number;
      creeperCharged?: boolean;
      creeperIgnited?: boolean;
      sight?: CombatTargetSight;
    }[];
    projectiles?: { position: ArenaPoint; velocity: ArenaPoint; intercept?: { ticks: number; miss: number } }[];
    cues?: CombatCues;
    swings?: CombatSwings;
    clock?: {
      sampledAtMs: number;
      physicsTick: number;
      lastPhysicsAtMs?: number;
      lastOpponentUpdateMs?: number;
    };
    selfOnFire?: boolean;
    poisoned?: boolean;
    slowed?: boolean;
    withered?: boolean;
    shieldRaised?: boolean;
    attackReady: number;
    equippedWeapon?: string;
    equippedArmor?: string[];
    equippedShield?: boolean;
    confirmedHits?: number;
    itemUseTicks?: number;
    weaponLoaded?: boolean;
  };
}
export interface CombatTargetSight {
  inView: boolean;
  visible: boolean;
  /** Eye-to-centre elevation before subtracting camera pitch, in radians. */
  elevation?: number;
  yawError: number;
  pitchError: number;
  facing: number;
  weapon?: string;
  offhand?: string;
  shieldRaised: boolean;
  usingItem: boolean;
  recentSwing: boolean;
  sprinting: boolean;
  onGround: boolean;
  falling: boolean;
}
export interface CombatCues {
  crosshairOnTarget: boolean;
  targetWithinReach: boolean;
  lastSeen?: { position: ArenaPoint; ageTicks: number };
  hitAgeTicks?: number;
  hurtAgeTicks?: number;
  lastAction: { forward: boolean; sprint: boolean; attack: boolean; block: boolean; use: boolean };
  hotbar: Array<{ melee: boolean; ranged: boolean; consumable: boolean }>;
  selectedSlot: number;
  offhandConsumable: boolean;
  saturation: number;
  absorption: number;
  effects: { speed: number; strength: number; resistance: number; regeneration: number; weakness: number; jumpBoost: number };
}
export interface CombatSwings {
  attempted: number;
  executed: number;
  cooldown: number;
  aim: number;
  range: number;
}
export type CombatArenaOperation = `course:${number}:${string}:${number}` | `event:${number}:${import("./arbitration.js").Hazard|"safe"}` | "release" | number | `tick:${number}` | `stream:${number}:${string}`;
export type CombatArenaSnapshot = {
  cells: { alive: number; kills: number; damage: number }[];
  serverTick?: number;
};
export type CombatTimingDistribution = { count: number; p50: number; p95: number; max: number };
export interface SkillTrialTiming {
  mode: "wall-clock";
  decisions: number;
  elapsedMs: number;
  setupMs: number;
  simulationTicks?: number;
  lateSteps: number;
  observationMs?: CombatTimingDistribution;
  inferenceMs?: CombatTimingDistribution;
  actionApplyMs?: CombatTimingDistribution;
  stepMs?: CombatTimingDistribution;
  dispatchSpreadMs?: CombatTimingDistribution;
}
export interface CombatTrialTiming {
  mode: "server-tick";
  protocol?: "stream" | "console";
  decisions: number;
  simulationTicks: number;
  lateSteps: number;
  cadenceTicks?: CombatTimingDistribution;
  stepTicks?: CombatTimingDistribution;
  observationFrameAgeMs?: CombatTimingDistribution;
  opponentUpdateAgeMs?: CombatTimingDistribution;
  observationToActionMs?: CombatTimingDistribution;
  actionApplyMs?: CombatTimingDistribution;
  dispatchSpreadMs?: CombatTimingDistribution;
  scoreRoundTripMs?: CombatTimingDistribution;
  scoreWaitMs?: CombatTimingDistribution;
  observationPhysicsTicks?: CombatTimingDistribution;
}
export interface Action {
  operation?: import("./phase3.js").Operation;
  miningSlot?: number;
  cancelDig?: boolean;
  controls?: Partial<
    Record<
      "forward" | "back" | "left" | "right" | "jump" | "sprint" | "sneak",
      boolean
    >
  >;
  look?: { yaw: number; pitch: number };
  dig?: boolean;
  equip?: string;
  attack?: boolean;
  block?: boolean;
  use?: boolean;
  hotbarSlot?: number;
  consume?: "main" | "off";
}
export interface Transition {
  observation: import("./inputs.js").PolicyObservation;
  action: Action;
  reward: number;
  nextObservation: import("./inputs.js").PolicyObservation;
  done: boolean;
  /** True for a verified trial success. */
  won?: boolean;
  combatBehavior?: CombatBehavior;
  skillExercise?: { exercise: number; current: boolean };
  interactionAimProgress?: number;
}
export interface CombatBehavior {
  tracking?: number;
  aligned?: number;
  hits?: number;
  approach: number;
  inReach: number;
  lateral: number;
  disengage: number;
  engaged: boolean;
}
export interface Policy {
  inspectInputs?(): import("./inputs.js").AgentInputInspection["networkInputs"];
  inspectModel?(): ModelInspection | Promise<ModelInspection>;
  reset(seed: number): Promise<void>;
  act(observation: import("./inputs.js").PolicyObservation): Promise<Action>;
  close(): Promise<void>;
}
export interface Trainer {
  inspectModel?(): ModelInspection | Promise<ModelInspection>;
  observe(agentId: string, transition: Transition): Promise<void>;
  endEpisode(episode: number): Promise<Record<string, number>>;
  checkpoint(): Promise<Record<string, unknown>>;
}
export type TerrainLayer = "surface" | "underground";
/** Dashboard only. Row-major, starting at the north-west corner of the square.
 * Palette index 0 means unloaded, 1 means a loaded column with no floor. */
export interface TerrainFrame {
  position: ArenaPoint;
  yaw: number;
  dimension: string;
  radius: number;
  palette: string[];
  blocks: number[];
  heights: number[];
}
export interface Environment {
  interrupt?(): void;
  survival?(): {air:number;burning:boolean};
  createSurvivalPolicy?(agent: import("./simulation.js").SimulationSource, root: string): Policy;
  terrain?(layer: TerrainLayer): Promise<TerrainFrame | undefined>;
  /** Execute a requested Phase 3C skill through normal client controls. */
  createSkillTrial?(fixture: import("./phase3.js").SkillFixture, index: number): Promise<import("./phase3.js").SkillTrial>;
  executePreview?(request: import("./preview.js").PreviewRequest): Promise<import("./interaction.js").SkillResult>;
  executeSkill?(request: import("./interaction.js").SkillRequest): Promise<import("./interaction.js").SkillResult>;
  prepareInteraction?(request: import("./interaction.js").SkillRequest): Promise<void>;
  inspectInteraction?(request: import("./interaction.js").SkillRequest): Promise<import("./interaction.js").InteractionTargetState>;
  /** Administrative live camera, independent of policy channel selection. */
  feed?(): Promise<import("./inputs.js").CaptureFrame | undefined>;
  /** Local client audio output control, independent of policy inputs. */
  sound?(muted?: boolean): Promise<{ muted: boolean }>;
  /** Administrative milestone evidence; never an additional policy observation. */
  watchProgress?(
    listener: (evidence: import("./progression.js").ProgressEvidence) => void,
  ): () => void;
  capture?(frame: import("./inputs.js").CaptureFrame): void | Promise<void>;
  connect(): Promise<void>;
  observe(tick: number): Observation | Promise<Observation>;
  apply(action: Action): Promise<void>;
  close(): Promise<void>;
  reset?(setup: AgentSetup): Promise<void>;
  teleport?(position: ArenaPoint): Promise<void>;
  respawn?(): Promise<void>;
}
export type WorkerMessage =
  | { type: "terrain"; requestId: string; frame?: TerrainFrame; error?: string }
 | {type:"pilot-result"; requestId:string; result?:import("./interaction.js").SkillResult;error?:string}
  | {
      type: "feed";
      requestId: string;
      frame?: import("./inputs.js").CaptureFrame;
      error?: string;
    }
  | { type: "sound"; requestId: string; muted?: boolean; error?: string }
  | { type: "game-progress"; record: import("./progression.js").ProgressRecord }
  | {
      type: "progress-tracker";
      agent: import("./progression.js").ProgressAgent;
    }
  | {
      type: "observation";
      requestId: string;
      frame?: import("./inputs.js").AgentInputInspection;
      error?: string;
    }
  | { type: "models"; snapshot: ModelSnapshot }
  | {
      type: "playback";
      requestId: string;
      playback: RunPlayback;
      error?: string;
    }
  | { type: "timing"; episode: number; timing: TrainingTiming }
  | { type: "arena-build"; requestId: string; arena?: ArenaSpec }
  | { type: "arena-status"; requestId: string; operation?: CombatArenaOperation }
  | { type: "arena-spawn"; requestId: string; username: string }
  | { type: "agent-setup"; requestId: string; username: string; setup?: AgentSetup }
  | { type: "rules-apply"; requestId: string }
  | { type: "agents"; agents: AgentState[] }
  | { type: "metric"; metric: Metric; agents: AgentState[] }
  | { type: "progress"; episode: number; progress: number }
  | { type: "log"; level: LogEntry["level"]; message: string }
  | { type: "paused" }
  | { type: "resumed" }
  | { type: "done"; checkpoint: Record<string, unknown> }
  | { type: "failed"; error: string };

export type ModelValue =
  | null
  | boolean
  | number
  | string
  | ModelValue[]
  | { [key: string]: ModelValue };
export interface ModelNode {
  id: string;
  label: string;
  kind: string;
  parameters?: number;
  trainableParameters?: number;
  inputShape?: ModelValue;
  outputShape?: ModelValue;
  config?: Record<string, ModelValue>;
}
export interface ModelInspection {
  implementation: string;
  framework: string;
  status: "ready" | "placeholder" | "unavailable";
  reason?: string;
  nodes: ModelNode[];
  edges: { from: string; to: string; label?: string }[];
  hyperparameters: Record<string, ModelValue>;
  parameters?: number;
  trainableParameters?: number;
}
export interface ModelVariant {
  role: "policy" | "trainer";
  agents: string[];
  fingerprint: string;
  inspection: ModelInspection;
}
export interface ModelSnapshot {
  codeVersion?: string;
  source: "configured" | "runtime";
  stage: StageId;
  runId?: string;
  episode: number;
  tick: number;
  sampledAt: number;
  variants: ModelVariant[];
}
export type {
  DatasetParameter,
  DatasetSplit,
  InventoryStack,
  GoalSelectionExample,
  DatasetExamples,
  DatasetCoverage,
  DatasetGenerator,
  DatasetJob,
  DatasetSnapshot,
} from "./datasets.js";
export type {
  GoalTrainingParameters,
  GoalEpochMetric,
  GoalSplitEvaluation,
  GoalEvaluation,
  GoalModelJob,
  GoalModelSnapshot,
  GoalPrediction,
} from "./goal-models.js";
export { liveGoalInput, progressionWorldContext } from "./live-goal.ts";
export type { GoalValidation, GoalMemory } from "./goal-models.js";
