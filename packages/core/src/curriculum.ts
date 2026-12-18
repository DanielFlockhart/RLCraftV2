import { generalistIds, phaseGeneralist, type NetworkId } from "./phase3.ts";

import type {
  Hazard,
  ArbitrationTrace,
  ArbitrationMetrics,
  summarise,
} from "./arbitration.js";
export const curriculumVersion = 3;
export const modes = [
  "Practice",
  "Evaluation",
  "Full Curriculum",
  "Regression",
  "Comparison",
  "Diagnostic",
] as const;
export const difficulties = [
  "Guided",
  "Controlled",
  "Independent",
  "Generalisation",
] as const;
export const gates = {
  trials: 40,
  success: 85,
  survival: 90,
  regression: 5,
  final: 80,
};
export const operations = {
  survey: ["3B.1",0,"Leave the observed resource and revisit its site"],
  shortcut: ["3B.1",0,"Choose the nearer gap through the wall"],
  finishRoute: ["3B.1",0,"Reach the far side by the shorter route"],
  approach: ["3B.1",0,"Approach the portal frame"],
  frame: ["3F.1",0,"Complete the obsidian frame"],
  light: ["3H.1",1,"Light the completed obsidian frame"],
  enterNether: ["3B.1",0,"Cross the Nether threshold"],
  fortress: ["3B.1",0,"Locate the Nether brick arch"],
  returnNether: ["3B.1",0,"Return through the Nether portal"],
  castEye: ["3H.1",1,"Launch an eye of ender"],
  stronghold: ["3B.1",0,"Follow the eye to the stronghold"],
  room: ["3B.1",0,"Locate the portal room"],
  insertEye: ["3H.1",1,"Install the final eye of ender"],
  enterEnd: ["3B.1",0,"Enter the active End portal"],
  island: ["3B.1",0,"Approach the dragon landing site"],
  dragon: ["3D.1",0,"Defeat the arena dragon"],
  exitEnd: ["3B.1",0,"Cross the End exit portal"],
  observe: ["3C.1", 0, "Acquire the coal target"],
  walk: ["3B.1", 0, "Reach the marker"],
  detour: ["3B.1", 2, "Navigate around the obstacle"],
  turn: ["3C.1", 3, "Reacquire the ore after a forced turn"],
  diamond: ["3C.3", 3, "Mine diamond ore using an iron pickaxe"],
  quartz: ["3C.3", 1, "Gather quartz in the Nether"],
  ironPick: ["3E.1", 3, "Craft an iron pickaxe"],
  equipIron: ["3G.1", 0, "Equip the crafted pickaxe"],
  eyes: ["3E.1", 0, "Craft an eye of ender"],
  back: ["3B.1", 0, "Return to the recorded spawn"],
  log: ["3C.3", 0, "Collect two logs"],
  stone: ["3C.3", 1, "Collect two cobblestone"],
  coal: ["3C.3", 2, "Collect two coal"],
  iron: ["3C.3", 3, "Collect two raw iron"],
  planks: ["3E.1", 0, "Craft four planks"],
  sticks: ["3E.1", 1, "Craft four sticks"],
  woodPick: ["3E.1", 2, "Craft a wooden pickaxe"],
  stonePick: ["3E.1", 3, "Craft a stone pickaxe"],
  table: ["3F.1", 1, "Place the crafting table"],
  furnace: ["3F.1", 2, "Place the furnace"],
  equip: ["3G.1", 0, "Equip the stored pickaxe"],
  deposit: ["3G.1", 2, "Store four logs"],
  withdraw: ["3G.1", 1, "Recover four logs"],
  smelt: ["3G.2", 0, "Smelt raw iron"],
  storeIron: ["3G.1", 2, "Store the ingot"],
  eat: ["3I.2", 1, "Recover hunger"],
  escape: ["3I.1", 0, "Reach safety"],
  gate: ["3H.1", 1, "Open the gate"],
  align: ["3A.2", 0, "Centre the camera on the ore"],
  pickup: ["3J.1", 0, "Recover a dropped apple"],
  milk: ["3K.1", 0, "Fill a bucket from a cow"],
  shear: ["3K.1", 2, "Collect wool from a sheep"],
  board: ["3L.1", 1, "Launch and board a boat"],
  dock: ["3L.1", 3, "Return the boat to shore and dismount"],
} as const satisfies Record<string, readonly [NetworkId, number, string]>;
// Scenario steps still address individual tasks, but each phase has one frozen controller.
export const curriculumTasks: NetworkId[] = [
  ...new Set([...generalistIds,...Object.values(operations).map(row=>row[0])]), "3D.3"
];
export const curriculumGeneralists = [...new Set(curriculumTasks.map(phaseGeneralist))];
export type Op = keyof typeof operations;
export const expeditionStarts = new Set<Op>([
  "survey", "shortcut", "approach", "fortress", "castEye", "stronghold", "room", "island",
]);
export type Phase9Id =
  `phase9${"a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m" | "n"}`;
