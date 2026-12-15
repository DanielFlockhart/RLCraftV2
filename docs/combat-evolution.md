# Combat NEAT revision 5

Combat training stays on the current stage through qualification, failed reviews and duel reviews. Use **Next stage** or **Previous stage** to transfer the population. Training from a checkpoint also continues until you pause, cancel or change stages. The final mixed stage remains available through manual navigation.

Revision 4 preserves the v3 checkpoint schema. The rollback point for a running migration is the last complete episode. Current populations, partial scores, archive state and random state are retained. A generation already in progress keeps its earlier pairing schedule. New policies and mutation operators enter at the next reproduction boundary. Action filtering and skill bonuses apply to subsequent trials.

## Opponent motion inputs

Inputs 222?228 describe motion. The first three describe the visible opponent's velocity relative to the agent on the agent's forward, right and up axes. First sight uses reported velocities. Later observations use the change in relative position per Minecraft physics tick, projected onto the current heading. This also captures movement packets that only update position.

The other four inputs measure the horizontal and vertical angular velocity and acceleration of the line of sight to the opponent. Camera rotation alone produces no apparent motion. Changes in yaw wrap at the angle boundary. Velocity needs two consecutive samples and acceleration needs three. Duplicate physics ticks reuse the sample. Each agent starts a new history on a new trial, a change of target, loss of visibility, a reversed clock or a gap over 10 ticks.

The signed inputs saturate at one block per tick, 0.2 radians per tick and 0.1 radians per tick squared respectively. Existing networks migrate with their original weights and no new connections. New seeds and structural mutations can connect the new inputs.

## Eight additional tracking inputs

Revision 5 extends the policy from 228 to 236 inputs. The new nodes start disconnected on restored genomes. The loader remaps bias, outputs, hidden nodes, archived genomes and innovation records while preserving scores and partial batches. Fresh networks and later structural changes can use these inputs.

| Inputs | Measurement |
| --- | --- |
| Predicted right and up | Project the visible target's relative position two physics ticks forward with constant relative velocity. Resolve horizontal displacement along the agent's right axis. Scale by 20 horizontal and 8 vertical blocks. |
| Fine yaw and pitch error | Signed angular error scaled by 0.25 and 0.12 radians, respectively. The broader original signals remain available. |
| Visible and missing durations | Count consecutive visible ticks for the current target or ticks since contact was lost. Cap each at 60 ticks. Missing time stays zero until first contact. |
| Previous yaw and pitch corrections | Measured camera change since the previous visible sample of the same target, with yaw wrapped across the angle boundary. Use the same scales as fine error. |

Each channel is clipped to its unit range. A new trial, reversed clock or gap longer than ten ticks clears history. Target switches and loss of sight reset the previous corrections. No hidden target coordinates are extrapolated. These inputs do not change camera controls, rewards, exercises or dashboards.

## Training and decision rules

- Half of new seeds in expectation receive a sparse set of links between existing observations and turn, approach, sprint and action outputs. Other incoming weights to those outputs are attenuated. The rest of the seeds retain the unrestricted random generator. No topology is compulsory after mutation.
- The base weight mutation probability is capped at 16 divided by total connections. About 20% of standard offspring attempt a single structural edit on an exact copy, preserving existing weight values. A split disables its old edge. The original v3 rates below apply to the remaining standard offspring.
- Training tracks binned responses across the two scored encounters for tracking, alignment, approach, contact, lateral motion, disengagement and damage events. Identical signatures can mask different internal strategies. The dashboard also counts how many newly added enabled innovations remain continuously present after three and ten generations. This is population-level persistence, independent of parent selection.
- Each reproduction schedules an old archive leader for a fresh score when one is available. Exact copies already selected can serve as that retest. The previous score is replaced before comparison against the rest of the cell. A compatible historical champion can occupy one slot with zero initial fitness. No historical reward is carried over.
- Inventory navigation skips empty and unsupported slots. Switching requires a new press and at least six intervening decisions since the last switch. Rejected requests do not suppress other actions.
- Defeat training earns bounded one-time credits for tracking while approaching, sustained close alignment, distinct server damage updates and lateral movement combined with repeated damage. The combined bonus is capped at 4.45 per trial. Validation and frozen tests do not receive it. Verified wins still rank first.

