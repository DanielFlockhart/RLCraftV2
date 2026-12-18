# Phase 8 NEAT review

> **18 December implementation update** ? This review describes the baseline before the follow-up changes. See [the implementation and rollout notes](../docs/phase8-neat.md) for the changes now in the workspace, checkpoint compatibility and the measures still awaiting a live comparison.

17 December 2026 · Dashboard player skills 8A–8L · Working tree based on `f608fa6`

**Start with 8C’s sampling, 8A’s direction inputs and 8F’s failed placements.** The first two change what genomes can learn. The third can recover time for more generations. Then make NEAT spend its mutations and finalist slots on actions each phase actually uses. Keep the present population size and qualification thresholds for the first comparison.

For the original advisory review, I examined the source, checked saved artifacts and ran short, in-memory probes of fixture and feature functions. I left the live databases, trainers and checkpoints untouched. The proposed speedups and learning gains still need a matched comparison.

## What the evidence covers

I verified the SHA-256 of each of twelve rotation checkpoints against the corresponding saved plan. They contain 256 genomes each, use 32 agents per batch and run evolution version 3. The histories contain 144 detailed generations across phases, or 36,864 genome records. Some windows span lesson changes. I also checked 124 recorded non-combat reviews, matching all 372 candidate screen totals to their batch logs, and 406 timed non-combat training and validation batches from the saved source runs. The combat analysis includes the completed C18 duel block.

The snapshots were saved at different times. They show where each rotation was parked, not the live state of both servers. Local files include changes newer than some saved workers. In particular, the saved 8G screens have four layouts while the current source requests nine. The saved 8C run did not consistently pair T10 with T11. Treat the current pairing defect as a risk for workers using that code.

## First changes to test

### 1. Give 8C both heights while retaining corner search

**Reproduced in the current code.** With T11 active and T10 in rehearsal, the scheduler puts T11 in scored scenario `generation % 2`. The mining sequence is `3 × generation + scenario`. For T11 that number is always even. The multiplier used to make the layout key is odd and the fixture chooses target height from its low bit. This makes height constant for a fixed training seed.

| Fixture probe | Low targets | High targets |
|---|---:|---:|
| Paired T11, seed 42, 120 generations | 0 | 120 |
| Paired T11, seed 43, 120 generations | 120 | 0 |
| Paired T11, seed 44, 120 generations | 0 | 120 |
| Seed 42 without rehearsal, 240 scored T11 layouts | 120 | 120 |
| Seed 42 with rehearsal, 120 held-out layouts | 60 | 60 |
| Seed 42 with rehearsal, eight frozen layouts | 4 | 4 |

Count each layout once, irrespective of batch size. I obtained the same imbalance with just T10 and with the saved eleven-item rehearsal list. Changing the seed merely exchanges the missing height.

**Fix.** Keep the pairing and explicitly balance the four combinations of height and scored scenario over four generations. For paired T11 training, use `(floor(generation / 2) + seed) % 2` for height and keep the existing scenario alternation. Leave validation, frozen panels and other lessons unchanged. Test four complete generations across both seed parities, interrupted resumes, rebatching and a competing rehearsal priority. Extend the existing pairing test to assert heights as well as lesson IDs.

**Separate reward defect.** Aim-only trials return before applying slot changes, yet the worker can subtract 0.01 per decision for requesting another slot. Over 400 decisions this can cost 4 points, compared with a 5-point completion bonus. Reward actual slot transitions in mining when appropriate. Aim-only fitness should be invariant to arbitrary slot, dig and cancel outputs. Also exclude ignored operations from behaviour signatures.

