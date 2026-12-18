import { generalistIds, phaseGeneralist, type NetworkId } from "./phase3.ts";
import { expeditionStarts, lessons, operations, type Op } from "./curriculum.ts";

// These describe a task and what is known about it. No lesson, fixture, selected
// network, source checkpoint or teacher action is part of the feature vector.
const objectives = {
  survey:"destination",shortcut:"destination",finishRoute:"destination",approach:"destination",
  frame:"barrier",light:"passage",enterNether:"destination",fortress:"destination",returnNether:"return",
  castEye:"eyes",stronghold:"destination",room:"destination",insertEye:"eyes",enterEnd:"destination",
  island:"destination",dragon:"safety",exitEnd:"return",
  observe: "inspect",
  turn: "inspect",
  walk: "destination",
  detour: "destination",
  back: "return",
  log: "wood",
  stone: "stone",
  coal: "coal",
  iron: "iron",
  diamond: "ore",
  quartz: "ore",
  planks: "planks",
  sticks: "sticks",
  woodPick: "tool",
  stonePick: "tool",
  ironPick: "tool",
  eyes: "eyes",
  table: "workstation",
  furnace: "workstation",
  deposit: "storage",
  withdraw: "supplies",
  equip: "equipment",
  equipIron: "equipment",
  smelt: "ingot",
  storeIron: "storage",
  eat: "food",
  escape: "safety",
  gate: "passage",
  align: "alignment",
  pickup: "supplies",
  milk: "milk",
  shear: "wool",
  board: "boarding",
  dock: "crossing",
} as const satisfies Record<Op, string>;
// Frozen skill-context-1 feature order, independent of the scenario catalogue.
const intents = [
  "inspect",
  "destination",
  "return",
  "wood",
  "stone",
  "coal",
  "iron",
  "ore",
  "planks",
  "sticks",
  "tool",
  "eyes",
  "workstation",
  "storage",
  "supplies",
  "equipment",
  "ingot",
  "food",
  "safety",
  "passage",
  "alignment",
  "barrier",
  "water",
  "milk",
  "wool",
  "crossing",
  "boarding",
  "cargo",
];
export const sightings = [
  "drop",
  "livestock",
  "boat",
  "hostile",
  "villager",
  "minecart",
  "projectile",
  "other",
] as const;
export const landmarks = [
  "container",
  "workstation",
  "resource",
  "portal",
  "hazard",
  "drop",
  "threat",
  "incident",
] as const;
export type SelectorContext = {
  // Distances in blocks. Keep these interpretable observations separate from
  // checkpoint-specific latent vectors, even when both are present.
  seen?: Partial<Record<(typeof sightings)[number], number>>;
  remembered?: Partial<Record<(typeof landmarks)[number], number>>;
  recentPlans?: number[][];
  selectorObjective?: string;
  goals?: Record<string, number>;
  perception?: number[];
  memory?: number[];
  localMap?: number[];
  proposed?: string[];
  recall?: boolean;
  recalled?: unknown;
  locations?: number;
  distance?: number;
  planForecast?: { success: number; risk?: number; seconds: number };
  forecast?: { success: number; risk?: number; seconds: number };
};
export type SkillState = SelectorContext & {
  objective: string;
  health: number;
  food: number;
  air: number;
  burning: boolean;
  threat: boolean;
  inventory: Record<string, number>;
  progress: number;
  visibleDrop?: boolean;
  visibleAnimal?: boolean;
  visibleBoat?: boolean;
};
export const objectiveFor = (op: Op) => objectives[op];
export type SelectorExample = {
  features: number[];
  goals?: Record<string, number>;
};
export type SelectorModel = {
  version: 2;
  catalogue: NetworkId[];
  vocabulary: string[];
  hashes: Record<string, string>;
  samples: number;
  loss: number[];
  schema: string;
  hidden: number[][];
  bias: number[];
  head: number[][];
  offset: number[];
};
export type SelectorJob = {
  id: string;
  created: number;
  kind?: "skill-selector";
  method?: "supervised" | "reinforce";
  stage?: "7B" | "10" | "12";
  parent?: string;
  parentHash?: string;
  runs?: string[];
  episodes?: number;
  meanReward?: number;
  successRate?: number;
  status: string;
  samples?: number;
  error?: string;
  accuracy?: number;
  validation?: number;
  practiceRows?: number;
  lessons?: number;
  coverage?: number[];
  inputs?: Record<string, number>;
  contextAccuracy?: Record<string, number>;
  loss?: number[];
  promoted?: string;
};
export const legacySchema = "skill-context-1";
export const selectorSchema = "skill-context-2";
const clamp = (n: number) => Math.min(1, Math.max(0, n));
function vector(values: number[] | undefined, size: number) {
  if (!values) return Array<number>(size).fill(0);
  if (values.length !== size || !values.every(Number.isFinite))
    throw Error("Invalid selector input width or value");
  return values.map((v) => Math.max(-5, Math.min(5, v)));
}
const inventoryKeys = [
  "oak_log",
  "oak_planks",
  "stick",
  "cobblestone",
  "bread",
  "iron_ingot",
  "raw_iron",
  "boat",
  "bucket",
  "shears",
  "crafting_table",
  "coal",
];
const planSteps = [
  "MINE",
  "AIM",
  "CRAFT",
  "RETRIEVE",
  "TRAVEL",
  "EXPLORE",
  "SMELT",
  "USE",
];
function distances<K extends string>(
  keys: readonly K[],
  values?: Partial<Record<K, number>>,
) {
  return keys.flatMap((k) => {
    const d = values?.[k];
    // Centre distance at four blocks so distant and close sightings have opposite signs.
    return d === undefined ? [0, 0] : [1, 2 / (1 + Math.max(0, d) / 4) - 1];
  });
}

