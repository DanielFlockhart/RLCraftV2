"""Build a teacher-labelled progression dataset from one frozen fusion encoder."""
import hashlib
import json
import random
import time
import uuid
from collections import Counter
from contextlib import ExitStack
from pathlib import Path

import torch
from inventory_data import atomic
from perception_data import Observations, SPLITS
from representations import ITEMS, ITEM_VERSION

NAMES = {v: k for k, v in ITEMS.items()}
OOD = {"end", "nether"}


def state(batch, index, row):
    slots = [{"slot": i, "item": "minecraft:" + NAMES[int(token)], "count": round(count*64)}
             for i, (token, count, *_) in enumerate(batch["inventory"][index, 0, :41].tolist()) if token]
    health, hunger = batch["vitals"][index, 0].tolist()
    context = {"health": health*20, "hunger": round(hunger*20)}
    if "entities" in row["channels"]:
        context["hostile_threat_nearby"] = bool(batch["entities"][index, 0, :, 10].any())
    # Don't infer a dimension or objective from themed scenery.
    return {"schema_version": 3, "inventory": {"size": 41, "slots": slots,
            "selected_hotbar_slot": row.get("selected", 0)}, "storage_inventories": [],
            "context": context, "diagnostics": {"sampling_family": "recorded",
            "world_scenario": row["scenario"], "observation": {key: row[key] for key in
            ("world","id","agent","episode","tick","at","file")}}}


@torch.inference_mode()
def generate(root, model_dir):
    from perception import load_model, progress_batches
    from progression import TEACHER, load_teacher, digest
    config = json.loads((model_dir/"config.json").read_text())
    if (config["stage"] != "2d" or config["dataset"] != root.parent.name or
            config.get("item_version") != ITEM_VERSION):
        raise ValueError("Expected a fusion checkpoint trained on these observations")
    teacher = load_teacher(TEACHER)
    model = load_model(model_dir)
    model_id = model_dir.parent.name
    key = str(uuid.uuid5(uuid.UUID(model_id), "recorded-progression-v2"))
    target = root.parents[2]/"datasets"/key
    output = target/"output"
    output.mkdir(parents=True, exist_ok=True)
    if (target/"job.json").exists():
        return key
    splits = (*SPLITS, "ood_test")
    sizes, offsets, counts = Counter(), {s: [] for s in splits}, {s:Counter() for s in splits}
    rng = random.Random(42)
    seen = set()
    with ExitStack() as stack:
        files = {s: stack.enter_context((output/(s+".jsonl")).open("wb")) for s in splits}
        for split in SPLITS:
            data = Observations(root, split, "2d")
            if data.db:
                stack.callback(data.release)
            rows = map(json.loads, stack.enter_context((root/(split+".jsonl")).open()))
            loader = torch.utils.data.DataLoader(data, batch_size=32)
            for batch in progress_batches(loader, "Pairing progression frames · " + split):
                for index, features in enumerate(model.encode(batch).tolist()):
                    row = next(rows)
                    if not {"vitals","inventory"}.issubset(row["channels"]):
                        continue
                    dest = split
                    if row.get("scenario") in OOD:
                        if split != "test":
                            continue
                        dest = "ood_test"
                    example = state(batch,index,row)
                    # Alternate actionable and blocked decisions. Never grant the
                    # agent a resource or an opportunity it didn't observe.
                    desired = sizes[dest] % 2 == 0
                    for objective in rng.sample(teacher.OBJECTIVES, len(teacher.OBJECTIVES)):
                        example["objective"] = objective
                        fingerprint = teacher.semantic_key(example)
                        if fingerprint in seen:
                            continue
                        label = teacher.teach(example)
                        if (label["goal_id"] is not None) == desired:
                            break
                    else:
                        continue
                    seen.add(fingerprint)
                    example["target"] = label
                    example["perception"] = {"model": model_id, "features": features}
                    if sizes[dest]%256 == 0:
                        offsets[dest].append(files[dest].tell())
                    files[dest].write((json.dumps(example,allow_nan=False)+"\n").encode())
                    sizes[dest] += 1
                    counts[dest][example["target"]["goal"] or "BLOCKED"] += 1
    if not all(sizes[s] for s in splits):
        raise ValueError("Recorded progression needs regular scenes and held-out End or Nether scenes")
    for s in splits:
        atomic(output/(s+".index.json"), {"stride":256, "rows":sizes[s], "offsets":offsets[s]})
    catalog = {"milestones":teacher.MILESTONES,"objectives":teacher.OBJECTIVES,
               "goals":teacher.GOALS,"world_fields":teacher.WORLD_FIELDS}
    atomic(output/"catalog.json",catalog)
    source = digest(TEACHER)
    atomic(output/"metadata.json", {**catalog, "generator":"progression","generator_version":"1.3.0",
        "source_hash":source, "schema_version":3, "items":teacher.ITEMS, "context_keys":teacher.CONTEXT_KEYS,
        "item_catalog":teacher.ITEM_CATALOG, "minecraft_version":"1.18.1", "seed":42,
        "recordings":root.parent.name, "perception_model":model_id, "perception_checkpoint":digest(model_dir/"checkpoint.pt"),
        "split_sizes":sizes, "split_hashes":{s:digest(output/(s+".jsonl")) for s in splits},
        "sampling_policy":{"scope":"Recorded states with balanced actionable and blocked objectives. End and Nether scenes held out of progression training."},
        "goal_counts":counts})
    now = int(time.time()*1000)
    job = {"id":key, "generatorId":"progression", "generatorVersion":"1.3.0", "sourceHash":source,
           "parameters":{"seed":42, **{("ood" if s=="ood_test" else s)+"Size":sizes[s] for s in splits}},
           "status":"completed","createdAt":now,"finishedAt":now,
           "logs":["Recorded progression from fusion model "+model_id],
           "recordings":root.parent.name, "perceptionModel":model_id,
           "artifacts":[s+".jsonl" for s in splits]+["metadata.json","catalog.json"]}
    atomic(target/"job.json",job)
    atomic(model_dir/"paired.json",job)
    return key


