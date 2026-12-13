import {curriculum} from "../../../packages/core/src/curriculum";
import {memoryStages,type MemoryStage} from "../../../packages/core/src/planning";
import type { MinecraftAsset } from "../components/minecraft-icon";

type TrainingStage = {
  id: string;
  phase: number;
  code: string;
  name: string;
  icon: MinecraftAsset;
  description: string;
  inputs: string;
  outputs: string;
  evaluation: string;
};

export const trainingPhases = [
  "Formalised problem",
  "State and goal representations",
  "Vision and perception",
  "Isolated low-level skills",
  "Skill and action arbitration",
  "World mapping and navigation",
  "Memory and long-horizon tasks",
  "World model and outcome prediction",
  "Goal and hierarchical planning",
  "Curriculum integration",
  "End-to-end reinforcement learning",
  "Sticking point detection",
  "Speedrunning",
] as const;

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
    id: "phase1a",
    phase: 1,
    code: "1A",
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
    id: "phase1b",
    phase: 1,
    code: "1B",
    name: "Learned state representations",
    icon: "barrel",
    description:
      "Learn compact inventory and player-state representations for other networks.",
    inputs: "Resource quantities, equipment, inventory slots and player state.",
    outputs:
      "A compressed state representation that preserves information needed for progression.",
    evaluation:
      "Representation size, retained resource thresholds and downstream goal prediction performance.",
  },
  {
    id: "phase1c",
    phase: 1,
    code: "1C",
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
    phase: 1,
    code: "1D",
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
    phase: 1,
    code: "1E",
    name: "Multi-encoder goal prediction",
    icon: "compass",
    description:
      "Compare seven state encoders with the Phase 1A baseline on the same progression examples.",
    inputs:
      "Carried inventory, storage, observed world, vitals, milestone history, previous outcomes and requested objective.",
    outputs:
      "Goal and blocked scores plus experimental feasibility and expected progress estimates.",
    evaluation:
      "Compare held-out goal selection, difficult decisions, partial observations and live Minecraft evidence.",
  },
  {
    id: "phase1f",
    phase: 1,
    code: "1F",
    name: "Candidate scoring",
    icon: "diamond",
    description: "Score each goal using a shared state and candidate network.",
    inputs:
      "State, item embeddings, recipe quantities, prerequisites and requested amounts.",
    outputs:
      "A shared score for each candidate, a blocked score and legal ranking.",
    evaluation:
      "Compare ambiguous choices and raw calibration against 1A on the same dataset.",
  },
  {
    id: "phase2a",
    phase: 2,
    code: "2A",
    name: "Visual feature encoder",
    icon: "ender_eye",
    description:
      "Encode the agent’s first-person images into features for perception and planning.",
    inputs: "Rendered RGB frames from the agent’s own Minecraft client.",
    outputs: "Compact visual features reusable by other networks.",
    evaluation:
      "Feature quality, inference latency and robustness to lighting and viewpoint changes.",
  },
  {
    id: "phase2b",
    phase: 2,
    code: "2B",
    name: "Semantic perception",
    icon: "grass_block",
    description:
      "Identify meaningful blocks, entities and objects from visual observations.",
    inputs:
      "RGB images and visual features; labelled examples for supervised perception.",
    outputs:
      "Semantic labels or segmentation for resources, terrain, structures and threats.",
    evaluation:
      "Per-class accuracy, segmentation quality and generalisation to unseen scenes.",
  },
  {
    id: "phase2c",
    phase: 2,
    code: "2C",
    name: "Spatial perception",
    icon: "stone",
    description:
      "Learn spatial relationships needed to understand reachable terrain and nearby obstacles.",
    inputs: "Instrumented local block shapes and player position.",
    outputs:
      "A 32-dimensional representation of known and occupied cells in a 7 × 7 × 7 grid.",
    evaluation: "Occupancy reconstruction error over known cells.",
  },
  {
    id: "phase2d",
    phase: 2,
    code: "2D",
    name: "Multimodal state fusion",
    icon: "crafting_table",
    description:
      "Combine perception with structured state into a shared representation.",
    inputs: "Available RGB, geometry, inventory, entities, audio and vitals.",
    outputs:
      "A fused state representation with explicit handling of unavailable inputs.",
    evaluation:
      "Reconstruction error, missing-modality robustness and inference cost.",
  },
  {
    id: "phase2e",
    phase: 2,
    code: "2E",
    name: "Entity attention",
    icon: "ender_eye",
    description: "Pool variable visible entity sets with four attention heads.",
    inputs: "Up to 16 visible entities with relative position and dimensions.",
    outputs: "32 features for fusion and estimates of density and distance.",
    evaluation: "Held-out density and distance error.",
  },
  {
    id: "phase2f",
    phase: 2,
    code: "2F",
    name: "Inventory embeddings",
    icon: "barrel",
    description:
      "Share the slot encoder design with Phase 1 state representations.",
    inputs: "Item identities, stack counts and slot indices.",
    outputs: "32 inventory features and reconstructed slot quantities.",
    evaluation: "Held-out slot quantity error.",
  },
  {
    id: "phase2g",
    phase: 2,
    code: "2G",
    name: "Temporal perception",
    icon: "compass",
    description:
      "Apply a GRU to recent fused observations within a single episode.",
    inputs: "One to three timestamped feature vectors from Phase 2D.",
    outputs: "32 temporal features and a prediction of the next observation.",
    evaluation: "Next-frame error on unseen world generations.",
  },
  {
    id: "phase3a",
    phase: 3,
    code: "3A",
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
    phase: 3,
    code: "3B",
    name: "Locomotion",
    icon: "leather_boots",
    description:
      "Train one NEAT population through 48 lessons in navigation, terrain, precision, swimming and recovery.",
    inputs:
      "Player pose, nearby terrain, target coordinates and exploration requests.",
    outputs:
      "Learned player movement controls, ordered route completion and exploration coverage, with independent Phase 3B checkpoints.",
    evaluation:
      "Held-out route success, completion time, path efficiency, falls, collision steps, damage and explored regions.",
  },
  {
    id: "phase3c",
    phase: 3,
    code: "3C",
    name: "Targeting and mining",
    icon: "iron_pickaxe",
    description:
      "Train one NEAT population across 48 lessons in targeting, mining and resource extraction.",
    inputs:
      "Requested material, local visibility, pose, hotbar tools, durability, hazards and extraction progress.",
    outputs:
      "Movement, aim, hotbar selection, digging and cancellation.",
    evaluation:
      "Acquisition time, correct tool use, confirmed blocks, drops collected, damage and held-out success by material and environment.",
  },
  {
    id: "phase3d",
    phase: 3,
    code: "3D",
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
    phase: 3,
    code: "3E",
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
    phase: 3,
    code: "3F",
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
    phase: 3,
    code: "3G",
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
    phase: 3,
    code: "3H",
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
    phase: 3,
    code: "3I",
    name: "Survival and recovery",
    icon: "apple",
    description: "Escape water and pits, detour around hazards and recover hunger and health in sequence.",
    inputs: "Terrain, velocity, oxygen, health, hunger and held item.",
    outputs: "Movement, equipment selection and consumption.",
    evaluation: "Reach safe ground without damage or verify recovery.",
  },
  {
    id: "phase3j",
    phase: 3,
    code: "3J",
    name: "Local search and pickup",
    icon: "compass",
    description: "Search for specified drops around obstacles and recover scattered supplies using sightings.",
    inputs: "Visible drops, pose, geometry and inventory changes.",
    outputs: "Search turns and approach controls.",
    evaluation: "Verify pickup in the player inventory.",
  },
  {
    id: "phase3k",
    phase: 3,
    code: "3K",
    name: "Entity interaction",
    icon: "bucket",
    description:
      "Track, feed and lead livestock, milk cows, shear sheep and gather wool.",
    inputs: "Relative entity position, reach, alignment and held item.",
    outputs: "Move, aim and use the held item on an entity.",
    evaluation: "Verify alignment, animal movement, feeding and recovered milk or wool.",
  },
  {
    id: "phase3l",
    phase: 3,
    code: "3L",
    name: "Vehicle traversal",
    icon: "oak_planks",
    description: "Launch and board boats, steer through channels, dock and return to shore.",
    inputs:
      "Player and vehicle pose, water, mounting state and shore position.",
    outputs: "Launch, mount, dismount and movement controls.",
    evaluation:
      "Check boat identity, server-confirmed waypoints, dismounting and landing.",
  },
  {
    id: "phase4a",
    phase: 4,
    code: "4A",
    name: "Rule-based arbitration",
    icon: "shield",
    description:
      "Establish emergency priorities before learning which skills to invoke.",
    inputs:
      "Available skills, active goal, burning, drowning, starvation and immediate threats.",
    outputs:
      "A baseline skill selection that prioritises urgent survival actions.",
    evaluation:
      "Emergency response time, survival and correct precedence over routine tasks.",
  },
  {
    id: "phase4b",
    phase: 4,
    code: "4B",
    name: "Learned arbitration",
    icon: "experience_bottle",
    description:
      "Learn which skill or combination of skills should run at each decision point.",
    inputs:
      "Current goal, state, available skills and their estimated outcomes.",
    outputs:
      "Ranked skills and invocation decisions, calling each network only as often as needed.",
    evaluation:
      "Goal progress, emergency handling, unnecessary skill switches and network call cost.",
  },
  {
    id: "phase4c",
    phase: 4,
    code: "4C",
    name: "Skill interruption and resumption",
    icon: "red_bed",
    description:
      "Interrupt a task for an urgent event, then resume the original goal when safe.",
    inputs:
      "Active skill, goal context, progress and new threat or survival events.",
    outputs:
      "Interrupt, fight or flee, and resume decisions that retain task context.",
    evaluation:
      "Safe interruption, successful resumption and progress retained after threats.",
  },
  ...(Object.keys(memoryStages) as MemoryStage[]).map(id=>{
    const phase=Number(id[5]);
    const [name,description]=memoryStages[id];
    return {id,phase,code:id.slice(5).toUpperCase(),name,description,icon:(["compass","book","ender_pearl","ender_eye"] as const)[phase-5],
      inputs:["Selected pose, world and terrain observations","Recent states, skill results, landmarks and task context","Candidate skill, current state and retrieved experiences","Objective, known inventory, skill capabilities and predicted outcomes"][phase-5],
      outputs:["Local cells, persistent locations, waypoint graph and risk","Task history, relevant experiences and memory features","Predicted changes, risk, duration, feasibility and uncertainty","Ranked steps with requirements, predicted outcomes and execution evidence"][phase-5],
      evaluation:["Recall, path cost, coverage and stale observations","Retrieval quality, capacity and retention","Held-out prediction error and calibration","Prerequisite checks, recovery, utility and completion"][phase-5]
    }
  }),
  {
    id: "phase9",
    phase: 9,
    code: "9",
    name: "Curriculum integration",
    icon: "nether_bricks",
    description:
      "Combine components in staged scenarios so failures can be isolated before full-game runs.",
    inputs:
      "Trained components and controlled scenarios, including Nether-only and End-only tasks.",
    outputs:
      "Integrated stage curricula, scenario outcomes and component-level failure evidence.",
    evaluation:
      "Scenario success, cross-component compatibility and regressions across earlier skills.",
  },
  ...curriculum.map((s,i)=>({id:s.id,code:s.code,name:s.name,phase:9,icon:(["book","compass","oak_log","crafting_table","barrel","apple","shield","ender_pearl","ender_eye","grass_block","netherrack","ender_eye","end_stone","dragon_egg"] as const)[i],
    description:s.lessons.map(l=>l.name).join(" · "),inputs:"Frozen phase generalists and a controlled scenario",outputs:"Verified milestones and execution traces",evaluation:"Task completion, survival and regression checks"})),
  {
    id: "phase10",
    phase: 10,
    code: "10",
    name: "End-to-end reinforcement learning",
    icon: "dragon_egg",
    description:
      "Fine-tune the combined architecture through full-game reinforcement learning.",
    inputs:
      "Integrated perception, skills, arbitration, maps, memory, world model and planner.",
    outputs:
      "Updated policies and checkpoints from complete progression attempts, with slower updates to pretrained skills.",
    evaluation:
      "Game completion rate, completion time, reward, survival and retained skill performance.",
  },
  {
    id: "phase11",
    phase: 11,
    code: "11",
    name: "Sticking point detection",
    icon: "furnace",
    description:
      "Identify repeated failures and time losses during curriculum integration, end-to-end learning and speedrunning.",
    inputs:
      "Curriculum failures, full-game progression traces, skill outcomes and speedrun splits.",
    outputs:
      "Failure classifications and targeted retraining recommendations for all three stages.",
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