[Practice order](../packages/core/src/skill-sampling.ts#L78) · [Sequence](../packages/core/src/skill-arenas.ts#L51) · [Height](../packages/core/src/mining-fixtures.ts#L83) · [Action handling](../packages/agents/src/backends/mining-trial.ts#L214) · [Reward](../apps/control/src/worker.ts#L779) · [Test gap](../tests/player-review.test.ts#L96)

### 2. Separate where to walk from where to look in 8A

**Reproduced in the current code.** The shared sensor projects rightward displacement as `dx cos(yaw) − dz sin(yaw)`. The motor command sensor uses `−dx cos(yaw) − dz sin(yaw)`. At yaw zero, a target one block to the right gives +1 and −1 respectively before scaling. At 45° the command’s forward and right axes coincide. With a displacement of (0.5, −0.5) both command components are near zero although the true lateral component is 0.707. This can affect diagonal travel and recovery. It does not explain every straight-line failure.

There is a second conflict. About half the fresh motor genomes receive strong links from generic target yaw and pitch errors. The generic pitch points from eye level toward the movement destination. A level five-block A03 walk starts with zero commanded elevation error but a generic pitch error of −0.0997 in normalised units, about −18°. The walk requires alignment within 5° for at least 75% of moving ticks and on arrival. In the saved A03 scored sample, **1,088 of 1,093 timeouts** ended outside 5°, with median final angular error 73.4°. Final angle alone cannot establish the cause.

**Fix.** Version the lateral sensor correction. In a separate experiment, seed camera controls from `heading_error` and `elevation_error` for motor commands. Use desired forward/right for movement and preserve independent camera control during strafing and retreat. Add a bounded reward for *moving while aligned* or a change in alignment deficit. Keep the original completion rule. Log distance, moving ticks, aligned moving ticks and approach speed separately. Check cardinal and diagonal axes, mirror symmetry and A01–A03 together. Do not reinterpret an existing champion’s inputs silently.

[Motor axes and seed links](../packages/agents/src/motor-neat.ts#L95) · [Generic angles](../packages/agents/src/skill-policy.ts#L124) · [Command projection](../packages/core/src/motor-feedback.ts#L301) · [Walk criterion](../packages/core/src/motor-feedback.ts#L206)

### 3. Recover wall time from 8F placement retries

**Measured.** In the saved 48-batch 8F run, 23 batches took over four minutes each. They consumed 6,733 of 7,390 seconds of trial execution, excluding setup. Every slow batch had an agent with at least 276 error observations in 300 actions. In the slowest, 30 of 32 succeeded but one timeout lasted 295.8 seconds with 294 errors. The batch waits for every agent. The logs do not identify the exact server error.

**Fix.** First log a bounded error category, intended face, support, occupancy, agent overlap, distance, attempted operation, acknowledgement and time since last progress. After repeated identical failures, temporarily suppress that placement until pose, support, target or inventory changes, or a short retry interval expires. Let the policy move and re-aim during the interval. Recheck inventory and world state before retrying. Keep real server confirmation. Distinguish setup or transport faults from policy failures.

A hard cutoff after a few errors would discard successful behaviour. **117 successful trials** also recorded errors, one as many as 171. Test a retry delay on copies and compare the slowest 5% of batches, verified placements per hour and frozen success. The 91% time concentration describes the opportunity, not a promised saving.

[Placement and error capture](../packages/agents/src/backends/player-trial.ts#L640) · [Action wait](../apps/control/src/worker.ts#L741) · [Batch barrier](../apps/control/src/worker.ts#L1360)

## Make more of each generation useful

### How this implementation learns

Each phase maintains a population of generalists. 8D uses CombatNeat and the others use MotorNeat with phase-specific observations and action decoding. There is no gradient update in this loop. A genome accumulates wins and mean total reward over two shared scored scenarios. A third scenario measures the population and does not update fitness, behaviour or the archive. At 256 genomes and 32 agents, this takes **16 scored batches and 8 validation batches** per generation. Recurrent links read previous activations and reset with agent assignment.

Genomes begin with biases, random direct connections, and families ranging from no hidden nodes to 256. Some receive hand-seeded links. Inference uses depth-ordered tanh units. Connections match by innovation ID, splits reuse node IDs, and crossover generally takes unmatched genes from the fitter parent. Wins outrank fitness. Slot zero competes again on the current scenarios. Species match on connection overlap and weight difference. The threshold adapts towards 24–48 species at this population size. Rank-squared species averages, protected young species, top-half parent sampling and a 15-generation stagnation rule shape reproduction.

Version 3 reserves up to 16 ordinary elites in the base budget, 32 species representatives, 24 behaviour representatives, 24 archive entries, 24 exploratory children and 24 fresh genomes. Recall, retest, deduplication, a possible shift of 12 fresh slots to exploration, and the remaining standard children determine actual counts. The archive is indexed by **hidden node count and path depth**, not task success patterns. Structural-only children attempt a split or link about 20% of the time within standard breeding. Other standard children use 30% split, 35% link and 12% feedback probabilities, plus chain, duplication and pruning operators. A split introduces tanh, so preserving weights does not guarantee identical behaviour.

Resume restores population, random state, innovation registry and unfinished scoring. Transfer preserves topology and lineage identity while resetting lesson fitness, archive and stagnation records. Recall can reinsert a prior champion. It does not force descendants to keep the skill. Preserve the existing full-population restore, per-generation validation separation, server-confirmed outcomes, matched comparisons and review gates.

[Core evolution](../packages/agents/src/neat-learning.ts#L592) · [Reproduction](../packages/agents/src/neat-diversity.ts#L212) · [Generation boundary](../packages/agents/src/neat-learning.ts#L852) · [Restore](../packages/agents/src/neat-learning.ts#L990) · [Combat policy](../packages/agents/src/combat-neat.ts#L387)

### 4. Spend mutations and reviews on usable actions

All 43 output positions are preserved for compatibility. In 8J, only seven movement controls and two camera outputs are read. Uniform mutation still samples the full connection list, including disabled edges. The v3 weight rate is capped at 16 expected edits per ordinary mutated genome. The following estimates trace enabled paths backwards from every output usable anywhere in the phase, including recurrent paths. They use the saved population before new crossover or structural edits. Some inputs are constant or actions gated, so a reachable edit can still be ineffective.

| Phase | Inputs | Phase outputs | Mean share of all genes on these paths | Expected weight edits on paths | Fresh / exploratory win rate |
|---|---:|---:|---:|---:|---:|
| 8A | 91 | 9 | 62% | 9.9 | 0.7% / 12.8% |
| 8B | 48 | 9 | 52% | 8.2 | 21.2% / 82.8% |
| 8C | 89 | 20 | 83% | 13.2 | 24.2% / 60.2% |
| 8D | 236 | 16 | 62% | 9.8 | 0.2% / 5.6% |
| 8E | 92 | 12 | 32% | 5.2 | 37.7% / 63.5% |
| 8F | 93 | 11 | 28% | 4.5 | 28.5% / 86.6% |
| 8G | 93 | 24 | 56% | 9.0 | 3.9% / 29.9% |
| 8H | 93 | 14 | 34% | 5.4 | 29.0% / 68.2% |
| 8I | 93 | 11 | 29% | 4.7 | 0.7% / 28.7% |
| 8J | 92 | 9 | 24% | 3.9 | 16.0% / 84.5% |
| 8K | 92 | 12 | 33% | 5.3 | 36.0% / 78.6% |
| 8L | 92 | 12 | 32% | 5.0 | 1.2% / 46.9% |

Fresh versus exploratory rates use the last twelve detailed generations per snapshot. They pool scored wins divided by twice the number of genomes of each origin. Exploratory children inherit archive parents. These rates describe immediate performance, not the long-term contribution of novel lineages. Combat mixes C18 and its duels. The C19 snapshot had only one batch of that new stage.

**Confirmed duplicate finalists.** In 8G, slots 0 and 56 differed in enabled connections only by splitting a path to `fill`. In 8J, slots 0 and 39 differed only by splitting a path to `slot_8`. Neither output feeds an action used in its phase, directly or through feedback in those genomes. The ordered reachable connections and weights matched. The current identity function distinguishes both pairs.

**Test in this order.**

1. Keep all 43 IDs and the original genome. For finalist selection only, compare reachable subgraphs including recurrent paths and confirm equivalence on fixed training observation sequences. Backfill from the next distinct retained policy. Keep slot zero. Never use frozen panels for this filter.
2. For standard weight mutations, try directing 75% of edits to enabled paths to usable actions, with 25% unrestricted. Start with a controlled 4–8 relevant edits on narrow phases and test against baseline. Moving all 16 edits to a small active network could destroy good behaviour. Preserve disabled genes, dormant branches and a broad exploration pool. Extend the same bias to structural splits only in a separate test.
3. Compare current fresh seeds against a mix with small, sparse, phase-aware networks. Keep some large random seeds. Measure which parents produce a successful descendant after 3 and 10 generations. Use those results before further reducing fresh slots or changing the species target.
4. Add a small behaviour archive alongside the structural one. Examples include brake versus pass-through, search versus tracking, slot correctness and timed placement. The present skill niche averages both trials and can merge opposite outcomes. Store the exercise identities and separate successes. Retest contenders on shared scored layouts before replacing a record earned on a different difficulty.

[Action order](../packages/core/src/neat-actions.ts) · [Decoder](../packages/agents/src/skill-policy.ts#L157) · [Phase operations](../packages/core/src/player-lessons.ts#L103) · [Weight budget](../packages/agents/src/neat-learning.ts#L423) · [Identity](../packages/agents/src/neat-diversity.ts#L134) · [Behaviour](../packages/agents/src/motor-diversity.ts#L13)

### 5. Select for retention before paying for a frozen review

The current rank combines wins from two layouts and averages rewards. A specialist winning only the current layout and one winning only rehearsal can tie on wins. Reward scale can decide the winner. The frozen review then checks retention on the single best screen candidate. In the saved histories, **11 reviews** reached at least 85% pooled confirmation and needed a repeat retention comparison. The current fail-and-retest protection is useful.

Store each scored exercise, win and reward separately. On paired generations reserve one finalist for the strongest current performer, one for the strongest joint performer and one for a different useful behaviour. Prefer joint wins, then use the weaker of the two within-exercise progress ranks as a tiebreaker. Do not compare raw reward scales across lessons. When the previous task was not sampled, run a short matched **training-only** challenge among leading candidates or defer that comparison. Keep the teacher as a reference. Rotate through all failing exercises instead of selecting only the first minimum.

The current non-combat review uses three screens, chooses the first highest rate, then pools two confirmations. Ordinary practicals use 4, 8 and 8 layouts per candidate or panel respectively. Exams and the updated equipment screen have separate coverage requirements. Default gates are 80% for lessons, 85% for exams and 90% for the final motor exam, plus applicable module floors and retention checks. Keep these rules for a controlled comparison.

Of 124 completed non-combat reviews, **72 tied for best screen**, 61 gave all candidates identical win counts on every layout, and 34 had a later candidate beat the first. Ten of 64 stored champions came from nonzero slots. Dropping all other candidates would lose real winners. Of 1,542 candidate screen batches, **1,239 were unanimous**. This differed sharply by phase, from 129/129 in 8H to 1/36 in 8L.

For low-variance phases, pilot scoring all three candidates in the same 32-cell batch with 10, 10 and 12 cells, rotating the extra pair and cell positions. Eight layouts would then need eight batches versus twelve today for four layouts per candidate. Equal-weight the per-layout rates. Keep full confirmations, reference comparisons and high-variance screens unchanged. This requires explicit candidate-to-cell mapping, a new score format and controller validation. The current evaluator clones one candidate across the batch. Shadow-score the new method first and measure ranking disagreements and false promotions.

[Finalists and gates](../packages/core/src/neat-review.ts#L62) · [Panel scheduling](../apps/control/src/skill-plan.ts#L114) · [Weak exercise selection](../apps/control/src/skill-retention.ts#L31) · [Frozen cloning](../packages/agents/src/neat-learning.ts#L1176)

## Phase-by-phase priorities

“Saved step” refers to the plan. In some cases the population is midway through a generation or its source still describes the previous lesson. Counts marked “scored” describe training agents from the sampled source run and can include related layouts. They are not frozen generalisation rates.

| Phase and saved step | Evidence | Next experiment and measure |
|---|---|---|
| **8A Motor · A03** | A02 qualified with 455/512 and retained A01 at 256/256. A03 scored 2/1,280 on its own layouts. | Correct the axes and seed the commanded gaze separately. Track walking alignment over time, arrival speed and A01/A02 retention. |
| **8B Travel · B01** | Two waypoints confirmed 512/512. A08 fell from 224 to 192 twice. Both losses were entirely A07 precision arrival, 0/32 each time. | Supply arrival radius, required brake speed and final-versus-intermediate waypoint. A07 needs speed below 0.06 for two samples within 0.45 blocks. The existing course feedback checks this but gives the policy no explicit precision instruction. Pair A07 with B01 and score both. |
| **8C Mining · T11** | One review confirmed 472/512 but lost T10 twice, 0/256 against 237 and 193. A later screen scored 64/128 while retaining T10 at 241/256. | Fix height coverage first. Separate search, first sight, acquisition, maintained alignment and dig confirmation. Reward first sight once during search. Compare both heights and T10 on matched training challenges. Preserve the current 15/15/45 exam coverage. |
| **8D Combat · C19** | The preceding C18 duel block had 758 draws in 768 scored fights despite 1,089 of 1,536 agent trials dealing damage. Frozen C18 mob performance fell from 31/32 to 9/32, then 32/32 to 8/32. | Preserve mirrored fights. Log damage dealt and received, healing, remaining health, range and cooldown. Test net health advantage as a bounded draw tiebreaker after real wins. Compare pre-duel and post-duel branches on matched mob trials before choosing the transfer population. |
| **8E Crafting · B03** | B02 confirmed 512/512. On its scored source layouts, 415/768 succeeded, with 95% of those successes by 45 actions and a long tail to 298. | Track acquisition of the table, approach, valid recipe request and verified inventory change. Reward irreversible milestones once. Preserve retry time for genuine inventory acknowledgements. |
| **8F Building · A04** | 668/768 scored A04 successes. Slow repeated errors dominated elapsed time across the 48-batch run. | Test state-dependent retries first. Separate face alignment from occupying the intended placement space. Measure verified placements per hour and p95 batch duration. |
| **8G Inventory · A01** | Eight historical reviews. Confirmations reached 352/512 and 260/512. All three saved finalists had enabled paths from requested slot to matching output for only 4 of 9 positions. Other strategies can still pick correctly. | Keep the new nine-position sweep. Seed a minority of genomes with weak matching links from requested slot to slot output. Test correct first choice, already-held cases and unnecessary switches. Also test completion on explicit confirmation when the right tool is already held. Current success requires an attempt even then. |
| **8H Interaction · B01** | Door opening confirmed 512/512. A08 dropped from 224 to 160 twice. A03 and A04 each scored 0/32 both times. Only A03 was stored as the weak exercise. | Rotate both bread selection and switching after a bite. Track held, consumed and inventory-confirmed stages. Preserve distinct operation timing for eating and opening. |
| **8I Survival · A05** | Restricted outlet scored 114/1,024 with 910 timeouts. A screen scored 32/128 while retaining A04. | Test an observable local opening direction or side-clearance cues and progress towards the outlet before the bank. Log time submerged, best clearance, oxygen and safe exits. Keep the no-damage requirement. |
| **8J Pickup · A05** | Confirmed 438/512 but A04 fell from 256 to 224 and then 227. Two of the next saved finalists were action-equivalent. | Keep a turn-around specialist alongside the random-heading leader. Separate time to first sight, reacquisition and actual pickup. Test search coverage when no target is visible. |
| **8K Animals · B08** | Fifteen champions saved. B07 confirmed 512/512. In the sampled held-out B05 exercise, only 50/256 succeeded. | Identify enclosure approach, target selection, interaction and inventory failures separately. Use new training pen layouts to test the weakness. Retain the full module exam. |
| **8L Boats · A01** | Best screens rose from 69 to 90 to 92 of 128. Only one of 36 candidate screen batches was unanimous. | Use the new launch diagnostics to separate water, held item, angle, range, boat spawn and inventory debit. Test a short stationary hold during a pending launch and suppress duplicate requests. Keep replication high here. |

**Combat deserves a separate experiment.** The C19 source actually transferred from the C18 duel block and included C18 recall and practice. Rotation currently advances after a completed duel review even after a confirmed regression. The league is diagnostic. Keep duel improvements available as challengers, but test retaining the pre-duel population when a matched mob comparison confirms a large loss. Preserve innovation registries within each branch. The saved champion library contains 34 entries for 19 distinct sessions, including 16 for C16. Sample distinct sessions first, then a representative within the session, so the historical league rotation is not dominated by one encounter.

[Travel success](../packages/core/src/travel-feedback.ts#L120) · [Travel observations](../packages/agents/src/backends/skill-trial.ts#L118) · [Player objectives](../packages/agents/src/backends/player-trial.ts#L299) · [Combat transfer](../apps/control/src/app.ts#L2748) · [League](../apps/control/src/combat-review.ts#L81) · [Combat rewards](../packages/core/src/combat.ts#L738)

## Run faster without changing what a pass means

The median of the 406 batch-level median inference times was **0.057 ms**. Median setup was **5.13 seconds** and median trial execution was **32.65 seconds**. At least one agent timed out in **390/406 batches**, with 6,026 timeouts in 12,992 agent trials. The worker sleeps for the configured tick interval after action application. A faster network alone will have limited effect on wall time here.

- **Start with the slowest agents.** Time setup, actions, trial execution, checkpoint serialization and commit separately. Test bounded concurrency for independent reset and teleport operations only after validating inventory, pose and server tick stability. Reuse identical arena geometry only with a verified reset of mutable world state. Keep the commit journal and invalid-setup retries.
- **Test short training trials only where the data support them.** In the sampled scored data, the last successful A03 motor action was 10 of 300, but there were only two such successes. In 8G it was 432 of 600 and in 8J A05 it was 297 of 300. A global half-length limit would remove real wins. First record when a proposed cutoff would fire while letting every trial finish. Then test state-based early stopping on simple lessons with a full-length audit sample. Keep every frozen evaluation full-length.
- **Avoid reviewing every single generation on a plateau.** After the saved 12-generation lesson budget the controller requests one generation before the next review. A typical failed screen plus paired retention costs 28 batches, compared with 24 for a generation. With confirmations it costs 44 before repeats. Test a two- or three-generation interval while performance is flat, with immediate review for a credible joint improvement and a fixed maximum interval. Preserve retention audits. Use scored training evidence for this decision.
- **Keep an untouched final test.** Population validation is excluded from reproduction, but its rate can influence rotation time. Frozen results also guide corrective practice. Reserve independent, versioned layouts for the final comparison, grouped by layout and training seed. Do not use those results to schedule training.

[Batch timing](../apps/control/src/worker.ts#L1320) · [Review cadence](../apps/control/src/skill-plan.ts#L176) · [Rotation](../apps/control/src/rotation-budget.ts#L109) · [Held-out gain](../apps/control/src/store.ts#L91)

## Verification and rollout

1. **Before another training experiment**, add deterministic fixture and feature tests for height × scenario coverage, axis projection, ignored slot penalties, action-equivalent finalists and multiple simultaneous weak exercises. Verify that interrupted and uninterrupted runs produce the same next population under the same version.
2. **After the current run, or on isolated capacity**, branch from the same completed generation into a baseline and one change at a time. Use separate artifact directories, databases, servers and ports. Preserve originals, panel seeds and scoring versions. Use the same training layout sequence wherever the change permits. For seed-dependent comparisons start independent matched runs so checkpoint RNG restoration cannot erase the intended seed difference.
3. **Run the smallest informative pilots first.** Compare 8C paired coverage, 8A command-aware seeding and 8F retry handling separately. Then test finalist filtering on 8G/8J and retention-aware ranking on 8B/8H. Use at least three paired training seeds for a pilot, expanding if outcomes vary. Include trials that never qualify in the results.
4. **Judge learning and speed separately.** Record scored layouts and active server minutes to first qualification that survives a repeat audit, retained qualifications per server hour, worst exercise rate, confirmed regressions and fresh-layout success. Also report p95 batch time and invalid setups. Count actual layouts separately from agent trials. Prefer changes that improve one primary outcome without worsening retention, generalisation or reliability.
5. **Roll out at a generation and review boundary.** Version feature semantics, sampling rules, reproduction and panel format where changed. Never combine evidence from different versions within a review. Re-evaluate copied champions under changed semantics before relying on portable scores. Keep the old trainer and original checkpoints available for rollback.

## Evidence index

Saved rotation folders under `data/parallel-3c/rotation` for A, C, E, G, I, K and `data/rotation` for the others. Read `plan.json` for the run ID and expected digest, `checkpoint.json` for genomes and `resumeState.diversity.history` for ancestry. The corresponding `runs/<runId>` folders supply `interaction-trials.jsonl`, `skill-results.jsonl` and combat logs. The 8F timing sample includes validation. Screen statistics use recorded histories only, excluding panels still in progress.

| Phase | Rotation folder | Completed generation | Phase | Rotation folder | Completed generation |
|---|---|---:|---|---|---:|
| 8A | 3A/1797544561722 | 33 | 8B | 3B/1797544730895 | 44 |
| 8C | 3C/1797489225472 | 84 | 8D | 3D/1797486167572 | 1,128 |
| 8E | 3E/1797503210980 | 44 | 8F | 3F/1797507940958 | 28 |
| 8G | 3G/1797506941213 | 17 | 8H | 3H/1797525158564 | 41 |
| 8I | 3I/1797515322899 | 31 | 8J | 3J/1797532547586 | 33 |
| 8K | 3K/1797537203460 | 61 | 8L | 3L/1797537368396 | 13 |

For the 8C probe, call `skillFixture` with network `3C.1`, step 10, generalist enabled, population 256, rehearsal `[9]`, 32 agents, and the seed in the table. For generation `g` from 0 to 119, inspect episodes `24g + 1`, `24g + 9` and `24g + 17`. Filter to mining variant 10 and count `targets[0].y` separately for scored and held layouts. Use frozen episodes 1–8 for the validation comparison. No Minecraft process is needed.
