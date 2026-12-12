# Goal decisions in Phases 1A and 1E

Open **Training → Phase 1A** for the original goal network or **Training → Phase 1E** for the experimental network. Both appear in **State & goals** in the architecture map. The full-progression dataset and its teacher are unchanged. The original fixed-objective iron-pickaxe trainer remains separate.

After updating a running installation, restart the control service between runs. The dashboard identifies an older service and hides unsupported review requests. The service loads the new routes and creates the local SQLite tables at startup. Restarting during an unrelated training job can interrupt that job.

## Choosing a goal

The raw network scores all goals. The teacher removes illegal choices. The final policy keeps EXPLORE available when it is the only legal choice or when all actionable alternatives are temporarily excluded. If every legal choice would be excluded, the policy restores the original legal set. COMPLETE, SEEK_SAFETY and EXPLORE never enter the failure cooldown. No valid choice produces a blocked result.

The prediction API accepts optional `example.outcomes` records with a goal, consecutive failure count and optional success flag. Two failures temporarily exclude that choice when an alternative is available. The caller controls the age of these records. The live validator expires outcomes after 30 seconds and resets pending observations at arena resets and gaps over 10 seconds. The API returns raw, masked, teacher and final choices. Probabilities and ranked choices reflect the final policy. The original legality map is retained.

## Training

Choose **Balanced** for new progression experiments. Per-example goal loss weights range from one for a single legal choice to four for four or more. An additional within-legal-set cross entropy has weight 0.5. A seeded 20% of training rows receive partial observations, inaccessible storage with exploration disabled, or an empty player inventory. The teacher recomputes these labels. **Uniform** keeps the original goal loss and training observations. Validation retains the original unweighted loss for checkpoint selection. Fine-tuning and continuation include the starting checkpoint at epoch zero. Continuation preserves weighting and architecture. Pre-existing runs continue with uniform weights.

Phase 1E learns separate projections of inventory, storage, world, vitals, completion history, prior outcomes and objective. Concatenated projections feed a shared network and four heads. The goal and blocked heads retain the existing interface. The two additional heads estimate feasibility and expected progress per goal. Their targets are synthetic proxies derived from legal actions and teacher probabilities after simulated failures. The selected goal's estimates are shown during prediction. They are experimental diagnostics and do not override legal choices. Training a Phase 1E network requires a new checkpoint. Select the same dataset for comparison with Phase 1A.

## Decision quality

New progression jobs save `output/review/decisions.json` and `output/review/challenges.jsonl`. For an earlier full-progression checkpoint, run the following from the repository root with the original dataset. This writes a separate review beside the output directory and checks the saved split hashes.

```powershell
python scripts/learning/goal_review.py --model-dir data/runs/goal-models/MODEL_ID/output --dataset-dir data/runs/datasets/DATASET_ID/output
```

Select validation, test, OOD or challenges. Challenge cases use a deterministic reservoir of up to 256 test observations per condition. The conditions remove information, close storage and disable exploration, remove carried items, or introduce low health, hunger and a nearby threat. Each example retains its original test line and receives a fresh label. These are related stress tests, not independent evidence of generalisation. The original OOD split is kept for comparison.

Accuracy excludes blocked rows. Blocked recall and false positives evaluate the separate blocked head. Equal-utility success accepts any choice with the same teacher probability as its preferred goal. The confidence table uses raw top-one probabilities. Click a numbered disagreement to inspect inventory, storage, context and the teacher's alternatives. Counts cover the full split. The inspector retains the first 600 disagreements and the 50 most frequent remaining confusion pairs.

## Live Minecraft validation

Choose a completed progression model, an active Minecraft agent and an objective. **Start observing** requests fresh frames every 2.5 seconds while the panel remains open. The current controller retains control. Stop observing or leave the panel to stop sampling.

- Enable `self.inventory`. Enable `ui.window` to remember open storage, `world.blocks` for nearby resources and `world.game` for dimension context. Only visible container slots are retained. Player slots appended to a storage window are excluded. Closed containers remain known but inaccessible. Without reliable location metadata, one last-open snapshot is retained to avoid double counting reused window IDs.
- Observed resources retain a last-seen time and position when available. Only current observations assert availability. Historical milestones use attributed live survival or adventure evidence. Setup, pre-existing progress and other agents are excluded.
- Memory is local to each run and agent. The validator separately persists per-model and per-objective statistics, the last 30 recommendations and bounded recent outcomes. Reset arenas discard prior episode context.
- The validator looks for an increase in the recommended item's count, new milestone evidence or increased hunger for EAT. Two consecutive 15-second windows without matching evidence are counted for diagnostics only. They do not activate recovery or provide training labels. A timeout indicates missing evidence. It cannot establish that the current controller attempted the proposed action. Teacher agreement, matched changes, new milestones and time to change are separate metrics.

The authenticated control routes are GET `/goal-models/:id/review`, GET `/goal-models/:id/challenge/:index` (one-based), POST `/goal-models/:id/validate` with runId, username and objective, and GET `/goal-models/:id/validation` for the most recent 20 summaries.
