# Player skills review · 17 December 2026

[Open the searchable lesson report](player-skills-review.html)

Reviewed all 612 numbered entries in 8A–8L, including 65 exams and 36 combat encounters. The report also covers 35 combat duels and the continuous stage. All findings are advisory. I left the current training, settings, code and checkpoints untouched.

## What to address first

### 1 · Repair the launch before 8L B06

The pier can overwrite the water block required by launch. The first sweep found 9 blocked starts in 48. An extended check found 113/360 training, 119/360 held-out and 108/360 frozen. That leaves only 70% of those frozen layouts launchable even with perfect execution elsewhere. The default lesson threshold is 80%. This is a future B06 problem, separate from the saved A01 launch results.

### 2 · Make the 8C exams cover every exercise

T16, M16 and E16 each draw from 15 practicals. In the sampled review, the screen covered four, each confirmation covered eight and the two confirmations together covered 12. All 15 appeared somewhere across the three panels, but three lacked confirmation. Require each variant in each confirmation, record variant-level results and add a cumulative extraction test.

### 3 · Protect retained skills in 8A and 8C

Keep the retention gate. Pair A01 stillness and A02 walking from matched starts. Rehearse T10 corner search while adding T11 vertical aim. Track the previous skill alongside the new one during candidate selection so a strong screen cannot conceal forgetting.

### 4 · Balance 8G equipment cases

A01 generates hotbar slots 3–8 only. Four screen layouts cannot cover even those six positions. Use matched slot sweeps, include a no-switch case and retain a held-out set of distractor configurations. Report per-slot accuracy before extending the budget.

### 5 · Require evidence of the named behaviour

The 8F F04 shelter is an arch. The 8H F05 channel needs only a fill. The 8J F06 sequence can count an early pickup. The 8K E03 sheep can start close enough to pass without being led. Fix these before using high success rates as evidence of independent performance.

## What the saved reviews show

### 8A A02 · Hold versus go

Of 11 completed reviews at this step, three reached confirmation and scored 444/512, 462/512 and 443/512. In every one, the repeat A01 comparison was poor. The references scored 254, 252 and 254 out of 256 versus 160, 128 and 160 for the challengers. The latest completed best screen also had 128 timeouts with a median final angular error around 48°. Both retention and execution need attention.

### 8B A08 · A close retention call

The first completed review confirmed 443/448. A07 dropped from 256 to 229 out of 256, then from 256 to 234 on repeat. The first decline exceeded ten percentage points, the second did not. The first still prevented promotion that round. Show both comparisons beside the exam score.

### 8C T10 and T11 · A sharp loss

T10 has 25 recorded reviews. A T11 candidate scored 472/512 on its confirmations, then scored 0/256 twice on T10 against 237 and 193 reference wins. The next best T11 screen split 32, 0, 32, 0 wins across four 32-agent layouts. Log height, visibility and approach by layout before attributing this pattern to pitch.

### 8G A01 · Screen coverage

Two of eight reviews reached confirmation and scored 352/512 and 260/512. In the first perfect screen, replaying logged fixture seeds yields slots 6, 5, 5 and 3. The latest completed best screen scored 32/128. The last three layouts were all misses. This supports checking slot coverage and generalisation. It does not isolate a wiring fault.

### 8L A01 · Early evidence only

The two recorded best screens scored 69/128 and 90/128. Failures in these two screens were timeouts. Log the last failed launch prerequisite and server response. Neither screen is a test of the later pier defect.

### 8D · Count unique encounters

The saved catalogue plan points to C19. Its 34 champion entries cover 19 unique sessions, C0–C18. Sixteen entries refer to C16. Show unique encounter coverage separately from champion history. The library can contain older or migrated entries.

## Changes to the course

### First, preserve the valid benchmarks

Keep all 12 populations and existing lesson IDs. Do not change active plans, reorder indices in place or reuse old qualifications for revised tests. Introduce changes as an opt-in curriculum version with mappings to the previous IDs, validated on copies after training.

### Reclaim 27 slots

Fold 21 overlapping lessons into variants of stronger ones and replace six weak standalone lessons. Start with the two identical pairs 8A C10/D07 and F11/H05. Keep equipment and material variety in sampling. Retain short warm-ups where populations are independent.

### Add recovery and refusal

Use freed slots for absent resources, a full chest, protected reserves, an invalid placement face, a blocked launch with a safe alternative, a broken tool mid-dig and an interrupted furnace. Require a correct refusal or safe recovery within a bounded time, with no unintended loss. Add missing actions or sensors before grading a new decision.

### Add transfer tests

Ask for a shelter, a safe crossing or a stocked work area without giving every intermediate action. Run this in a separate integration assessment that can invoke multiple skills. Compare helper-assisted execution, independent choice and end-to-end completion. Randomise requested goals on matched scenes, and mask lesson number and hidden target coordinates for transfer tests.

### Improve scoring before increasing training time

