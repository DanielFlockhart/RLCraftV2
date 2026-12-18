import {
  curriculum,
  isArbitration,
} from "../../../packages/core/src/curriculum";
import {
  memoryStages,
  type MemoryStage,
} from "../../../packages/core/src/planning";

type TrainingStage = {
  id: string;
  phase: number;
  code: string;
  name: string;
  icon: string; // Literal names are checked by MinecraftIcon in the dashboard.
  description: string;
  inputs: string;
  outputs: string;
  evaluation: string;
};

// Keep cards, workspace headings and the architecture map on the same labels.
export const roleStages = {
  phase4b: {
    name: "Supervised skill selection",
    description: "Train the first selector from labelled examples of which skill to use for a goal.",
  },
  phase4r: {
    name: "Reinforcement learning — skill selection",
    description: "Use rewards from short Minecraft scenarios to improve which specialist the selector chooses.",
  },
  phase9: {
    name: "Integration testing and qualification",
    description: "Test a saved agent across the curriculum. Check success, survival and regressions with all weights frozen.",
  },
  phase10: {
    name: "Reinforcement learning — full-game progression",
    description: "Train the selector to combine specialist skills over longer Minecraft attempts. Each batch saves a new selector.",
  },
} as const;

export const trainingPhases = [
  "Formalised problem",
  "Vision, perception & state",
  "Goals",
  "Predictive world model",
  "Hierarchical planner",
  "Spatial intelligence",
  "Memory systems",
  "Skill selection",
  "Specialist skill training",
  roleStages.phase9.name,
  "Full-game progression",
  "Sticking point detection",
  "Speedrunning",
] as const;

// Saved trainer IDs and display codes belong to different numbering schemes.
const workspacePhases = {
  phase7: {
    phase: 3,
    icon: "ender_pearl",
    inputs: "Candidate skill, current state and retrieved experiences",
    outputs: "Predicted changes, risk, duration, feasibility and uncertainty",
    evaluation: "Held-out prediction error and calibration",
  },
  phase8: {
    phase: 4,
    icon: "ender_eye",
    inputs:
      "Objective, known inventory, skill capabilities and predicted outcomes",
    outputs:
      "Ranked steps with requirements, predicted outcomes and execution evidence",
    evaluation: "Prerequisite checks, recovery, utility and completion",
  },
  phase5: {
    phase: 5,
    icon: "compass",
    inputs: "Selected pose, world and terrain observations",
    outputs: "Local cells, persistent locations, waypoint graph and risk",
    evaluation: "Recall, path cost, coverage and stale observations",
  },
  phase6: {
    phase: 6,
    icon: "book",
    inputs: "Recent states, skill results, landmarks and task context",
    outputs: "Task history, relevant experiences and memory features",
    evaluation: "Retrieval quality, capacity and retention",
  },
} as const;

export function workspacePhase(id: MemoryStage) {
  return workspacePhases[id.slice(0, -1) as keyof typeof workspacePhases];
}

