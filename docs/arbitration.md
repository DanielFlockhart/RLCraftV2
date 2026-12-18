# Phase 7 skill arbitration

Open the [neural skill selector](http://localhost:3000/?view=training&stage=phase4b) or inspect it on the [Architecture map](http://localhost:3000/?view=architecture). Phase 7 trains one selector in two steps. Supervised pre-training in 7A provides the starting weights for reinforcement learning in 7B. Each decision assigns a score to every player skill from 8A through 8L. The selected network supplies the agent's actions.

## 7A · Supervised pre-training

1. Select **Train classifier** to build an independent CPU checkpoint. The 233 classifier lessons include the original 42 curriculum chains, 13 short integration examples, 26 paired decisions and 152 interruptions. For example, a wood objective can require mining, retrieving supplies from a remembered cache, picking up a visible drop or responding to a nearby threat. The source task IDs are training labels and never enter the input vector.
2. In **Test a decision**, choose a scenario group, select a lesson and change the step to inspect the saved model's scores. This preview uses a synthetic observation with all twelve skills available. Validation holds out entire task and interruption combinations, plus unseen variations of other lessons. It measures classification on generated examples. It does not measure Minecraft success.
3. Expand **Include saved practice data** to add labelled decisions from successful, surviving practice episodes recorded in 7B Arena lessons or Phase 9. Evaluation, comparison and failed episodes are excluded. The trainer checks matching checkpoint hashes across practice runs.
4. Choose **Use in a new 7B agent** to open 7B Configuration. Attach frozen skill checkpoints, save the composition and compare it against a baseline on matched scenarios. Training never promotes the classifier automatically or changes an active player training run.

## Inputs and execution

The current classifier uses 943 inputs, a 64-unit ReLU layer and 12 softmax outputs. The original 358 state inputs cover the current objective, player condition, inventory, visible entities, distance, recall, proposed steps, forecasts, a 5 × 5 × 5 local map and optional learned vectors. The new schema adds presence and distance for eight types of visible entity and eight types of remembered location, plus the last eight 16-value planner observations. The final 425 inputs are goal probabilities from the progression model.

Generated examples vary terrain, health, inventory, entity proximity, recall, risk and the available information. Some examples pair two conflicting goal probabilities. Other pairs hold the goal fixed and vary the evidence for the next action. The trainer draws goals from the progression vocabulary by family. Each checkpoint reports the number of distinct goals seen, how often each input was present and held-out accuracy by scenario group. This measures decisions on generated variants of the training tasks.

The 32 learned perception features and 128 learned memory features come from successful practice with those encoders attached. Generated observations use structured world facts and planner snapshots. They leave learned vectors absent. Columns never observed during supervised training have zero weights. Older 783-input checkpoints retain their original feature order and can still be evaluated or used for reinforcement learning. When importing older practice data into a new classifier, the trainer pads missing fields with zeros.

Each decision ranks the twelve skills and chooses the highest-scoring installed network. The trial still supplies the objective, target, observation format and success check. A choice incompatible with an ordinary trial fails that decision. Event scenarios resolve the selected network to an eligible operation, preserve interrupted work and wait if the selection cannot run. The Diagnostics tab shows the ranking and available networks. Execution is limited to curriculum scenarios.

The trainer accepts `POST /arbitration/models` with `{"kind":"skill-selector","runs":[]}` or a list of completed practice run IDs. Model files live in `arbitration/<id>/model.json` in the controller artifact directory. The dashboard preview verifies the local artifact against the controller's saved hash.

## 7B · Reinforcement learning in Minecraft

Open [Phase 7B](http://localhost:3000/?view=training&stage=phase4r). Save a 7A selector or a previous 7B candidate with at least two frozen skill networks in [Configuration](http://localhost:3000/?view=training&stage=phase4r&configure=1). Prepare the managed curriculum world. The dashboard shows which skills each scenario needs.

Phase 7B shares 21 scenarios with the 56-lesson Phase 9 curriculum. In 7B, sampled choices update the skill selector after a batch. In Phase 9, Evaluation uses held-out seeds to test a saved composition with frozen weights. A 7B training result cannot qualify a Phase 9 lesson.

The course has 45 scenarios across crafting, tools and storage, navigation and memory, supplies and livestock, environmental emergencies, and interrupted work. The same planks goal can start with logs in hand or require gathering wood first. Other scenarios inject hunger, fire, water, a blocked target or a hostile encounter during a task. A trial checks the resulting world state, inventory changes and applicable event evidence.

Choose one scenario, a group or every compatible scenario. The default is three episodes per scenario with different seeds. One frozen selector samples decisions throughout the course. Failed attempts contribute to the update. The controller verifies each completed scenario and records its child run ID, excluding incomplete retries. One REINFORCE update combines all verified episodes using the rewards below. A separate 7B checkpoint retains the parent hash. The results describe the training attempts, so use a new agent to evaluate the candidate on fresh seeds.

The controller accepts `POST /curriculum/runs` with mode `Skill scenarios`, a list of scenario IDs in `scenarios`, and the first ID in `lesson`. The original selector and skill networks remain unchanged.

## Required Phase 10 reinforcement learning

[End-to-end learning](http://localhost:3000/?view=training&stage=phase10) refines a saved selector on every run using an integrated Minecraft practice batch. Choose a multi-step Phase 9 scenario or **Full game · fresh survival worlds**. The actor starts from the saved Phase 7 weights or a previous Phase 10 candidate.

1. Save an agent with the selector, at least two player skill checkpoints and any desired input encoders. For scenarios, prepare the curriculum world in Configuration. For full games, leave the dedicated simulation server idle and ensure the managed Paper installation is ready.
2. In Phase 10, choose the saved agent, scenario, episode count and seed. Each decision samples from the installed skills using a softmax temperature of 2. Other modes retain greedy selection. The skill policies and input models stay frozen.
3. After the episodes finish, one REINFORCE update uses the sampled decisions and discounted returns. Completion earns +1, surviving a failed attempt earns −0.6 and death earns −1. Each decision costs 0.005 and the discount is 0.99. Failed attempts contribute to the gradient. The trainer verifies the parent hash and the probability of each sampled action under the frozen parent. It excludes evaluation, comparison and ordinary practice data.
4. Training saves a separate candidate with parent ID and hash, batch ID, mean reward and training completion rate. These statistics describe the parent during exploration. Evaluate the candidate separately in a new agent on held-out scenarios before choosing it for another batch. No model is automatically promoted.

### Full survival training

The dashboard starts with one fresh world and a limit of 100,000 control steps per world. Each attempt uses one agent in normal survival with structures, a new world generation and a deterministic seed. The simulation server is reserved during the attempt. The selector samples an installed skill every 20 control steps and when a hazard, death, hunger threshold or milestone changes. Existing survival actions execute the sampled skill. A win requires End entry, dragon defeat and the server finish signal in that order. A timeout counts as a failed attempt. Deaths affect the survival reward. Only the selector is updated.

#### Progress rewards

Only full survival training awards these bonuses. Each applies once per world, including across deaths. A first observation with preloaded equipment earns no inventory bonus. A second tool, another portal crossing or a dropped and recovered item cannot repeat a bonus.

| First verified milestone | Bonus | Evidence |
| --- | ---: | --- |
| Stone tools | +0.05 | Stone pickaxe, axe, shovel, hoe or sword in live inventory, or the stone tool advancement |
| Iron equipment | +0.05 | Iron tool, sword or armour in live inventory, or the iron armour advancement |
| Nether entry | +0.10 | Live Nether dimension split |
| Blaze rod | +0.10 | First rod in inventory or the rod advancement |
| Stronghold discovery | +0.10 | Completed `minecraft:story/follow_ender_eye` advancement |
| End entry | +0.20 | Live End dimension split |

The selector receives credit at the decision active when the evidence arrives. Earlier decisions receive discounted credit. Later decisions cannot claim past milestones. The maximum bonus is +0.60 before terminal reward and decision costs. The bonus changes neither win detection nor qualification. These bonuses apply only to Phase 10 survival training. [Phase 12](phase-release.md) uses finish time alone.

The dashboard lists progress per world. The worker records the decision tick and source in `survival.json`. The trainer matches each event to a sampled decision and the controller's verified result, then looks up the bonus in `packages/core/src/game-rewards.json`. An altered ledger, duplicate award or invalid source fails the update.

For a shorter smoke test, post the following JSON to `/curriculum/runs` with a saved composition ID. The survival limit is 20 to 100,000 steps per world. Scenario limits remain unchanged.

```json
{"composition":"<saved composition UUID>","lesson":"10.survival","mode":"End-to-end","trials":1,"agents":1,"ticks":1000,"difficulty":2,"seed":17}
```

Inspect each child's `survival.json`, `decisions.jsonl` and `curriculum.jsonl`. The controller checks the world, parent, episode and finish evidence. The trainer checks the sampled decisions against the parent and survival outcome. A saved candidate confirms that an update completed. Use separate evaluations to measure play quality.

Start a run with `POST /curriculum/runs` and `mode` set to `End-to-end`. The controller always runs the selector update after collecting episodes. Phase 10 stays incomplete until the controller validates and saves the new checkpoint. The dashboard checks off Phase 10 automatically. If updating fails after a complete batch, retry with `POST /arbitration/models` using `{"kind":"selector-rl","runs":["<batch UUID>"]}`. A retry starts from the original parent.

## Arena exercises and legacy checkpoints

Open [7B · Arena lessons](http://localhost:3000/?view=training&stage=phase4r&arena=phase4a) for 19 exercises across Arena A, B and C. Practice records decisions for later supervised training. Evaluation and Comparison test saved agents. The separate **Training** tab runs the 45-scenario reinforcement learning course. Existing routes, checkpoints and logs retain their original internal 4A–4C and 3A–3L identifiers. The following notes describe the earlier six-choice model and its test suites.

Choose a suite from the **Curriculum stage** dropdown under **Arena lessons**. The legacy training workflow below uses internal IDs and the version 1 API. The dashboard now trains version 2. All three use the managed curriculum world. Rebuild the viewer plugin with `npm.cmd run viewer:build` and restart the managed server before using event scenarios. Preparing the world switches the server to Curriculum Superflat.

### Legacy workflow

1. Train the required phase generalists and stop their sessions. For 4A.1, choose evolved champions for 3C gathering and 3E crafting. Add 3B locomotion, 3I escape and hunger recovery, and 3D combat for the full set. Each selected champion handles every task in its phase. Use the links in Configuration to open the relevant training pages.
2. Save a composition with rules. The service freezes hashes and rechecks them at launch. Choose Practice, then inspect Live, Results and Diagnostics. Capture both routine and emergency examples. A failed practice gate may retry up to three times.
3. In Training, select completed practice runs with consistent champions. Training runs in the configured Python environment with PyTorch. Its first 20 epochs imitate the rules. The next 40 add outcome, risk and remaining-duration estimates from the executed decisions. The duration is scaled to 30 seconds. Loss changes at the objective switch. Each candidate uses the same 24-unit hidden layer. The worker evaluates the exported weights directly.
4. Copy the baseline composition and attach a completed selector. Use 4B Comparison to compare it against the baseline on matching seeds. Training filters out evaluation, diagnostic and comparison episodes. Promotion records the comparison ID on the model and leaves saved agents unchanged.
5. Evaluate 4C with either policy. A nested interruption retains the original trial and rechecks world and inventory evidence before completing it. The worker releases controls, cancels interruptible actions and waits for outstanding operations to settle. A timeout fails the run. Restarting the control service requires retrying the unfinished lesson.

### Legacy policy and arena checks

The selector ranks the active routine operation, escape, eat, fight, flee and wait. The scenario supplies the objective chain. The controller checks emergencies every tick, reconsiders unchanged observations every five ticks and requires three safe ticks before returning to suspended work. Rules override incompatible learned emergency decisions. Inspect raw ranking, executed selection, rejected candidates, overrides and suspended tasks in the decision timeline.

The arena plugin injects hazards into individual cells. A hostile encounter needs a confirmed spawn, a visible opponent, a response and a clear cell. The server retires a pursuer once separation reaches eight blocks. 9G.3 and 9G.4 also require interruption and resumption of gathering. Newly configured arbitration agents perform dynamic hunger recovery in 9F.3 and 9F.4. Legacy compositions retain their scripted 9F sequence. Version 1 reports remain available in History. Version 2 qualification uses fresh evaluations.

Use difficulty 4 and at least 40 trials per agent. Default gates require 85% completion, 90% survival, 95% emergency precedence, a decision p95 within two ticks, 90% resumption, zero duplicate crafting batches and at most a five-point regression. Physical handover latency is reported separately. Promotion requires a completed 4B comparison that preserves survival and emergency handling, stays within five points of baseline completion and improves completion, switching or measured inference time.

### Legacy service and artifacts

The `/arbitration` API exposes catalog, readiness, components, world, compositions, runs and comparison through the shared curriculum controller. Use `POST /arbitration/models` with a JSON array of practice run IDs in `runs`. List models with `GET /arbitration/models`. Post to `/arbitration/models/{id}/cancel` or `/arbitration/models/{id}/promote` with a comparison ID in `comparison` for promotion. SQLite stores job history. Models and manifests live under `arbitration/{id}` in the artifact root. Each child run records `decisions.jsonl` and `curriculum.jsonl`.
