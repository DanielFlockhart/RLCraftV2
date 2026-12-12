# Phase 3 specialist training

The Architecture page groups 24 specialist populations under 3A–3L. The information button on each group shows its inputs, outputs, steps and recorded runs. Expand a training run's population inspector to compare the champion, species, archive and live topologies. Search accepts skill names, IDs and step names.

Each network has four lessons. The four combat branches require a saved general PvP population to start. Use the individual skill section on its Training page to start a population, continue a checkpoint, transfer to another lesson in that network, or run a frozen evaluation. Step selection is manual. The existing M, L, A, mining and C curricula and their Full Run planners remain available.

## Sessions

The dashboard posts to `/phase3/skills` through the existing control proxy. A sample session request is shown below.

```json
{
  "network": "3C.3",
  "step": 0,
  "population": 32,
  "agents": 8,
  "generations": 4,
  "seed": 42,
  "ticksPerEpisode": 150,
  "tickMs": 100
}
```

The API counts steps from zero. A training generation has two scored scenarios and a separate held-out scenario, each using the same layout across all batches. The example schedules 48 trial episodes. Add `sourceRunId` to continue on the same step or transfer the population to a different step. Matching the agent count, population size and seed preserves the trial assignments. A transfer requires a trained champion and resets scores for the new task. With `evaluate` set to true, the generation count is the number of evaluation trials, capped at 40. Evaluation never evolves the selected population.

The controller refuses to prepare worlds while another Minecraft worker or active training plan owns the server. Specialist controls become available after the updated controller starts. Allow existing training to finish before restarting.

## What the networks learn

The [catalogue](../packages/core/src/phase3.ts) defines every step. The [arena builder](../packages/core/src/skill-arenas.ts) creates separate survival cells, target positions, equipment, containers and mobs. The 20 non-combat specialists run in the interaction world. They use the shared NEAT engine with task-specific action outputs, relative target and pose features, local depth and feedback about the current interaction. Movement and camera commands can be combined with one inventory or interaction operation. Mineflayer carries out operations such as crafting a specified recipe or transferring a quantity. These lessons teach operation choice and timing. They do not train individual GUI mouse clicks, recipe discovery or long-range planning.

### Phase 3D fine-tuning

General PvP is the parent model. For 3D.1 (melee), 3D.2 (ranged), 3D.3 (defence) and 3D.4 (multiple targets), select a saved general PvP population under Starting population. The specialist endpoint requires its run ID in `sourceRunId`. A source must be inactive and have a compatible checkpoint with a champion. A failed or interrupted run can still have a usable checkpoint. The launcher inherits the population size, batch size and seed.

A new branch copies the whole population, including topology, weights and innovation history. The combat transfer routine resets task scores, incomplete trial assignments and the champion, even when the encounter is the same. New artifacts belong to the specialist run. After training, select a checkpoint from the same branch to resume, transfer to another step or evaluate the frozen champion. The original general run ID, its generation and the starting generation for the current step remain in the run configuration.

Architecture shows General PvP and its four fine-tunes. Each step is marked trained after one full local generation across its batches. A partial generation is shown separately. Running C8 in the main curriculum never counts as training step 1 of 3D.4. Evaluation runs do not supply training credit.

The four 3D specialist tracks use the existing combat policy, observation schema, trial runner and arena generator with separate populations and encounter schedules. The defence track changes from survival to retreat. Ranged training revisits the bow after the other two equipment lessons. The original combat Full Run continues to own its duels and promotion panels.

The [shared NEAT engine](../packages/agents/src/neat-learning.ts) applies the combat evolution operators, diversity archive, species allocation, behavioural signatures, recurrent networks, structural exploration and bounded mutation rates. Combat-specific sensors, seeded edges, scoring bonuses and arena logic remain specific to their tasks.

## Evidence and limits

Each non-combat run saves its population, partial generation, innovations, diversity history and random state in `checkpoint.json`. The worker writes trial metrics to `interaction-trials.jsonl`, outcomes and inventory changes to `skill-results.jsonl`, and generation summaries to `evolution.jsonl`. Combat specialists retain the combat artifact format. A completed session indicates that the configured trials finished. Evaluate a frozen checkpoint before relying on its behaviour.

These are bounded practice tasks. For example, entity interaction covers cows and sheep, vehicle training covers boats, and fluid training uses water. Villager trading, long-range navigation, portal construction and endgame gameplay need further scenarios.

The Progress checklist accepts live survival or adventure observations from the unrestricted Minecraft `survival` pipeline. Simulator, preview, component, arena, setup, existing and evaluation evidence cannot advance it. Older control services do not identify filtered responses, so the page hides their totals. Individual skill metrics remain available in Training and Architecture. The existing survival policy is still a placeholder.