export function encodeSkillState(
  s: SkillState,
  schema = selectorSchema,
): SelectorExample {
  const inv = s.inventory;
  const features = [
    ...intents.map((i) => Number(s.objective === i)),
    clamp(s.health / 20),
    clamp(s.food / 20),
    clamp(s.air / 20),
    +s.burning,
    +s.threat,
    +(s.air <= 12),
    +(s.food <= 12),
    +(s.health <= 8),
    clamp(s.progress),
    +!!s.visibleDrop,
    +!!s.visibleAnimal,
    +!!s.visibleBoat,
    +(s.distance !== undefined),
    clamp((s.distance ?? 0) / 32),
    ...inventoryKeys.map((k) => clamp(inv[k] ?? 0)),
    +!!s.recall,
    +!!s.recalled,
    clamp((s.locations ?? 0) / 32),
    ...planSteps.map(
      (k) =>
        s.proposed?.reduce(
          (total, step, i) =>
            total + Number(step.split(" ")[0] === k) / (i + 1),
          0,
        ) ?? 0,
    ),
    +!!s.forecast,
    s.forecast?.success ?? 0,
    s.forecast?.risk ?? 0,
    clamp((s.forecast?.seconds ?? 0) / 60),
    +!!s.goals,
    +!!s.perception,
    +!!s.memory,
    +!!s.localMap,
    ...vector(s.perception, 32),
    ...vector(s.memory, 128),
    ...vector(s.localMap, 125),
  ];
  if (schema === selectorSchema) {
    features.push(
      ...distances(sightings, s.seen),
      ...distances(landmarks, s.remembered),
    );
    // Newest first, using the same eight 16-value planner snapshots as the memory model.
    for (let i = 1; i <= 8; i++)
      features.push(...vector(s.recentPlans?.at(-i), 16));
  } else if (schema !== legacySchema) throw Error("Unknown skill context");
  if (!features.every(Number.isFinite)) throw Error("Non-finite skill context");
  return { features, goals: s.goals };
}
export const baseState: SkillState = {
  objective: "",
  health: 20,
  food: 20,
  air: 20,
  burning: false,
  threat: false,
  inventory: {},
  progress: 0,
};
export const contextWidth = encodeSkillState(baseState).features.length;
export const legacyWidth = encodeSkillState(baseState, legacySchema).features
  .length;
// Ranges for counting observed channels in generated and recorded decisions.
// Use the presence flags for latent vectors so a measured zero is still present.
const planStart = intents.length + 14 + inventoryKeys.length + 3;
const forecastStart = planStart + planSteps.length;
const flags = forecastStart + 4;
const rememberedStart = legacyWidth + sightings.length * 2;
export const inputRanges = {
  "Goal probabilities": [flags, flags + 1],
  "Perception encoder": [flags + 1, flags + 2],
  "Memory encoder": [flags + 2, flags + 3],
  "Local map": [flags + 3, flags + 4],
  Forecast: [forecastStart, forecastStart + 1],
  "Proposed plan": [planStart, forecastStart],
  "Visible entities": [legacyWidth, rememberedStart],
  "Remembered locations": [
    rememberedStart,
    rememberedStart + landmarks.length * 2,
  ],
  "Planner history": [rememberedStart + landmarks.length * 2, contextWidth],
};
const widthFor = (schema: string) =>
  schema === legacySchema ? legacyWidth : contextWidth;
