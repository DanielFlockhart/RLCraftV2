# Full-progression goal training (Phase 1A)

Open Training > State-conditioned goal identification, then create a **Full progression and storage** dataset from Datasets. The old iron-pickaxe generator and saved models remain available.

The new generator conditions on all 75 objectives in the application's progression catalog, including alternative routes and optional postgame, plus `survival_complete`. Outputs include resource acquisition, the next recipe batch, retrieval from storage, observed milestone actions, exploration, eating, completion and blocked states. The catalog is frozen into the generator; its source hash includes the labels and teacher rules. A test checks that the snapshot still matches the application's catalog.

Default jobs contain 1,000,000 training rows and 25,000 rows in each of validation, test and OOD test: **1,075,000 examples**. Set sizes up to **10,000,000 total rows** per job. Each split balances objectives and cycles through empty, quantity boundary, prepared, stored, inaccessible storage, complete, blocked, mixed, alternative item and urgent hunger families. OOD samples add 65–256 dirt across legal stacks. Every split records objective coverage and output goal counts. Very small splits may have incomplete coverage, which is reported explicitly.

Inventories contain legal stack sizes, shuffled hotbar/main slots and occasional equipped armor/offhand items. Known storage is supplied as a separate array of up to 32 inventories. Each has an ID, size, slots and accessibility flag. Storage quantities do not complete possession objectives or enable crafting until retrieved. The encoder keeps carried quantities, all known stored quantities and accessible stored quantities in separate feature groups, and ignores storage IDs and slot order.

Version **1.2** expands inventory inputs from the original 127 curriculum items to
the complete **1,100-item Minecraft Java 1.18.1 registry** used by this project.
The snapshot includes each item's official registry name and stack limit. Run
`node scripts/export-training-items.mjs` to refresh the embedded snapshot from the
installed versioned registry. Frozen model teachers include this snapshot, so old
models retain their original vocabulary and can still predict.

Version **1.3** uses nine correlated survival inventory profiles: spawn, wood,
stone, iron, portal preparation, Nether, stronghold, dragon and postgame. Objectives
choose the appropriate profile; the survival objective samples across profiles.
**70% of ordinary rows** use plausible tools, food, resources, quantities and
remembered base storage for that stage. Their world scenarios match the stage.
The other 30% retain missing-resource, boundary, preparation, storage, blocked and
other curriculum cases. These are explicit synthetic priors, not frequencies
measured from live agent trajectories.

Optional carried and stored extras draw from common stage resources **99.5% of
the time**. The remaining 0.5% draw rare survival items, with early-stage gates for
Nether and endgame resources. Decorative blocks such as waxed copper remain rare.
Spawn eggs and the defined unobtainable-item set appear only in the catalog sweep.

Every split explicitly sweeps all 1,100 items in each of three roles: carried,
accessible storage and inaccessible storage. Eight catalog items share a coverage
row, so the sweep costs just **414 rows per split** (0.0414% of the million-row
training split, 1.656% of each 25,000-row held-out split). These rows are marked
`diagnostics.catalog_coverage`; profile names are also displayed in the inspector.
Coverage reports item counts and first-example indexes for each role, as well as
objectives and world scenarios: **3,397 required cases per split**. At least 414
rows guarantee the item sweep; smaller splits report missing cases. Inventory features retain every catalog item's
presence and quantities separately in each role. The goal vocabulary remains the
75-milestone curriculum: unrelated items do not create unrelated acquisition goals.
This expands inventory observations, not the scope of the heuristic recipe planner.
Train a fresh version 1.3 model on a new dataset to use the revised sampling policy.
Version 1.3 retains the full item feature layout and changes the example distribution.

```json
{
  "objective": "table",
  "inventory": { "size": 41, "selected_hotbar_slot": 0, "slots": [] },
  "storage_inventories": [
    {
      "id": "home-chest",
      "size": 27,
      "accessible": true,
      "slots": [{ "slot": 3, "item": "minecraft:crafting_table", "count": 1 }]
    }
  ],
  "context": { "health": 20, "hunger": 20, "exploration_allowed": true }
}
```

The teacher selects `retrieve:crafting_table` for this input. Set `accessible` false to remove retrieval; move the table into player inventory to complete the objective.

## Explicit world state (version 1.1)

The current curriculum adds **61 non-inventory variables**, with separate known/unknown features. Omit an unknown field; use `false` only for an observed negative fact. An empty nearby block scan cannot prove a portal is closed, a distant location is unreachable, or all crystals are gone. The live prediction adapter uses observed dimension, nearby active portals, equipped gold, oxygen, water and fire state; reachability and global counts remain unknown until supplied. Its world-state controls support prediction testing without changing Minecraft. Dataset inspection shows the same grouped variables.