// Dashboard roadmap from the project notes. Some stages are implemented; others describe planned work.
// These IDs describe planned work; they are not live-agent RunSpec stage IDs.
export const trainingStages = [
  {
    id: "phase0",
    phase: 0,
    code: "0",
    name: "Formalised problem",
    icon: "book",
    description:
      "Define stable interfaces for observations, state, memory, goals, skills, actions and outcomes.",
    inputs:
      "Player-visible observations, normal player actions and progression requirements.",
    outputs:
      "Goal prerequisites and completion conditions; skill initiation and termination conditions; outcomes recording success, failure reason, state delta, duration and cost.",
    evaluation:
      "Contract compatibility and consistent outcome reporting across components. Existing runtime interfaces are a starting point for this planned formalisation.",
  },
  {
    id: "phase2a",
    phase: 1,
    code: "1A",
    name: "Visual feature encoder",
    icon: "ender_eye",
    description:
      "Encode the agent’s first-person images into features for perception and planning.",
    inputs: "Rendered RGB frames from the agent’s own Minecraft client.",
    outputs:
      "32 features trained on colour and contrast, plus mob, resource and terrain presence where masks exist.",
    evaluation:
      "Feature quality, inference latency and robustness to lighting and viewpoint changes.",
  },
  {
    id: "phase2b",
    phase: 1,
    code: "1B",
    name: "Semantic perception",
    icon: "grass_block",
    description:
      "Identify meaningful blocks, entities and objects from visual observations.",
    inputs:
      "First-person RGB with aligned 13-class masks, or the separate mob segmentation dataset.",
    outputs:
      "Semantic labels or segmentation for resources, terrain, structures and threats.",
    evaluation:
      "Per-class accuracy, segmentation quality and generalisation to unseen scenes.",
  },
  {
    id: "phase2c",
    phase: 1,
    code: "1C",
    name: "Spatial perception",
    icon: "stone",
    description:
      "Learn spatial relationships needed to understand reachable terrain and nearby obstacles.",
    inputs: "Instrumented local block shapes and player position.",
    outputs:
      "A 32-dimensional representation of known and occupied cells in a 7 × 7 × 7 grid.",
    evaluation:
      "Occupancy error over known cells plus supervision for footing, headroom, adjacent steps and hazards.",
  },
  {
    id: "phase2e",
    phase: 1,
    code: "1D",
    name: "Entity attention",
    icon: "ender_eye",
    description: "Pool variable visible entity sets with four attention heads.",
    inputs:
      "Up to 16 visible entities with relative positions, dimensions, categories and available velocity.",
    outputs:
      "32 features plus density, nearest and farthest distance, speed and entity categories.",
    evaluation:
      "Category detection, nearest relevant entity selection and distance error on held-out worlds.",
  },
  {
    id: "phase2f",
    phase: 1,
    code: "1E",
    name: "Inventory embeddings",
    icon: "barrel",
    description:
      "Share the slot encoder design with Phase 1G state representations.",
    inputs: "Item identities, stack counts and slot indices.",
    outputs:
      "32 inventory features, slot quantities and indicators for tools, food and crafting materials.",
    evaluation:
      "Item identity, stack quantity and recipe checks on generated inventories, then transfer to recorded slots.",
  },
  {
    id: "phase2g",
    phase: 1,
    code: "1F",
    name: "Temporal perception",
    icon: "compass",
    description:
      "Apply a GRU to recent fused observations within a single episode.",
    inputs:
      "Windows of 3, 8, 16 or 32 consecutive observations with local movement when available. Fusion layers can reuse compatible 1H weights or train independently.",
    outputs: "32 temporal features and a prediction of the next observation.",
    evaluation:
      "Next-frame error compared with repeating the last frame on complete held-out sequences.",
  },
  {
    id: "phase1b",
    phase: 1,
    code: "1G",
    name: "Learned state representations",
    icon: "barrel",
    description:
      "Encode inventory and player state for progression goal prediction. This branch trains separately from observation fusion.",
    inputs: "Resource quantities, equipment, inventory slots and player state.",
    outputs:
      "A compressed state used internally to score progression goals and predict blocked decisions.",
    evaluation:
      "Representation size, retained resource thresholds and downstream goal prediction performance.",
  },
  {
    id: "phase2d",
    phase: 1,
    code: "1H",
    name: "Multimodal state fusion",
    icon: "crafting_table",
    description:
      "Combine perception with structured state into a shared representation.",
    inputs: "Available RGB, geometry, inventory, entities, audio and vitals.",
    outputs:
      "A fused state representation with explicit handling of unavailable inputs.",
    evaluation:
      "Reconstruction error, missing-input tests and matched gameplay against the same agent without fusion.",
  },
  {
    id: "phase1a",
    phase: 2,
    code: "2A",
    name: "State-conditioned goal identification",
    icon: "book",
    description:
      "Predict goals across all 75 survival and postgame milestones, recipe prerequisites and storage retrieval, conditioned on the requested objective.",
    inputs:
      "Requested objective, carried inventory, separate known storage inventories, player state, observed resources and milestone evidence. Validity is applied after prediction.",
    outputs:
      "Goal scores and a preferred valid goal from a supervised state encoder and MLP.",
    evaluation:
      "Top-1 and top-k accuracy, invalid-goal selection, crafting boundaries, out-of-distribution performance and inference latency.",
  },
  {
    id: "phase1c",
    phase: 2,
    code: "2B",
    name: "Goal embeddings",
    icon: "diamond",
    description:
      "Represent goals with learned embeddings instead of numeric goal IDs alone.",
    inputs:
      "Goal identity, parameters, prerequisites and completion conditions.",
    outputs:
      "Latent goal representations shared by goal prediction, planning and skill selection.",
    evaluation:
      "Generalisation across related goals and usefulness in downstream planning.",
  },
  {
    id: "phase1d",
    phase: 2,
    code: "2C",
    name: "Goal prediction under incomplete information",
    icon: "compass",
    description:
      "Choose useful goals when resource locations or nearby observations are only partly known.",
    inputs:
      "Known inventory, partial world observations and explicit unknown or inaccessible resources.",
    outputs:
      "Goal scores that account for missing information and the need to explore.",
    evaluation:
      "Goal validity, robustness to missing observations and appropriate exploration choices.",
  },
  {
    id: "phase1e",
    phase: 2,
    code: "2D",
    name: "Multi-encoder goal prediction",
    icon: "compass",
    description:
      "Compare seven state encoders with the Phase 2A baseline on the same progression examples.",
    inputs:
      "Carried inventory, storage, observed world, vitals, milestone history, previous outcomes and requested objective.",
    outputs:
      "Goal and blocked scores plus experimental feasibility and expected progress estimates.",
    evaluation:
      "Compare held-out goal selection, difficult decisions, partial observations and live Minecraft evidence.",
  },
  {
    id: "phase1f",
    phase: 2,
    code: "2E",
    name: "Candidate scoring",
    icon: "diamond",
    description: "Score each goal using a shared state and candidate network.",
    inputs:
      "State, item embeddings, recipe quantities, prerequisites and requested amounts.",
    outputs:
      "A shared score for each candidate, a blocked score and legal ranking.",
    evaluation:
      "Compare ambiguous choices and raw calibration against 2A on the same dataset.",
  },
  ...(Object.keys(memoryStages) as MemoryStage[])
    .map((id) => {
      const metadata = workspacePhase(id);
      const [name, description] = memoryStages[id];
      return {
        ...metadata,
        id,
        code: metadata.phase + id.slice(-1).toUpperCase(),
        name,
        description,
      };
    })
    .sort((a, b) => a.phase - b.phase),
  {
    id: "phase4b",
    phase: 7,
    code: "7A",
    ...roleStages.phase4b,
    icon: "experience_bottle",
    inputs:
      "Current objective, goal probabilities, memory, plan, local map, perception, player state and inventory. Missing encoder outputs have explicit presence flags.",
    outputs:
      "One score for each player network, 8A through 8L. Choose the highest-ranked available skill and pass it the task context.",
    evaluation:
      "Check held-out decisions by input type. Compare task completion and survival in 7B.",
  },
  {
    id: "phase4r",
    phase: 7,
    code: "7B",
    ...roleStages.phase4r,
    icon: "compass",
    inputs:
      "The 7A selector, frozen player skills, current goal, inventory, player state, perception, memory and plan.",
    outputs:
      "A separate selector checkpoint trained on outcomes from one scenario or a mixed course.",
    evaluation:
      "Compare goal completion, survival and mean reward. Evaluate the saved candidate on fresh seeds.",
  },
  {
    id: "phase3a",
    phase: 8,
    code: "8A",
    name: "Primitive motor skills",
    icon: "stick",
    description:
      "Train one independent NEAT population through 96 motor lessons and examinations.",
    inputs:
      "Movement objectives, camera errors, velocity, surface, control history and local depth.",
    outputs:
      "Forward, back, left, right, jump, sprint, sneak, yaw delta and pitch delta.",
    evaluation:
      "Verified motion, stopping and landing accuracy, alignment, retention and held-out mastery.",
  },
  {
    id: "phase3b",
    phase: 8,
    code: "8B",
    name: "Locomotion",
    icon: "leather_boots",
    description:
      "Train one NEAT population through 48 lessons in navigation, terrain, precision, swimming and recovery.",
    inputs:
      "Player pose, nearby terrain, target coordinates and exploration requests.",
    outputs:
      "Learned player movement controls, ordered route completion and exploration coverage, with independent Phase 8B checkpoints.",
    evaluation:
      "Held-out route success, completion time, path efficiency, falls, collision steps, damage and explored regions.",
  },
  {
    id: "phase3c",
    phase: 8,
    code: "8C",
    name: "Targeting and mining",
    icon: "iron_pickaxe",
    description:
      "Train one NEAT population across 48 lessons in targeting, mining and resource extraction.",
    inputs:
      "Requested material, local visibility, pose, hotbar tools, durability, hazards and extraction progress.",
    outputs: "Movement, aim, hotbar selection, digging and cancellation.",
    evaluation:
      "Acquisition time, correct tool use, confirmed blocks, drops collected, damage and held-out success by material and environment.",
  },
  {
    id: "phase3d",
    phase: 8,
    code: "8D",
    name: "Combat",
    icon: "iron_sword",
    description:
      "Train C0–C35 combat skills against passive, neutral, melee, ranged, explosive and mixed mobs with varied weapons and armor.",
    inputs:
      "Observed opponents, health, equipment, terrain and a combat objective.",
    outputs: "Attack, defence and flee skills through normal player actions.",
    evaluation:
      "Encounter wins, kills, damage taken, population reward and evolved NEAT fitness.",
  },
  {
    id: "phase3e",
    phase: 8,
    code: "8E",
    name: "Crafting",
    icon: "crafting_table",
    description:
      "Learn to turn available ingredients into requested items, including recipes that require a crafting table.",
    inputs:
      "Requested recipe and quantity, inventory counts, available crafting grid and nearby workstations.",
    outputs:
      "Crafting actions and a structured skill outcome with produced items, consumed ingredients, duration and failure reason.",
    evaluation:
      "Correct recipe and quantity, ingredient use, workstation choice, success rate and recovery from missing requirements.",
  },
  {
    id: "phase3f",
    phase: 8,
    code: "8F",
    name: "Placement and construction",
    icon: "grass_block",
    description:
      "Place functional blocks, repair structures and build shelters and crossings.",
    inputs:
      "Target position and face, selected item, inventory, player pose and reachable nearby blocks.",
    outputs:
      "Placement and movement controls with verified world and inventory changes.",
    evaluation:
      "Correct placement and orientation, valid item use, unintended changes, success rate and action cost.",
  },
  {
    id: "phase3g",
    phase: 8,
    code: "8G",
    name: "Containers and smelting",
    icon: "furnace",
    description:
      "Learn to move items through containers and turn raw resources into useful materials with a furnace.",
    inputs:
      "Requested items and quantities, player and container inventories, furnace state, fuel and workstation access.",
    outputs:
      "Open, store, retrieve and smelt actions with verified inventory and furnace state changes.",
    evaluation:
      "Correct item transfers and smelting output, fuel use, missing-resource failures, completion time and recovery.",
  },
  {
    id: "phase3h",
    phase: 8,
    code: "8H",
    name: "Item and fluid use",
    icon: "water_bucket",
    description:
      "Use consumables, operate gates, levers and tables, and collect or place water.",
    inputs: "Held item, hunger, target face and fluid state.",
    outputs: "Consume, activate, fill and pour.",
    evaluation: "Verify inventory, window, block and source changes.",
  },
  {
    id: "phase3i",
    phase: 8,
    code: "8I",
    name: "Survival and recovery",
    icon: "apple",
    description:
      "Escape water and pits, detour around hazards and recover hunger and health in sequence.",
    inputs: "Terrain, velocity, oxygen, health, hunger and held item.",
    outputs: "Movement, equipment selection and consumption.",
    evaluation: "Reach safe ground without damage or verify recovery.",
  },
  {
    id: "phase3j",
    phase: 8,
    code: "8J",
    name: "Local search and pickup",
    icon: "compass",
    description:
      "Search for specified drops around obstacles and recover scattered supplies using sightings.",
    inputs: "Visible drops, pose, geometry and inventory changes.",
    outputs: "Search turns and approach controls.",
    evaluation: "Verify pickup in the player inventory.",
  },
  {
    id: "phase3k",
    phase: 8,
    code: "8K",
    name: "Entity interaction",
    icon: "bucket",
    description:
      "Track, feed and lead livestock, milk cows, shear sheep and gather wool.",
    inputs: "Relative entity position, reach, alignment and held item.",
    outputs: "Move, aim and use the held item on an entity.",
    evaluation:
      "Verify alignment, animal movement, feeding and recovered milk or wool.",
  },
  {
    id: "phase3l",
    phase: 8,
    code: "8L",
    name: "Vehicle traversal",
    icon: "oak_planks",
    description:
      "Launch and board boats, steer through channels, dock and return to shore.",
    inputs:
      "Player and vehicle pose, water, mounting state and shore position.",
    outputs: "Launch, mount, dismount and movement controls.",
    evaluation:
      "Check boat identity, server-confirmed waypoints, dismounting and landing.",
  },
  {
    id: "phase9",
    phase: 9,
    code: "9",
    ...roleStages.phase9,
    icon: "nether_bricks",
    inputs:
      "Trained components and controlled scenarios, including Nether-only and End-only tasks.",
    outputs:
      "Integrated stage curricula, scenario outcomes and component-level failure evidence.",
    evaluation:
      "Scenario success, cross-component compatibility and regressions across earlier skills.",
  },
  ...curriculum.map((s, i) => ({
    id: s.id,
    code: s.code,
    name: s.name,
    phase: 9,
    icon: (
      [
        "book",
        "compass",
        "oak_log",
        "crafting_table",
        "barrel",
        "apple",
        "shield",
        "ender_pearl",
        "ender_eye",
        "grass_block",
        "netherrack",
        "ender_eye",
        "end_stone",
        "dragon_egg",
      ] as const
    )[i],
    description: s.lessons.map((l) => l.name).join(" · "),
    inputs: "Frozen phase generalists and a controlled scenario",
    outputs: "Verified milestones and execution traces",
    evaluation: "Task completion, survival and regression checks",
  })),
  {
    id: "phase10",
    phase: 10,
    code: "10",
    ...roleStages.phase10,
    icon: "dragon_egg",
    inputs:
      "Integrated perception, skills, arbitration, maps, memory, world model and planner.",
    outputs:
      "A new selector checkpoint from episode rewards. The original selector, input models and player skills stay frozen.",
    evaluation:
      "Check rollout reward, completion and survival. Evaluate the candidate separately on held-out scenarios.",
  },
  {
    id: "phase11",
    phase: 11,
    code: "11",
    name: "Sticking point detection",
    icon: "furnace",
    description:
      "Identify repeated failures or delays and trace them to the training section responsible.",
    inputs:
      "Performance data from all training sections, including skill outcomes, curriculum failures, full-game traces and speedrun splits.",
    outputs:
      "A diagnosis and a recommendation for which section to retrain, from perception through speedrunning.",
    evaluation:
      "Failure attribution, improvement after retraining and absence of regressions in other components.",
  },
  {
    id: "phase12",
    phase: 12,
    code: "12",
    name: "Speedrunning",
    icon: "golden_boots",
    description:
      "Once agents consistently beat the game, minimise the time from the first playable tick to the win event.",
    inputs:
      "A reliable full-game agent, fresh survival worlds and verified progression timestamps.",
    outputs:
      "A policy trained on finish time alone, with Nether, End, dragon and finish splits.",
    evaluation:
      "Compare best and median finish times. Keep at least nine wins in the last ten attempts to continue speed training.",
  },
] as const satisfies readonly TrainingStage[];