export function validateSelector(m: SelectorModel) {
  const matrix = (w: number[][], rows: number, cols: number) =>
    w.length === rows &&
    w.every((r) => r.length === cols && r.every(Number.isFinite));
  if (
    (m.schema !== selectorSchema && m.schema !== legacySchema) ||
    String(m.catalogue) !== String(generalistIds) ||
    !m.vocabulary.length ||
    new Set(m.vocabulary).size !== m.vocabulary.length ||
    !matrix(m.hidden, 64, widthFor(m.schema) + m.vocabulary.length) ||
    !matrix(m.head, generalistIds.length, 64) ||
    !matrix([m.bias], 1, 64) ||
    !matrix([m.offset], 1, generalistIds.length)
  )
    throw Error("Incompatible skill classifier");
}
export function classifySkill(
  m: SelectorModel,
  x: SelectorExample,
  available: NetworkId[] = generalistIds,
  draw?: number,
) {
  if (x.features.length !== widthFor(m.schema))
    throw Error("Skill context schema mismatch");
  const input = x.features.concat(
    m.vocabulary.map((name) => x.goals?.[name] ?? 0),
  );
  if (!input.every(Number.isFinite)) throw Error("Invalid goal or state value");
  const linear = (w: number[][], b: number[], v: number[]) =>
    w.map((row, i) =>
      row.reduce((sum, weight, j) => sum + weight * v[j], b[i]),
    );
  const hidden = linear(m.hidden, m.bias, input).map((n) => Math.max(0, n));
  const logits = linear(m.head, m.offset, hidden);
  const peak = Math.max(...logits);
  const probs = logits.map((n) => Math.exp(n - peak));
  const total = probs.reduce((a, b) => a + b, 0);
  const enabled = new Set(available.map(phaseGeneralist));
  const ranking = m.catalogue
    .map((network, i) => ({
      network,
      probability: probs[i] / total,
      available: enabled.has(network),
    }))
    .sort((a, b) => b.probability - a.probability);
  if (draw === undefined)
    return { ranking, selected: ranking.find((r) => r.available)?.network };
  // Reinforcement learning only. Sample with temperature 2 over installed skills.
  const choices = m.catalogue.flatMap((network, i) =>
    enabled.has(network) ? [{ network, logit: logits[i] / 2 }] : [],
  );
  if (choices.length < 2 || !(draw >= 0 && draw < 1))
    throw Error(
      "Exploration requires at least two available skills and a valid draw",
    );
  const best = Math.max(...choices.map((c) => c.logit));
  const weights = choices.map((c) => Math.exp(c.logit - best));
  const sum = weights.reduce((a, b) => a + b, 0);
  let cursor = draw * sum;
  for (const [i, choice] of choices.entries()) {
    cursor -= weights[i];
    if (cursor < 0 || i === choices.length - 1)
      return {
        ranking,
        selected: choice.network,
        behaviorProbability: weights[i] / sum,
      };
  }
  throw Error("Invalid policy distribution");
}
export type SkillPrediction = ReturnType<typeof classifySkill>;

