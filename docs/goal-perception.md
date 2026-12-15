# Goal and perception experiments

Use **Architecture** to inspect network shapes before training. Each card opens its training page. The dashboard reads model history from the control service. See [Phase 1 automation](phase-one-automation.md) for the collection queue, dataset versions, qualification criteria and recovery instructions.

## Phase 1 — Vision, perception & state

Open [Architecture](http://localhost:3000/?view=architecture) to see the number of recorded worlds, trained stages and active curriculum runs. Dashboard numbers and internal IDs differ so existing URLs, datasets and checkpoints still work.

| Branch | Dashboard stage | Internal ID | Required evidence |
|---|---|---|---|
| First-person vision | 1A Visual encoder | phase2a | First-person RGB frames |
| First-person vision | 1B Semantic perception | phase2b | RGB with aligned semantic masks, or a separate mob dataset for the mob trainer |
| Surroundings | 1C Spatial encoder | phase2c | Pose and loaded block shapes under the instrumented profile |
| Surroundings | 1D Entity attention | phase2e | Pose and visible entity observations |
| Player state | 1E Inventory embeddings | phase2f | Inventory slots |
| Combined observations | 1H Multimodal fusion | phase2d | Frames with supported observations |
| Combined observations | 1F Temporal GRU | phase2g | Consecutive observations from the same agent and episode |
| Goal prediction | 1G State representations | phase1b | Progression training examples |

A recording is a source. **Ready to train** for a recorded-data model requires compatible examples in all three partitions. **Trained** means a model job completed. **Validated** means a recorded-data checkpoint achieved lower error on independent test worlds than a constant fitted on the training split. This compares primary targets using mean squared error or majority-class pixel error for semantic masks. Auxiliary estimates are separate. **Live** identifies a checkpoint selected by a running curriculum. Gameplay effectiveness needs a separate comparison on matched scenarios.

The shared decision state carries structured player observations and any configured perception and memory features into curriculum routing. Individual skill networks keep their existing input layouts and weights. 1F uses the configured window of 3, 8, 16 or 32 recent observations per agent and resets history on a new episode, reversed time or a gap over one second. 1G is trained through the goal trainer.

New datasets use versioned inventory IDs from the Minecraft item registry. Existing checkpoints retain their original encoding. For encoder reuse, match the dataset, schema and inventory encoding.

## Manual recording and training

For an automated collection, open [Phase 1 datasets](http://localhost:3000/?view=datasets#phase-one) and choose **Generate scenes**. The manual workflow below also accepts individual eligible recordings.

1. Open [Collect observations](http://localhost:3000/?view=training&stage=phase2d#observations). **Configure recording run** opens a short movement run for review. Open 1A or 1B first to include Fabric RGB. The dashboard camera is separate. Alternatively, record up to 20 observations or 32 MiB from an eligible active agent in one episode. Only enabled channels can be sampled.
2. Use at least three distinct world generations. A seed change alone does not establish a new generation. Record representative successes, failures and interruptions. Skill and practice curriculum recording is opt-in and capped at 64 MiB per run. Held-out trials and selector fine-tuning are excluded.
3. Select finished recordings under **Perception datasets** and prepare a dataset. The default cap is 500 frames per partition. The importer pins each world to its partition, targeting three training worlds per validation and test world. Reuse the same dataset for comparisons.
4. Expand the dataset to check channel and sequence counts. Select a compatible stage and train. Choose completed encoders from the same dataset to initialise fusion. Freeze them to train only the remaining weights. Use 1H as a source for 1F.
5. Expand a completed model to inspect its architecture, parameter counts, channel coverage, held-out results, checkpoint and epoch history. **Sample agent** runs a read-only prediction on a connected Minecraft agent and leaves its controller active.

| Profile | Allowed observations |
|---|---|
| Human-like | Selected RGB framebuffer and captured audio |
| Player-observable structured | Human-like channels plus inventory, vitals and visible entities relative to player pose |
| Instrumented | Structured channels plus local loaded block shapes, including occluded cells |

Masked and unavailable channels are excluded. Fabric provides native RGB. The structured Mineflayer inputs support different channels. Missing modalities are represented explicitly. A single-channel training task requires that channel in every partition.

The recorded 2B trainer uses optional, manually supplied `semantic-masks.jsonl` beside each run's `inputs.jsonl`. Each line contains `username`, the observation's `at` timestamp and a 48-row by 64-column integer `mask` aligned to the resized RGB image. IDs 0–4 mean background, mob, block, resource and terrain. Unlabelled images are skipped. The original mob trainer and its checkpoints remain separate.

2A reconstructs low-resolution colour, 2C reconstructs occupied cells where geometry is known, 2E estimates entity density and distance, and 2F reconstructs slot quantities. 2D combines these with vitals and audio statistics. It randomly masks modalities during training. 2G predicts the next observation from up to three recent frames. It requires recorded episode IDs, increasing ticks and gaps no longer than one second. Older recordings without episode IDs remain usable for individual frames.

These are representation-learning objectives. Reconstruction loss alone does not establish successful navigation or progression. The live probe runs on demand on CPU. Large datasets, real-world labels and full training runs are user-controlled.

## Progression models ? 1G and Phase 2

Generate a full-progression dataset once, then use the same dataset ID for each comparison. The original fixed-objective dataset still works in 2A. Each new network starts with its own checkpoint. Continue training only with matching architecture, labels, split hashes and optional linked observations.

| Stage | Training objective |
|---|---|
| 2A | Original MLP baseline |
| 1G | State compression using goal supervision, inventory tokens and structured context |
| 2B | Dot-product ranking with item, recipe and milestone embeddings |
| 2C | Goal selection with missing inventory, hidden observations, stale resources or inaccessible storage |
| 2D | Seven projections and four heads, with optional observed outcome supervision |
| 2E | A shared scorer over a state query, candidate embedding and requested quantity |

The teacher still supplies the legal set. Candidate quantity overrides affect the learned score only. Use the example inspector or send a map such as `"quantities":{"acquire:oak_log":4}` in a prediction example. The vocabulary is still the frozen teacher catalog.

Compare raw accuracy, invalid choices, masked accuracy and performance on decisions with multiple legal candidates. Raw calibration error is the count-weighted absolute difference between confidence and accuracy in ten bins. Predictions also report entropy and the empirical validation accuracy in the matching confidence bin. Empty bins have no estimate. These measure teacher agreement.

### Optional linked records

Recorded progression versions generated from a joint fusion checkpoint already include frame-matched features in every split. Their checkpoint and split hashes are verified by the trainer. Do not add a separate perception sidecar to these versions.

The training host can add the following JSONL files beside a progression dataset's `train.jsonl` before starting a new model. Use one record per matching training observation. The one-based line and training split SHA-256 bind each record to that dataset. Use only training observations with known provenance. The importer checks the link and shape. It cannot establish that an annotation is truthful.

- **verified-train.jsonl** supplies 2D labels. Include `train_hash`, `train_line`, `attempt_id`, `goal`, `status` (`succeeded` or `attempted_failed`) and numeric `progress` in [0, 1]. The goal must be legal for the linked observation. Verified rows replace proxy supervision for the attempted goal. Other rows retain synthetic targets. Passive timeouts never supply these labels.
- **perception-train.jsonl** adds frozen 1H or 1F features to 1G, 2B, 2C and 2E. Include `train_hash`, `train_line`, the frozen checkpoint UUID in `model` and its 32 numbers in `features`. Match frames to actual observations. Do not pair unrelated synthetic and recorded rows. The network receives a presence bit. At inference pass the matching `model` and `features` in `example.perception`. Missing features are masked. Standard synthetic evaluation exercises the missing-feature path.
