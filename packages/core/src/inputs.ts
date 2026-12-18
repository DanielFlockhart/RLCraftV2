export type InputValue =
  | null
  | boolean
  | number
  | string
  | InputValue[]
  | { [key: string]: InputValue };
export interface InputChannelConfig {
  enabled: boolean;
  intervalMs: number;
  fields?: string[];
}
export interface AgentInputConfig {
  channels: Record<string, InputChannelConfig>;
  limits: {
    eventCount: number;
    eventBytes: number;
    packetBytes: number;
    eventWindowMs: number;
    blockRadius: number;
    entities: number;
    visionWidth: number;
    visionHeight: number;
    visionDistance: number;
    visionFov: number;
    audioSampleRate: number;
    audioWindowMs: number;
  };
  record: boolean;
}
export interface InputSample {
  status: "ready" | "unavailable" | "error";
  sampledAt: number;
  source: string;
  data?: InputValue;
  reason?: string;
  durationMs?: number;
}
export interface AgentInputFrame {
  schemaVersion: 1;
  at: number;
  tick: number;
  sequence: number;
  channels: Record<string, InputSample>;
  diagnostics: {
    droppedEvents: number;
    droppedBytes: number;
    eventBytes: number;
    unloadedBlocks?: number;
  };
}
/** Inspector-only data. The last policy decision can precede the live sensor frame. */
export interface AgentInputInspection extends AgentInputFrame {
  networkInputs?: { tick: number; names: string[]; values: number[] };
}
export interface PolicyObservation {
  fullGameSkill?: import("./phase3.js").NetworkId;
  /** Snapshot at the most recent curriculum selection. Per-tick inputs stay separate. */
  decisionState?: import("./skill-selector.js").SkillState;
  survival?: import("./simulation.js").SurvivalIntent;
  skill?: import("./phase3.js").SkillFeedback;
  tick: number;
  inputs: AgentInputFrame;
  motor?: { targetDx: number; targetDy: number; targetDz: number };
  interaction?: { targetTier: number; weakToolTier: number; strongToolTier: number; tools: string[] };
  combat?: {
    health: number;
    food: number;
    targets: number;
    targetDx: number;
    targetDy: number;
    targetDz: number;
    targetHealth: number;
    attackReady: number;
    sword: number;
    axe: number;
    armor: number;
    shield: number;
    targetType?: string;
    /** Sample metadata for tracking. Neither value is a network input. */
    targetId?: number;
    physicsTick?: number;
    secondType?: string;
    secondDx?: number;
    secondDy?: number;
    secondDz?: number;
    targetVx?: number;
    targetVy?: number;
    targetVz?: number;
    targetOnFire?: number;
    targetRecentlyHurt?: number;
    creeperFuse?: number;
    creeperCharged?: number;
    creeperIgnited?: number;
    weapon?: string;
    ammo?: number;
    itemUseTicks?: number;
    weaponLoaded?: number;
    projectileCount?: number;
    projectileDx?: number;
    projectileDy?: number;
    projectileDz?: number;
    projectileVx?: number;
    projectileVy?: number;
    projectileVz?: number;
    selfOnFire?: number;
    poisoned?: number;
    slowed?: number;
    withered?: number;
    targetHealthKnown?: number;
    armorMaterial?: string;
    shieldRaised?: number;
    objective?: "defeat" | "defend" | "retreat";
    retreatDx?: number;
    retreatDz?: number;
    targetSight?: import("./index.js").CombatTargetSight;
    cues?: import("./index.js").CombatCues;
    lastSeenDx?: number;
    lastSeenDy?: number;
    lastSeenDz?: number;
    projectileIntercept?: { ticks: number; miss: number };
  };
}
export interface CaptureFrame {
  kind: "rgb" | "pcm";
  sequence: number;
  capturedAt: number;
  encoding: "rgb8" | "f32le";
  data: string;
  width?: number;
  height?: number;
  sampleRate?: number;
  channels?: number;
}
