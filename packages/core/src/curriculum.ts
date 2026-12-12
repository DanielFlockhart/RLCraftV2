import type { NetworkId } from "./phase3.js";

export const curriculumVersion = 1;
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
  observe: ["3C.1", 0, "Acquire the coal target"],
  walk: ["3B.1", 0, "Reach the marker"],
  detour: ["3B.1", 2, "Navigate around the obstacle"],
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
} as const satisfies Record<string, readonly [NetworkId, number, string]>;
export type Op = keyof typeof operations;
export type Phase9Id =
  `phase9${"a" | "b" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j" | "k" | "l" | "m" | "n"}`;
export type ScenarioSpec = {
  dimension: "Overworld" | "Nether" | "End" | "Multiple";
  steps: Op[];
  blocked?: string;
};
export type CurriculumLesson = ScenarioSpec & {
  id: string;
  stage: Phase9Id;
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
const combat = "Requires live threat arbitration and encounter evidence",
  nether = "Requires Nether arena and dimension verification",
  end = "Requires End arena and dragon event verification",
  portal = "Requires a managed stronghold and portal transitions";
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
      "Requires occlusion and reappearance events",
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
    ["Detect threats", "Detect a threat and reach safety", combat],
    ["Choose response", "Select an appropriate response and survive", combat],
    ["Protect an objective", "Preserve progress through an encounter", combat],
    ["Resume progression", "Complete an interrupted objective", combat],
  ]),
  stage("h", "Exploration and memory", [
    ["Map a landmark", "Visit and remember a destination", ["walk", "back"]],
    [
      "Recall resources",
      "Return to gather at a remembered deposit",
      "Requires resource recall across sight loss",
    ],
    [
      "Revisit storage",
      "Relocate and retrieve a stored stack",
      "Requires navigation to remembered storage",
    ],
    [
      "Stale memory",
      "Reject a missing resource and recover",
      "Requires a mid-episode terrain change",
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
      "Requires alternative route execution",
    ],
    [
      "Dependency recovery",
      "Replace an inaccessible prerequisite",
      "Requires dynamic fixture changes",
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
      "Requires extended equipment recipes",
    ],
    [
      "Diamond acquisition",
      "Collect a diamond using an iron pickaxe",
      "Requires diamond mining policy",
    ],
    ["Prepare Nether entry", "Complete and activate a portal", portal],
  ]),
  stage(
    "k",
    "Nether integration",
    [
      ["Nether navigation", "Reach a safe Nether waypoint", nether],
      ["Nether supplies", "Collect the requested Nether supplies", nether],
      ["Fortress", "Reach the target fortress", nether],
      ["Portal return", "Return through the entry portal", nether],
    ],
    "Nether",
  ),
  stage("l", "Stronghold and portal progression", [
    [
      "Prepare eyes",
      "Craft the required eyes",
      "Requires eye recipe controller",
    ],
    ["Locate stronghold", "Locate a stronghold using eyes", portal],
    ["Find portal room", "Reach the portal room", portal],
    ["Activate portal", "Enter the End through an activated portal", portal],
  ]),
  stage(
    "m",
    "End integration",
    [
      ["Safe arrival", "Reach the island from the spawn platform", end],
      ["Island navigation", "Reach the marked destination in the End", end],
      ["Dragon encounter", "Complete the controlled encounter", end],
      ["Exit portal", "Verify End return through the exit portal", end],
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
      ["Nether expedition", "Complete a Nether round trip", nether],
      ["End expedition", "Complete the End objectives and return", end],
      [
        "Cross-dimension exam",
        "Complete the continuous progression route",
        portal,
      ],
    ],
    "Multiple",
  ),
];
export const lessons = curriculum.flatMap((s) => s.lessons);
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
  sources: Record<string, string>;
  hashes: Record<string, string>;
  created: number;
};
export type Assignment = {
  parent: string;
  lesson: string;
  difficulty: number;
  composition: AgentComposition;
  heldOut: boolean;
  offset: number;
};
export type DecisionTrace = {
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
  composition: string;
  episode: number;
  seed: number;
  heldOut: boolean;
  success: boolean;
  survived: boolean;
  score: number;
  ms: number;
  steps: number;
  failure?: string;
  reason?: string;
};
export type EvaluationResult = {
  lesson: string;
  composition: string;
  success: number;
  survival: number;
  score: number;
  trials: number;
  passed: boolean;
  regression: boolean;
};
export type CurriculumRun = {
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
  mode: (typeof modes)[number];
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
  return {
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
  return { results, passed, qualified: passed.length === lessons.length };
}