def benchmark(root, key, epochs):
    """Run the same fixed comparison for each published recorded dataset."""
    from argparse import Namespace
    from progression import train
    directory = root.parents[2]/"datasets"/key
    for network in ("mlp","state"):
        out = directory/"benchmark"/network
        if (out/"complete.json").exists():
            continue
        # Keep comparison events separate so a goal epoch cannot overwrite
        # the fusion epoch or its validation scores in the perception dashboard.
        def progress(event, **values):
            model = "2A" if network == "mlp" else "1G"
            label = {"loading": values.get("split"), "baseline": "training",
                     "completed": "complete", "epoch": "trained", "training_progress": "training"}.get(event)
            if label:
                print(json.dumps({"event": "paired_progress", "network": model, "dataset": key,
                                  "phase": label, "epochs": epochs, "current_epoch": values.get("epoch"),
                                  "rows": values.get("rows"), "total": values.get("total")}), flush=True)

        progress("loading", split="starting")
        train(Namespace(command="train", network=network, dataset_id=key, dataset_dir=str(directory/"output"),
                        output_dir=str(out), parent_dir=None, parent_id=None, continue_training=False,
                        epochs=epochs,batch_size=256,width=128,layers=3,learning_rate=.001,
                        dropout=.1, hard_weight=.5,patience=5,seed=42,threads=2,device="cpu",balance="off"), notify=progress)
        atomic(out/"complete.json",{"epochs":epochs,"dataset":key})


if __name__ == "__main__":
    import sys
    torch.set_num_threads(2)
    path = Path(sys.argv[1]).resolve()
    cfg = json.loads((path/"config.json").read_text())
    print(generate(path.parents[1]/cfg["dataset"]/"output",path))
