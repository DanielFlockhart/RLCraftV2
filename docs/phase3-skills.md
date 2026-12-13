# Phase 3 player skills

Every stage from 3A through 3L starts with one generalist population. Use the seven training tabs to launch a Full Run, review Performance, inspect Architectures, continue Checkpoints, run a frozen Evaluation, fine-tune Specialists or change Settings. Combat retains its own PvP curriculum. The earlier movement and interaction sessions remain under Legacy sessions and controls.

For a non-combat generalist, set `generalist` to true and use the first network ID in the stage as its stable identifier. This flag distinguishes the generalist from the first specialist. 3A uses the motor courses and 3B uses locomotion courses. 3E through 3L combine each stage's tasks in one ordered curriculum. The input and output names stay fixed within a stage, including when branching.

Full Run starts at the selected lesson. The default generalist gates are 80% for lessons and 85% for examinations. The paired previous-lesson check allows a decline of 10 percentage points by default. Set `continueMixed` on a run starting at lesson zero to continue after all lessons qualify. Scored scenarios and held-out scenarios then cycle through the curriculum independently. Pause or cancel to stop mixed practice.

## 3C targeting, mining and extraction

The [lesson catalogue](../packages/core/src/generalist.ts) and [scenario generator](../packages/core/src/mining-fixtures.ts) define 48 lessons. Each group ends with an examination drawn from its preceding 15 lessons.

- **T01 to T16** cover aim, movement, height, distance, distractors, obstructions, local search and reacquisition. Search tasks expose the last visible position once a target has been seen.
- **M01 to M16** cover harvesting by hand, choosing a hotbar slot, tool durability and replacement across wood, soils, stone, ores, Nether and End materials, foliage and other blocks. The model can interrupt a dig. The server must confirm removal.
- **E01 to E16** require block removal and inventory recovery for trees, layered and irregular deposits, cliffs, buried seams, tunnels, water, falling gravel, lava crossings and scattered resources.

The controller varies layouts, materials and hotbar contents by scenario. Batches for the same scenario share a setup. The Performance tab breaks down results by material, environment and held-out status. These are bounded Minecraft arenas. Nether and End blocks appear in themed cells within the interaction world.

The tool replacement lesson requires an updated ViewerGuard plugin for initial item durability. Install the plugin and restart the managed services during a maintenance window. Preserve any paused training checkpoints.

## Specialist Full Run

In Specialists, select a saved generalist with a completed generation from the same stage, then select a branch and starting step. The new population gets separate checkpoints. Select one of those checkpoints to continue an existing branch. Generations sets the budget **per remaining step**. The default promotion threshold is 70%. General PvP remains the required starting population for a new 3D branch. Use the plan controls to pause, resume or cancel. A paused plan reserves Minecraft until resumed or cancelled.

The controller trains up to three generations initially and extends by up to two while the last two generations average at least two percentage points more training successes than the preceding one. It screens up to three distinct retained population slots on the same four frozen scenarios. The top slot must meet the gate to reach two independent eight-scenario panels. Pooled success on those panels determines promotion. Failure allows further training within budget and ends as unqualified when exhausted. Success transfers the population and recalls the selected genome with fresh scores. After the first promotion, paired evaluations compare the new and previous winners on the previous lesson. The dashboard shows the change in percentage points. For specialist branches the retention result is diagnostic. Generalists must meet the retention gate.

The API accepts the session fields below except evaluate at POST `/phase3/skills/full-runs`, plus an optional threshold from 0.01 to 1. GET on the same path lists plans, panel scores, checkpoint IDs and qualified population slots. POST to `/phase3/skills/full-runs/:id/:action` with pause, resume or cancel. A qualifying slot can differ from the training champion. Keep its original checkpoint. The manual frozen champion button still evaluates the training champion.

The plan and segment number survive controller restarts. Training commits cover the checkpoint, episode, trial metrics, skill outcomes and completed generation summary. Recovery checks the digest and repairs partial log writes before continuing. Legacy checkpoints remain readable. Interrupted evaluations restart with the same panel settings when retried.

## Sessions

The dashboard posts to `/phase3/skills` through the existing control proxy. A sample session request is shown below.

```json
{
  "network": "3C.1",
  "generalist": true,
  "step": 0,
  "population": 32,
  "agents": 8,
  "generations": 4,
  "seed": 42,
  "ticksPerEpisode": 150,
  "tickMs": 100
}
```

This example starts the 3C generalist. The API counts steps from zero. A training generation has two scored scenarios and a separate held-out scenario, each using the same layout across all batches. The example schedules 48 trial episodes. Add `sourceRunId` to continue on the same step or transfer the population to a different step. Matching the agent count, population size and seed preserves the trial assignments. A transfer requires a trained champion and resets scores for the new task. With `evaluate` set to true, the generation count is the number of evaluation trials, capped at 40. Evaluation never evolves the selected population.

The controller refuses to prepare worlds while another Minecraft worker or active training plan owns the server. Specialist controls become available after the updated controller starts. Allow existing training to finish before restarting.

