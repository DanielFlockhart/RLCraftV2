import type {
  Action,
  AgentSetup,
  ArenaPoint,
  ArenaSpec,
} from "./index.js";

// Stable ids are shared by the trainer, the architecture explorer and checkpoints.
// Rows identify tasks. The first ID per phase is the stable key for its generalist.
export const phase3Networks = {
  "3A.1": [
    "Movement control",
    "Stop on target",
    "Change heading",
    "Long sprint",
    "Jump a barrier",
  ],
  "3A.2": [
    "Camera orientation",
    "Centre a block",
    "Turn horizontally",
    "Correct pitch",
    "Turn from behind",
  ],
  "3B.1": [
    "Terrain navigation",
    "Reach the marker",
    "Climb a step",
    "Detour around a wall",
    "Cross uneven terrain",
  ],
  "3B.2": [
    "Swimming",
    "Wade to shore",
    "Swim across",
    "Cross deep water",
    "Exit at a raised bank",
  ],
  "3B.3": [
    "Precision traversal",
    "Stop on a platform",
    "Walk a narrow path",
    "Cross a gap",
    "Land on a single block",
  ],
  "3C.1": [
    "Target acquisition",
    "Find the ore",
    "Ignore adjacent stone",
    "Select a raised target",
    "Reacquire after rotation",
  ],
  "3C.2": [
    "Mining",
    "Break a log",
    "Mine stone",
    "Harvest coal",
    "Choose a tool for iron",
  ],
  "3C.3": [
    "Resource extraction",
    "Collect two logs",
    "Extract stone",
    "Extract a coal seam",
    "Collect raw iron",
  ],
  "3D.1": [
    "Melee combat",
    "Unarmed livestock",
    "Wooden sword",
    "First hostile",
    "Spider movement",
  ],
  "3D.2": [
    "Ranged combat",
    "Bow aim",
    "Crossbow timing",
    "Trident throw",
    "Revisit bow aim",
  ],
  "3D.3": [
    "Defence and evasion",
    "Survive a zombie",
    "Shield defence",
    "Retreat from a skeleton",
    "Escape mixed threats",
  ],
  "3D.4": [
    "Multi-target combat",
    "Two zombies",
    "Mixed melee",
    "Mixed ranged",
    "Mixed cover",
  ],
  "3E.1": [
    "Crafting",
    "Convert logs",
    "Craft sticks",
    "Use a crafting table",
    "Craft a stone pickaxe",
  ],
  "3F.1": [
    "Block placement",
    "Place cobblestone",
    "Place a workstation",
    "Place a furnace",
    "Place above a support",
  ],
  "3F.2": [
    "Construction",
    "Build a row",
    "Build a pillar",
    "Build a wall",
    "Build a walkway",
  ],
  "3G.1": [
    "Inventory and containers",
    "Equip a tool",
    "Retrieve a stack",
    "Store a stack",
    "Retrieve a partial stack",
  ],
  "3G.2": [
    "Smelting",
    "Smelt iron",
    "Cook food",
    "Use charcoal",
    "Smelt a batch",
  ],
  "3H.1": [
    "Item and block use",
    "Eat an apple",
    "Open a gate",
    "Activate a lever",
    "Open a crafting table",
  ],
  "3H.2": [
    "Fluid handling",
    "Collect water",
    "Place water",
    "Collect a distant source",
    "Recover placed water",
  ],
  "3I.1": [
    "Environmental survival",
    "Exit water",
    "Escape a pit",
    "Avoid a magma strip",
    "Reach cover across hazards",
  ],
  "3I.2": [
    "Hunger and recovery",
    "Eat bread",
    "Find food in hotbar",
    "Recover hunger twice",
    "Regenerate health",
  ],
  "3J.1": [
    "Local search and pickup",
    "Collect a nearby drop",
    "Find a displaced drop",
    "Collect around an obstacle",
    "Find a drop behind you",
  ],
  "3K.1": [
    "Entity interaction",
    "Milk a cow",
    "Approach and milk",
    "Shear a sheep",
    "Locate and shear",
  ],
  "3L.1": [
    "Vehicle traversal",
    "Launch a boat",
    "Board the boat",
    "Board and dismount",
    "Return to the bank",
  ],
} as const;
export type NetworkId = keyof typeof phase3Networks;
export const networkIds = Object.keys(phase3Networks) as NetworkId[];
export const generalistIds = networkIds.filter(id=>id.endsWith(".1"));
export const skillGeneralistIds: NetworkId[] = generalistIds.filter(id=>id!=="3D.1");
export const networkPhase = (id: NetworkId) =>
  `phase3${id[1].toLowerCase()}` as `phase3${Lowercase<NetworkId extends `3${infer P}.${number}` ? P : never>}`;
