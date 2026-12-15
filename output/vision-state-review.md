# Vision, perception & state

Assessment of the [architecture page](http://localhost:3000/?view=architecture) and local controllers on 14 December 2026. Phase numbers below match the dashboard. Links retain the existing internal identifiers.

## What exists

All eight cards have training routes. Seven use the recorded perception trainer. 1G uses the progression trainer. 1B also exposes an independent mob segmentation experiment. No Phase 1 model has a retained local checkpoint. The completed goal model belongs to 2A.

The primary controller returned no eligible recordings, no perception jobs, two cancelled mob dataset imports and no saved curriculum compositions. Both local run stores had zero nonempty input journals and zero local semantic mask journals. Remote archives were outside this review. The two active skill runs, 8G and 8H at inspection time, selected pose, physics and geometric vision with recording disabled. Those agents can still act on observations and task-specific feedback. The count of live curriculum runs measures a narrower kind of use.

The [architecture map](../apps/dashboard/components/architecture-map.tsx) counts a stage as implemented if a trainer route exists. The [history component](../apps/dashboard/components/use-training-history.ts) can report Ready when it knows of no training job. [Section counts](../apps/dashboard/lib/architecture-status.ts) count completed stage jobs and configured running curriculum sessions. They do not verify recording contents, checkpoint readability, gameplay quality or which features affected a decision.

## Assessment by phase

| Dashboard stage | Implemented behaviour | Main limitation and next test |
| --- | --- | --- |
| [1A · Visual encoder](http://localhost:3000/?view=training&stage=phase2a) | A residual image network produces 32 features from a 64 × 48 first-person RGB frame. It reconstructs a 4 × 3 colour summary. | A good colour estimate can miss a small resource completely. Enable actual policy RGB capture and measure recognition across lighting and camera changes. |
| [1B · Semantic perception](http://localhost:3000/?view=training&stage=phase2b) | The local path predicts five pixel classes from paired RGB and hand-supplied masks. A separate importer and trainer use background and seven mob classes. | The two cancellations belong to external imports. Track each path separately. Check mask alignment, resource recall and per-class overlap on project scenes. Do not assume mob-only results transfer to local terrain. |
| [1C · Spatial encoder](http://localhost:3000/?view=training&stage=phase2c) | A 3D convolution processes a 7 × 7 × 7 grid of known and occupied cells from pose and loaded block shapes. Unknown cells are excluded from the occupancy loss. | Needs the instrumented profile. Geometric vision alone does not supply these block records. Loaded terrain can include occluded cells. Test collision, footing, gaps and reachability separately from image perception. |
| [1D · Entity attention](http://localhost:3000/?view=training&stage=phase2e) | Four attention heads process up to 16 visible entities using relative positions and dimensions. Training predicts density and maximum normalised distance. | A correct count and farthest distance can miss the nearest useful entity. Add type and motion targets, then measure selection among distractors. |
| [1E · Inventory embeddings](http://localhost:3000/?view=training&stage=phase2f) | Encodes item ID, count and slot. Trains a 32-feature representation to reconstruct quantities for 46 slots. | Item IDs are hashed. Golden boots and golden leggings both map to 3976. Use versioned, unique registry IDs with compatibility for old checkpoints. Test equal quantities of different items, equipment and recipe readiness. |
| [1F · Temporal perception](http://localhost:3000/?view=training&stage=phase2g) | A recurrent network predicts the next observation from up to three previous frames. Training requires same-agent episode history, increasing ticks and gaps of at most one second. | The live probe can request three frames. Curriculum inference passes just one. Maintain a separate sequence per agent and reset it at episode boundaries. Compare against repeating the latest frame. |
| [1G · State representations](http://localhost:3000/?view=training&stage=phase1b) | An inventory encoder and structured progression state are trained to predict goals. A completed progression dataset containing the training split is available. | The representation is internal to this goal model. It is not a universal state output consumed by every network. Resolve the shared inventory ID issue and compare against 2A on identical held-out decisions. |
| [1H · Multimodal fusion](http://localhost:3000/?view=training&stage=phase2d) | Combines available image, geometry, entity, inventory, health/hunger and audio observations into 32 features. Uses availability flags and randomly masks channels while training. | Can train from scratch or reuse compatible encoders on the same dataset. The missing-channel report samples one batch. Evaluate across every test example and measure task completion with and without fusion. |

## How information travels

- [Observation defaults](../packages/core/src/input-defaults.json) define 46 channels. Of these, 42 are enabled by default. Actual run configuration, backend and availability determine what arrives. Raw RGB, audio capture and recording are off by default. A dashboard camera does not establish that the policy received pixels.
- [Recording](../apps/control/src/worker.ts) writes before and after frames in the general decision loop. Dedicated skill and curriculum paths bypass that call. The [importer](../scripts/learning/perception_data.py) consumes before frames and separates world generations into training, validation and test partitions. A run flagged for recording can still lack usable examples.
- [Perception training](../scripts/learning/perception.py) allows compatible weight transfer. 1H and 1F each contain their own fusion layers. Neither requires every preceding checkpoint. The same inventory encoder design appears in [1E and 1G](../scripts/learning/representations.py), with separate training and weights.
- [Curriculum configuration](../apps/control/src/curriculum-control.ts) can select one structured or instrumented perception checkpoint from 1C, 1D, 1E, 1F or 1H. Standalone 1A and 1B checkpoints are excluded. [Inference](../scripts/learning/curriculum.py) can pass an encoder vector to a compatible goal model. The [selector](../packages/core/src/skill-selector.ts) also accepts structured state and optional learned vectors. The live controller's arbitration catalogue lacks the newer selector flags, so these code paths should be verified after a planned restart.

## Recommended architecture page

Show observation sources at the top. Separate first-person images, instrumented surroundings and direct player data. Place current-frame fusion and recent-frame processing together beneath them. Draw a separate progression branch for 1G alongside Goals. Keep phase IDs and existing links stable. Use solid connections only for configured runtime inputs, dashed connections for optional learned features, and a distinct label for training-time weight reuse. Keep proposed shared state visibly separate from running connections.

Give each card a short data requirement and an expandable view of its inputs, output, eligible examples by split, latest checkpoint, evaluation and current consumer. Record the last job result in history. A cancelled dataset import should not obscure another training path. Distinguish missing evidence from an unavailable controller.

## Suggested sequence

1. Add a small recording preflight. Check actual writes, channels, timestamps, agent and episode IDs, mask coverage, consecutive frames and world generation IDs. Confirm all three splits contain compatible examples. Leave routine skill rotation recording opt-in.
2. Capture a repeatable gather, store and return task across at least three independent world generations. A fourth untouched generation would provide an additional gameplay check. Include successful attempts, failures and interruptions.
3. Fix item identity. Train the structured encoders 1C, 1D and 1E where the captured channels allow. Compare a 1H model against the same agent using direct inputs only. Evaluate 1G separately against 2A.
4. Supply real frame history before assessing 1F. Start the RGB branch once aligned images and labels exist. Measure goal completion, selection mistakes, survival and inference time using fixed skills and matched scenarios. Report instrumented and first-person conditions separately.

## Verification

The focused TypeScript suite passed 16 tests for architecture, inputs, inspection, perception and segmentation. The Python representation and segmentation suites passed five tests. [The representation tests](../tests/representations_test.py) train, reload and run all seven recorded-data paths on temporary fixtures and exercise progression variants. These checks establish software behaviour. Gameplay performance remains unmeasured. No live jobs, saved models, training settings or dashboard source files changed during this review.