// Short chains include every runnable integration lesson plus contexts that
// the arena does not yet generate (camera control, drops, animals, boats).
export type Situation = Partial<SkillState> & { objective: string };
export type Step = [Situation, NetworkId];
const extra: [string, Step[]][] = [
  [
    "Line up a crossing",
    [
      [{ objective: "alignment" }, "3A.1"],
      [{ objective: "destination" }, "3B.1"],
    ],
  ],
  [
    "Reach a supply cache",
    [
      [
        { objective: "supplies", recall: true, recalled: true, distance: 18 },
        "3B.1",
      ],
      [{ objective: "supplies", distance: 1 }, "3G.1"],
    ],
  ],
  [
    "Collect loose wood",
    [
      [{ objective: "wood", visibleDrop: true }, "3J.1"],
      [{ objective: "planks", inventory: { oak_log: 1 } }, "3E.1"],
    ],
  ],
  [
    "Prepare planks",
    [
      [{ objective: "planks", inventory: {} }, "3C.1"],
      [{ objective: "planks", inventory: { oak_log: 2 } }, "3E.1"],
    ],
  ],
  [
    "Recover dropped supplies",
    [
      [{ objective: "supplies", visibleDrop: true }, "3J.1"],
      [{ objective: "storage" }, "3G.1"],
    ],
  ],
  [
    "Build a barrier",
    [
      [{ objective: "stone" }, "3C.1"],
      [{ objective: "barrier" }, "3F.1"],
    ],
  ],
  [
    "Reach a herd",
    [
      [{ objective: "milk", visibleAnimal: false }, "3B.1"],
      [{ objective: "milk", visibleAnimal: true }, "3K.1"],
    ],
  ],
  [
    "Collect wool",
    [
      [{ objective: "wool", visibleAnimal: true }, "3K.1"],
      [{ objective: "storage" }, "3G.1"],
    ],
  ],
  [
    "Cross the river",
    [
      [{ objective: "crossing", visibleBoat: false }, "3B.1"],
      [{ objective: "crossing", visibleBoat: true }, "3L.1"],
    ],
  ],
  [
    "Board and unload",
    [
      [{ objective: "boarding" }, "3L.1"],
      [{ objective: "cargo" }, "3G.1"],
    ],
  ],
  [
    "Align and fill a bucket",
    [
      [{ objective: "alignment" }, "3A.1"],
      [{ objective: "water" }, "3H.1"],
    ],
  ],
  [
    "Resume after a threat",
    [
      [{ objective: "wood", threat: true }, "3D.1"],
      [{ objective: "wood" }, "3C.1"],
    ],
  ],
  [
    "Recover before travel",
    [
      [{ objective: "destination", food: 8, inventory: { bread: 1 } }, "3I.1"],
      [{ objective: "destination" }, "3B.1"],
    ],
  ],
];
// Same goal, different next skill. Each pair changes only the named evidence.
export function terrain(gap: boolean): number[] {
  // The local grid is indexed y, z, x. A missing floor across the whole
  // neighbouring ring requires placing a bridge before walking off the island.
  return Array.from({ length: 125 }, (_, i) => {
    const y = Math.floor(i / 25),
      ring = Math.max(
        Math.abs((i % 5) - 2),
        Math.abs((Math.floor(i / 5) % 5) - 2),
      );
    return y < 2 && !(gap && ring === 1) ? 1 : 0;
  });
}

export function plannerSnapshot(
  skill: string,
  failure = 0,
  risk = 0,
  distance = 0,
  health = 20,
  food = 20,
) {
  return [
    health / 20,
    food / 20,
    clamp(distance / 64),
    risk,
    1 / 64,
    failure,
    0.8,
    0.125,
    ...planSteps.map((k) => Number(k === skill)),
  ];
}