## Duels and evaluation

The first two training scenarios use the same opponents with swapped seats and mirrored lateral starts. Validation uses a distinct opponent and layout. The ordered plan runs an initial three complete mirrored generations where the configured maximum permits. It then extends two generations at a time while the latest two training generations average at least two percentage points more damaging trials or half a percentage point more decisive matches than the preceding generation. The configured stage budget remains an upper bound. The trial step limit is unchanged.

A full-run review screens up to three distinct retained candidates on four shared layouts. If the highest win rate reaches the stage threshold, the selected slot faces two confirmation panels of eight layouts each. Promotion uses their pooled win rate against the saved threshold. With eight agents and a 70% gate this requires 90 of 128 wins. The dashboard shows panel results, the gap in percentage points and an approximate 95% Wilson interval. Trials within a layout are correlated.

Row 17 remains isolated from training and population validation. Separate combinations of start column and first opponent column partition screening, both confirmation banks and regression. The seed changes with the review counter, and the finite layout space can repeat within a bank. Trials from an interrupted panel must be complete and match the expected panel, scenario, seed and agent count.

The plan stores checkpoint and population-slot references for successful candidates. Keep those checkpoint artifacts. The historical library also includes earlier completed numbered stages from migrated runs, including budget-only stages. Catalog duel reviews check the preceding encounter. Other catalog reviews prioritise unresolved regressions and the least recently tested eligible skill. The reference and challenger play the same previous-stage layouts after duel blocks, at mob gates and between mixed training windows. Regression is reported as a signed difference in percentage points and does not veto promotion.

## Catalog retention and league

A drop of more than ten percentage points on a paired review triggers another four shared layouts per policy. Both comparisons must exceed the threshold before scheduling practice. The earliest outstanding skill receives the second training scenario in every fourth generation of subsequent non-duel training. The encounter and inventory change together under the active stage's difficulty. Rehearsal contributes to selection, stays out of the primary stage win rate and never replaces validation. A later review clears the flag once the drop is no longer confirmed. The Full Run panel shows both differences and the practice queue.

During catalog duels the existing recall slot reintroduces a historical opponent at reproduction. After each duel block the frozen challenger plays the pre-duel champion and, when available, a second opponent alternating between earlier mob champions and the previous rated duelist. Each opponent gets four episodes on two layouts with swapped seats. The league starts each distinct checkpoint and slot at 1500 Elo. Each series updates ratings once with K = 32 and half credit for draws. Promotion and evolution ignore league scores. Ratings within a short series have limited precision.

## Multiple targets and allocation

The worker prioritises visible entities by distance. Keeping the current target receives a 1.25-block margin, recent damage a 0.5-block adjustment and an ignited creeper a two-block adjustment. Losing visibility immediately removes eligibility. Combat performance distinguishes switches while both targets remain visible from replacements and reports steps from the first kill to the next verified damage update. Motion inputs and tracking rewards are unchanged.

At a combat reproduction boundary, compare fresh and exploratory offspring across the preceding three complete generations of the same task. If exploratory training wins lead by at least 20 percentage points, half the fresh slots go to exploratory offspring (12 fresh and 36 exploratory at population 256). The ordinary mix returns when evidence is insufficient, behavioural signatures fall below one third of the population, or the task record has stalled for 26 generations. Phase 3 generalist populations use the same rule with verified lesson successes.

## Interrupted episode recovery

Each new training segment writes a flushed checkpoint and a small commit record with a SHA-256 digest, expected log offsets and episode records before atomic publication. Three rotating snapshots use hard links where available. Full Run retries, startup recovery and manual continuation verify the latest commit, restore a pending checkpoint or missing file, complete partial log lines and reconcile missing metrics. Conflicting log bytes or a missing verified copy require inspection. Snapshots share storage with the corresponding checkpoint and do not protect against disk damage. Legacy runs without a commit record continue from the last published checkpoint.

## Tracking probe

