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

The default **Mining only** pilot runs only after you start it in a Mineflayer environment preview. Observing or generating a plan never dispatches an action. Training, evaluation, simulation and Fabric workers reject preview requests.

Choose **Multiple skills**, then **Generate / replan**, to opt into broader preview controls. Check the plan before selecting **Start skill preview**. A pilot can change blocks, move the player, craft, transfer inventory and use a furnace. It attempts at most 32 steps per start. Pause and stop prevent the next dispatch. An accepted action may finish. Restarting the service leaves pilots off.

- Movement follows observed waypoints or approaches a frontier by one level, clear, supported cell at a time. Climbing, swimming, jumping and obstacle detours can require a different controller.
- For an item objective, choose whether to obtain, store or retrieve the requested amount. Transfers use the nearest eligible observed container. A quantity already carried cannot prove a transfer. Make sure the preview world and the container contents can be changed.
- The preview can place a crafting table or furnace, craft one batch and smelt up to eight iron ingots per action. It rejects a furnace that already contains items. An interruption can leave items in the furnace. Inspect the world before resuming.
- Optional Phase 7 arbitration selects between feasible first steps of equally ready plans. It uses the trained selector with deterministic Mineflayer actions. Milestone actions without a controller remain blocked.
- Check fresh inventory changes, movement and placement evidence after dispatch. Missing evidence stops the pilot. Verified outcomes inform goal recovery and update episodic memory. The next step receives fresh forecasts.

## Data and isolation

- Phase 5 keeps a sparse 33 × 17 × 33 local map. Missing blocks remain unknown. Distinct locations are scoped to a dimension. The graph records observed directed movement. Routes and frontier scores are suggestions, with no guarantee of traversability.
- Phase 6 keeps 128 working events, 4,096 locations, 8,192 edges and up to 10,000 attempts per session. SQLite stores snapshots, episodes and aggregate outcomes. Rare outcomes, deaths and verified progress receive higher retention priority. Pilot attempts are also written to `planner-experiences.jsonl` in the run directory.
- Reset episodes clear working state. Independent sessions start empty. Continuing a saved preview requires explicit selection, the same world generation, backend, input profile and agent slot in another preview. Generated usernames include the run prefix, so the slot identifies the agent across previews. Previous locations and experiences are historical evidence. Live inventory and accessible containers must be observed again.
- Phase 3 estimates success, failure cause, time, risk, progress, inventory change, health, hunger and utility. Estimates can use prior verified attempts or a selected checkpoint. Simulation projects inventory, ingredients, health and food for up to five steps. It stops for missing prerequisites, unsupported actions, lethal health loss, cumulative risk above 0.75 or uncertainty above 0.95. New models use validation error and ensemble spread to estimate uncertainty. This remains an approximation of the world.
- Phase 4 expands recipes, material substitutes, storage, tools, workstations and milestone requirements. Search compares up to eight candidates with a depth limit of 32 and a budget of 2,000 expansions. It reserves ingredients, reuses workstations and respects batch sizes. Unsupported prerequisites remain visible. Ranking prefers complete and executable routes. The deterministic score includes cumulative risk, success, cost and uncertainty. A trained utility head and a matching operation and item can adjust the score. Phase 2 models are alternative predictors.

## Train and compare

For **Prepare dataset**, choose spatial, retrieval or retention in Memory. Choose transition, plans or recovery in Goals & Planning. Both sections share the training set list, checkpoints and job history. These families vary the synthetic scenarios. Recorded rows come from selected sessions and completed skill or interaction runs. The importer excludes held-out trials and evaluation runs. A completed timed trial that exceeds its budget counts as a failure. Interrupted and unverified attempts are logged separately in `censored.jsonl` and excluded from fitting. It deduplicates linked attempts. Missing labels are masked. The importer needs usable records from at least four world generations for separate training, validation, test and OOD partitions. A held-out world alone does not guarantee a different terrain distribution. Hybrid datasets add synthetic examples only to training.

Choose a dataset, device, seed, epochs and one or three models. Training uses PyTorch. The shared model combines 5³ occupancy patches, two neighbour aggregation layers, a 128-unit GRU, retrieval over up to eight earlier examples, two four-head attention layers, a 256-unit prediction backbone and a utility head. Ensemble spread contributes to the uncertainty estimate. Heads without training labels fall back to historical estimates. Inspect target counts in `config.json`, split coverage in `dataset.json` and held-out metrics in `evaluation.json`. Artifacts live under `memory-models/<job-id>/output` in the artifact directory.

For a structured Phase 2 goal model, an optional `memory-train.jsonl` next to the progression dataset links frozen representations. Each row contains the one-based `train_line`, the dataset's `train_hash`, the memory checkpoint UUID in `model` and 128 finite values in `features`. Only use features from the corresponding observation before the attempt. The training loader verifies the split hash, line uniqueness and encoder identity. Augmented examples discard the reading. Models trained without a link keep their existing input dimensions. Select the matching memory and goal checkpoints together for live inference.

Compare the history-only planner and learned planner on the same held-out worlds before enabling any pilot. Check success calibration, Brier score against the constant baseline, cost error, retrieval recall, missing target coverage and verified progress. Synthetic results only exercise the training pipeline.

### Recorded goal links

Prepare a recorded or hybrid memory dataset with verified preview decisions for milestone objectives in each world partition. Run the following command using the prepared output and the dataset parent directory for the intended installation.

```powershell
python scripts/learning/planning_links.py data/runs/memory-models/<dataset-id>/output data/runs/datasets
```

The command creates a new version and publishes its job record after validation. It keeps worlds separate, labels pre-action states with the current teacher and writes training links only for matching rows. Synthetic examples, duplicate attempts, missing objective inputs and unknown results cannot supply a verified label. Legal attempts include measured progress and success. A frozen memory reading is linked when present. To include perception, pass `--perception readings.jsonl` containing one record per matched training attempt with `attempt_id`, `world`, `source`, `observedAt`, checkpoint UUID `model` and 32 finite `features` captured at that decision. Mismatched timestamps, mixed encoders and held-out readings prevent publication.

The training workspace shows recorded label, skill and outcome coverage by split. Check both successes and failures and confirm the utility head has labels. Version 2 checkpoints learn a vocabulary from training context only. Version 1 checkpoints keep their original 16 input features and uncertainty fallback.

## Checks

Run `npm test`, `python -m unittest discover -s tests -p "*_test.py"` and `npm run build`. The planning integration test uses an in-memory store and a simulated worker. Live Minecraft performance needs a separate preview trial.
