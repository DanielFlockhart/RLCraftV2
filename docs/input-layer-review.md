# Input layer review · 14 December 2026

This review covers all 38 stages in [Training](http://localhost:3000/?view=training) under State & goals, Vision & perception, and Memory & planning. It uses the current working tree, local controllers, saved artifacts and an offline re-evaluation. No live agent was redirected. No training jobs, models or controller settings were changed.

## Dashboard numbering

The findings below retain the original trainer IDs and historical section names. The [Architecture map](http://localhost:3000/?view=architecture) and [Training tabs](http://localhost:3000/?view=training) now follow the order below. Old links and saved checkpoints still use the original IDs.

| Section | Dashboard | Original codes in the same order |
| --- | --- | --- |
| Vision, perception & state | 1A–1H | 2A, 2B, 2C, 2E, 2F, 2G, 1B, 2D |
| Goals & Planning | 2–4 | 1A, 1C, 1D, 1E, 1F, then 7–8 |
| Memory | 5–6 | 5–6 |
| Skill arbitration | 7 | 4B (4A–4C arena exercises) |
| Player skills | 8A–8L | 3A–3L |
| Training loop | 9–12 | 9–12 |

## Decision

**Keep 1A as the baseline. First build a reliable path from an observation to a verified outcome.** Start with Mineflayer, inventory, visible entities and one short gather-and-return task. Collect matching frames, choices, attempts and outcomes in four independent world generations. This unlocks the recorded perception and planning pipelines and makes it possible to measure whether a new input helps an agent.

| Section | Current evidence | What it supports today |
| --- | --- | --- |
| State & goals · 1A–1F | Six trainable architectures. One retained model, 1A. No saved live validation records. | Synthetic goal prediction, comparisons, on-demand predictions and a passive validator. |
| Vision & perception · 2A–2G | Seven recorded-data trainers and a separate mob segmentation path. Zero finished recordings, zero recorded-data jobs, two cancelled mob dataset imports. | Capture and training code work on fixtures. There is no locally trained perception encoder to deploy. |
| Memory & planning · 5A–8G | 25 capabilities share one workspace. Zero planning sessions, stored experiences or shared model jobs. | Mapping, retrieval, forecasting and planning have rule-based paths. Learned predictions remain unevaluated on project data. The live planning pilot dispatches mining only. |

A stage card means a capability exists in the roadmap. The [dashboard status logic](../apps/dashboard/components/use-training-history.ts) can show **Ready** for a deterministic tool or an untrained network. Eleven cards can inherit the status of one shared model job. One completed job would say little about whether each individual capability worked. The 25 planning stages do not require 25 separate checkpoints.

## What reaches the agent

1. **Observation.** The [default configuration](../packages/core/src/input-defaults.json) defines 46 channels, 42 enabled by default. Recording, framebuffer RGB and captured audio are off by default. Backend support, masks, sampling intervals and run overrides determine what arrives. [Mineflayer](../packages/agents/src/inputs/minecraft.ts) exposes structured state and client-known blocks, including occluded cells. [Fabric](fabric-clients.md) can provide first-person RGB. A camera shown to a dashboard user is not proof the policy received pixels.
2. **Live inputs vary by path.** In the rotation inspected, 3C selected pose, physics and geometric vision. 3D added vitals, inventory and visible entities. Neither recorded frames. Skill-specific feedback and combat cues also enter the respective NEAT networks. The common 43 outputs do not imply that these networks consume the Phase 1, 2 or 5–8 models. See [motor inputs](../apps/control/src/motor-inputs.ts), [combat inputs](../apps/control/src/combat-inputs.ts) and [skill features](../packages/agents/src/skill-policy.ts).
3. **The recorder misses the obvious sources.** The [worker](../apps/control/src/worker.ts) writes before/after frames in its general decision loop. Preview, curriculum and dedicated skill training return before that loop. The [preview endpoint](../apps/control/src/app.ts) accepts a backend selection and starts an idle observer. A preview or ordinary 3A–3L rotation therefore does not automatically produce a Phase 2 dataset. A manual Minecraft run using the general loop can enable recording. The importer reads only the before frames.
4. **Goal and memory integration is optional.** [Progression training](../scripts/learning/progression.py) accepts 32 perception features and 128 memory features with presence indicators for 1B, 1C, 1D and 1F. It binds sidecar rows to a training split hash, line number and encoder identity. The retained dataset has no perception, memory or verified-attempt sidecars. Standard validation and test do not exercise attached features. A matching row number alone cannot establish that an observation and a synthetic state belong together.
5. **Planning is advisory.** The [observer](../apps/control/src/planning-control.ts) can pass an existing memory embedding to a goal prediction and score candidate steps with a memory model. It does not run Phase 2 here. Goal inference happens before the current memory prediction, so it can use a previous embedding. The [planner](../apps/control/src/planner.ts) adds up to 0.02 for a recommendation matching the first item's suffix. It does not require the recommended operation to match. Its learned score blends first-step utility and a hand-weighted score equally.
6. **Integration exists in bounded paths.** [Phase 9](../apps/control/src/curriculum-control.ts) validates frozen model identities and accepts structured or instrumented 2C–2G encoders. [Curriculum inference](../scripts/learning/curriculum.py) passes perception and memory into goal prediction. It supplies a single frame even to 2G. Ordinary lessons already specify the requested operation and skill, while recall can affect targets and [arbitration](../apps/control/src/arbitration-runner.ts) can use a forecast. [Random survival](../scripts/learning/random_survival.py) connects a broader hierarchy with newly initialised weights. Neither demonstrates a trained perception-to-action loop controlling unrestricted survival.

## State & goals

### What the saved model actually proves

The retained progression 1.3.0 model has 10,395 input features, 425 goal labels, 76 objectives and 1,418,666 parameters. It trained for ten epochs on one million synthetic examples. Validation, test and the synthetic distribution-shift split each contain 25,000 examples. I reloaded the original weights and frozen teacher and evaluated every test row through the current [evaluator](../scripts/learning/progression.py).

| Test subset | Rows | Raw top choice correct | After teacher legality filter |
| --- | ---: | ---: | ---: |
| All actionable cases | 24,528 | 94.23% | 97.64% |
| Exactly one legal goal | 12,451 | 97.26% | 100% |
| Two or more legal goals | 12,077 | 91.11% | 95.21% |
| Four or more legal goals | 1,052 | 62.36% | 78.42% |

The last row is a subset of the preceding row. The teacher supplies labels and legal choices. The model's raw top choice was illegal on 4.43% of actionable rows and on 27.85% of the four-or-more subset. The separate blocked classifier correctly classified all 472 blocked rows and all actionable rows. Applying the [additional exploration rule](../scripts/learning/goal_policy.py) produced 98.92% agreement on actionable examples. That score includes rules.

The saved out-of-distribution score was 97.59% after masking. The [generator](../scripts/datasets/progression.py) adds extra dirt to mixed examples. This tests a narrow inventory shift. Real terrain, missing observations, changing goals, resource depletion and recovery after errors need separate tests. Among labels with at least 40 test cases, acquiring cobbled deepslate was correct on 27 of 45. Treat that as a diagnostic lead given the small sample.

### Stage review

| Stage | Implemented and current status | Change or acceptance test |
| --- | --- | --- |
| 1A · Goal identification | Trained MLP over inventory, accessible and known storage, objective and context. Frozen teacher, blocked head, checkpoint reload and live validation available. | Preserve this benchmark. Display raw, masked and policy accuracy separately. Track multiple-choice results and actual task completion by world. |
| 1B · State representations | Untrained. Adds learned inventory tokens, slot information and structured context. Optional frozen perception and memory inputs. | Benchmark against 1A with the same legal choices. Compare with and without slots, context and each linked representation. Check inventory permutations. |
| 1C · Goal embeddings | Untrained. Ranks a state query against projected action, item, recipe and milestone features. | Replace colliding item IDs before training. Require distinct representations and ranking tests for similar goals, substitutions and missing ingredients. |
| 1D · Partial observations | Untrained. Perturbs training examples by losing inventory, hiding context, making storage inaccessible or removing stale signals. Recomputes teacher labels. | Train first among the variants after fixing identity. Evaluate with real delays, masked channels and storage that has become unreachable. Measure erroneous confident actions and recovery time. |
| 1E · Multi-encoder goals | Untrained. Seven branches feed goal, blocked, feasibility and progress heads. Can substitute verified labels for synthetic supervision. Its branches do not receive the optional 32/128-feature links. | Collect attributable successes and failures before interpreting feasibility. Report real and proxy supervision separately. Test whether adding sensor and memory branches improves outcomes. |
| 1F · Candidate scoring | Untrained. Shared scorer combines state, goal features and requested quantity. Still uses a fixed catalog and legal set. | Fix goal identity, test quantity boundaries and rank alternatives under scarcity. Compare task success and regret against 1A and 1C. |

**Confirmed representation defect.** [Item IDs](../scripts/learning/representations.py) hash names into 4,096 buckets. The 1,100 registry items occupy 979 distinct IDs, with 111 collision groups. Diamond and polished diorite stairs share an ID. I checked the actual goal tensors in 1C and 1F. Golden boots and golden leggings share both token and graph features within the acquire pair and within the retrieve pair. The corresponding 1C logits must tie, and 1F cannot distinguish them at equal requested quantities. The dense 1A baseline is unaffected. Use versioned, collision-free registry and goal IDs, reserve padding and unknown tokens, and retain the legacy loader for old checkpoints.

**Validation gap.** The [live validator](../apps/control/src/goal-validation.ts) can see an inventory gain, a milestone or restored hunger after a prediction. It cannot establish which agent decision caused that change. It clears passive outcomes before prediction. Keep observational agreement separate from confirmed attempt labels. Also audit context provenance. [Live input mapping](../packages/core/src/live-goal.ts) can fall back to agent health and food and treats nearby workstations as accessible in some paths. Require explicit unknown and stale states, and distinguish proximity from reachability.

## Vision & perception

All seven [recorded-data models](../scripts/learning/perception.py) have training and inference paths. Temporary fixture tests exercise them. None has a retained project checkpoint. The [data loader](../scripts/learning/perception_data.py) splits by world generation and requires at least three distinct generations. It supports human-like RGB/audio, structured player observations and instrumented geometry. Keep scores for these profiles separate.

| Stage | What the code learns | Change or acceptance test |
| --- | --- | --- |
| 2A · Visual encoder | Residual CNN takes 64 × 48 RGB and reconstructs a 4 × 3 colour summary. | Collect gameplay frames with aligned labels. Add object, distance or interaction targets. Test recognition across lighting and unseen terrain against a simple colour baseline. |
| 2B · Semantic perception | Two paths. The mob importer has two cancelled dataset jobs. Recorded segmentation needs aligned 64 × 48 masks for background, mob, block, resource and terrain. No mask journals found. | Pick a label specification for each use. Start with inspected annotations, track per-class intersection over union and resource recall, and verify label alignment. Keep mob-only results separate. |
| 2C · Spatial encoder | 3D convolution reconstructs occupancy in a 7³ grid from loaded block shapes and pose. Unknown cells are masked. Requires the instrumented profile. | Preserve unknown separately from air. Test collision, support, hazards and traversability. Do not count occluded world data as visual perception. |
| 2D · Multimodal fusion | Fuses up to six modalities using availability bits and random modality removal. Produces 32 features. Supports transfer and freezing on the same dataset. | Train on synchronized observations. Evaluate missing and delayed channels across the full test partition. The current missing-channel report samples one batch. Test downstream goal and action accuracy. |
| 2E · Entity attention | Up to 16 relative positions and dimensions feed attention. Targets are density and maximum normalized distance. | Add type, motion, nearest relevant target and occlusion history. Test target selection and avoidance with distractors. |
| 2F · Inventory embeddings | Encodes item identity, quantities and position. Reconstructs slot quantities. | Fix token collisions. Test item identity, tool suitability, durability, selected slot and recipe readiness. Equal counts with different items should give different answers. |
| 2G · Temporal GRU | Learns next-frame targets from up to three preceding frames per agent within one episode. Requires increasing ticks and gaps no greater than one second. | Maintain the same per-agent frame history in curriculum inference. Compare with repeating the last frame, test missing frames and clear history at episode boundaries. |

**Recording priority.** Add a short recording workflow that verifies usable channels, monotonic timestamps, episode identity, actual file writes, mask coverage and world partitions before accepting a dataset. Keep recording opt-in and bounded. Saving every block and pixel for every agent in the ongoing rotation would add substantial I/O and still miss the required task diversity.


## Memory & planning

The [25 stage descriptions](../packages/core/src/planning.ts) share the [planning workspace](../apps/dashboard/components/planning-workspace.tsx). The [observer and pilot](../apps/control/src/planning-control.ts) and [planner](../apps/control/src/planner.ts) can operate without a trained checkpoint. All learned sections below are untrained locally. Tests on fixtures establish that the code runs, while world-level performance is still unknown.

### Phase 5 · Spatial intelligence

| Stage | Implemented | Change or acceptance test |
| --- | --- | --- |
| 5A · Local spatial mapping | Sparse occupancy inside a 33 × 17 × 33 bound. The local cells are rebuilt each observation. Actual coverage depends on block radius and freshness. | Track the age and source of each cell. Test occlusion, unloaded areas, block changes and dimension resets. A bound is not a guarantee of coverage. |
| 5B · Location memory | Dimension-scoped landmarks, resources, hazards, drops, workstations and pinned places. Confidence decays and depletion is tracked. | Measure stale-target revisits. Invalidate moved, replaced or collected resources and recheck before spending travel time. |
| 5C · Navigation graph | Up to 4,096 locations and 8,192 directed edges with time, distance, visits and movement mode. Routes are advisory. | Execute short routes with 3B in bounded trials. Record direction-specific failures, new obstacles and actual return cost. |
| 5D · Frontier exploration | Scores four nearby candidate positions by unknown area, risk, prior visits and distance. | Check reachability and safe footing. Compare new usable area per minute with random and nearest-frontier baselines. |
| 5E · Environmental risk | Distance-weighted hazards, threats, damage and death events. Temporary risks decay. | Measure missed dangers and false alarms against later damage. Add drop, oxygen and route exposure checks where missing. |
| 5F · Spatial representation | Shared model uses a 5³ occupancy patch and two aggregation layers. Its four neighbours are circular shifts of the same patch, independent of the actual 5C navigation graph. | Replace wraparound with observed adjacent patches and explicit unknown padding. If topology matters, feed observed edges and test route cost against a distance baseline. |

Evidence comes from [spatial memory](../apps/control/src/spatial-memory.ts) and the [memory network](../scripts/learning/memory.py). The recorded 2C encoder and 5F use different grids and do not currently share a learned spatial representation.

### Phase 6 · Memory systems

| Stage | Implemented | Change or acceptance test |
| --- | --- | --- |
| 6A · Working memory | Current objective, execution state, recent events and feature history. The optional GRU uses up to eight 16-value vectors. | Test interruptions after delays longer than eight observations. Preserve only relevant pending facts and clear episode-local context on reset. |
| 6B · Episodic memory | SQLite attempt records, pre/post inventory, timing, target, verified result and state deltas for the pilot. Separate skill result logs exist. | Give every attempted operation a stable ID linked to its pre-action observation, policy and verified result. Test replay, cancellation and deduplication across both controllers. |
| 6C · Semantic knowledge | Static recipes, alternative items, milestone requirements and survival route. Catalog consistency is tested. | Version the graph and verify multi-step quantities, substitutes and actual workstation access. Separate facts about game rules from observations about this world. |
| 6D · Memory retrieval | Rule-based ranking by objective, item, skill, target, evidence and recency returns up to eight records. Optional similarity reranks that shortlist. | Train on the same shortlist used live. The trainer samples earlier rows and calls a same-skill success positive. Measure relevance by outcome, objective and location against recency alone. |
| 6E · Consolidation | Per-episode aggregates and priority-based retention protect unusual outcomes and progress. | Test bounded growth, time decay and whether rare failures survive pruning. Check that linked previews do not duplicate evidence. |
| 6F · Memory fusion | Two four-head attention layers fuse retrieved features with the current query into 128 values. Separate GRU and spatial outputs feed prediction. | Benchmark with retrieval removed, irrelevant history and no history. Include verified prior outcomes alongside features. Attach embeddings only to matching observations. |

[Persistence](../apps/control/src/store.ts) and [session linking](../apps/control/src/planning-control.ts) already support isolation. Continue to require compatible world, agent slot, input configuration and backend. A linked preview should remember a chest location but recheck its accessibility.

### Phase 7 · Predictive world model

| Stage | Implemented | Change or acceptance test |
| --- | --- | --- |
| 7A · State transitions | History estimates inventory deltas. Learned outputs cover target-item quantity, health and food changes. There is no complete next-world-state prediction. | Predict consumed inputs, byproducts, tool damage and relevant position changes. Verify item conservation and compare with predicting no change. |
| 7B · Skill feasibility | Smoothed historical success, failure frequencies, optional success and failure-class heads. | Correct the timeout and task-label issues below. Compare Brier score, calibration and per-cause recall with history-only estimates on unseen worlds. |
| 7C · Execution cost | Estimates seconds from history or distance, with a learned duration head. Plan scoring also sums required quantities. | Distinguish elapsed time from resource consumption. Record tool wear, fuel, food and failed attempts. Compare median and tail errors per skill. |
| 7D · Risk prediction | Local hazards, observed health loss, predicted risk and health/food changes. | Label interruptions, deaths and non-damage hazards separately. Calibrate the risk threshold and report missed dangerous actions. |
| 7E · Objective value | Predicts progress and utility when labels exist. Pilot utility currently rewards verified success with a time penalty. | Use downstream milestone gains and resource cost. Test whether short, easy actions outrank necessary preparation incorrectly. |
| 7F · Predictive simulation | Combines per-step estimates up to five steps, stopping for blocked steps, high risk or accumulated uncertainty. | Condition later steps on simulated state and prerequisites. Compare forecast error by horizon. With the current learned uncertainty floor of 0.25 and limit of 0.95, even four fully learned steps exceed the budget. |

The [training and inference code](../scripts/learning/memory.py) supports a single model or a three-member ensemble and can omit unlabelled targets. The [simulator](../apps/control/src/planner.ts) accumulates quantities, duration, success and risk from precomputed estimates. Its nominal horizon is an upper bound. A five-step plan on screen does not establish five successful predicted transitions.

### Phase 8 · Hierarchical planner

| Stage | Implemented | Change or acceptance test |
| --- | --- | --- |
| 8A · Objective decomposition | Expands milestones, recipes, available inventory, storage, batches and tools. | Exercise alternate prerequisites, station placement and unavailable skills. Report which prerequisite is blocking the chosen path. |
| 8B · Candidate plans | Bounded search with up to eight candidates, depth 32 and 2,000 expansions. | Track coverage, duplicate plans, search budget exhaustion and whether a feasible alternative was missed. |
| 8C · Plan scoring | Six weighted factors, explicit blocked status and optional goal agreement. Several factors use the first step. | Score full-path outcomes and uncertainty. Require action, quantity and target agreement before applying the goal preference. |
| 8D · Execution tracking | Observation, progress, pause, stop, verification and replanning states. The opt-in Mineflayer preview pilot executes MINE and checks subsequent inventory gain. | Publish a capability table tied to real controller availability. Add 3B travel and 3C acquisition first, then 3E crafting and 3G storage. Require verified state changes at every handoff. |
| 8E · Recovery | Per-target retry counters, stale-evidence checks, risk limits, stop on unconfirmed pickup and replanning. | Inject removed targets, delayed pickup, full inventory, death and inaccessible stations. Track successful recoveries, repeated loops and wasted time. |
| 8F · Learned ranking | Optional first-step utility contributes half the blended score. Training includes a pairwise loss for adjacent comparable examples with utility labels. | Record alternative plans from equivalent starting states and evaluate paired choices. Require lower regret and better completion than deterministic scoring. |
| 8G · Long-horizon progression | Expands remaining survival milestones and exposes plans and prerequisites. Unsupported operations block execution. | Establish measured short chains before full survival. Start with wood, planks, table and a tool. Verify inventory and world changes, recovery and completion across fresh seeds. |

### The existing logs would bias the predictor

I inspected completed skill pipelines and excluded held-out records. The counts below describe the available files before the importer's per-run cap. They are not independent samples across servers.

| Source | Completed pipelines | Distinct skill world generations | Non-held-out rows |
| --- | ---: | ---: | --- |
| Primary | 3 | 1 | 3,456, comprising 2,574 successes and 882 timeouts |
| Secondary | 42 | 1 | 37,024, comprising 3C and 3A attempts |

Both controllers used the **same** skill-world generation and share some historical runs. The primary planning service looks up run IDs in its own store. Adding both folders together would duplicate data and still leave just one generation. The [recorded and hybrid importer](../scripts/learning/memory.py) requires four generations with usable examples for training, validation, test and out-of-distribution evaluation. Synthetic-only preparation is available now.

Three issues need correction before interpreting a learned success rate.

1. **Timeouts disappear.** The worker emits SUCCESS, FAILURE, TIMEOUT or INTERRUPTED. The importer accepts only SUCCESS and FAILURE. Applying that filter to all primary rows leaves a 100% success sample. Separate verified attempts that exceeded the task budget from passive observation timeouts, interrupted trials and infrastructure errors. Keep duration and the reason for censoring. Validate failure names against the classifier vocabulary.
2. **Network identity is used as an action label.** The importer maps 3C.1 to AIM, 3G.1 to RETRIEVE and 3B.1 to TRAVEL. It skips 3A.1. The [worker](../apps/control/src/worker.ts) logs a generalist session, which can cover several tasks. Record the actual exercise, attempted operation, target and requested quantity, including whether an operation ever began.
3. **Training inputs differ from live inputs.** Skill imports fill six context fields with zeros and read the target item from a request field absent in the inspected generalist rows. The live planner uses distance, danger, quantity, failures, confidence and inventory diversity. Maps, history, utility and item deltas can also be missing. Log the same pre-action feature vector used at inference plus field availability. Require coverage per prediction head before enabling it.

## Recommended implementation order

| Priority | Deliverable | Evidence to require before moving on |
| --- | --- | --- |
| 1 · Capture and identity | Define a versioned record shared by the two controllers. Include world generation, seed, backend, input profile, run, agent, episode, tick, timestamps, channel freshness, observation ID, selected goal, requested and attempted action, target, model versions and result. Fix token collisions, timeout handling and exercise mapping. | Replay a successful action, verified timeout, interruption and missing observation. Each joins exactly once. No future field or private fixture label enters the decision. |
| 2 · Collect and split | Add a recording preflight and small, bounded collector. Use four or more independent generations with varied terrain and seeds. Reserve one generation exclusively for final shifted-world evaluation. | Every split has useful frames and both successful and unsuccessful attempts. Check per-stage masks, sequence lengths, outcome labels and duplicate origins. Phase 2 currently creates three partitions, so exclude the fourth world from its training and model selection inputs. |
| 3 · Establish baselines | Keep 1A frozen. Run the deterministic map, planner and goal predictions in observation-only mode. Train 2F and 2E on structured data, then 2D and 2G. Evaluate 2C separately with instrumented cells. Run 2A and 2B when RGB and masks are available. | Compare held-out task success, wrong-target rate, time, damage and decision latency with the same scenarios and skills. Compare 2G with single-frame 2D and a last-observation baseline. |
| 4 · Compare goal and memory models | Evaluate 1D and 1B on paired synthetic and recorded challenges. Compare 1C and 1F after fixing IDs. Add 1E when verified outcomes exist. Train the shared memory model on a synthetic smoke test, then on recorded or hybrid data. | Score the same decisions with and without perception and memory, including missing, stale and mismatched encoders. Require a benefit over 1A plus history-only planning, with no increase in invalid actions or danger. |
| 5 · Controlled execution | Connect one verified chain through the existing skill controllers. Start with locating wood, approaching, collecting it and returning. Add crafting and storage after the first chain works. | Use matched worlds and starting states. Record success, time, damage, inventory deltas, failed handoffs and recovery. Expand only when the agent can repeat the chain and stop safely when evidence is missing. |

Use one held-out comparison matrix for all variants. Keep world partitions, task definitions, controller checkpoints and initial conditions fixed. Report raw model scores, rule-assisted scores and achieved in-game outcomes separately. For the dashboard, distinguish **implemented**, **recordings available**, **trained**, **held-out evaluated**, **live validated** and **used for control**. Display the checkpoint ID, data coverage and date of the evidence for each status.

## Evidence and limits

- Read the primary dashboard endpoints for goal models, datasets, perception jobs and recordings, segmentation jobs and planning. Checked both local run stores and artifact directories, including non-empty input, semantic mask, experience and skill-result journals. No remote artifact archives were inspected.
- Goal checkpoint `70e8c48a-5706-421e-8412-c9fa15b82dbc` and dataset `12c1c07f-cb12-47fb-be45-1cc4a1a40296`. The test file SHA-256 matched the saved dataset metadata, `177a610666ccaa13244d88fa251e5c34ea8c6f036097def54b493b63add838d3`. The test re-evaluation used the current CPU evaluator, batch size 256 and the frozen teacher. The distribution-shift figure above comes from the saved synthetic evaluation.
- The focused TypeScript run passed 36 tests across goals, inputs, progression, segmentation, perception and planning. The separate Python run passed 31 tests across goal models, representations, segmentation, planning and progression. Some TypeScript tests also invoke Python. These counts describe test runs, not independent benchmarks.
- No new live survival, pilot, recording or long-running training experiment was started. No claims of gameplay success are inferred from fixture tests. Local counts are a snapshot while breadth-first skill training continued.
