# Goals & Planning and Memory

The Architecture map and Training overview group these stages by purpose.

| Section | Dashboard phases | Saved trainer IDs |
| --- | --- | --- |
| Goals & Planning | 2 Goals, 3 Predictive world model, 4 Hierarchical planner | `phase1a`, `phase1c`–`phase1f`, `phase7a`–`phase7f`, `phase8a`–`phase8g` |
| Memory | 5 Spatial intelligence, 6 Memory systems | `phase5a`–`phase5f`, `phase6a`–`phase6f` |

Phases 3–6 use the same observer, sessions and optional shared checkpoint. The observer continues to calculate candidate plans in the background. Memory displays the map, recall and semantic knowledge. Goals & Planning contains the objective, prediction, simulation and execution controls.

## Try an observation

1. Start a managed Minecraft agent. Include `self.inventory`, `self.pose` and `world.game` for planning. Enable `world.blocks` for instrumented block observations, `self.vitals` for health and hunger, and `ui.window` for opened storage.
2. In **Memory**, select a live agent and optionally a previous compatible session or shared model. Choose **Observe live**. Observation alone dispatches no actions. The service checks up to eight agents every 500 ms and skips busy observers.
3. Inspect locations, paths and frontiers. Pin a location for a future return or explore past experiences and recipes. Observation continues after leaving the page. **Stop observing** is available in both workspaces.
4. Open **Goals & Planning → Hierarchical planner**. Check the selected session, choose an objective such as `wood`, `stone-pick`, `item:iron_ingot`, `return_waypoint` or `survival_complete`, then choose **Generate / replan**. Quantities apply to items. Milestones have their own requirements. The P0–P10 presets fill the form using the current world. They do not create fixtures or establish benchmark scores.
5. Expand candidates for dependencies, missing skills, predicted outcomes and the simulation stopping condition. Adjust the weights or retry budget to compare alternatives. No checkpoint is required.

### Preview controls

**Start mining pilot** permits real block changes in an active Mineflayer preview. The pilot only dispatches supported mining steps with fresh evidence in the current dimension. It stops for high risk, missing observations, unsupported actions, exhausted retries or an unconfirmed result. A successful break requires a subsequent inventory gain. The service allows two seconds for delayed pickup. Pause and stop prevent subsequent dispatches. An accepted action can finish.

Travel, crafting, storage, smelting and long-horizon milestones are recommendations. Their controllers remain blocked. A complete dependency list does not demonstrate autonomous survival. No pilot starts automatically on service restart.

## Data and isolation

- Phase 5 keeps a sparse 33 × 17 × 33 local map. Missing blocks remain unknown. Distinct locations are scoped to a dimension. The graph records observed directed movement. Routes and frontier scores are suggestions, with no guarantee of traversability.
- Phase 6 keeps 128 working events, 4,096 locations, 8,192 edges and up to 10,000 attempts per session. SQLite stores snapshots, episodes and aggregate outcomes. Rare outcomes, deaths and verified progress receive higher retention priority. Pilot attempts are also written to `planner-experiences.jsonl` in the run directory.
- Reset episodes clear working state. Independent sessions start empty. Continuing a saved preview requires explicit selection, the same world generation, backend, input profile and agent slot in another preview. Generated usernames include the run prefix, so the slot identifies the agent across previews. Previous locations and experiences are historical evidence. Live inventory and accessible containers must be observed again.
- Phase 3 estimates success, failure cause, time, risk, progress, inventory change, health, hunger and utility. Estimates can use prior verified attempts or a selected checkpoint. Simulation accumulates up to five predictions and stops at unsupported steps, risk above 0.75 or cumulative uncertainty above 0.95. It is an approximation using the current observations.
- Phase 4 expands recipes, material substitutes, storage, tools, workstations and milestone requirements. Search compares up to eight candidates with a depth limit of 32 and a budget of 2,000 expansions. It reserves ingredients, reuses workstations and respects batch sizes. Unsupported prerequisites remain visible. The learned score blends predicted first-step utility with the deterministic score.

## Train and compare

For **Prepare dataset**, choose spatial, retrieval or retention in Memory. Choose transition, plans or recovery in Goals & Planning. Both sections share the training set list, checkpoints and job history. These families vary the synthetic scenarios. Recorded rows come from selected sessions and completed skill or interaction runs. The importer excludes held-out trials, evaluation runs, interrupted and unconfirmed outcomes. It deduplicates linked attempts. Missing labels are masked. The importer needs usable records from at least four world generations for separate training, validation, test and OOD partitions. A held-out world alone does not guarantee a different terrain distribution. Hybrid datasets add synthetic examples only to training.

Choose a dataset, device, seed, epochs and one or three models. Training uses PyTorch. The shared model combines 5³ occupancy patches, two neighbour aggregation layers, a 128-unit GRU, retrieval over up to eight earlier examples, two four-head attention layers, a 256-unit prediction backbone and a utility head. Ensemble spread contributes to the uncertainty estimate. Heads without training labels fall back to historical estimates. Inspect target counts in `config.json`, split coverage in `dataset.json` and held-out metrics in `evaluation.json`. Artifacts live under `memory-models/<job-id>/output` in the artifact directory.

For a structured Phase 2 goal model, an optional `memory-train.jsonl` next to the progression dataset links frozen representations. Each row contains the one-based `train_line`, the dataset's `train_hash`, the memory checkpoint UUID in `model` and 128 finite values in `features`. Only use features from the corresponding observation before the attempt. The training loader verifies the split hash, line uniqueness and encoder identity. Augmented examples discard the reading. Models trained without a link keep their existing input dimensions. Select the matching memory and goal checkpoints together for live inference.

Compare the history-only planner and learned planner on the same held-out worlds before enabling any pilot. Check success calibration, Brier score against the constant baseline, cost error, retrieval recall, missing target coverage and verified progress. Synthetic results only exercise the training pipeline.

## Checks

Run `npm test`, `python -m unittest discover -s tests -p "*_test.py"` and `npm run build`. The planning integration test uses an in-memory store and a simulated worker. Live Minecraft performance needs a separate preview trial.
