# Phase 3 player skills

Each phase from 3A through 3L trains one generalist. Use the six training tabs to launch a Full Run, review Performance, inspect Architectures, continue Checkpoints, run a frozen Evaluation or change Settings. Each phase has an independent population. The 3D generalist uses the [PvP curriculum](combat-evolution.md) and its existing checkpoints.

Outside combat, use the first network ID in the phase as its stable identifier. The API defaults to `generalist: true`. Other task IDs identify exercises within a phase. 3A uses the [96-lesson motor curriculum](phase3a-motor.md) and 3B uses the [48-lesson locomotion curriculum](locomotion-training.md). 3E through 3L each have [48 player lessons](player-lessons.md), including six examinations. Inputs stay fixed within a phase. All 12 phases use the same ordered set of [43 NEAT action nodes](../packages/core/src/neat-actions.ts).

Full Run starts at the selected lesson. The default generalist gates are 80% for lessons and 85% for examinations. Training stays on the selected lesson after a review, including when a candidate qualifies. **Previous lesson** and **Next lesson** move the population after the current segment finishes. Skipping a lesson does not qualify it. At the final lesson, **Start mixed practice** switches to ongoing practice. **Previous lesson** returns to the final lesson. Pause or cancel to stop training.

## Retention and controls

The retention table compares a frozen candidate with a saved champion using the same layouts. Non-combat reviews rotate through earlier qualifications, even when the current lesson fails its screen. A decline of more than ten percentage points by default triggers a second comparison on new layouts. A confirmed decline queues extra scored practice with the saved champion available for recall. A later successful comparison clears the flag. The first failed comparison still blocks qualification for that review. Confirmed weak skills get priority, with every fourth review reserved for rotation. Cumulative exams also check the previous qualified lesson and earlier module exams before qualification. Mixed practice checks retention every three generations when champions are available.

Use **Agents per batch** to schedule a change or cancel the pending request. The current worker and any review keep their original batch size. A new training block can apply the requested size after a complete generation. Population size and generation count stay fixed. Episode numbers can change because they count batches. Duel batches must be even and divide the population.

**Performance** shows the latest timed batch, including setup, observation, inference, action application, dispatch spread and late wake-ups. Server tick counts require plugin support. Older workers have no timing samples. Older controllers can show saved retention evidence and will expose new actions after their next normal restart.

## Shared training components

The [course definitions](../packages/core/src/skill-course.ts) supply lesson names, module boundaries, version handling, trial limits and promotion gates to the controller and dashboard. All phases use the [training workspace](../apps/dashboard/components/skill-training.tsx). Settings and lesson limits apply to the selected population. For the lesson-based API, an optional `lessonGenerations` array must cover the entire track, including lessons before the starting step.

The [workspace hook](../apps/dashboard/components/use-training-workspace.ts) loads plans and checkpoint history, cancels stale requests and locks actions across tabs. Use [training controls](../apps/dashboard/components/training-controls.tsx) for settings, panels, history, progress, cards and plan actions. The [tab layout](../apps/dashboard/components/combat-tabs.tsx) supplies the architecture view to every phase.

The [Full Run controller](../apps/control/src/full-run.ts) coordinates polling, persistence, pause, resume, cancellation and shutdown. Each phase supplies its own plan format, progression rules and response to failure. The [episode loop](../apps/control/src/training-episodes.ts) and learner use the same population batch calculation. They preserve episode numbering across resumes and retry the same batch after an invalid setup. The [commit journal](../apps/control/src/combat-commit.ts) protects the checkpoint and trial logs together. Its existing file name stays unchanged for compatibility. [Recovery](../apps/control/src/recovery.ts) checks plan ownership before attaching a replacement worker.

When the previous champion is available for rehearsal, 3A A02 pairs stillness and walking on matched starts. 3C T11 pairs vertical aim with the preceding hidden-corner drill. Both use scored training layouts only. Every fourth generation can revisit another prioritised weakness.

The [practice scheduler](../packages/core/src/skill-sampling.ts) excludes held-out and frozen trials. In new lesson plans, two of every ten scored layouts rotate through earlier practical lessons and one prioritises a weak exercise. A failed review can prioritise its weakest recorded exercise when training resumes. Mixed practice uses its own cycle with targeted corrections on scored layouts. Existing workers finish with their saved settings. Combat can revisit a weak encounter on the second scored layout every fourth generation, outside duels.

The [registry](../packages/agents/src/registry.ts) associates each run with its own population. The [policy and trainer](../packages/agents/src/neat-runtime.ts) share assignment, reward accounting, episode completion and inspection. The [NEAT population](../packages/agents/src/neat-learning.ts) handles evolution, resume, transfer, recall, frozen candidates and legacy population recovery. Phase implementations supply inputs, actions, behaviour measurements and checkpoint metadata.

