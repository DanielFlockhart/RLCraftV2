# Phase 2B0: mob segmentation

The dashboard's **Training stages → Semantic perception** can import the
OlleOltorp/minecraft-mobs dataset and train a small supervised RGB segmentation
baseline. Import and training run as separate control-host jobs. Select a completed
dataset, train a model, then view held-out test metrics or download its artifacts.
One segmentation job runs at a time; cancellation stops the worker, and a control
restart marks unfinished work failed. Restart control and dashboard after updating.

Install PyTorch using the existing Phase 1A instructions, then install the extra
dependencies on the **control host**:

```powershell
python -m pip install -r scripts/learning/segmentation-requirements.txt
```

The importer downloads from Hugging Face; the full source is about 22 GB and even
a small streaming sample may fetch large parquet ranges and use a cache. It saves
the exact source revision, the original location-separated split, provenance, RGB
original images, available clean plates, source annotations and PNG task masks.
The selected counts are the **first** rows of each
source split, not a balanced or random sample. Small imports are for smoke testing;
inspect coverage before interpreting results. The images and labels are licensed
CC BY-NC 4.0. The source is Minecraft Java 1.21.11, and labels only mobs.

The v1 task labels background plus creeper, zombie, skeleton, spider, cow, pig and
sheep. Source crowd/ignore regions and labelled mobs outside the task are 255 and
excluded from loss and metrics. The remaining pixels are background **for this mob
task**, not terrain labels. Mask boundaries are preserved with nearest-neighbor
resizing; images are bilinearly resized with aspect-preserving letterboxing and
ignored padding. Tiny mobs can disappear at the default 256 × 192 resolution.

Training writes `checkpoint.pt`, `config.json`, `history.jsonl` and
`evaluation.json`. The model is a small convolutional encoder and segmentation
head trained from scratch; selection uses validation foreground mean IoU. Reports
include per-class IoU, precision, recall, support and a confusion matrix. A null
metric means its denominator is zero. The test result is the source held-out
location split, not proof of performance in this project's 1.18.1 runtime.
These checkpoints are not automatically used by agents. Live inference,
dashboard mask previews and local 1.18.1 capture and labelling remain to be built.

## CLI

```powershell
python scripts/learning/segmentation.py prepare --output-dir data/segmentation/mobs --train 200 --validation 50 --test 50
python scripts/learning/segmentation.py train --dataset-dir data/segmentation/mobs --output-dir data/segmentation/model --epochs 5
python scripts/learning/segmentation.py predict --model-dir data/segmentation/model --image frame.png --output prediction.png
python scripts/learning/segmentation.py evaluate --model-dir data/segmentation/model --dataset-dir data/segmentation/local-labelled --split test --output data/segmentation/local-evaluation.json
```

Output directories must not already exist. `predict` outputs a single-channel PNG
whose pixel values index `classes` in the saved config. Its printed latency includes
model execution and output processing, excludes model loading, and is not a live
agent benchmark. The source revision may be pinned using `prepare --revision SHA`.

The `evaluate` command accepts an independently prepared labelled dataset with the
same task contract. Local capture and labelling tooling is not included yet.

## Adding segmentation tasks

The training and prediction code uses the task embedded in `dataset.json`, not a
hard-coded number of classes. A v1 task specifies an ordered `classes` array with
`background` at index 0 and `ignore_index` 255. Each split manifest is JSONL with
relative `image` and `mask` paths; images and single-channel masks must have equal
dimensions. Masks contain only declared class IDs or 255. The manifest and task
are copied into model provenance via hashes and metadata. Future terrain importers
should create this contract, define their own task and keep unlabelled or ambiguous
pixels ignored; they must not reuse the mob importer's background semantics for
unlabelled blocks. Source splits, license, game version and label method should be
recorded in the dataset metadata. The dashboard currently exposes only the mob
importer; additional task importers require a new explicit integration.
