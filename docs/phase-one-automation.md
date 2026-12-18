# Vision, perception and state

Open [Architecture](http://localhost:3000/?view=architecture) and choose **Track datasets**, or open [Phase 1 on Datasets](http://localhost:3000/?view=datasets#phase-one). The page shows collection receipts, estimated time remaining for collection, training order, split counts, benchmark results and links to each phase. The estimate uses the average rate since collection began, including world setup and pauses. Model details include missing-input tests and per-class scores when available. The automated queue counts each recording phase once using only its own checkpoints on the selected dataset. The overall training and qualification counts also include pilots. Check the dataset version and number of worlds before treating a score as evidence for the full programme. A completed job only says its output was saved. **Validated** means it beat its held-out reference. **Qualified** means it also met the relevant phase criteria.

## Run the programme

1. Choose **Generate scenes** and start a collection. The default plan uses 100 distinct world seeds, 50 scenes per world and 50 saved frames per scene. This produces 250,000 raw frames before duplicate removal. Keep space available for tens of GB of recordings, prepared tensors, logs and checkpoints. The collector stops at a scene boundary when free space falls below 6 GiB.
2. Choose that collection as the training source and select **Train all**. The queue can wait while the collection runs. A completed recording dataset can also be selected directly. Standard training uses 32 hidden units and three historical frames. Comparison mode runs scratch, frozen and jointly trained fusion with 32, 64, 128 and 256 hidden units. Each joint encoder feeds temporal experiments with 3, 8, 16 and 32 historical frames. All export 32 features for downstream models.
3. Inventory pre-training uses an independent generated dataset. When a qualified synthetic encoder exists the queue can reuse it. The recorded inventory branch is fine-tuned separately. The regular controller can start 1G on an existing progression dataset when it has no running or completed state model. Check 1G separately from the observation queue.
4. Expand a dataset to see its splits, models and measured results. A missing metric means there was insufficient evidence. Inspect the training page for each model before selecting it for a curriculum agent.

## Collection and splitting

The collector runs an isolated loopback Paper server and hidden Fabric client. It stages 25 scene families on disposable flat worlds. A second local player enters selected scenes. Nether and End scenes use themed blocks and entities in the Overworld. The scenarios do not demonstrate natural exploration, real dimension travel or successful crafting. Frames include first-person RGB, pose, vitals, visible entities, inventory and an instrumented block grid. Block grids may contain occluded terrain. This is an instrumented observation profile.

Automatic 64 × 48 semantic masks use block raycasts, camera projection and entity bounding boxes. They are approximate training labels. Only matching frame sequences can receive a label. The agent never receives the paired mask in its policy inputs. RGB capture resolution is selectable. Starting with version 7 the importer selects the largest common 4:3 RGB size from 64 × 48, 128 × 96 and 256 × 192. Older checkpoints use 64 × 48. Mask labels stay at 64 × 48.

Version 8 also stores local position within a block, velocity and whether the player is on the ground for frames with a block grid and motion readings. The temporal network uses them to predict how the grid moves between observations. It sees only previous frames. When motion is missing the grid prediction starts from the previous observation. The six main input channels and 32 output features stay compatible with the selector. Older models keep their original input layout.

For new version 8 visual training, masks supervise an auxiliary location loss for mobs, resources and terrain. The best checkpoint by validation loss also saves a detection cutoff per class. Cutoffs maximise balanced accuracy on the validation worlds, using the closest value to 0.5 for ties. A class with fewer than ten positive or negative validation examples keeps the default of 0.5. The 95% qualification threshold still applies to balanced accuracy on the held-out test worlds. Semantic segmentation combines local RGB detail with the encoder grid and features from a coarser grid. The fusion model takes the RGB and semantic encoders and still exports 32 values.

Scene files commit by rename. A complete world's journal and recording metadata are published together before import. Repeated inputs are removed during import. World assignments are pinned in `perception/world-splits.json` under the artifact root, with a target ratio of 60 / 20 / 20. The importer requires all three splits. Histories cannot cross sources, agents or episodes and reset after a timing gap. Do not count repeated versions of the same data towards a larger collection.

## Qualification evidence

| Phase | Evidence |
| --- | --- |
| 1A | Balanced presence accuracy of at least 95% for mobs, resources and terrain |
| 1B | Mean intersection over union of at least 85% across all 13 semantic classes |
| 1C | Balanced occupancy accuracy of at least 98%, hazard recall of at least 99% and at least 95% correct non-hazard decisions |
| 1D | Entity presence, nearest distance and, on current datasets, selection of the nearest relevant entity or none for five query types |
| 1E | Synthetic registry identity, stack quantity and recipes. The recorded model keeps the qualified slot encoder and its per-slot decoder frozen and trains a separate inventory summary readout. On held-out recordings its tokens must recover at least 99% of identities and counts across at least 100 occupied slots. Readiness for a crafting table and a stone tool must each reach 98% balanced accuracy from decoded stacks, with at least ten positive and ten negative observations. Stack reconstruction must also beat the training-mean baseline |
| 1F | At least 20% lower next-frame error than repeating the previous observation, with changing targets and at least 100 full histories in the test split |
| 1G | Compare masked and raw top-1, invalid predictions and blocked-state accuracy against 2A on the same test and out-of-distribution splits |
| 1H | Beat reconstruction baseline, then demonstrate an improvement in paired gameplay |

The 32-unit joint model can publish a recorded progression dataset when its sources cover the required scene families. Each record carries a sampled objective, frozen teacher target, observed inventory and vitals, the source identity and the exact frame's frozen fusion features. The generator balances actionable and blocked decisions and rejects duplicate semantic inputs. End and Nether scenes are held out of progression training. Both benchmark models use the same rows and seed. These comparison artifacts are separate from the main progression model. Their metrics do not replace its qualification results.

In the curriculum workspace, save a baseline composition with a trained selector. Save a second composition with the same selector, rules, goal, memory and player skill checkpoints and add the perception checkpoint. Choose **Comparison** with the baseline first. Use the three links in **Gameplay qualification**. Run at difficulty 4, with at least 40 trials, 85% success threshold, 90% survival threshold and a regression tolerance no greater than five percentage points. The evaluator verifies scenario and replay seeds. The candidate must pass all three lessons, lose no success or survival and improve mean success. A completed comparison does not automatically deploy a model. The skill servers must be available for curriculum trials. Do not interrupt an active rotation to run them.

### Automatic gameplay comparison

Run `node_modules/.bin/tsx.cmd scripts/qualify-phase-one.ts --queue <queue-uuid>` once to follow the 32-unit jointly trained fusion model. The worker waits for that checkpoint and checks its held-out reconstruction baseline before starting physical trials. To evaluate a particular completed 1H checkpoint use `--model <model-uuid>` instead. Add `--check` to verify the saved compositions without starting Minecraft. An optional `--selector <selector-uuid>` pins the neural selector.

The evaluator reads the two local training databases in read-only mode. It copies committed champion files for 3B, 3C, 3E and 3I, verifies the selector, checks the hashes for both agents and starts a separate loopback server. Both agents use the same frozen selector and skills. Neither uses additional goal or memory models in this test. The candidate also uses 1H. Mineflayer supplies structured observations without Fabric RGB, so these trials test the contribution of the available branches. This comparison does not qualify a vision-only agent.

Datasets shows progress under **Gameplay qualification**. Each lesson runs 40 baseline trials followed by 40 candidate trials. Local records, copies and the server are under `phase-one/evaluations/<id>`. Use `--resume <evaluation-uuid>` after a failed comparison to recheck the saved hashes, keep completed lesson pairs and rerun incomplete lessons from the start. A new evaluation without that flag starts a fresh matched set. Trials from different compositions are never merged.

## Perception training performance

The perception queue uses four PyTorch CPU threads and one separate process to prepare recorded observation batches. Each loader worker opens its own read-only connection to the frame database and prefetches up to two batches. The trainer keeps the original batch size, shuffle order and temporal windows. The first batch of each pass includes worker startup time.

Set `PERCEPTION_THREADS` and `PERCEPTION_WORKERS` in the controller's environment or project `.env` before starting the controller. Use `2` and `0` respectively to restore the previous CPU and loading behaviour. The job log records the settings in `perception_runtime`. Changes take effect when a new training process starts. Let the current epoch finish to avoid repeating its unsaved work.

## Pause and recovery

**Pause after scene** affects only collection. **Pause training** affects the perception queue. 1G and player skill training have separate controls. Resume through the same page. An unfinished scene can be re-recorded. Inventory generation resumes at committed batches, and encoder training restores weights, optimiser, RNG and history from the last saved epoch. Interrupted dataset imports restart from the published world journals. A partially completed paired benchmark can rerun from its start.

The progression trainer resets its six-hour inactivity timeout when it reports progress. If a run from scratch fails after every scheduled epoch was saved, use **Rerun training** on the failed model. The trainer verifies the dataset hashes, model configuration, epoch history and best checkpoint epoch before reusing the checkpoint, optimiser state and history. The new run repeats evaluation and records the original job ID in `config.json`. Earlier interruptions start a fresh run.

The default artifact root is `data/runs`. Collection receipts live in `collection/<id>`, raw journals in `observations/<id>`, perception models and datasets in `perception/<id>`, and recorded progression versions in `datasets/<id>`. Queue state and history are stored in `phase-one`. Do not copy the private worker connection file into reports.

A current control service owns the queue automatically. During a rolling upgrade with an older busy controller, `node_modules/.bin/tsx.cmd scripts/phase-one-worker.ts` can run the local queue separately. The dashboard finds that worker on loopback. It cannot replace the live agent observation service or run the main 1G trainer. Use the isolated evaluator while the controller is busy. Updated controller code is needed to record verified comparisons directly from the regular curriculum workspace and load new progression versions into the regular goal trainer. Once the older service and worker have finished, the updated controller reads these same artifacts.