export type ContextLesson = { name: string; channel: string; steps: Step[] };
function pair(
  channel: string,
  name: string,
  common: Situation,
  a: [Partial<SkillState>, NetworkId],
  b: [Partial<SkillState>, NetworkId],
): ContextLesson {
  return {
    name,
    channel,
    steps: [
      [{ ...common, ...a[0] }, a[1]],
      [{ ...common, ...b[0] }, b[1]],
    ],
  };
}
export const contextLessons: ContextLesson[] = [
  pair(
    "Goal families",
    "Retrieve stored items",
    {
      objective: "supplies",
      goals: { "retrieve:oak_log": 1 },
      recall: true,
      recalled: true,
    },
    [{ remembered: { container: 17 } }, "3B.1"],
    [{ remembered: { container: 1 } }, "3G.1"],
  ),
  pair(
    "Goal families",
    "Collect a requested item",
    {
      objective: "supplies",
      goals: { "acquire:oak_log": 1 },
      visibleDrop: true,
    },
    [{ seen: { drop: 18 } }, "3B.1"],
    [{ seen: { drop: 2 } }, "3J.1"],
  ),
  pair(
    "Goal families",
    "Retrieve ingredients before crafting",
    { objective: "supplies", goals: { "prepare:iron_pickaxe": 1 } },
    [{ proposed: ["RETRIEVE stick", "CRAFT iron_pickaxe"] }, "3G.1"],
    [{ proposed: ["CRAFT iron_pickaxe"] }, "3E.1"],
  ),
  pair(
    "Goal families",
    "Interrupt travel to a milestone",
    { objective: "destination", goals: { "milestone:wood": 1 } },
    [{ threat: false }, "3B.1"],
    [{ threat: true }, "3D.1"],
  ),
  pair(
    "Goal families",
    "Recover on the way to a landmark",
    { objective: "destination", goals: { "world:reach_fortress": 1 } },
    [{ air: 20 }, "3B.1"],
    [{ air: 5 }, "3I.1"],
  ),
  pair(
    "Terrain",
    "Bridge a gap or walk",
    { objective: "destination", inventory: { cobblestone: 12 } },
    [{ localMap: terrain(false) }, "3B.1"],
    [{ localMap: terrain(true) }, "3F.1"],
  ),
  pair(
    "Memory",
    "Remembered cache or fresh timber",
    { objective: "wood" },
    [{ remembered: {} }, "3C.1"],
    [{ remembered: { container: 1 } }, "3G.1"],
  ),
  pair(
    "Memory",
    "Return to a distant cache",
    { objective: "supplies", recall: true, recalled: true },
    [{ remembered: { container: 20 } }, "3B.1"],
    [{ remembered: { container: 1 } }, "3G.1"],
  ),
  pair(
    "Memory",
    "Reposition after failed mining",
    { objective: "stone" },
    [{ recentPlans: [plannerSnapshot("MINE")] }, "3C.1"],
    [{ recentPlans: [plannerSnapshot("MINE", 1)] }, "3B.1"],
  ),
  pair(
    "Memory",
    "Locate the last known drop",
    { objective: "supplies" },
    [{ remembered: { container: 1 } }, "3G.1"],
    [{ remembered: { drop: 2 } }, "3J.1"],
  ),
  pair(
    "Memory",
    "Find the furnace",
    { objective: "ingot", inventory: { raw_iron: 1, coal: 1 } },
    [{ remembered: { workstation: 19 } }, "3B.1"],
    [{ remembered: { workstation: 1 } }, "3G.1"],
  ),
  pair(
    "Planning",
    "Choose how to obtain wood",
    { objective: "wood" },
    [{ proposed: ["MINE oak_log"] }, "3C.1"],
    [{ proposed: ["RETRIEVE oak_log"] }, "3G.1"],
  ),
  pair(
    "Planning",
    "Aim before approaching",
    { objective: "destination" },
    [{ proposed: ["AIM waypoint", "TRAVEL waypoint"] }, "3A.1"],
    [{ proposed: ["TRAVEL waypoint"] }, "3B.1"],
  ),
  pair(
    "Planning",
    "Explore or extract ore",
    { objective: "ore" },
    [{ proposed: ["EXPLORE diamond"] }, "3B.1"],
    [{ proposed: ["MINE diamond"] }, "3C.1"],
  ),
  pair(
    "Planning",
    "Process raw materials",
    { objective: "tool" },
    [{ proposed: ["SMELT raw_iron", "CRAFT iron_pickaxe"] }, "3G.1"],
    [{ proposed: ["CRAFT iron_pickaxe"] }, "3E.1"],
  ),
  pair(
    "Planning",
    "Approach or open the gate",
    { objective: "passage" },
    [{ proposed: ["TRAVEL gate", "USE gate"] }, "3B.1"],
    [{ proposed: ["USE gate"] }, "3H.1"],
  ),
  pair(
    "Forecast",
    "Abandon a risky route",
    { objective: "destination" },
    [{ forecast: { success: 0.9, risk: 0.05, seconds: 10 } }, "3B.1"],
    [{ forecast: { success: 0.1, risk: 0.95, seconds: 45 } }, "3I.1"],
  ),
  pair(
    "Perception",
    "Reach the boat",
    { objective: "crossing", visibleBoat: true },
    [{ seen: { boat: 20 } }, "3B.1"],
    [{ seen: { boat: 1 } }, "3L.1"],
  ),
  pair(
    "Perception",
    "Approach the herd",
    { objective: "milk", visibleAnimal: true, inventory: { bucket: 1 } },
    [{ seen: { livestock: 20 } }, "3B.1"],
    [{ seen: { livestock: 2 } }, "3K.1"],
  ),
  pair(
    "Perception",
    "Recover nearby supplies",
    { objective: "supplies", visibleDrop: true },
    [{ seen: { drop: 20 } }, "3B.1"],
    [{ seen: { drop: 1 } }, "3J.1"],
  ),
  pair(
    "Perception",
    "Notice a loose log",
    { objective: "wood" },
    [{ visibleDrop: false }, "3C.1"],
    [{ visibleDrop: true }, "3J.1"],
  ),
  pair(
    "Inventory",
    "Craft or gather for planks",
    { objective: "planks" },
    [{ inventory: {} }, "3C.1"],
    [{ inventory: { oak_log: 1 } }, "3E.1"],
  ),
  pair(
    "Inventory",
    "Make sticks from planks",
    { objective: "sticks" },
    [{ inventory: {} }, "3C.1"],
    [{ inventory: { oak_planks: 2 } }, "3E.1"],
  ),
  pair(
    "Inventory",
    "Gather iron or smelt it",
    { objective: "ingot" },
    [{ inventory: { coal: 1 } }, "3C.1"],
    [{ inventory: { coal: 1, raw_iron: 1 } }, "3G.1"],
  ),
  pair(
    "Inventory",
    "Fetch shears before shearing",
    { objective: "wool", visibleAnimal: true, remembered: { container: 1 } },
    [{ inventory: {} }, "3G.1"],
    [{ inventory: { shears: 1 } }, "3K.1"],
  ),
  pair(
    "Goals",
    "Resolve two competing priorities",
    { objective: "" },
    [{ goals: { "acquire:oak_log": 0.9, EXPLORE: 0.1 } }, "3C.1"],
    [{ goals: { "acquire:oak_log": 0.1, EXPLORE: 0.9 } }, "3B.1"],
  ),
];