The [review sequence](../packages/core/src/neat-review.ts) replays saved scores, requests the next missing panel, selects the highest screen score and pools both confirmations. The 95% Wilson interval is descriptive because trials share layouts. Lesson plans can require module scores and retention checks before promotion. Combat retains its ordered stages, duels, opponent league and separate rules for retesting a drop and scheduling extra practice. See [the shared regression tests](../tests/full-run.test.ts) when changing these rules.

## 3C targeting, mining and extraction

The [lesson catalogue](../packages/core/src/skill-course.ts) and [scenario generator](../packages/core/src/mining-fixtures.ts) define 48 lessons. T16 and M16 test all 15 practical exercises in their group on each panel. E16 interleaves all 45 practical exercises, with a 75% minimum for each group on pooled confirmations. Each review records the actual variant and target height. Historical exam scores retain their original sample sizes.

- **T01 to T16** cover aim, movement, height, distance, distractors, obstructions, local search and reacquisition. Search tasks expose the last visible position once a target has been seen.
- **M01 to M16** cover harvesting by hand, choosing a hotbar slot, tool durability and replacement across wood, soils, stone, ores, Nether and End materials, foliage and other blocks. The model can interrupt a dig. The server must confirm removal.
- **E01 to E16** require block removal and inventory recovery for trees, layered and irregular deposits, cliffs, buried seams, tunnels, water, falling gravel, lava crossings and scattered resources.

The controller varies layouts, materials and hotbar contents by scenario. Batches for the same scenario share a setup. The Performance tab breaks down results by material, environment and held-out status. These are bounded Minecraft arenas. Nether and End blocks appear in themed cells within the interaction world.

The tool replacement lesson requires an updated ViewerGuard plugin for initial item durability. Install the plugin and restart the managed services during a maintenance window. Preserve any paused training checkpoints.

## Breadth-first training

Open **Architecture → Player skills → Run Breadth-First Training**. Each server takes the least visited eligible phase assigned to it, then gives that phase a time budget based on progress. The default base is 120 minutes. The dashboard shows the reason and remaining time for each turn. Closing the page does not stop training.

| Evidence | Time with a 120-minute base |
| --- | --- |
| Too little evidence for an adjustment | 2 hours |
| Two consecutive qualifications | 4 hours |
| Three consecutive qualifications, or two at a measured rate of at least one per active hour | 6 hours |
| Success improves by at least 5 percentage points | 3 hours |
| Success improves by at least 10 percentage points | 4 hours |
| Two failed reviews on the same exercise without a 5-point gain | 1 hour of corrective practice |
| On the module exam or the last lesson before it | Up to 4 hours to reach and attempt the exam, keeping any longer productive allocation |
| Mixed practice or continuous combat | 15 minutes, or 30 with a confirmed retention weakness |

The scheduler compares the last two reviews of the same lesson. It uses pooled confirmation results when both reviews reached confirmation and the best screening score otherwise. If these comparisons are unavailable, it compares the latest three complete held-out generations with the preceding three for that lesson or combat stage. It ignores incomplete populations, frozen evaluations and repeated batches when calculating this trend. These measurements affect time allocation only. All qualification and retention tests still apply.

Maintenance takes priority. A measurable improvement earns extra time even after failed reviews. Otherwise repeated failures trigger corrective practice, with previously identified retention weaknesses taking priority for rehearsal. An unresolved weakness prevents a longer allocation for consecutive passes. An exam can extend one turn per visit unless the phase is already correcting repeated failures. Passing the exam releases unused exam time. New evidence at a review or lesson change can adjust the total budget, always counting time already spent. The overall limit is 24 hours per turn. Existing timers from older controllers are preserved through the current visit.

Two distinct retries with the same controller error during a turn suspend that phase. A new review or a change of lesson or stage resets the retry count. A failed score alone never suspends a phase. The server must save and verify its checkpoint before moving on. Other eligible phases keep rotating. Inspect the displayed error and the run logs, correct the problem, then use the button beside the error to return the phase to rotation. If all phases have been suspended, return at least one and select **Resume**. Suspensions persist across restarts.

Each timer counts running workers, including evaluation. World changes, queue time and gaps between workers do not use the budget. At the limit, each server finishes its episode or evaluation panel, verifies the saved population and starts its next phase independently. The loop number increases when every eligible phase has had a turn. Select one parallel phase to train sequentially. Base changes apply to new turns. Changes in parallelism wait for both handoffs and favour the least visited phases.

**Pause** saves both timers. **Resume** continues those turns. **Advance both** or **Next phase** ends the current turns early. **Stop** releases the servers for manual use and keeps the plans for a future start.

During rotation, qualified lessons advance automatically. Combat also advances after completed duel reviews. Unqualified lessons resume on their next turn and final mixed practice continues across loops. Manual controls for changing training are locked while the rotation owns a server.

The primary controller stores the schedule in SQLite. With the local secondary controller on port 4101, phases 3A, 3C, 3E, 3G, 3I and 3K stay on that server. Keep both data directories and their run artifacts together when backing up. Each server saves an additional plan and checkpoint copy under `rotation/<phase>/<timestamp>` in its data directory. A failed verification blocks the switch. Check the displayed error and restore the matching checkpoint before continuing.