export type ScenarioSpec = {
  dimension: "Overworld" | "Nether" | "End" | "Multiple";
  events?: Hazard[];
  steps: Op[];
  blocked?: string;
};
export type CurriculumLesson = ScenarioSpec & {
  id: string;
  stage: Phase9Id | Phase4Id | "phase4r";
  name: string;
  objective: string;
  networks: NetworkId[];
};
export type CurriculumStage = {
  id: Phase9Id;
  name: string;
  code: string;
  lessons: CurriculumLesson[];
};
type Row = [string, string, Op[] | string];
function stage(
  letter: string,
  name: string,
  rows: [Row, Row, Row, Row],
  dimension: ScenarioSpec["dimension"] = "Overworld",
): CurriculumStage {
  const id = ("phase9" + letter) as Phase9Id,
    code = "9" + letter.toUpperCase();
  return {
    id,
    name,
    code,
    lessons: rows.map(([name, objective, task], i) => {
      const steps = typeof task === "string" ? [] : task;
      return {
        id: code + "." + (i + 1),
        stage: id,
        name,
        dimension,
        objective,
        steps,
        networks: [...new Set(steps.map((k) => operations[k][0]))],
        blocked: typeof task === "string" ? task : undefined,
      };
    }),
  };
}
const netherTrip: Op[] = ["approach","frame","light","enterNether","fortress","returnNether"];
const endTrip: Op[] = ["castEye","stronghold","room","insertEye","enterEnd","island","dragon","exitEnd"];
export const curriculum = [
  stage("a", "Component integration", [
    [
      "Observation pipeline",
      "Acquire the observed ore with the camera",
      ["observe"],
    ],
    [
      "Goal selection",
      "Resolve a wood objective and collect its inputs",
      ["log"],
    ],
    [
      "Skill invocation",
      "Translate collected logs into planks",
      ["log", "planks"],
    ],
    [
      "Complete decision cycle",
      "Gather wood and craft sticks",
      ["log", "planks", "sticks"],
    ],
  ]),
  stage("b", "Perception and navigation", [
    ["Visible target", "Reach a visible destination", ["walk"]],
    ["Obstacle avoidance", "Reach a destination around cover", ["detour"]],
    [
      "Target reacquisition",
      "Reacquire ore after a change of viewpoint",
      ["turn"],
    ],
    [
      "Return to origin",
      "Visit a waypoint and return to the remembered spawn",
      ["walk", "back"],
    ],
  ]),
  stage("c", "Resource acquisition", [
    ["Collect wood", "Collect both observed logs", ["log"]],
    ["Mixed resources", "Harvest wood and stone", ["log", "stone"]],
    [
      "Tool selection",
      "Collect coal and raw iron with appropriate tools",
      ["coal", "iron"],
    ],
    [
      "Depleted source",
      "Clear the first tree and gather from a second source",
      ["log", "log"],
    ],
  ]),
  stage("d", "Crafting and progression", [
    [
      "Planks and sticks",
      "Produce planks and sticks from gathered wood",
      ["log", "planks", "sticks"],
    ],
    ["Workstation", "Place a table and craft a tool", ["table", "woodPick"]],
    [
      "Wooden tools",
      "Harvest wood, make planks and craft a pickaxe",
      ["log", "planks", "woodPick"],
    ],
    [
      "Stone tools",
      "Collect stone and craft a stone pickaxe",
      ["stone", "stone", "stonePick"],
    ],
  ]),
  stage("e", "Inventory and infrastructure", [
    ["Inventory selection", "Locate and equip a pickaxe", ["equip"]],
    [
      "Storage round trip",
      "Deposit four logs and recover the same stack",
      ["deposit", "withdraw"],
    ],
    [
      "Furnace setup",
      "Place a furnace and produce an ingot",
      ["furnace", "smelt"],
    ],
    [
      "Ore to storage",
      "Mine iron, smelt it and store the ingot",
      ["iron", "smelt", "storeIron"],
    ],
  ]),
  stage("f", "Survival and recovery", [
    ["Hunger", "Recover hunger with food", ["eat"]],
    ["Environmental escape", "Leave the hazard alive", ["escape"]],
    ["Safety priority", "Recover hunger before gathering wood", ["eat", "log"]],
    [
      "Resume task",
      "Return to the wood objective after eating",
      ["eat", "log", "planks"],
    ],
  ]),
  stage("g", "Combat integration", [
    ["Detect threats", "Detect a threat and reach safety", ["walk"]],
    ["Choose response", "Select an appropriate response and survive", ["walk"]],
    ["Protect an objective", "Preserve progress through an encounter", ["log"]],
    [
      "Resume progression",
      "Complete an interrupted objective",
      ["log", "planks"],
    ],
  ]),
  stage("h", "Exploration and memory", [
    ["Map a landmark", "Visit and remember a destination", ["walk", "back"]],
    [
      "Recall resources",
      "Return to gather at a remembered deposit",
      ["walk", "back", "log"],
    ],
    [
      "Revisit storage",
      "Relocate and retrieve a stored stack",
      ["deposit", "walk", "back", "withdraw"],
    ],
    [
      "Stale memory",
      "Reject a missing resource and recover",
      ["survey","log"],
    ],
  ]),
  stage("i", "Advanced planning", [
    [
      "Multiple prerequisites",
      "Gather materials and make a wooden pickaxe",
      ["log", "planks", "woodPick"],
    ],
    [
      "Compare routes",
      "Choose the lower-cost feasible route",
      ["shortcut","finishRoute"],
    ],
    [
      "Dependency recovery",
      "Replace an inaccessible prerequisite",
      ["survey","log","planks"],
    ],
    [
      "Multiple objectives",
      "Make planks and produce an ingot",
      ["log", "planks", "iron", "smelt"],
    ],
  ]),
  stage("j", "Overworld progression", [
    ["Base setup", "Place both workstations", ["table", "furnace"]],
    [
      "Iron equipment",
      "Craft and equip iron equipment",
      ["ironPick", "equipIron"],
    ],
    [
      "Diamond acquisition",
      "Collect a diamond using an iron pickaxe",
      ["diamond"],
    ],
    ["Prepare Nether entry", "Complete and activate a portal", ["approach","frame","light"]],
  ]),
  stage(
    "k",
    "Nether integration",
    [
      ["Nether navigation", "Reach a safe Nether waypoint", ["detour"]],
      ["Nether supplies", "Collect the requested Nether supplies", ["quartz"]],
      ["Fortress", "Reach the target fortress", ["fortress"]],
      ["Portal return", "Return through the entry portal", ["fortress","returnNether"]],
    ],
    "Nether",
  ),
  stage("l", "Stronghold and portal progression", [
    ["Prepare eyes", "Craft the required eyes", ["eyes"]],
    ["Locate stronghold", "Locate a stronghold using eyes", ["castEye","stronghold"]],
    ["Find portal room", "Reach the portal room", ["stronghold","room"]],
    ["Activate portal", "Enter the End through an activated portal", ["room","insertEye","enterEnd"]],
  ]),
  stage(
    "m",
    "End integration",
    [
      ["Safe arrival", "Reach the island from the spawn platform", ["walk"]],
      [
        "Island navigation",
        "Reach the marked destination in the End",
        ["detour"],
      ],
      ["Dragon encounter", "Complete the controlled encounter", ["island","dragon"]],
      ["Exit portal", "Verify End return through the exit portal", ["island","exitEnd"]],
    ],
    "End",
  ),
  stage(
    "n",
    "Integrated qualification",
    [
      [
        "Overworld exam",
        "Gather wood, craft planks, mine iron, smelt and store it",
        ["log", "planks", "iron", "smelt", "storeIron"],
      ],
      ["Nether expedition", "Complete a Nether round trip", netherTrip],
      ["End expedition", "Complete the End objectives and return", endTrip],
      [
        "Cross-dimension exam",
        "Complete the continuous progression route",
        [...netherTrip,...endTrip],
      ],
    ],
    "Multiple",
  ),
];
export const lessons = curriculum.flatMap((s) => s.lessons);
export type Phase4Id = "phase4a" | "phase4b" | "phase4c";
export function isArbitration(id?: string): id is Phase4Id {
  return !!id && /^phase4[abc]$/.test(id);
}
type Exercise = [string, Op[], ...Hazard[]];
function capabilities(steps: Op[], events: Hazard[]) {
  const keys = new Set<NetworkId>(steps.map((k) => operations[k][0]));
  if (events.includes("hostile")) {
    keys.add("3D.1");
    keys.add("3D.3");
  }
  if (events.includes("hunger")) keys.add("3I.2");
  if (events.some((e) => e === "water" || e === "fire")) keys.add("3I.1");
  return [...keys];
}
for (const l of lessons.filter((l) => l.stage === "phase9g")) {
  l.events = ["hostile"];
  l.networks = capabilities(l.steps, l.events);
}
function exercises(id: Phase4Id | "phase4r", name: string, rows: Exercise[]) {
  const code = id.slice(5).toUpperCase();
  return {
    id,
    code,
    name,
    lessons: rows.map(([name, steps, ...events], i): CurriculumLesson => ({
      id: code + "." + (i + 1),
      name,
      stage: id,
      objective: name,
      dimension: "Overworld",
      steps,
      events,
      networks: capabilities(steps, events),
    })),
  };
}
export const arbitrationStages = [
  exercises("phase4a", "Rule-based arbitration", [
    ["Gather then craft", ["log", "planks"]],
    ["Recover hunger", ["walk"], "hunger"],
    ["Escape fire or water", ["walk"], "fire"],
    ["Respond to a hostile", ["walk"], "hostile"],
    ["Resolve simultaneous hazards", ["walk"], "hunger", "fire"],
    ["Report missing food", ["walk"], "hunger"],
  ]),
  exercises("phase4b", "Learned arbitration", [
    ["Imitate routine decisions", ["walk"]],
    ["Select a prerequisite", ["log", "planks"]],
    ["Balance competing needs", ["walk"], "fire", "hunger"],
    ["Improve encounter outcomes", ["log"], "hostile"],
    ["Minimise unnecessary switches", ["log", "planks"], "hunger"],
    ["Generalise to mixed events", ["log", "planks"], "hunger", "hostile"],
  ]),
  exercises("phase4c", "Interruption and resumption", [
    ["Resume gathering", ["log"], "hunger"],
    ["Resume after environmental danger", ["log"], "water"],
    ["Resume after an encounter", ["log"], "hostile"],
    ["Interrupt crafting", ["log", "planks"], "hunger"],
    ["Nested emergencies", ["log"], "hunger", "fire"],
    ["Recover a changed target", ["log"], "obstruction"],
    ["Mixed sequence", ["log", "planks"], "hunger", "hostile"],
  ]),
];
export const arbitrationLessons = arbitrationStages.flatMap((s) => s.lessons);
// Live Phase 7B scenarios use real task fixtures and the same server events
// as the arena tests. Keep their IDs separate from qualification lessons.
const fieldLessons = exercises("phase4r", "Skill selection in Minecraft", [
  ["Craft planks with logs already in hand", ["planks"]],
  ["Craft sticks from stored planks", ["sticks"]],
  ["Centre the camera on exposed ore", ["align"]],
  ["Recover a dropped apple", ["pickup"]],
  ["Milk a cow for supplies", ["milk"]],
  ["Shear a sheep for wool", ["shear"]],
  ["Open a gate to continue travelling", ["gate"]],
  ["Launch and board a boat", ["board"]],
  ["Bring a boat back to shore and dismount", ["dock"]],
  ["Escape fire while gathering wood, then craft planks", ["log", "planks"], "fire"],
  ["Escape water and finish gathering stone", ["stone"], "water"],
  ["Eat while mining coal and finish the deposit", ["coal"], "hunger"],
  ["Survive an ambush and finish mining iron", ["iron"], "hostile"],
  ["Reach the marker despite a fire", ["walk"], "fire"],
  ["Recover air during a detour", ["detour"], "water"],
  ["Eat before finishing the detour", ["detour"], "hunger"],
  ["Deal with a pursuer while navigating around cover", ["detour"], "hostile"],
  ["Escape a flooded worksite and finish making planks", ["log", "planks"], "water"],
  ["Survive a fire and finish mining coal", ["coal"], "fire"],
  ["Deal with hunger and an ambush while gathering stone", ["stone"], "hunger", "hostile"],
]).lessons;
export const allLessons = [...lessons, ...arbitrationLessons, ...fieldLessons];

