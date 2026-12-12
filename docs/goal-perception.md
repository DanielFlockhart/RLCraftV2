# Goal and perception experiments

Use **Architecture** to inspect network shapes before training. Each card opens its training page. The dashboard reads model history from the control service. Restart both services between experiments to pick up the new routes and worker code.

## Phase 1

Generate a full-progression dataset once, then use the same dataset ID for each comparison. The original fixed-objective dataset still works in 1A. Each new network starts with its own checkpoint. Continue training only with matching architecture, labels, split hashes and optional linked observations.

| Stage | Training objective |
|---|---|
| 1A | Original MLP baseline |
| 1B | State compression using goal supervision, inventory tokens and structured context |
| 1C | Dot-product ranking with item, recipe and milestone embeddings |
| 1D | Goal selection with missing inventory, hidden observations, stale resources or inaccessible storage |
| 1E | Seven projections and four heads, with optional observed outcome supervision |
| 1F | A shared scorer over a state query, candidate embedding and requested quantity |

The teacher still supplies the legal set. Candidate quantity overrides affect the learned score only. Use the example inspector or send a map such as `"quantities":{"acquire:oak_log":4}` in a prediction example. The vocabulary is still the frozen teacher catalog.

Compare raw accuracy, invalid choices, masked accuracy and performance on decisions with multiple legal candidates. Raw calibration error is the count-weighted absolute difference between confidence and accuracy in ten bins. Predictions also report entropy and the empirical validation accuracy in the matching confidence bin. Empty bins have no estimate. These measure teacher agreement.

### Optional linked records

The training host can add the following JSONL files beside a progression dataset's `train.jsonl` before starting a new model. Use one record per matching training observation. The one-based line and training split SHA-256 bind each record to that dataset. Use only training observations with known provenance. The importer checks the link and shape. It cannot establish that an annotation is truthful.

- **verified-train.jsonl** supplies 1E labels. Include `train_hash`, `train_line`, `attempt_id`, `goal`, `status` (`succeeded` or `attempted_failed`) and numeric `progress` in [0, 1]. The goal must be legal for the linked observation. Verified rows replace proxy supervision for the attempted goal. Other rows retain synthetic targets. Passive timeouts never supply these labels.
- **perception-train.jsonl** adds frozen 2D or 2G features to 1B, 1C, 1D and 1F. Include `train_hash`, `train_line`, the frozen checkpoint UUID in `model` and its 32 numbers in `features`. Match frames to actual observations. Do not pair unrelated synthetic and recorded rows. The network receives a presence bit. At inference pass the matching `model` and `features` in `example.perception`. Missing features are masked. Standard synthetic evaluation exercises the missing-feature path.

## Phase 2

1. Enable observation recording and select the required policy channels on Minecraft runs. The administrative camera is excluded. Use at least three distinct world generations so no world or episode crosses partitions.
2. Open **Datasets → Perception datasets** or any Phase 2 training page. Select finished recordings and prepare a dataset. The default cap is 500 frames per partition. Generation IDs sort deterministically into test, validation and three training positions per five worlds. Reuse the same dataset for comparisons.
3. Expand the dataset to check channel and sequence counts. Select a compatible stage and train. Choose completed encoders from the same dataset to initialise fusion. Freeze them to train only the remaining weights. Use 2D as a source for 2G.
4. Expand a completed model to inspect its architecture, parameter counts, channel coverage, held-out loss, checkpoint and epoch history. **Sample agent** runs a read-only prediction on a connected Minecraft agent and leaves its controller active.

| Profile | Allowed observations |
|---|---|
| Human-like | Selected RGB framebuffer and captured audio |
| Player-observable structured | Human-like channels plus inventory, vitals and visible entities relative to player pose |
| Instrumented | Structured channels plus local loaded block shapes, including occluded cells |

Masked and unavailable channels are excluded. Fabric provides native RGB. The structured Mineflayer inputs support different channels. Missing modalities are represented explicitly. A single-channel training task requires that channel in every partition.

The recorded 2B trainer uses optional, manually supplied `semantic-masks.jsonl` beside each run's `inputs.jsonl`. Each line contains `username`, the observation's `at` timestamp and a 48-row by 64-column integer `mask` aligned to the resized RGB image. IDs 0–4 mean background, mob, block, resource and terrain. Unlabelled images are skipped. The original mob trainer and its checkpoints remain separate.

2A reconstructs low-resolution colour, 2C reconstructs occupied cells where geometry is known, 2E estimates entity density and distance, and 2F reconstructs slot quantities. 2D combines these with vitals and audio statistics. It randomly masks modalities during training. 2G predicts the next observation from up to three recent frames. It requires recorded episode IDs, increasing ticks and gaps no longer than one second. Older recordings without episode IDs remain usable for individual frames.

These are representation-learning objectives. Reconstruction loss alone does not establish successful navigation or progression. The live probe runs on demand on CPU. Large datasets, real-world labels and full training runs are user-controlled.
