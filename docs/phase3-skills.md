# Phase 3 player skills

Each phase from 3A through 3L trains one generalist. Use the six training tabs to launch a Full Run, review Performance, inspect Architectures, continue Checkpoints, run a frozen Evaluation or change Settings. Each phase has an independent population. The 3D generalist uses the [PvP curriculum](combat-evolution.md) and its existing checkpoints.

Outside combat, use the first network ID in the phase as its stable identifier. The API defaults to `generalist: true`. Other task IDs identify exercises within a phase. 3A uses the [96-lesson motor curriculum](phase3a-motor.md) and 3B uses the [48-lesson locomotion curriculum](locomotion-training.md). 3E through 3L each have [48 player lessons](player-lessons.md), including six examinations. The input and output names stay fixed within a phase.

Full Run starts at the selected lesson. The default generalist gates are 80% for lessons and 85% for examinations. The paired previous-lesson check allows a decline of 10 percentage points by default. Set `continueMixed` on a run starting at lesson zero to continue after all lessons qualify. Scored scenarios and held-out scenarios then cycle through the curriculum independently. Pause or cancel to stop mixed practice.

## Shared training components

The [course definitions](../packages/core/src/skill-course.ts) supply lesson names, module boundaries, version handling, trial limits and promotion gates to the controller and dashboard. All phases use the [training workspace](../apps/dashboard/components/skill-training.tsx). Settings and lesson limits apply to the selected population. For the lesson-based API, an optional `lessonGenerations` array must cover the entire track, including lessons before the starting step.

The [workspace hook](../apps/dashboard/components/use-training-workspace.ts) loads plans and checkpoint history, cancels stale requests and locks actions across tabs. Use [training controls](../apps/dashboard/components/training-controls.tsx) for settings, panels, history, progress, cards and plan actions. The [tab layout](../apps/dashboard/components/combat-tabs.tsx) supplies the architecture view to every phase.

The [Full Run controller](../apps/control/src/full-run.ts) coordinates polling, persistence, pause, resume, cancellation and shutdown. Each phase supplies its own plan format, progression rules and response to failure. The [episode loop](../apps/control/src/training-episodes.ts) and learner use the same population batch calculation. They preserve episode numbering across resumes and retry the same batch after an invalid setup. The [commit journal](../apps/control/src/combat-commit.ts) protects the checkpoint and trial logs together. Its existing file name stays unchanged for compatibility. [Recovery](../apps/control/src/recovery.ts) checks plan ownership before attaching a replacement worker.

The [practice scheduler](../packages/core/src/skill-sampling.ts) excludes held-out and frozen trials. In new lesson plans, two of every ten scored layouts rotate through earlier practical lessons and one prioritises a weak exercise. A failed review can prioritise its weakest recorded exercise when training resumes. Mixed practice uses its own cycle. Existing plans keep their previous schedules. Combat can revisit a weak encounter on the second scored layout every fourth generation, outside duels.

The [registry](../packages/agents/src/registry.ts) associates each run with its own population. The [policy and trainer](../packages/agents/src/neat-runtime.ts) share assignment, reward accounting, episode completion and inspection. The [NEAT population](../packages/agents/src/neat-learning.ts) handles evolution, resume, transfer, recall, frozen candidates and legacy population recovery. Phase implementations supply inputs, actions, behaviour measurements and checkpoint metadata.

The [review sequence](../packages/core/src/neat-review.ts) replays saved scores, requests the next missing panel, selects the highest screen score and pools both confirmations. The 95% Wilson interval is descriptive because trials share layouts. Lesson plans can require module scores and retention checks before promotion. Combat retains its ordered stages, duels, opponent league and separate rules for retesting a drop and scheduling extra practice. See [the shared regression tests](../tests/full-run.test.ts) when changing these rules.

## 3C targeting, mining and extraction

The [lesson catalogue](../packages/core/src/skill-course.ts) and [scenario generator](../packages/core/src/mining-fixtures.ts) define 48 lessons. Each group ends with an examination drawn from its preceding 15 lessons.

- **T01 to T16** cover aim, movement, height, distance, distractors, obstructions, local search and reacquisition. Search tasks expose the last visible position once a target has been seen.
- **M01 to M16** cover harvesting by hand, choosing a hotbar slot, tool durability and replacement across wood, soils, stone, ores, Nether and End materials, foliage and other blocks. The model can interrupt a dig. The server must confirm removal.
- **E01 to E16** require block removal and inventory recovery for trees, layered and irregular deposits, cliffs, buried seams, tunnels, water, falling gravel, lava crossings and scattered resources.

The controller varies layouts, materials and hotbar contents by scenario. Batches for the same scenario share a setup. The Performance tab breaks down results by material, environment and held-out status. These are bounded Minecraft arenas. Nether and End blocks appear in themed cells within the interaction world.

The tool replacement lesson requires an updated ViewerGuard plugin for initial item durability. Install the plugin and restart the managed services during a maintenance window. Preserve any paused training checkpoints.

## Full Run outside combat

Select a starting lesson and optionally a saved checkpoint from the same phase. Generations sets the budget per lesson. Use the plan controls to pause, resume or cancel. A paused lesson plan reserves Minecraft until resumed or cancelled.