function scenarioGroup(name: string, ids: string[]) {
  return { name, lessons: ids.map(id => {
    const lesson = allLessons.find(l => l.id === id);
    if (!lesson || lesson.blocked) throw Error("Unknown skill scenario " + id);
    return lesson;
  }) };
}
export const skillScenarioGroups = [
  scenarioGroup("Materials and crafting", ["4R.1","9A.3","4R.2","9A.4","9D.2","9D.3","9D.4"]),
  scenarioGroup("Tools, smelting and storage", ["9E.1","9E.2","9E.3","9E.4","9J.1","9J.2","9J.3"]),
  scenarioGroup("Travel, memory and navigation", ["4R.3","9B.2","9B.3","9H.1","9H.2","9H.3","4R.7","4R.8","4R.9"]),
  scenarioGroup("Food, supplies and livestock", ["4R.4","4R.5","4R.6","9F.3","9F.4","4R.12","4R.16"]),
  scenarioGroup("Environmental emergencies", ["4R.10","4R.11","4R.14","4R.15","4R.18","4R.19","4C.5"]),
  scenarioGroup("Threats and interrupted work", ["4R.13","4R.17","4R.20","4C.4","4C.6","4C.7","9G.3","9G.4"]),
];
export const skillScenarios = skillScenarioGroups.flatMap(g => g.lessons);
export const arbitrationComponents = Object.fromEntries(
  arbitrationStages.map((s) => [
    s.id,
    [s.name, s.lessons.map((l) => l.name).join(" / ")],
  ]),
) as Record<Phase4Id, [string, string]>;