## Manual Full Run outside combat

Select a starting lesson and optionally a saved checkpoint from the same phase. Generations sets the initial budget per lesson. Use the plan controls to pause, resume or cancel. A paused lesson plan reserves Minecraft until resumed or cancelled.

A Full Run stays on the selected lesson after a pass or a failure. The generation count controls the initial training schedule. Once the budget is exhausted, each review is followed by another generation and a fresh review. A passing result saves the best qualified champion for that lesson. Only an explicit lesson change moves the population. A skipped lesson remains unqualified. The controller finishes the active training or evaluation block before switching. At the final lesson, the same action starts mixed practice. The legacy `continueMixed` setting no longer triggers a transition.

Use Resume to continue an older plan marked `unqualified`. The controller retries interrupted workers after 30 seconds, resuming from committed progress when available. Frozen evaluations repeat with the same seed. Pause and cancel still take priority.

The controller trains up to three generations initially and extends by up to two while the last two generations average at least two percentage points more training successes than the preceding one. It normally screens up to three distinct retained population slots on four shared frozen scenarios. The top slot must meet the gate to reach two independent eight-scenario panels. Each 3G A01 panel instead tests all nine hotbar slots and records per-slot outcomes. Module and comprehensive exams use one scenario per covered exercise on each panel. Pooled success on the confirmation panels determines promotion, subject to any module and retention gates. When switching lessons, the controller transfers the population and recalls the previously qualified genome when available. After the first promotion, paired evaluations compare the candidate against a saved winner on that winner's lesson. The dashboard shows the change in percentage points. Promotion requires passing the retention gate.

The API accepts the session fields below except evaluate at POST `/phase3/skills/full-runs`, plus an optional threshold from 0.01 to 1. GET on the same path lists plans, panel scores, checkpoint IDs and qualified population slots. POST to `/phase3/skills/full-runs/:id/:action` with `pause`, `resume`, `cancel` or `next-lesson`. A qualifying slot can differ from the training champion. Keep its original checkpoint. The manual frozen champion button still evaluates the training champion.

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

The [task catalogue](../packages/core/src/phase3.ts) keeps task IDs stable for existing observations, scenario fixtures and saved models. 3E through 3L use the [expanded player catalogue](../packages/core/src/player-lessons.ts). The [arena builder](../packages/core/src/skill-arenas.ts) creates separate survival cells, target positions, equipment, containers and mobs. The 11 non-combat generalists run in the interaction world. They use the shared NEAT engine with shared action outputs, relative target and pose features, local depth and feedback about the current interaction. Movement and camera commands can be combined with one inventory or interaction operation. Mineflayer carries out operations such as crafting a specified recipe or transferring a quantity. These lessons teach operation choice and timing. They do not train individual GUI mouse clicks, recipe discovery or long-range planning.

### Phase 3D combat

The general PvP model learns across encounters. Use the combat Full Run to continue its ordered stages, duels and promotion panels. Architecture counts completed training generations separately from partial progress and frozen evaluations.

The [shared NEAT engine](../packages/agents/src/neat-learning.ts) applies the combat evolution operators, diversity archive, species allocation, behavioural signatures, recurrent networks, structural exploration and bounded mutation rates. Combat-specific sensors, seeded edges, scoring bonuses and arena logic remain specific to their tasks.

## Player skill audit

All 12 phase models use NEAT v3. The 11 non-combat networks receive 27 motor features and 18 skill features plus stage-specific observations. The 3D model receives combat observations. Each lesson executes only the actions its rules allow. Success is counted from game feedback. Two scored scenarios drive selection and a third measures held-out performance. Adaptive reproduction uses only recent generations of the same network and lesson. Behavioural diversity includes alignment, operation use and changes, task progress, damage, recovery, water and mount state.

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

Older checkpoints load by action name. Newly added outputs start disconnected and can acquire connections during evolution. The architecture viewer shows all 43 actions, including disconnected ones. Loading or viewing a checkpoint leaves the original file unchanged.

Each non-combat run saves its population, partial generation, innovations, diversity history and random state in `checkpoint.json`. The worker writes trial metrics to `interaction-trials.jsonl`, outcomes and inventory changes to `skill-results.jsonl`, and generation summaries to `evolution.jsonl`. Combat runs retain the combat artifact format. A completed session indicates that the configured trials finished. Evaluate a frozen checkpoint before relying on its behaviour.

These are bounded practice tasks. For example, entity interaction covers cows, sheep, pigs and chickens, vehicle training covers boats, and fluid training uses water. Villager trading, long-range navigation, portal construction and endgame gameplay need further scenarios.

The Progress checklist accepts live survival or adventure observations from the unrestricted Minecraft `survival` pipeline. Simulator, preview, component, arena, setup, existing and evaluation evidence cannot advance it. Older control services do not identify filtered responses, so the page hides their totals. Individual skill metrics remain available in Training and Architecture. The existing survival policy is still a placeholder.
