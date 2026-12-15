import type { MemoryStage } from "../../../packages/core/src/planning";
import { trainingStages, type TrainingStageId } from "./training-stages";

type MemoryId = Extract<MemoryStage, `phase${5 | 6}${string}`>;
type Flow = {
  mode: "Automatic" | "Optional model" | "Shared model";
  inputs: string;
  outputs: string;
  evaluation: string;
  uses: { result: string; targets: TrainingStageId[] }[];
  note: string;
};

// Edges use saved trainer IDs. The map resolves their current display codes.
const outcomes: TrainingStageId[] = [
  "phase7a",
  "phase7b",
  "phase7c",
  "phase7d",
  "phase7e",
];
const flows: Record<MemoryId, Flow> = {
  phase5a: {
    mode: "Automatic",
    inputs: "Player position, dimension and fresh block collision shapes.",
    outputs: "A local grid of solid, open and unknown cells.",
    evaluation:
      "Check occupied cells and confirm missing observations stay unknown.",
    uses: [
      { result: "Unknown cells", targets: ["phase5d"] },
      { result: "Local terrain", targets: ["phase5f", "phase4b"] },
    ],
    note: "Enable world.blocks for terrain. The spatial encoder and curriculum skill selector use a 5 × 5 × 5 patch around the player.",
  },
  phase5b: {
    mode: "Automatic",
    inputs:
      "Observed blocks, visible entities, player position and pinned places.",
    outputs: "Locations with a dimension, last sighting and confidence.",
    evaluation: "Check that depleted or stale sources are handled correctly.",
    uses: [
      { result: "Known sources", targets: ["phase8b"] },
      { result: "Landmark distances", targets: ["phase4b"] },
    ],
    note: "The planner considers known supplies and workstations. Curriculum lessons can also use remembered landmarks.",
  },
  phase5c: {
    mode: "Automatic",
    inputs: "Successive player positions, travel time and nearby hazards.",
    outputs: "Directed paths and suggested waypoints for travel.",
    evaluation:
      "Check route cost and whether the observed path reaches the destination.",
    uses: [{ result: "Route suggestions", targets: ["phase8b"] }],
    note: "Travel steps can include waypoints. The preview pilot only mines, so a suggested route does not start movement.",
  },
  phase5d: {
    mode: "Automatic",
    inputs: "Unknown cells, visited paths, distance and nearby danger.",
    outputs: "Up to four nearby exploration targets ranked by score.",
    evaluation:
      "Compare the selected boundary with safer unexplored alternatives.",
    uses: [],
    note: "The map displays these scores. Random survival simulation can use the top frontier when a step lacks a target. The live planner does not use this ranking to drive exploration.",
  },
  phase5e: {
    mode: "Automatic",
    inputs: "Hazard blocks, visible threats and recent health loss.",
    outputs: "Danger by location, with temporary risk fading over time.",
    evaluation: "Check hazard proximity and risk decay after an incident.",
    uses: [
      { result: "Hazards", targets: ["phase5c", "phase5d"] },
      { result: "Target risk", targets: ["phase7d", "phase8b", "phase8d"] },
    ],
    note: "Danger affects route costs, exploration and source selection. The mining pilot pauses when local risk exceeds 75%.",
  },
  phase5f: {
    mode: "Shared model",
    inputs: "A 5 × 5 × 5 occupancy patch and shifted copies of it.",
    outputs:
      "64 spatial features combined with recent history and recalled experience.",
    evaluation:
      "Compare held-out prediction errors with and without terrain information.",
    uses: [{ result: "Terrain features", targets: [...outcomes, "phase8f"] }],
    note: "The shared network learns these features from outcome labels. Use the spatial family for a synthetic test. Recorded skill logs alone lack occupancy patches.",
  },
  phase6a: {
    mode: "Optional model",
    inputs: "Current objective, inventory, recent events and proposed steps.",
    outputs: "Task context and a short history of decision features.",
    evaluation: "Check context after a new observation or episode reset.",
    uses: [
      { result: "Current task", targets: ["phase6d"] },
      { result: "Recent steps", targets: ["phase4b"] },
      { result: "Encoded history", targets: [...outcomes, "phase8f"] },
    ],
    note: "Working memory updates automatically. The shared model can also encode the last eight decision snapshots with a GRU. The retention dataset tests this history, not the retention rules in 6E.",
  },
  phase6b: {
    mode: "Automatic",
    inputs:
      "A mining pilot attempt, its outcome and before-and-after observations.",
    outputs:
      "An episode record with the result, state changes and verification status.",
    evaluation:
      "Check that reported successes have a confirmed inventory gain.",
    uses: [
      { result: "Attempt records", targets: ["phase6e", "phase6d"] },
      { result: "Verified outcomes", targets: outcomes },
    ],
    note: "Passive observation alone does not create attempts. Historical forecasts use verified records for the same skill and item. Training can also import compatible skill logs.",
  },
  phase6c: {
    mode: "Automatic",
    inputs: "The recipe catalogue, material substitutions and milestone rules.",
    outputs: "Ingredients, batch sizes and progression requirements.",
    evaluation: "Compare prerequisites against the progression catalogue.",
    uses: [{ result: "Prerequisites", targets: ["phase8a", "phase8b"] }],
    note: "The planner looks up these rules directly. Playing more episodes does not teach it new recipes.",
  },
  phase6d: {
    mode: "Optional model",
    inputs: "The active objective, proposed step and retained attempts.",
    outputs:
      "Up to eight matches ranked by relevance, verification and recency.",
    evaluation:
      "Inspect retrieved attempts and check recall on held-out examples.",
    uses: [{ result: "Matched attempts", targets: ["phase6f"] }],
    note: "Rules select the matches. With a checkpoint, the model compares their features and reports a learned ranking. Use retrieval for synthetic practice.",
  },
  phase6e: {
    mode: "Automatic",
    inputs:
      "Each saved attempt and previous counts for its item, skill and outcome.",
    outputs:
      "Outcome counts, total durations and a priority for keeping each attempt.",
    evaluation:
      "Check totals and which attempts survive the 10,000-record session limit.",
    uses: [{ result: "Retained attempts", targets: ["phase6d"] }],
    note: "Retention affects recall indirectly. First occurrences, deaths and verified progress get higher priority. The Memory explorer shows counts and average times. Retrieval and prediction read individual attempts, not the summaries.",
  },
  phase6f: {
    mode: "Shared model",
    inputs: "The current decision and up to eight retrieved feature vectors.",
    outputs: "128 memory features produced by attention.",
    evaluation:
      "Measure held-out prediction quality and the effect on downstream decisions.",
    uses: [
      { result: "Fused context", targets: [...outcomes, "phase8f"] },
      {
        result: "Linked goal models",
        targets: ["phase1b", "phase1c", "phase1d", "phase1f"],
      },
      { result: "Optional skill input", targets: ["phase4b"] },
    ],
    note: "The model combines recall with terrain and recent history to predict outcomes. Only structured goal models trained with linked memory features accept the matching checkpoint. Curriculum skill selection can also use these features.",
  },
};

export function memoryFlow(id: TrainingStageId): Flow | undefined {
  return Object.hasOwn(flows, id) ? flows[id as MemoryId] : undefined;
}

export function memorySources(id: TrainingStageId) {
  return trainingStages.filter((stage) =>
    memoryFlow(stage.id)?.uses.some(({ targets }) => targets.includes(id)),
  );
}