const routine: [string, NetworkId][] = [
  ["inspect", "3C.1"],
  ["wood", "3C.1"],
  ["stone", "3C.1"],
  ["ore", "3C.1"],
  ["coal", "3C.1"],
  ["iron", "3C.1"],
  ["destination", "3B.1"],
  ["return", "3B.1"],
  ["alignment", "3A.1"],
  ["tool", "3E.1"],
  ["eyes", "3E.1"],
  ["workstation", "3F.1"],
  ["barrier", "3F.1"],
  ["storage", "3G.1"],
  ["equipment", "3G.1"],
  ["cargo", "3G.1"],
  ["passage", "3H.1"],
  ["water", "3H.1"],
  ["boarding", "3L.1"],
];
const disruptions: [string, Partial<SkillState>, NetworkId][] = [
  ["Low air", { air: 4 }, "3I.1"],
  ["Fire", { burning: true }, "3I.1"],
  ["Hunger", { food: 6 }, "3I.1"],
  ["Injury", { health: 5 }, "3I.1"],
  ["Threat", { threat: true }, "3D.1"],
  ["Critical injury during combat", { health: 4, threat: true }, "3I.1"],
  ["Nearby opponent", { seen: { hostile: 2 } }, "3D.1"],
  [
    "Hazard forecast",
    { forecast: { success: 0.1, risk: 0.95, seconds: 40 } },
    "3I.1",
  ],
];
export const interruptions = routine.flatMap(([objective, normal]) =>
  disruptions.map(([label, change, next]) =>
    pair(
      "Interruptions",
      label + " during " + objective,
      { objective, inventory: { bread: 1 } },
      [{}, normal],
      [change, next],
    ),
  ),
);

export const selectorLessons: {
  name: string;
  steps: Step[];
  channel?: string;
}[] = [
  ...lessons
    // Preserve the Phase 7A training distribution and existing label counts.
    .filter((l) => !l.blocked && l.steps.length && !expeditionStarts.has(l.steps[0]))
    .map((l) => ({
      name: l.id + " · " + l.name,
      steps: l.steps.map((op): Step => [
        {
          objective: objectiveFor(op),
          ...(op === "sticks" ? { inventory: { oak_planks: 2 } } : {}),
          ...(op === "smelt" ? { inventory: { raw_iron: 1, coal: 1 } } : {}),
          ...(op === "milk"
            ? { visibleAnimal: true, inventory: { bucket: 1 } }
            : {}),
          ...(op === "shear"
            ? { visibleAnimal: true, inventory: { shears: 1 } }
            : {}),
          ...(op === "dock" ? { visibleBoat: true } : {}),
          ...(op === "pickup" ? { visibleDrop: true } : {}),
          ...(op === "planks" ? { inventory: { oak_log: 1 } } : {}),
          ...(op === "back" ? { recall: true, recalled: true } : {}),
        },
        phaseGeneralist(operations[op][0]),
      ]),
    })),
  ...extra.map(([name, steps]) => ({ name, steps })),
  ...contextLessons,
  ...interruptions,
];