export const phaseGeneralist = (id:NetworkId) => (id.slice(0,2)+".1") as NetworkId;
export interface SkillSession {
  /** Unmarked workers retain the original training contract. */
  neatRevision?: 2;
  skillVersion?:1|2;
  motorVersion?: 1 | 2;
  rehearsal?: number[];
  repairs?: number[];
  revisionStart?:number;
  rebatch?: boolean;
  diagnostics?: boolean;
  travelVersion?: 1 | 2;
  generalist?: boolean;
  mixed?: boolean;
  network: NetworkId;
  planId?: string;
  segment?: number;
  candidate?: number;
  screenSlots?: number[];
  panel?: import("./skill-plan.js").SkillPanel;
  recall?: { runId: string; slot?: number };
  step: number;
  population: number;
  /** Read-only marker on archived checkpoints that use the expanded schema. */
  foundationRunId?: string;
  resume?: string;
  transfer?: boolean;
  source?: string;
}
// Curriculum fixtures keep task IDs for observations, while the run identifies its frozen phase model.
export const curriculumSession = (task:SkillSession, model?:SkillSession) => ({
  ...task, neatRevision:model?.neatRevision, network:phaseGeneralist(task.network),generalist:true as const,
  motorVersion:model?.motorVersion, travelVersion:model?.travelVersion, skillVersion:model?.skillVersion,
});
// Rotate cell assignments without touching the population RNG.
export function screenSlot(slots:readonly number[],episode:number,agent:number) {
  return slots[(episode-1+agent)%slots.length];
}
export const skillSessionName = (s: SkillSession) =>
  (s.generalist ? s.network.slice(0, 2) + " general" : s.network) +
  "/" +
  (s.skillVersion===2||s.travelVersion===2||s.motorVersion===2?"v2/":"") + (s.mixed ? "mixed" : s.step + 1);

export const skillOperations = [
  "dig",
  "equip",
  "craft",
  "place",
  "retrieve",
  "store",
  "fuel",
  "load",
  "collect",
  "consume",
  "activate",
  "fill",
  "pour",
  "interact",
  "launch",
  "mount",
  "dismount",
] as const;
export type Operation = (typeof skillOperations)[number];
export const networkOperations: Partial<Record<NetworkId, Operation[]>> = {
  "3C.2": ["equip", "dig"],
  "3C.3": ["equip", "dig"],
  "3E.1": ["craft"],
  "3F.1": ["place"],
  "3F.2": ["place"],
  "3G.1": ["equip", "store", "retrieve"],
  "3G.2": ["load", "fuel", "collect"],
  "3H.1": ["consume", "activate"],
  "3H.2": ["fill", "pour"],
  "3I.2": ["equip", "consume"],
  "3K.1": ["interact"],
  "3L.1": ["launch", "mount", "dismount"],
};
export interface SkillFixture {
  expedition?: import("./expeditions.js").Challenge;
  player?:import("./player-fixtures.js").PlayerTask;
  motorTask?: import("./motor-lessons.js").MotorTask;
  travel?: import("./travel-lessons.js").TravelTask;
  route?: "motor" | "locomotion";
  mining?: import("./generalist.js").MiningTask;
  retarget?: boolean;
  continuation?: boolean;
  tool?: string;
  arena: ArenaSpec;
  setup: AgentSetup;
  session: SkillSession;
  targets: ArenaPoint[];
  yaw: number;
  item: string;
  output: string;
  quantity: number;
  operations: Operation[];
}
export interface SkillFeedback {
  expeditionTarget?: {id:number;type:string;position:ArenaPoint};
  player?:{inputs:number[];objective:number;kind:string;failure?:string;evidence:string[];
    clearance?:number[];diagnostics?:Record<string,number|string>};
  motorFeedback?: import("./motor-feedback.js").MotorFeedback;
  travel?: import("./travel-feedback.js").TravelFeedback;
  task?: NetworkId;
  miningInputs?: number[];
  miningStats?: Record<string, number | string>;
  health: number;
  food: number;
  oxygen: number;
  step: number;
  target: ArenaPoint;
  aligned: boolean;
  progress: number;
  held: boolean;
  visible: boolean;
  ready: boolean;
  inRange: boolean;
  done: boolean;
  mounted: boolean;
  submerged: boolean;
  hungry: boolean;
  loaded: boolean;
  fuelled: boolean;
  error?: string;
}
export interface SkillTrial {
  inspect(): SkillFeedback;
  apply(action: Action): Promise<void>;
  close(): Promise<void>;
}