## What the networks learn

The [specialist catalogue](../packages/core/src/phase3.ts) defines four steps for each optional branch. The [arena builder](../packages/core/src/skill-arenas.ts) creates separate survival cells, target positions, equipment, containers and mobs. The 20 non-combat specialists run in the interaction world. They use the shared NEAT engine with task-specific action outputs, relative target and pose features, local depth and feedback about the current interaction. Movement and camera commands can be combined with one inventory or interaction operation. Mineflayer carries out operations such as crafting a specified recipe or transferring a quantity. These lessons teach operation choice and timing. They do not train individual GUI mouse clicks, recipe discovery or long-range planning.

### Phase 3D fine-tuning

General PvP is the parent model. For 3D.1 (melee), 3D.2 (ranged), 3D.3 (defence) and 3D.4 (multiple targets), select a saved general PvP population under Starting population. The specialist endpoint requires its run ID in `sourceRunId`. A source must be inactive and have a compatible checkpoint with a champion. A failed or interrupted run can still have a usable checkpoint. The launcher inherits the population size, batch size and seed.

A new branch copies the whole population, including topology, weights and innovation history. The combat transfer routine resets task scores, incomplete trial assignments and the champion, even when the encounter is the same. New artifacts belong to the specialist run. After training, select a checkpoint from the same branch to resume, transfer to another step or evaluate the frozen champion. The original general run ID, its generation and the starting generation for the current step remain in the run configuration.

Architecture shows General PvP and its four fine-tunes. Each step is marked trained after one full local generation across its batches. A partial generation is shown separately. Running C8 in the main curriculum never counts as training step 1 of 3D.4. Evaluation runs do not supply training credit.

The four 3D specialist tracks use the existing combat policy, observation schema, trial runner and arena generator with separate populations and encounter schedules. The defence track changes from survival to retreat. Ranged training revisits the bow after the other two equipment lessons. The original combat Full Run continues to own its duels and promotion panels.

The [shared NEAT engine](../packages/agents/src/neat-learning.ts) applies the combat evolution operators, diversity archive, species allocation, behavioural signatures, recurrent networks, structural exploration and bounded mutation rates. Combat-specific sensors, seeded edges, scoring bonuses and arena logic remain specific to their tasks.

## Player skill audit

All 24 policies use NEAT v3. The 20 non-combat networks receive 27 motor features and 18 skill features. Their output heads combine camera control, optional movement and the operations listed below. Success is counted from game feedback. The four 3D populations inherit the combat observation and action schema. Two scored scenarios drive selection and a third measures held-out performance. Adaptive reproduction uses only recent generations of the same network and lesson. Behavioural diversity includes alignment, operation use and changes, task progress, damage, recovery, water and mount state.

| Stage | Networks in ID order | Current success evidence or boundary |
| --- | --- | --- |
| 3A | Movement, camera | Stop near the destination or centre the coal block |
| 3B | Terrain, swimming, precision | Reach the marker on solid ground, including narrow landings |
| 3C | Acquisition, mining, extraction | Select ore, break the intended block, or collect verified drops |
| 3D | Melee, ranged, defence, multiple targets | Combat objectives in the branch encounter schedule |
| 3E | Crafting | Observe recipe output, with a workstation where required |
| 3F | Placement, construction | Check target blocks and material consumption |
| 3G | Inventory, smelting | Verify equipment, transfers or furnace output |
| 3H | Item and block use, fluids | Verify activation, food or bucket and water state |
| 3I | Environmental survival, recovery | Reach safety without health loss or restore hunger and health |
| 3J | Local search and pickup | Recover a released item using sightings |
| 3K | Entity interaction | Collect milk or wool |
| 3L | Vehicle traversal | Launch, board, dismount and return to the bank |

### Recommended additions

Prioritise waypoint travel, traversal recovery, equipment management and exploration without exact targets. Next add adaptive construction, emergency response, trading, farming, portal construction and dimensional traversal. Mounted travel and equipment enhancement can follow. These are proposals. Route planning and strategic selection belong to the existing planning and arbitration layers.

## Evidence and limits

Each non-combat run saves its population, partial generation, innovations, diversity history and random state in `checkpoint.json`. The worker writes trial metrics to `interaction-trials.jsonl`, outcomes and inventory changes to `skill-results.jsonl`, and generation summaries to `evolution.jsonl`. Combat specialists retain the combat artifact format. A completed session indicates that the configured trials finished. Evaluate a frozen checkpoint before relying on its behaviour.

These are bounded practice tasks. For example, entity interaction covers cows and sheep, vehicle training covers boats, and fluid training uses water. Villager trading, long-range navigation, portal construction and endgame gameplay need further scenarios.

The Progress checklist accepts live survival or adventure observations from the unrestricted Minecraft `survival` pipeline. Simulator, preview, component, arena, setup, existing and evaluation evidence cannot advance it. Older control services do not identify filtered responses, so the page hides their totals. Individual skill metrics remain available in Training and Architecture. The existing survival policy is still a placeholder.