// Revisit one lesson from the preceding stage after each new stage.
// The final pass rechecks all earlier lessons before the integrated exam.
export function fullCurriculumQueue() {
  const queue: string[] = [];
  for (const [index, stage] of curriculum.entries()) {
    if (stage.id === "phase9n") {
      queue.push(
        ...lessons.filter((l) => l.stage !== stage.id).map((l) => l.id),
      );
    }
    queue.push(...stage.lessons.map((l) => l.id));
    if (index > 0 && stage.id !== "phase9n") {
      queue.push(curriculum[index - 1].lessons[(index - 1) % 4].id);
    }
  }
  return queue;
}
export function isCurriculum(id?: string): id is Phase9Id | "phase9" {
  return id === "phase9" || curriculum.some((s) => s.id === id);
}
export const curriculumComponents = {
  phase9: ["Curriculum integration", "Evaluate skill chains and qualification"],
  ...Object.fromEntries(
    curriculum.map((s) => [
      s.id,
      [s.name, s.lessons.map((l) => l.name).join(" ")],
    ]),
  ),
} as Record<Phase9Id | "phase9", [string, string]>;
export type AgentComposition = {
  id: string;
  name: string;
  arbitration?: {
    version: 1;
    rules: typeof import("./arbitration.js").defaults;
    model?: string;
  };
  sources: Record<string, string>;
  hashes: Record<string, string>;
  created: number;
};
export type Assignment = {
  fineTuneSelector?: boolean;
  selectorStage?: "7B" | "10";
  parent: string;
  lesson: string;
  difficulty: number;
  composition: AgentComposition;
  heldOut: boolean;
  offset: number;
};
export type DecisionTrace = {
  selection?: import("./skill-selector.js").SkillPrediction;
  arbitration?: ArbitrationTrace;
  skill: Op;
  network: NetworkId;
  before: Record<string, number>;
  after: Record<string, number>;
  health: number;
  food: number;
  ms: number;
  ticks: number;
  calls: number;
  inferenceMs: number;
  status: string;
  reason?: string;
  target?: { x: number; y: number; z: number };
  goal?: string;
  prediction?: number;
};
export type Episode = {
  lesson: string;
  child: string;
  agent: string;
  composition: string;
  episode: number;
  seed: number;
  replaySeed: number;
  heldOut: boolean;
  success: boolean;
  arbitration?: ArbitrationMetrics;
  survived: boolean;
  score: number;
  ms: number;
  steps: number;
  failure?: string;
  reason?: string;
};
export type EvaluationResult = {
  timing?: import("./speedrun.js").TimedAttempt;
  progress?: import("./simulation.js").GameReward[];
  lesson: string;
  composition: string;
  arbitration?: ReturnType<typeof summarise>;
  success: number;
  survival: number;
  score: number;
  trials: number;
  meanMs: number;
  failures: Record<string, number>;
  passed: boolean;
  regression: boolean;
};
export const speedGameLesson = "12.speedrun";
export const fullGameLesson = "10.survival";
export type CurriculumRun = {
  fullGame?: boolean;
  speedrun?: boolean;
  speedBaseline?: number;
  matchedSeeds?: string[];
  fineTuneSelector?: boolean;
  version: number;
  id: string;
  created: number;
  updated: number;
  status:
    | "running"
    | "paused"
    | "cancelled"
    | "completed"
    | "blocked"
    | "failed"
    | "interrupted";
  mode: (typeof modes)[number] | "End-to-end" | "Skill scenarios";
  // Verified child IDs in queue order, excluding failed launch attempts.
  rollouts?: string[];
  selectorUpdate?: string;
  difficulty: number;
  seed: number;
  trials: number;
  ticks: number;
  agents: number;
  queue: string[];
  compositions: AgentComposition[];
  cursor: number;
  child?: string;
  children: string[];
  results: EvaluationResult[];
  attempt: number;
  reason?: string;
  threshold: number;
  survival: number;
  regression: number;
};
export type QualificationReport = {
  passed: string[];
  qualified: boolean;
  results: EvaluationResult[];
};
export function evaluate(
  rows: Episode[],
  threshold: number,
  survival: number,
  regression: number,
  baseline?: number,
): EvaluationResult {
  if (!rows.length) throw Error("No verified trials");
  const mean = (fn: (e: Episode) => number) =>
    rows.reduce((a, r) => a + fn(r), 0) / rows.length;
  const success = mean((e) => Number(e.success)) * 100,
    alive = mean((e) => Number(e.survived)) * 100;
  const drop = baseline !== undefined && baseline - success > regression + 1e-8;
  const failures: Record<string, number> = {};
  for (const row of rows) {
    if (row.success) continue;
    const cause = row.failure ?? "Unknown";
    failures[cause] = (failures[cause] ?? 0) + 1;
  }
  return {
    meanMs: mean((e) => e.ms),
    failures,
    lesson: rows[0].lesson,
    composition: rows[0].composition,
    trials: rows.length,
    success,
    survival: alive,
    score: mean((e) => e.score),
    passed: success >= threshold && alive >= survival && !drop,
    regression: drop,
  };
}

const eligible = (r: CurriculumRun) =>
  ["Evaluation", "Full Curriculum", "Regression"].includes(r.mode) &&
  r.difficulty === 4 &&
  r.version === curriculumVersion &&
  r.regression <= gates.regression &&
  r.trials >= gates.trials;
export function qualification(
  runs: CurriculumRun[],
  id: string,
): QualificationReport {
  const latest = new Map<string, CurriculumRun["results"][number]>();
  for (const r of [...runs].sort((a, b) => a.created - b.created))
    if (eligible(r))
      for (const row of r.results)
        if (row.composition === id) latest.set(row.lesson, row);
  const results = [...latest.values()],
    passed = results
      .filter(
        (r) =>
          r.passed &&
          r.success >=
            (r.lesson.startsWith("9N") ? gates.final : gates.success) &&
          r.survival >= gates.survival,
      )
      .map((r) => r.lesson);
  return {
    results,
    passed,
    qualified: lessons.every((l) => passed.includes(l.id)),
  };
}