Group results by layout, then show agent variability within each group. Frozen batches share starts. Four layouts with 32 agents are four starting conditions. Use more distinct starts for small discrete choices, repeat safety-critical failures on fresh layouts and show the worst skill alongside the mean. Keep separate train, held-out and frozen figures.

### Test outcomes and shortcuts together

For each fix, add a scripted successful path, a near miss that must fail and a setup invariant. Run timed actions, entity motion, fluid updates, block confirmations and boat movement against an isolated server after a maintenance window. scripts/verify-player.ts currently enumerates 19 representative 8E–8L cases out of 336 practicals. Expand it before relying on the full catalogue.

## Stage index

| Stage | Entries | Keep | Tune | Fix | Verify | Merge | Replace | Saved step |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 8A · Primitive motor skills | 96 | 43 | 40 | 1 | 6 | 3 | 3 | A02 |
| 8B · Locomotion | 48 | 25 | 22 | 1 | 0 | 0 | 0 | A08 |
| 8C · Targeting and mining | 48 | 21 | 18 | 5 | 4 | 0 | 0 | T11 |
| 8D · Combat | 36 | 11 | 19 | 3 | 2 | 1 | 0 | C19 |
| 8E · Crafting | 48 | 24 | 18 | 2 | 0 | 3 | 1 | B03 |
| 8F · Placement and construction | 48 | 18 | 23 | 5 | 1 | 1 | 0 | A04 |
| 8G · Containers and smelting | 48 | 23 | 16 | 1 | 1 | 6 | 1 | A01 |
| 8H · Item and fluid use | 48 | 23 | 17 | 3 | 5 | 0 | 0 | A06 |
| 8I · Survival and recovery | 48 | 11 | 26 | 6 | 3 | 1 | 1 | A05 |
| 8J · Local search and pickup | 48 | 16 | 22 | 6 | 3 | 1 | 0 | A05 |
| 8K · Entity interaction | 48 | 18 | 20 | 6 | 2 | 2 | 0 | B04 |
| 8L · Vehicle traversal | 48 | 17 | 23 | 5 | 0 | 3 | 0 | A01 |