| Group                   | Examples                                                                                                                                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dimension               | `dimension_overworld`, `dimension_nether`, `dimension_end`                                                                                                     |
| Nether portal           | `nether_portal_known`, `nether_portal_accessible`, `nether_portal_nearby`, `nether_portal_active`, `nether_portal_frame_ready`, `portal_build_site_accessible` |
| End portal              | `end_portal_known`, `end_portal_accessible`, `end_portal_nearby`, `end_portal_active`, `end_portal_frames_known`, `end_portal_frames_remaining` (0–12)         |
| Structures              | Known/reachable/nearby fortress, blaze spawner, stronghold, End gateway, End city and End ship                                                                 |
| Dragon and return       | `dragon_alive`, `end_crystals_remaining` (0–10), main-island accessibility, active/reachable/nearby End exit portal                                            |
| Trading                 | Villager/piglin access, cleric offer unlock and stock, `cleric_pearl_price` (0–64), piglin hostility, equipped gold and accessible Endermen                    |
| Workstations and safety | Accessible furnace, sleep permission, reachable water/lava, safe crafting, fire, water, nearby hostile threat, `air` (0–300)                                   |

Goal validity and priorities depend on these observations. With a held igniter and an accessible nearby portal frame, an observed inactive portal selects lighting; an active portal in the Overworld permits Nether entry; an unreachable portal never permits entry. End portal insertion uses observed missing frames and does not assume all twelve eyes are needed. Nether combat requires the right dimension and reachable structure; crystal removal precedes the dragon fight. An accessible placed furnace can enable smelting without carrying one. Fire, drowning and immediate threats can select `SEEK_SAFETY`. A dead dragon does not establish personal kill credit, and credits/return still require historical evidence.

Generation crosses inventory families with **21 world scenarios**, including inactive/unreachable/active portals, unknown portal status, partial End portals, crystal states, trading, hazards and unknown dimensions. Individual observations are also randomly withheld, so unknown values occur independently. Coverage reports include all 76 objectives and 21 world scenarios (**97 objective/world cases**, in addition to the 3,300 item-role cases in version 1.2); model evaluation includes per-world-scenario results. These are sampled world scenarios, not exhaustive combinations of every boolean. Constraints reject contradictory dimensions, invalid counts and an active End portal with missing eyes.

Version 1.1 changes both features and teacher labels. Use a newly generated version 1.1 dataset and train a fresh model. Old datasets and frozen-teacher model predictions remain available; checkpoints with a different teacher cannot be fine-tuned into the new feature layout.

`context` uses `source:<item>` for observed reachable acquisition opportunities (including legal loot), `opportunity:<milestone>` for an observed opportunity to perform that milestone, and `completed:<milestone>` for historical evidence. False or omitted observations do not establish availability or completion. Health, hunger, time, exploration permission and crafting-table accessibility are also model inputs. An acquisition observation assumes the external environment adapter has verified that source; mining resources additionally check the carried pickaxe tier. Actual storage navigation and world sensing are outside this supervised stage.

This teacher is a documented curriculum policy, not a complete survival simulator or proof of an optimal route. Recipe preparation includes tools, furnaces, fuel and major completion resources. The survival objective uses a conventional route and explicit historical facts; the individual objectives include alternate and optional routes. Bed placement/dragon combat mechanics and current opportunity conditions belong to the execution/environment adapter. Complete and blocked labels describe the supplied observations. Do not present offline classification accuracy as Minecraft completion performance.

Large jobs stream JSONL and use a disk-backed SQLite index to reject duplicate **encoded semantic inputs** across all four splits. The dataset inspector uses byte indexes for bounded random access. Model training uses an eight-batch shuffle buffer and streams all splits, rather than loading millions of tensors into RAM. Labels are rechecked against the frozen teacher and split file hashes are checked before fitting. Only objectives, inventories and context enter model features; labels, validity masks and diagnostics do not. Output records use sparse probability/validity maps; absent goals are invalid/zero and the complete vocabulary is in `catalog.json`.

Choose the completed dataset in Phase 1A and train on CPU or CUDA with the usual model controls. Models save their teacher, architecture, checkpoint, optimizer/RNG state, training history and per-goal/per-objective held-out evaluations. Raw top-1 accuracy and raw invalid-selection rate measure the network before teacher validity filtering; masked accuracy may be high even for an untrained network when only one goal is valid. Evaluate both. Continue training restores the paired optimizer/RNG state. The live prediction panel accepts a selected progression objective and reads observed storage and live milestone history from agent memory. See [Decision quality and live validation](goal-decisions.md).

For direct CLI generation:

```powershell
python scripts/datasets/progression.py --output-dir runtime/my-progression-dataset
python scripts/learning/progression.py train --dataset-dir runtime/my-progression-dataset --output-dir runtime/my-progression-model --epochs 30
```

Use a fresh directory for each immutable dataset. CLI runs are independent of Minecraft; dashboard jobs additionally register artifacts and progress in the control service.