The controller trains up to three generations initially and extends by up to two while the last two generations average at least two percentage points more training successes than the preceding one. It screens up to three distinct retained population slots on the same four frozen scenarios. The top slot must meet the gate to reach two independent eight-scenario panels. Module and comprehensive exams in 3A, 3B and 3E through 3L use one scenario per covered exercise on each panel. Pooled success on the confirmation panels determines promotion, subject to any module and retention gates. Failure allows further training within budget and ends as unqualified when exhausted. Success transfers the population and recalls the selected genome with fresh scores. After the first promotion, paired evaluations compare the new and previous winners on the previous lesson. The dashboard shows the change in percentage points. Promotion requires passing the retention gate.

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

This example starts the 3C generalist. The API counts steps from zero. A training generation has two scored scenarios and a separate held-out scenario, each using the same layout across all batches. The example schedules 48 trial episodes. Add `sourceRunId` to continue on the same step or transfer the population to a different step. Matching the agent count, population size and seed preserves the trial assignments. A transfer requires a trained champion and resets scores for the new task. With `evaluate` set to true, the generation count is the number of evaluation trials, capped at 88 for motor v2, 42 for travel and player v2, and 40 otherwise. Evaluation never evolves the selected population.

The controller refuses to prepare worlds while another Minecraft worker or active training plan owns the server. Allow existing training to finish before restarting.

## What the networks learn

The [task catalogue](../packages/core/src/phase3.ts) keeps task IDs stable for existing observations, scenario fixtures and saved models. 3E through 3L use the [expanded player catalogue](../packages/core/src/player-lessons.ts). The [arena builder](../packages/core/src/skill-arenas.ts) creates separate survival cells, target positions, equipment, containers and mobs. The 11 non-combat generalists run in the interaction world. They use the shared NEAT engine with task-specific action outputs, relative target and pose features, local depth and feedback about the current interaction. Movement and camera commands can be combined with one inventory or interaction operation. Mineflayer carries out operations such as crafting a specified recipe or transferring a quantity. These lessons teach operation choice and timing. They do not train individual GUI mouse clicks, recipe discovery or long-range planning.

### Phase 3D combat

The general PvP model learns across encounters. Use the combat Full Run to continue its ordered stages, duels and promotion panels. Architecture counts completed training generations separately from partial progress and frozen evaluations.

The [shared NEAT engine](../packages/agents/src/neat-learning.ts) applies the combat evolution operators, diversity archive, species allocation, behavioural signatures, recurrent networks, structural exploration and bounded mutation rates. Combat-specific sensors, seeded edges, scoring bonuses and arena logic remain specific to their tasks.

## Player skill audit

All 12 phase models use NEAT v3. The 11 non-combat networks receive 27 motor features and 18 skill features plus stage-specific observations. Their output heads combine camera control, optional movement and the operations listed below. Success is counted from game feedback. The 3D model uses the combat observation and action schema. Two scored scenarios drive selection and a third measures held-out performance. Adaptive reproduction uses only recent generations of the same network and lesson. Behavioural diversity includes alignment, operation use and changes, task progress, damage, recovery, water and mount state.

| Stage | Skills | Current success evidence or boundary |
| --- | --- | --- |
| 3A | Movement, camera | Stop near the destination or centre the coal block |
| 3B | Terrain, swimming, precision | Reach the marker on solid ground, including narrow landings |
| 3C | Acquisition, mining, extraction | Select ore, break the intended block, or collect verified drops |
| 3D | Melee, ranged, defence, multiple targets | Combat objectives in the PvP curriculum |
| 3E | Crafting | Observe recipe output, with a workstation where required |
| 3F | Placement, construction | Check target blocks and material consumption |
| 3G | Inventory, smelting | Verify equipment, transfers or furnace output |
| 3H | Item and block use, fluids | Verify activation, food or bucket and water state |
| 3I | Environmental survival, recovery | Reach safety without health loss or restore hunger and health |
| 3J | Local search and pickup | Recover a released item using sightings |
| 3K | Entity interaction | Verify tracking, milk, wool, feeding and leading |
| 3L | Vehicle traversal | Confirm boat creation, mounted routes and dry landings |

### Recommended additions

Future extensions include villager trading, farming, portals, dimensional traversal, riding land animals and equipment enhancement. These are proposals. Route planning and strategic selection belong to the existing planning and arbitration layers.

## Evidence and limits

Each non-combat run saves its population, partial generation, innovations, diversity history and random state in `checkpoint.json`. The worker writes trial metrics to `interaction-trials.jsonl`, outcomes and inventory changes to `skill-results.jsonl`, and generation summaries to `evolution.jsonl`. Combat runs retain the combat artifact format. A completed session indicates that the configured trials finished. Evaluate a frozen checkpoint before relying on its behaviour.

These are bounded practice tasks. For example, entity interaction covers cows, sheep, pigs and chickens, vehicle training covers boats, and fluid training uses water. Villager trading, long-range navigation, portal construction and endgame gameplay need further scenarios.

The Progress checklist accepts live survival or adventure observations from the unrestricted Minecraft `survival` pipeline. Simulator, preview, component, arena, setup, existing and evaluation evidence cannot advance it. Older control services do not identify filtered responses, so the page hides their totals. Individual skill metrics remain available in Training and Architecture. The existing survival policy is still a placeholder.
