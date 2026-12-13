# Phase 3B locomotion

The main trainer uses one NEAT generalist and 48 lessons. Choose a lesson on **Full Run** to train it alone or qualify from there onwards. Settings provide the default generation limit. An override applies to the selected lesson. The estimate counts training batches before frozen reviews and optional continuous practice.

| Module | Seven exercises | Examination |
| --- | --- | --- |
| A | Straight travel, random headings, short and long distances, diagonals, reversal, stopping accurately | A08 |
| B | Two targets, longer routes, corners, detours, doorways, staggered barriers, dead ends | B08 |
| C | Single and repeated climbs, descent, uneven ground, stairs, hills, ridges | C08 |
| D | Wide and narrow bridges, turns, one- and two-block gaps, platform landings, consecutive jumps | D08 |
| E | Wading, swimming, entry, island escape, raised bank exits, water obstacles, ice and soul sand | E08 |
| F | Collision escape, pit escape, blocked approaches, safe detours, trees, caves, local exploration | F08 |

Every genome sees two training layouts and one held-out layout per generation. All batches share the same course for each scenario. The generator assigns each physical layout and target sequence to one of three disjoint sets for fitness, held-out trials or frozen reviews. The 18 by 18 cells rotate and reflect seeded routes. The policy receives movement observations and a target. F07 accepts the four regions in any order and rewards new local cells once per trial. It provides no persistent world map.

## Reviews and transfer

By default a lesson requires 80% success and an exam requires 85%. A08 through E08 each test seven exercises per frozen panel. F08 tests all 42 exercises per panel. Across its two confirmation panels the candidate also needs at least 75% success in each module. Each promotion checks the previous champion on identical starts. Exams also replay previously qualified module exams, with a default maximum decline of ten percentage points. Mixed practice cycles through the 42 exercises independently for training and held-out trials.

New Phase 3B runs use `travelVersion: 2`. Previously saved generalist plans retain L0-L10 numbering. Selecting a legacy generalist checkpoint starts a population transfer when training a new lesson. Previous qualifications remain separate. The same generalist trains on terrain, swimming and precision fixtures. Legacy standalone motor populations and histories are distinct from generalist checkpoints.

The single-lesson endpoint `POST /phase3/skills` accepts a zero-based step with `network: "3B.1"` and `generalist: true`. Use `travelVersion: 1` to reproduce a legacy generalist lesson. New Full Runs at `POST /phase3/skills/full-runs` accept an optional `lessonGenerations` array of 48 positive integers, each at most 10,000.

**Performance** separates training and held-out outcomes by exercise. Efficiency compares straight-line waypoint distances with actual distance on completed routes. Recovery requires progress after at least four blocked samples. The first recovery can earn a bonus. Water exercises require observed water contact and a dry finish. Precision stops require two consecutive slow grounded observations. Individual outcomes are stored in `skill-results.jsonl` and trial totals in `interaction-trials.jsonl` under `travel`.

## Generalist checks

Run `npm run locomotion:verify -- --generalist` to exercise the 48 steps with short Minecraft trials followed by a frozen 42-course examination. Run `npm run locomotion:verify -- --benchmark` to compare two generations of legacy L0 and A01 on the same eight frozen A01 layouts. Both commands use a temporary Paper server. The short benchmark only measures initial coordinate travel. Measuring survival performance requires longer training and independent F08 evaluations across seeds.

The standalone locomotion trainer is retired. Its historical records remain readable. New Phase 3B training uses its own population and does not load Phase 3A checkpoints.