export type TrainingStageId = (typeof trainingStages)[number]["id"];

// Presentation order only. Persisted stage IDs still identify the original trainers.
export const sections = {
  inputs: { name: "Vision, perception & state", label: "1A–1H", phases: [1] },
  goals: {
    name: "Goals & Planning",
    label: "Phases 2–4",
    phases: [2, 3, 4],
  },
  memory: { name: "Memory", label: "Phases 5–6", phases: [5, 6] },
  arbitration: { name: trainingPhases[7], label: "7A–7B", phases: [7] },
  skills: { name: trainingPhases[8], label: "Phase 8", phases: [8] },
  loop: {
    name: "Training loop",
    label: "Phases 9–12",
    phases: [9, 10, 11, 12],
  },
} as const;
export function workspaceSection(id: MemoryStage) {
  return trainingGroups[workspacePhase(id).phase].section === sections.memory
    ? sections.memory
    : sections.goals;
}

export const trainingSections = Object.values(sections);

type Stage = (typeof trainingStages)[number];
export const trainingGroups = trainingPhases.map((name, phase) => {
  const section = trainingSections.find((s) =>
    s.phases.some((p) => p === phase),
  );
  const stages = trainingStages.filter((stage) => stage.phase === phase);
  const single = section?.phases.length === 1;
  return {
    phase,
    section,
    stages,
    name,
    parent: single ? undefined : section?.name,
    label: single ? section.label : `Phase ${phase}`,
  };
});

