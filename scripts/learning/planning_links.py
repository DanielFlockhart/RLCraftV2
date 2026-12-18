"""Publish a new goal dataset from world-separated, recorded planner attempts."""
import argparse
import hashlib
import json
import math
from collections import Counter
from pathlib import Path
import runpy
import time
import uuid


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def build(source, destination, perception=None):
    teacher_path = Path(__file__).resolve().parents[1]/"datasets"/"progression.py"
    teacher = runpy.run_path(str(teacher_path))
    meta = json.loads((source/"dataset.json").read_text())
    if meta["mode"] not in ("recorded", "hybrid"):
        raise ValueError("Select a world-separated recorded or hybrid dataset")
    key = str(uuid.uuid4())
    target = destination/key
    out = target/"output"
    out.mkdir(parents=True)
    worlds, attempts, versions = {}, set(), {}
    sizes, hashes, counts = {}, {}, {}
    links = {"verified": [], "memory": [], "perception": []}
    images = {}
    if perception:
        with perception.open(encoding="utf8") as stream:
            for line in stream:
                p = json.loads(line)
                if p["attempt_id"] in images:
                    raise ValueError("Duplicate perception observation")
                images[p["attempt_id"]] = p

    def link(kind, row, width, number):
        features = row["features"]
        model = str(uuid.UUID(row["model"]))
        if (versions.setdefault(kind, model) != model or len(features) != width
                or not all(math.isfinite(v) for v in features)):
            raise ValueError("Mixed checkpoints or invalid "+kind+" features")
        links[kind].append(dict(model=model, features=features, train_line=number))

    for split in teacher["SPLITS"]:
        original = "ood" if split == "ood_test" else split
        offsets, counts[split], sizes[split] = [], Counter(), 0
        path = out/(split+".jsonl")
        with (source/(original+".jsonl")).open(encoding="utf8") as rows, path.open("xb") as output:
            for line in rows:
                row = json.loads(line)
                if (row.get("source") == "synthetic" or row.get("heldOut") or not row.get("verified")
                        or not row.get("goalInput") or row["result"]["status"] not in ("SUCCESS", "FAILURE")):
                    continue
                world = row["world"]
                identity = row.get("origin") or row["id"]
                if not world or worlds.setdefault(world, split) != split or identity in attempts:
                    raise ValueError("World or attempt appears more than once across partitions")
                attempts.add(identity)
                example = {k:row["goalInput"][k] for k in ("objective","inventory","context","storage_inventories","outcomes") if k in row["goalInput"]}
                example.update(schema_version=3, diagnostics={"sampling_family":"recorded",
                    "world_scenario":"planner", "attempt_id":identity})
                label = example["target"] = teacher["teach"](example)
                counts[split][label["goal"] or "BLOCKED"] += 1
                if sizes[split] % 256 == 0:
                    offsets.append(output.tell())
                output.write((json.dumps(example, allow_nan=False)+"\n").encode())
                sizes[split] += 1
                if split != "train":
                    continue
                n = sizes[split]
                if row.get("memoryInput"):
                    link("memory",row["memoryInput"],128,n)
                if identity in images:
                    p = images.pop(identity)
                    if not row.get("observedAt") or (p["world"],p["source"],p["observedAt"]) != (world,row["source"],row["observedAt"]):
                        raise ValueError("Perception does not match the pre-action observation")
                    link("perception",p,32,n)
                goal = row.get("goalLabel")
                if goal in label["valid_goals"] and 0 <= row.get("progress", -1) <= 1:
                    links["verified"].append(dict(train_line=n,attempt_id=identity,goal=goal,
                        status="succeeded" if row["result"]["status"]=="SUCCESS" else "attempted_failed",
                        progress=row["progress"]))
        if not sizes[split]:
            raise ValueError("Missing verified goal observations for "+split)
        hashes[split] = digest(path)
        (out/(split+".index.json")).write_text(json.dumps(dict(stride=256,rows=sizes[split],offsets=offsets)))
    if images:
        raise ValueError("Perception links must belong to unique training attempts")
    for kind, rows in links.items():
        if rows:
            with (out/(kind+"-train.jsonl")).open("x", encoding="utf8") as stream:
                for row in rows:
                    print(json.dumps(dict(row,train_hash=hashes["train"]),allow_nan=False), file=stream)
    catalog = {name.lower():teacher[name] for name in ("OBJECTIVES","GOALS","MILESTONES","WORLD_FIELDS")}
    (out/"catalog.json").write_text(json.dumps(catalog))
    checksum = digest(teacher_path)
    metadata = dict(catalog, generator="progression", generator_version=teacher["VERSION"], schema_version=3,
        source_hash=checksum, split_sizes=sizes, split_hashes=hashes, goal_counts=counts,
        items=teacher["ITEMS"], item_catalog=teacher["ITEM_CATALOG"], context_keys=teacher["CONTEXT_KEYS"],
        minecraft_version="1.18.1", seed=meta["seed"], planning_dataset=source.parent.name,
        linked_rows={k:len(v) for k,v in links.items()}, sampling_policy={"scope":"Verified preview observations in independent worlds"})
    (out/"metadata.json").write_text(json.dumps(metadata))
    now = int(time.time()*1000)
    job = dict(id=key,generatorId="progression",generatorVersion=teacher["VERSION"],sourceHash=checksum,
               status="completed",createdAt=now,finishedAt=now,planningDataset=source.parent.name,
               logs=["Recorded planning decisions"],artifacts=[p.name for p in out.iterdir()],
               parameters={"seed":meta["seed"], **{("ood" if k=="ood_test" else k)+"Size":v for k,v in sizes.items()}})
    # Discovery is atomic. A failed validation never publishes a partial dataset.
    tmp = target/"job.tmp"
    tmp.write_text(json.dumps(job))
    tmp.replace(target/"job.json")
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Prepared memory dataset output directory")
    parser.add_argument("destination", type=Path, help="New dataset parent directory")
    parser.add_argument("--perception", type=Path, help="Optional frozen readings for training observations")
    args = parser.parse_args()
    print(build(args.source, args.destination, args.perception))
