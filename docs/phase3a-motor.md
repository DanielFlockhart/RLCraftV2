# Phase 3A motor training

Open **Training → Primitive motor skills**. A new Full Run evolves one independent NEAT population through 96 lessons. Phase 3B can start at any time from its own population. It cannot import a 3A generalist.

| Module | Exercises | Exam | What the trainer checks |
| --- | --- | --- | --- |
| Fundamental movement | A01–A11 | A12 | Holding position, walking, strafing, moving diagonally and braking |
| Camera control | B01–B11 | B12 | Yaw, pitch, signed rotation and sustained tracking |
| Directional coordination | C01–C11 | C12 | Heading while moving, circling and changing targets |
| Speed and momentum | D01–D11 | D12 | Acceleration, sprinting, pacing and stopping |
| Jumping and landing | E01–E11 | E12 | Takeoff, barrier clearance, gaps and landing position |
| Precision and sneaking | F01–F11 | F12 | Sneaking, alignment, balance and edge control |
| Environmental movement | G01–G11 | G12 | Water, ladders, ice, soul sand and drops |
| Integrated motor mastery | H01–H11 | H12 | Chained commands and recovery, followed by all 88 practical exercises |

## Running the curriculum

Select a lesson to train it alone or start a Full Run there. Settings apply to the next launch. Override the generation budget for individual lessons as needed. For ongoing mixed practice, start at A01 and enable the mixed option. A failed qualification retains its checkpoint when its generation budget runs out. Continue with the saved version 2 population and a fresh budget.

All genomes face the same seeded conditions in a given trial round, including partial batches. The two selection rounds and the held-out round have separate scenario sequences. When an earlier skill is available, ten scored scenarios normally include seven current exercises, two earlier ones and one weakness review. A failed review prioritises its weakest exercise. A frozen evaluation never evolves the source population.

Ordinary lessons default to 80% and module examinations to 85%. Each A12–G12 panel covers the module's eleven exercises. H12 covers the eleven exercises in each of the eight modules. Qualification requires 90% overall and at least 80% in every module across the two confirmation panels. Retention compares the candidate and previous champion on matching seeds. The default maximum decline is ten percentage points. Module boundaries also revisit previously qualified exams. **Evaluate all skills** runs a separate 88-exercise frozen check and leaves qualifications unchanged.

## Observations and feedback

The agent controls forward, back, left, right, jump, sprint, sneak, yaw and pitch. The 3A inputs include direction and speed requests, camera errors, tolerances, prior controls, changes in velocity and view, local surfaces, edge and ground clearance, jump and landing timing, and command progress. The same generalist handles movement and camera control.

The tracker samples Minecraft physics ticks independently of the policy decision interval. A standard precision stop requires five grounded ticks within 0.25 blocks at less than 0.05 blocks of horizontal movement per tick and within 5° of the requested orientation. Fine camera adjustment uses 2°. Jump exercises verify a takeoff and landing. Crossing a target while airborne does not count as a stop.

Use Performance to compare training and held-out outcomes. Each batch in `interaction-trials.jsonl` includes a `motorSkills` summary. Individual outcomes are saved in `skill-results.jsonl`. Distances use blocks, angles use degrees, and reaction time uses physics ticks. The displacement-to-path ratio is a straight-line efficiency measure and is expected to be low for circles or reversals.

## API and compatibility

Use `POST /phase3/skills` or `POST /phase3/skills/full-runs` with `network: "3A.1"`, `generalist: true` and a zero-based step from 0 through 95. New sessions record `motorVersion: 2`. A Full Run accepts 96 positive `lessonGenerations` values. For a complete manual review, provide a compatible source, `evaluate: true`, step 95 and 88 evaluation episodes in `generations`.

Standalone motor, terrain, locomotion and interaction training operations return HTTP 410. Historical runs and artifacts remain available. Unversioned 3A records retain their original M0–M8 numbering and input schema. Start a fresh population for the expanded curriculum.

Run `npm run locomotion:verify -- --motor` for an isolated Paper smoke test with six short training exercises and an 88-exercise frozen review. These short trials verify execution and telemetry. They do not measure the ability of a fully trained population.