// phase4b without any parameters remains the saved link for pre-training.
// Older arena and agent setup links belong to the physical workspace.
export function trainingDestination(params: URLSearchParams) {
  const id = params.get("stage");
  const requested = params.get("arena") ?? "";
  const arena = isArbitration(requested)
    ? requested
    : id === "phase4a" || id === "phase4c"
      ? id
      : undefined;
  const model = params.get("selector");
  const selector = model && /^[0-9a-f-]{36}$/i.test(model) ? model : undefined;
  const configure = params.get("configure") === "1" || !!selector;
  if (id === "phase4r" || (id && isArbitration(id) && (arena || configure))) {
    return { id: "phase4r", arena, configure, selector };
  }
  return { id };
}

export function trainingGroup(stage: Stage) {
  return trainingGroups[stage.phase];
}

// Only convert controller identifiers for display. Preserve lesson and session suffixes.
const byId = new Map<string, string>(
  trainingStages.map(({ id, code }) => [id, code]),
);
export function stageCode(value: string) {
  if (/^4[ABC](?:\.|$)/.test(value)) return "7" + value.slice(1);
  return value.replace(
    /^(?:phase)?(\d+[a-z]?)\b/i,
    (original, id: string) => byId.get("phase" + id.toLowerCase()) ?? original,
  );
}

// Historical arena IDs identify exercise suites within 7B.
export function curriculumCode(value: string) {
  return /^4[ABC](?:\.|$)/.test(value)
    ? "Arena " + value.slice(1)
    : stageCode(value);
}

export function originalPhase(stage: Stage) {
  return parseInt(stage.id.slice("phase".length), 10);
}

// Preserve searches people used before the dashboard labels changed.
export function previousStageNames(stage: Stage) {
  if (stage.phase === 7)
    return "skill arbitration " + (stage.code === "7A" ? "supervised pre-training" : "");
  if (stage.phase === 8) return "player skills";
  if (stage.phase === 9) return "curriculum integration";
  if (stage.phase === 10) return "end-to-end learning end-to-end reinforcement learning";
  return "";
}

// A code search should never match a description or another phase's prefix.
export function matchesPhase(stage: Stage, query: string) {
  const match = /^(?:phase\s*)?(\d+)([a-z]?)$/i.exec(query);
  if (!match) return undefined;
  return match[2]
    ? stage.code === (match[1] + match[2]).toUpperCase()
    : stage.phase === Number(match[1]);
}