Run `node --import tsx scripts/probe-combat-tracking.mjs <training-run-id>` from the repository root to compare a checkpoint with a freshly seeded population. This reads the local artifacts without connecting to Minecraft. The synthetic player moves from two blocks left to two blocks right at a forward distance of nine blocks, then repeats in the opposite direction with state reset. Translation is frozen and geometry is uniform. Each sequence ends after 30 decisions or when the target leaves the simulated viewing window.

- `both` counts networks whose first turn points towards both starting positions.
- `moving` requires both yaw and pitch errors below 0.1 radians on at least 15 of the last 20 decisions in each direction.
- `switched` counts requests to leave the only occupied slot in the centred case.
- `forward9` and `forward2_5` count forward requests in two centred, stationary snapshots.

These diagnostics test initial controller responses. Measure sustained tracking, movement, occlusion recovery and success separately on the live server.

## V3 foundation

Open **Training → Phase 3D → Leading NEAT architectures**. The population charts appear after the first v3 generation is scored. A batch of 32 agents with 256 genomes takes 24 episodes per generation. Each genome has two training trials and a separate validation trial. Only the two training trials affect selection and the archive.

## Reading the dashboard

- The distribution bars cover up to 64 completed generations. Each colour is a range. Hover to see counts. Hidden depth measures the longest enabled path from an input or bias to an output and excludes feedback edges.
- The scatter plot and heatmap show the most recently scored population. Select a point or choose a genome to follow its parents and scored children for up to 12 generations. Parent references outside this window remain visible.
- Heatmap cells display mean training win rate. A star opens the best saved network for that range of hidden node counts and depths. That leader can come from a different generation. Use frozen evaluations to assess generalisation.
- Unique topologies distinguish enabled innovation sets. Unchanged offspring match the enabled connections and weights of a just-scored genome. A structural mutant is selected if it is copied or used as a parent. Species counts track lineages retained across reproduction.
- Generation history lists actual allocations. The scored population and the next population are one generation apart. The first generation after migration has no previous v3 ancestry.

## Selection and variation

The champion occupies the first slot and is scored again in every generation. Wins rank first, then fitness. There is no direct reward for size. At 256 genomes the baseline targets are 16 elites, 32 species representatives, 24 behavioural representatives, 24 architecture leaders, 112 standard offspring, 24 exploratory offspring and 24 fresh networks. Copies are deduplicated by enabled connections and weights. Unfilled preservation slots become standard offspring. Smaller populations scale the budgets down.

The compatibility threshold targets 24–48 species at 256 genomes. New species receive priority for 12 generations within the available slots. Species without improvement for 15 generations lose automatic breeding and preservation eligibility except for the champion's species. Behaviour and architecture selection are independent. Standard breeding occasionally samples another compatible species.

Fresh genomes sample minimal, shallow, balanced, deep, wide and feedback-focused families with probabilities 10%, 20%, 30%, 20%, 10% and 10%. Seeds can contain up to 256 hidden nodes and 12 hidden levels. These are starting ranges. Mutation can exceed them.

Standard offspring have 30% node addition, 35% connection addition, 12% feedback addition and 5% pruning chances. Each connection has a 12% weight mutation chance, rising to 15% for dedicated C5 mob training. A node split targets a longest active path 40% of the time when possible. Additional operators can insert a chain of two or three nodes (5%) or duplicate a hidden branch (3%).

The 30-cell MAP-Elites archive retains each cell's best network by wins and fitness. Recent leaders can be copied for 12 generations. Older leaders remain available as parents for exploration. Exploratory offspring attempt a structural mutation even if the random operators make no structural change.

| Generations since the stage record improved | Add node | Add connection | Add feedback |
| --- | ---: | ---: | ---: |
| 0–10 | 20% | 30% | 8% |
| 11–25 | 30% | 40% | 12% |
| 26–50 | 45% | 50% | 18% |
| 51+ | 60% | 65% | 25% |

## Recovery and transfer

A resumable v1 or v2 combat checkpoint keeps the current population, random state, innovation registry and partially scored trials. The new reproduction rules take effect at the next generation boundary. v3 stores the archive, ancestry, history and stagnation state in the checkpoint. A stage transfer retains the population and history and resets the archive and performance record for the new task. Use the same controller and worker revision to resume checkpoints. Motor, interaction and locomotion training retain their existing evolution rules.