Saved steps are archived selections, not live training positions. Use **Merge or replace** in the [lesson index](player-skills-review.html#audit) for the 27 proposed slot changes.

## Standalone lessons to replace

- **8A C09 Independent viewing** — This repeats lateral walking with fixed yaw. Require independent look direction changes while travelling straight.
- **8A D07 Reverse momentum** — The two walk commands duplicate C10. Enter at sprint speed and require controlled counter-movement.
- **8A H05 Precision approach** — Exact F11 command and wall. Replace with a diagonal approach, fine aim and a timed use cue.
- **8E E04 Find ingredients among clutter** — Recipe lookup searches inventory automatically. Replace with recovery when ingredients are actually absent.
- **8G A05 Find a lone tool** — The lone shovel repeats the lone pickaxe task. Replace it with a missing-tool or empty-slot recovery.
- **8I D06 Use limited food** — One carrot at hunger 17 is another single bite. Replace with rationing before and after exertion.

## Standalone lessons to combine

- **8A C01 Walk and look** — Fold into A03 as the fixed-heading control. Spend this slot on walking with an independent camera sweep.
- **8A D05 Short acceleration** — Combine the two-block burst with D01 as a distance variant. Use the slot for uphill acceleration.
- **8A F09 Precision turn** — Identical turn command and radius to B04 with less yaw variety. Replace with a pivot on a one-block ledge.
- **8D C12 Fast passive target** — Pool chicken and rabbit into a small-target block with matched weapons. Release a slot for ranged calibration.
- **8E A06 Make buttons** — Pool wood buttons with A02 as a species variant. Use this slot for an insufficient-stock outcome.
- **8E D02 Build ladders** — B02 already crafts ladders. Fold distance into this recipe and release a slot for slab production.
- **8E D03 Craft a boat** — B03 already crafts an oak boat. Keep the concealed station variant and add repair of missing planks here.
- **8F F05 Use an exact allowance** — Most earlier builds already supply exact counts. Replace this row with a budget choice between two viable designs.
- **8G A04 Select food** — Food selection follows the same slot mask as A01. Pool it and use this slot to test returning to the previous tool.
- **8G C03 Keep a reserve** — This uses a different count from C02 with the same automated split. Replace with conditional reserve planning.
- **8G D02 Copper** — Same one-unit coal loop as iron. Pool copper and use the slot for a furnace with existing fuel.
- **8G D03 Gold** — Pool gold with iron as an ore variant. Add an incompatible input and a recovery action.
- **8G E04 Wait for food** — Shares the batch loop with E03. Replace with productive waiting, such as fetching the next input.
- **8G F05 Use limited fuel** — This repeats plank refuelling with gold. Replace with choosing between scarce planks and a longer-burning fuel.
- **8I D05 Eat twice** — The same bread count and hunger appear in 8H A02. Use this independent population’s slot for interrupted eating.
- **8J C05 Platform** — This repeats B05’s raised pedestal with a different start view. Use a ramp to a broad platform instead.
- **8K E01 Approach a pen** — E04 repeats this gate and cow-feeding sequence with a different wheat slot. Use this slot to approach without opening or disturbing the pen.
- **8K E05 Select a pig** — Same pig feed concept as D06 with a different decoy. Replace with leading a pig using a carrot.
- **8L A03 Shallow launch** — A01 already uses one-deep water. The added strip is beyond launch. Replace with a launch over a genuinely constrained shelf.
- **8L D07 Opposite bank** — This is an open crossing much like C03. Replace with a moving obstruction or unplanned diversion.
- **8L F02 Out and back** — Similar to E07 with an added stop. Combine variants and introduce a return with a different route.

## Methods and sources

### Scope

Reviewed the working tree based on f608fa6 on 17 December 2026. Dashboard Phase 8 maps to internal Phase 3. The 612 numbered entries include 511 non-combat practicals, 65 exams and 36 combat encounters. The saved combat plan also includes 35 duel blocks and one continuous stage. Legacy numbering, optional subsets and indefinite practice are not counted twice.

### Evidence limits

This is an offline review of definitions, pass conditions, action helpers, schedules and selected saved evidence. No live training controls, servers, settings, populations or checkpoints were changed. No new gameplay trials ran. A generated layout establishes the starting specification only. Issues tagged Verify require runtime checks. Other recommendations describe the code or propose a stronger learning objective.

### Saved evidence

One archived rotation plan per stage was sampled on 16–17 December. Each stage shows its snapshot key and selected step. These are separate save times, not live positions. For non-combat rows, review count comes from completed history, best screen from its last review, confirmation from that same review if both panels ran, and champion from the saved list. Champion rates can come from earlier reviews. No entry means no matching record in that snapshot. No rate was imputed. Combat counts are saved entries, not qualifications.

### Snapshot locations

Look under data/parallel-3c/rotation for 3A, 3C, 3E, 3G, 3I and 3K, and data/rotation for the other stages. Append the internal stage, snapshot key and plan.json. Targeted screen checks used sibling runs/{runId}/skill-results.jsonl files. Example run prefixes include b6f9fd6a for A02, 0bdfe0dd for T11, b3f05163 and a93f965c for equipment, and 4f8d7be1 for launch.

### Offline sweep

Called skillFixture for 48 frozen samples of each of 511 non-combat practicals, 24,528 generated cases. For k from 1 through 48, seed = 42 + 1009k and episode = k, with current course versions, 256 population and 32 agents. Checked coordinate bounds, spawn material, launch water, placement occupancy and sequential support. The launch conflict was the only flag from those specific checks. Scenery cells were resolved in region order. This checks neither path feasibility nor server physics.

### Reproduce the boat failure

Use 3L.1, generalist, skillVersion 2, step 13, seed 6096, episode 6, frozen, 32 agents and population 256. The fixture key is 3057974103. The target (6, 0, 12) lies in the pier from (4, 0, 11) to (6, 1, 13). TrainingArenas.java 166–170 applies the last matching region. player-trial.ts 649–658 requires water. The extended sweep used k = 1…360, the same seed rule and episodes k frozen, 1 + 24(k − 1) training and 17 + 24(k − 1) held out.

### Check the sheep shortcut

Using the extended frozen sequence with 3K.1 step 34, 111/360 starting sheep positions were already within the 2.2-block horizontal goal radius. The player starts one block from the lure point. Equipping wheat may suffice without any following. Actual animals can move after spawning.

### Exam checks

Replayed fixture selection for all 65 exams using round 1, base seed 42 and panel offsets from skill-plan.ts. For 8C the offset stride 1009 advances four modulo 15. Each pair of eight consecutive confirmations overlaps on four variants in this sample. The other 62 exams had their expected panel coverage. Default practical and exam thresholds are 80% and 85%. The 8A final requires 90% overall and 80% per module. Other cumulative finals use 75% per module. 8C lacks that cumulative gate.

### How to read the examples

Each row shows an illustrative objective, not an observed attempt. Examples use seed 42 and frozen episode 1. Motor numbers show required valid ticks per command. Travel coordinates are local x, y, z, with exploration targets unordered. Mining tools are the preferred tools. Player objectives show quantities and order. Combat uses catalogue descriptions and loadouts. Exam counts are scheduled layouts per candidate.

### Source map

Stage IDs and labels come from apps/dashboard/lib/training-stages.ts 325–489. Core files live in packages/core/src. Trial files live in packages/agents/src/backends. Policy features live in packages/agents/src/skill-policy.ts and motor-neat.ts. Review apps/control/src/skill-plan.ts 121–179, 220–287 and 336–396 alongside skill-course.ts 152–194, neat-review.ts and skill-sampling.ts. See worker.ts 724–842 for reward, observation and termination. The plugin is under plugins/viewer-guard/src/dev/rlcraft/viewer.
