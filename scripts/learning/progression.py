"""Streaming full-progression training with objective and separate storage features."""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import random
import shutil
import time

from representations import ITEM_VERSION, LEGACY_ITEMS, ProgressionNetwork, inventory_tokens, dependencies
from goal_policy import DecisionNetwork, auxiliary_loss, difficulty_loss, select, challenge
import numpy as np
import torch
# The dataset generator also has a phase1a module. Qualify the training import
# when both are loaded in the same process.
import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from learning.phase1a import GoalMLP, digest, emit, load_teacher, objective_loss, write_json

TEACHER = Path(__file__).resolve().parents[2] / "scripts/datasets/progression.py"
VERSION = "progression-1.3.0"
SPLITS = ("train", "validation", "test", "ood_test")


class Encoder:
    def __init__(self, teacher, multi=False, item_version=ITEM_VERSION):
        self.item_version = item_version
        self.teacher = teacher
        self.world_fields = getattr(teacher, "WORLD_FIELDS", {})
        self.item_indexes = {item: index for index, item in enumerate(teacher.ITEMS)}
        self.size = len(teacher.OBJECTIVES) + len(teacher.ITEMS) * 9 + len(teacher.CONTEXT_KEYS) + len(self.world_fields)

        self.mode = ("multi" if multi else "mlp") if isinstance(multi, bool) else multi
        self.multi = self.mode == "multi"
        self.structured = self.mode not in ("mlp", "multi")
        self.verified = {}
        self.perception_id = None
        self.perception_rows = {}
        self.memory_id = None
        self.memory_rows = {}
        self.goal_indexes = {g: i for i, g in enumerate(teacher.GOALS)}
        if self.multi or self.structured:
            start = len(teacher.OBJECTIVES)
            carried = len(teacher.ITEMS) * 3
            context = start + carried * 3
            self.groups = {
                "inventory": list(range(start, start + carried)),
                "storage": list(range(start + carried, context)),
                "world": list(range(context + len(teacher.CONTEXT_KEYS), self.size)),
                "vitals": [], "history": [],
                "outcomes": list(range(self.size, self.size + 2 * len(teacher.GOALS))),
                "objective": list(range(start)),
            }
            for i, key in enumerate(teacher.CONTEXT_KEYS):
                group = "vitals" if key in ("health", "hunger", "time") else (
                    "history" if key.startswith("completed:") else "world")
                self.groups[group].append(context + i)
            self.size += 2 * len(teacher.GOALS)
            # Absent evidence is distinct from an explicit negative observation.
            for key in teacher.CONTEXT_KEYS:
                if key.startswith(("source:", "opportunity:", "completed:")):
                    self.groups["history" if key.startswith("completed:") else "world"].append(self.size)
                    self.size += 1

        if self.structured:
            self.slot_offset = self.size
            self.size += 138
            if self.mode == "candidate":
                self.size += len(teacher.GOALS)

    def attach_perception(self, model_id):
        if not model_id or not self.structured or self.perception_id:
            raise ValueError("Expected one frozen perception model for structured states")
        self.perception_id = model_id
        self.groups["perception"] = list(range(self.slot_offset, self.slot_offset + 33))
        self.slot_offset += 33
        self.size += 33

    def attach_memory(self, model_id):
        if not model_id or not self.structured or self.memory_id:
            raise ValueError("Expected one frozen memory model for structured states")
        self.memory_id = model_id
        self.groups["memory"] = list(range(self.slot_offset, self.slot_offset + 129))
        self.slot_offset += 129
        self.size += 129

    def outcomes(self, example):
        n = len(self.goal_indexes)
        out = [0.] * (2 * n)
        for entry in example.get("outcomes", []):
            i = self.goal_indexes.get(entry["goal"])
            if i is not None:
                out[i] = min(2, max(0, entry["failures"])) / 2
                out[n+i] = float(entry.get("succeeded", False))
        return out

    def features(self, example):
        objective, carried, known, accessible, context = self.teacher.state(example)
        result = [float(o == objective) for o in self.teacher.OBJECTIVES]
        inventories = [0.0] * (len(self.teacher.ITEMS) * 9)
        for group, inventory in enumerate((carried, known, accessible)):
            for item, count in inventory.items():
                index = self.item_indexes.get(item)
                if index is not None and count:
                    offset = group * len(self.teacher.ITEMS) * 3 + index * 3
                    inventories[offset:offset + 3] = (1.0, count / 64, math.log1p(count) / 9)
        result.extend(inventories)
        for key in self.teacher.CONTEXT_KEYS:
            value = context.get(key, 20 if key in ("health", "hunger") else 0)
            scale = self.world_fields[key].get("max", 1) if key in self.world_fields else 20 if key in ("health", "hunger") else 24000 if key == "time" else 1
            result.append(float(value) / scale)
        result.extend(float(key in context) for key in self.world_fields)
        if self.multi or self.structured:
            result.extend(self.outcomes(example))
            result.extend(float(k in context) for k in self.teacher.CONTEXT_KEYS
                          if k.startswith(("source:", "opportunity:", "completed:")))
        if self.perception_id:
            reading = example.get("perception")
            if reading is None:
                result.extend([0.] * 33)
            else:
                features = reading["features"]
                if (reading["model"] != self.perception_id or len(features) != 32 or
                        not all(math.isfinite(x) for x in features)):
                    raise ValueError("Mismatched perception model or invalid features")
                result.extend([1., *features])
        if self.memory_id:
            reading = example.get("memory")
            if reading is None:
                result.extend([0.] * 129)
            else:
                features = reading["features"]
                if (reading["model"] != self.memory_id or len(features) != 128 or
                        not all(math.isfinite(x) for x in features)):
                    raise ValueError("Mismatched memory model or invalid features")
                result.extend([1., *features])
        if self.structured:
            result.extend(v for row in inventory_tokens(example["inventory"]["slots"], self.item_version) for v in row)
            if self.mode == "candidate":
                step = self.teacher.STEPS.get(objective)
                required = self.teacher.requirements(step) if step else {}
                for goal in self.teacher.GOALS:
                    item = goal.partition(":")[2]
                    quantity = example.get("quantities", {}).get(goal, max(1, required.get(item, 1) - carried.get(item, 0)))
                    if type(quantity) is not int or not 1 <= quantity <= 4096:
                        raise ValueError("Invalid candidate quantity")
                    result.append(math.log1p(quantity) / 9)
        return result


def network(encoder, architecture):
    if encoder.structured:
        return ProgressionNetwork(encoder, **architecture)
    cls, inputs = (DecisionNetwork, encoder) if encoder.multi else (GoalMLP, encoder.size)
    return cls(inputs, len(encoder.teacher.GOALS), **architecture)


def batches(directory, split, encoder, batch_size, shuffle_seed=None, balance=False):
    """At most 8 batches of examples/features in RAM; all splits stream from disk."""
    path = Path(directory) / (split + ".jsonl")
    rng = random.Random(shuffle_seed)
    buffer = []
    augment = random.Random(shuffle_seed)
    training = shuffle_seed is not None
    def pack(rows):
        x, labels, soft, masks, objectives, scenarios = [], [], [], [], [], []
        families, failures, attempts = [], [], []
        for example in rows:
            target = encoder.teacher.teach(example)
            if target != example["target"]:
                raise ValueError("Dataset label does not match the frozen teacher")
            attempt = example.pop("_attempt", None)
            if attempt:
                if attempt["goal"] not in target["valid_goals"]:
                    raise ValueError("Verified attempt is illegal for its linked observation")
            elif training and encoder.mode == "partial" and augment.random() < .6:
                example.pop("perception", None)
                example.pop("memory", None)
                example = challenge(example, augment.choice(["partial", "locked", "stale", "lost_inventory"]))
                target = encoder.teacher.teach(example)
            elif training and balance and augment.random() < .2:
                # Train only on perturbations of training examples. Hold urgent cases out.
                example.pop("perception", None)
                example.pop("memory", None)
                example = challenge(example, augment.choice(["partial", "locked", "lost_inventory"]))
                target = encoder.teacher.teach(example)
            if training and encoder.multi:
                # Simulate an earlier attempt, without using the preferred label.
                candidates = sorted(set(target["valid_goals"]) - {"COMPLETE", "EXPLORE", "SEEK_SAFETY"})
                if not attempt and candidates and augment.random() < .4:
                    f = augment.randrange(3)
                    example = {**example, "outcomes": [{"goal": augment.choice(candidates),
                               "failures": f, "succeeded": f == 0}]}
                if attempt:
                    attempts.append((len(x), encoder.goal_indexes[attempt["goal"]],
                                     float(attempt["status"] == "succeeded"), attempt["progress"]))
                failures.append(encoder.outcomes(example)[:len(encoder.teacher.GOALS)])
            families.append(example["diagnostics"].get("sampling_family", "unknown"))
            x.append(encoder.features(example))
            labels.append(target["goal_id"] if target["goal_id"] is not None else -1)
            soft.append([target["probabilities"].get(g, 0) for g in encoder.teacher.GOALS])
            masks.append([target["valid_goals"].get(g, False) for g in encoder.teacher.GOALS])
            objectives.append(example["objective"])
            scenarios.append(example["diagnostics"].get("world_scenario", "legacy"))
        return (torch.tensor(x, dtype=torch.float32), torch.tensor(labels),
                torch.tensor(soft, dtype=torch.float32), torch.tensor(masks), objectives, scenarios, families,
                (torch.tensor(failures) * 2, attempts) if failures else None)
    with path.open(encoding="utf8") as handle:
        for number, line in enumerate(handle, 1):
            example = json.loads(line)
            if training and number in encoder.perception_rows:
                example["perception"] = encoder.perception_rows[number]
            if training and number in encoder.memory_rows:
                example["memory"] = encoder.memory_rows[number]
            if training and number in encoder.verified:
                example["_attempt"] = encoder.verified[number]
            if example.get("schema_version") != 3:
                raise ValueError("Expected full-progression inventory schema 3")
            buffer.append(example)
            if len(buffer) >= batch_size * 8:
                if shuffle_seed is not None:
                    rng.shuffle(buffer)
                for start in range(0, len(buffer), batch_size):
                    yield pack(buffer[start:start + batch_size])
                buffer.clear()
        if shuffle_seed is not None:
            rng.shuffle(buffer)
        for start in range(0, len(buffer), batch_size):
            yield pack(buffer[start:start + batch_size])


def evaluate(model, directory, split, encoder, args, device):
    model.eval()
    totals = Counter()
    per_goal, per_objective, per_world = {}, {}, {}
    per_family, difficulty, calibration = {}, {}, {}
    for x, labels, soft, masks, objectives, scenarios, families, _ in batches(directory, split, encoder, args.batch_size):
        with torch.inference_mode():
            logits, blocked = model(x.to(device))[:2]
            loss = objective_loss(logits, blocked, labels.to(device), soft.to(device), args.hard_weight)
            logits, blocked = logits.cpu(), blocked.sigmoid().cpu() >= .5
            raw = logits.argmax(-1)
            order = logits.masked_fill(~masks, -torch.inf).argsort(dim=-1, descending=True, stable=True)
            eligible = select(logits, masks, encoder.goal_indexes["EXPLORE"])
            policy = logits.masked_fill(~eligible, -torch.inf).argmax(1)
            pred = order[:, 0].clone()
            pred[~masks.any(-1)] = -1
        active = labels >= 0
        confidence = logits.softmax(1).amax(1)
        for n, conf, hit, raw_hit, illegal in zip(masks.sum(1).tolist(), confidence.tolist(),
                (pred == labels).tolist(), (raw == labels).tolist(), (~masks.gather(1, raw[:, None]).squeeze(1)).tolist()):
            if not n:
                continue
            bucket = difficulty.setdefault(str(n), Counter())
            bucket.update(rows=1, correct=int(hit), raw_correct=int(raw_hit), invalid=int(illegal))
            calibration.setdefault(min(9, int(conf * 10)), Counter()).update(rows=1, correct=int(raw_hit), confidence=conf)
        actual_blocked = ~active
        correct = pred == labels
        totals.update(rows=len(labels), active=int(active.sum()), blocked=int(actual_blocked.sum()),
                      loss=float(loss) * len(labels), correct=int((correct & active).sum()),
                      raw_correct=int(((raw == labels) & active).sum()),
                      top3=int(((order[:, :3] == labels[:, None]).any(-1) & active).sum()),
                      invalid=int((~masks.gather(1, raw[:, None]).squeeze(1) & active).sum()),
                      blocked_correct=int((blocked == actual_blocked).sum()),
                      predicted_blocked=int(blocked.sum()), tp=int((blocked & actual_blocked).sum()))
        totals["policy"] += int(((policy == labels) & active).sum())
        for label, ok, objective, scenario, family in zip(labels.tolist(), correct.tolist(), objectives, scenarios, families):
            if label < 0:
                continue
            entry = per_family.setdefault(family, Counter())
            entry.update(rows=1, correct=int(ok))
            goal = encoder.teacher.GOALS[label] if label >= 0 else "BLOCKED"
            if goal.startswith(("prepare:", "acquire:", "retrieve:")):
                totals["prerequisites"] += 1
                totals["prerequisite_errors"] += int(not ok)
            for key, mapping in [(goal, per_goal), (objective, per_objective), (scenario, per_world)]:
                entry = mapping.setdefault(key, {"rows": 0, "correct": 0})
                entry["rows"] += 1
                entry["correct"] += ok
    def ratio(n, d):
        return totals[n] / totals[d] if totals[d] else None
    return {"rows": totals["rows"], "actionable_rows": totals["active"], "blocked_rows": totals["blocked"],
            "loss": ratio("loss", "rows"), "top1": ratio("correct", "active"), "top3": ratio("top3", "active"),
            "raw_top1": ratio("raw_correct", "active"), "raw_invalid_rate": ratio("invalid", "active"),
            "masked_invalid_rate": 0 if totals["active"] else None,
            "blocked_accuracy": ratio("blocked_correct", "rows"), "blocked_precision": ratio("tp", "predicted_blocked"),
            "blocked_recall": ratio("tp", "blocked"),
            "legal_choice_counts": difficulty,
            "prerequisite_error_rate": ratio("prerequisite_errors", "prerequisites"),
            "ambiguous_rows": sum(v["rows"] for k, v in difficulty.items() if k != "1"),
            "ambiguous_accuracy": (sum(v["correct"] for k, v in difficulty.items() if k != "1") /
                                   (totals["active"] - difficulty.get("1", {}).get("rows", 0))
                                   if totals["active"] > difficulty.get("1", {}).get("rows", 0) else None),
            "confidence_bins": {str(i): {"rows": v["rows"], "accuracy": v["correct"]/v["rows"]}
                                for i, v in calibration.items()},
            "raw_ece": sum(abs(v["confidence"] - v["correct"]) for v in calibration.values()) / max(totals["active"], 1),
            "policy_top1": ratio("policy", "active"),
            "per_family": {k: {"rows": v["rows"], "goal_accuracy": v["correct"] / v["rows"],
                               "selection_accuracy": None} for k, v in per_family.items()},
            "per_goal": {k: {"rows": v["rows"], "accuracy": v["correct"] / v["rows"]} for k, v in per_goal.items()},
            "per_objective": {k: {"rows": v["rows"], "accuracy": v["correct"] / v["rows"]} for k, v in per_objective.items()},
            "per_world_scenario": {k: {"rows": v["rows"], "accuracy": v["correct"] / v["rows"]} for k, v in per_world.items()}}


class GoalPredictor:
    def __init__(self, model_dir):
        directory = Path(model_dir)
        self.directory = directory
        self.config = json.loads((directory / "config.json").read_text())
        if self.config["model_version"] not in ("progression-1.0.0", "progression-1.1.0", "progression-1.2.0", VERSION) or digest(directory / "teacher.py") != self.config["teacher_hash"]:
            raise ValueError("Incompatible progression model or teacher")
        self.teacher = load_teacher(directory / "teacher.py")
        self.encoder = Encoder(self.teacher, self.config.get("network", "mlp"), self.config.get("item_version", LEGACY_ITEMS))
        if self.config.get("perception_model"):
            self.encoder.attach_perception(self.config["perception_model"])
        if self.config.get("memory_model"):
            self.encoder.attach_memory(self.config["memory_model"])
        self.model = network(self.encoder, self.config["architecture"])
        self.model.load_state_dict(torch.load(directory / "checkpoint.pt", map_location="cpu", weights_only=True))
        self.model.eval()

    def predict(self, example):
        start = time.perf_counter()
        target = self.teacher.teach(example)
        names = self.teacher.GOALS
        valid = torch.tensor([target["valid_goals"].get(g, False) for g in names])
        with torch.inference_mode():
            outputs = self.model(torch.tensor([self.encoder.features(example)], dtype=torch.float32))
            logits, blocked = outputs[:2]
            failures = torch.tensor([self.encoder.outcomes(example)[:len(names)]]) * 2
            for protected in ("COMPLETE", "SEEK_SAFETY", "EXPLORE"):
                if protected in names:
                    failures[:, names.index(protected)] = 0
            allowed = select(logits, valid[None], names.index("EXPLORE"), failures)[0]
            raw = logits[0].softmax(-1)
            probs = logits[0].masked_fill(~allowed, -torch.inf).softmax(-1) if valid.any() else torch.zeros(len(names))
        ranked = [{"goal": names[i], "goal_id": i, "probability": float(probs[i])} for i in probs.argsort(descending=True, stable=True).tolist() if allowed[i]]
        goal = ranked[0]["goal"] if ranked else None
        masked = int(logits[0].masked_fill(~valid, -torch.inf).argmax()) if valid.any() else None
        extra = {}
        if len(outputs) == 4 and ranked:
            idx = ranked[0]["goal_id"]
            extra = {"feasibility": float(outputs[2][0, idx].sigmoid()),
                     "expected_progress": float(outputs[3][0, idx].sigmoid())}
        bucket = str(min(9, int(float(raw.max())*10)))
        calibrated = self.config.get("calibration", {}).get(bucket, {})
        return {**extra, "calibrated_confidence": calibrated.get("accuracy"),
                "calibration_samples": calibrated.get("rows", 0),
                "auxiliary_source": "mixed" if self.config.get("verified_attempts") else "synthetic",
                "raw_confidence": float(raw.max()), "legal_count": int(valid.sum()),
                "uncertainty": float(-(raw * raw.clamp_min(1e-12).log()).sum()),
                "masked_goal": names[masked] if masked is not None else None,
                "teacher_goal": target["goal"], "raw_goal": names[int(raw.argmax())],
                "recovery": bool(((failures[0] >= 2) & valid & ~allowed).any()),
                "model_version": self.config["model_version"], "objective": example["objective"], "goal": goal,
                "goal_id": ranked[0]["goal_id"] if ranked else None,
                "status": "blocked" if not goal else "complete" if goal == "COMPLETE" else "actionable",
                "blocked_probability": float(blocked.sigmoid()[0]),
                "probabilities": dict(zip(names, probs.tolist())), "raw_probabilities": dict(zip(names, raw.tolist())),
                "valid_goals": dict(zip(names, valid.tolist())), "ranked_goals": ranked,
                "latency_ms": (time.perf_counter() - start) * 1000}


def recover_evaluation(output, metadata, model, args):
    """Use a finished epoch set only when its inputs and network match exactly."""
    from uuid import UUID
    source = getattr(args,"evaluation_from",None)
    if not source:
        return [],0
    key = str(UUID(source))
    root = output.parents[1]/key
    old = root/"output"
    job = json.loads((root/"job.json").read_text())
    if (job["id"]!=key or job["datasetId"]!=args.dataset_id or job["status"]!="failed"
            or job.get("parentId") or args.parent_dir or old.resolve()==output.resolve()):
        raise ValueError("Evaluation recovery requires a failed original training run")
    def configuration(path):
        cfg=json.loads((path/"config.json").read_text())
        cfg.pop("calibration",None)
        cfg.pop("evaluation_recovered_from",None)
        for name in ("output_dir","dataset_dir","evaluation_from"):
            cfg["parameters"].pop(name,None)
        return cfg
    if configuration(old)!=configuration(output):
        raise ValueError("Evaluation recovery requires identical model configuration")
    if json.loads((old/"dataset.json").read_text())["split_hashes"]!=metadata["split_hashes"]:
        raise ValueError("Evaluation recovery dataset changed")
    history=list(map(json.loads,(old/"history.jsonl").read_text().splitlines()))
    if [x["epoch"] for x in history]!=list(range(1,args.epochs+1)):
        raise ValueError("Training did not finish every epoch")
    state=torch.load(old/"training-state.pt",map_location="cpu",weights_only=True)
    best,epoch=float("inf"),0
    for metric in history:
        if metric["validation_loss"]<best-1e-6:
            best,epoch=metric["validation_loss"],metric["epoch"]
    if not epoch or state["epoch"]!=epoch:
        raise ValueError("Best checkpoint does not match training history")
    model.load_state_dict(torch.load(old/"checkpoint.pt",map_location="cpu",weights_only=True))
    for file in ("checkpoint.pt","training-state.pt","history.jsonl"):
        shutil.copyfile(old/file,output/file)
    config=json.loads((output/"config.json").read_text())
    config["evaluation_recovered_from"]=key
    write_json(output/"config.json",config)
    emit("recovered",source=key,best_epoch=epoch)
    for metric in history:
        emit("epoch",**metric,best_epoch=epoch)
    return history,epoch


def train(args, notify=emit):
    start = time.perf_counter()
    torch.set_num_threads(args.threads)
    random.seed(args.seed)
    torch.manual_seed(args.seed)
    directory, output = Path(args.dataset_dir), Path(args.output_dir)
    metadata = json.loads((directory / "metadata.json").read_text())
    if metadata["generator"] != "progression" or metadata["source_hash"] != digest(TEACHER):
        raise ValueError("Generate a dataset with the current progression teacher")
    if not metadata["split_sizes"]["train"] or not metadata["split_sizes"]["validation"]:
        raise ValueError("Training and validation splits must be nonempty")
    # Verify saved split bytes before fitting; data integrity is checked without holding rows in RAM.
    for split in SPLITS:
        notify("loading", split=split)
        hasher = hashlib.sha256()
        with (directory / (split + ".jsonl")).open("rb") as handle:
            for chunk in iter(lambda: handle.read(1024 * 1024), b""):
                hasher.update(chunk)
        if hasher.hexdigest() != metadata["split_hashes"][split]:
            raise ValueError("Dataset split hash mismatch")
    output.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(TEACHER, output / "teacher.py")
    teacher = load_teacher(output / "teacher.py")
    version = ITEM_VERSION
    if args.parent_dir:
        version = json.loads((Path(args.parent_dir) / "config.json").read_text()).get("item_version", LEGACY_ITEMS)
    encoder = Encoder(teacher, args.network, version)
    linked = directory / "perception-train.jsonl"
    if encoder.structured and metadata.get("perception_model"):
        import uuid
        model_id = str(uuid.UUID(metadata["perception_model"]))
        model_dir = directory.parents[2] / "perception" / model_id / "output"
        if digest(model_dir / "checkpoint.pt") != metadata["perception_checkpoint"]:
            raise ValueError("Frozen perception checkpoint changed")
        if linked.exists():
            raise ValueError("Cannot mix embedded and manually linked perception features")
        encoder.attach_perception(model_id)
        linked = directory / "metadata.json"
    elif encoder.structured and linked.exists():
        with linked.open(encoding="utf8") as records:
            for record in map(json.loads, records):
                if not encoder.perception_id:
                    encoder.attach_perception(record["model"])
                line = record["train_line"]
                if (record["train_hash"] != metadata["split_hashes"]["train"] or
                        not 1 <= line <= metadata["split_sizes"]["train"] or line in encoder.perception_rows or
                        record["model"] != encoder.perception_id):
                    raise ValueError("Perception record does not match the training observations")
                encoder.perception_rows[line] = record
    linked_memory = directory / "memory-train.jsonl"
    if encoder.structured and linked_memory.exists():
        with linked_memory.open(encoding="utf8") as records:
            for record in map(json.loads, records):
                if not encoder.memory_id:
                    encoder.attach_memory(record["model"])
                line = record["train_line"]
                if (record["train_hash"] != metadata["split_hashes"]["train"] or
                        not 1 <= line <= metadata["split_sizes"]["train"] or line in encoder.memory_rows or
                        record["model"] != encoder.memory_id):
                    raise ValueError("Memory record does not match the training observations")
                encoder.memory_rows[line] = record
    attempts = directory / "verified-train.jsonl"
    if encoder.multi and attempts.exists():
        for record in map(json.loads, attempts.read_text().splitlines()):
            line = record["train_line"]
            if (record["train_hash"] != metadata["split_hashes"]["train"] or
                    not 1 <= line <= metadata["split_sizes"]["train"] or line in encoder.verified or
                    record["status"] not in ("succeeded", "attempted_failed") or
                    not 0 <= record["progress"] <= 1 or record["goal"] not in encoder.goal_indexes or
                    not record.get("attempt_id")):
                raise ValueError("Invalid verified training attempt")
            encoder.verified[line] = record
    architecture = {"width": args.width, "layers": args.layers, "dropout": args.dropout}
    device = torch.device(args.device)
    model = network(encoder, architecture).to(device)
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.learning_rate)
    start_epoch = 0
    if args.parent_dir:
        parent = Path(args.parent_dir)
        config = json.loads((parent / "config.json").read_text())
        if config.get("network", "mlp") != args.network or config["teacher_hash"] != digest(TEACHER) or config["architecture"] != architecture:
            raise ValueError("Parent model architecture and teacher must match")
        if config.get("perception_model") != encoder.perception_id:
            raise ValueError("Parent model used a different perception encoder")
        if args.continue_training and config.get("perception_hash") != (digest(linked) if encoder.perception_id else None):
            raise ValueError("Perception observations changed")
        if config.get("memory_model") != encoder.memory_id:
            raise ValueError("Parent model used a different memory encoder")
        if args.continue_training and config.get("memory_hash") != (digest(linked_memory) if encoder.memory_id else None):
            raise ValueError("Memory observations changed")
        model.load_state_dict(torch.load(parent / "checkpoint.pt", map_location=device, weights_only=True))
        if args.continue_training:
            if config.get("verified_hash") != (digest(attempts) if encoder.verified else None):
                raise ValueError("Verified training attempts changed")
            parent_data = json.loads((parent / "dataset.json").read_text())
            if parent_data["split_hashes"] != metadata["split_hashes"]:
                raise ValueError("Continue training requires unchanged dataset splits")
            if config["parameters"].get("balance", "off") != args.balance:
                raise ValueError("Continue training requires unchanged balancing")
            for key in ("batch_size", "learning_rate", "hard_weight", "seed"):
                if config["parameters"][key] != getattr(args, key):
                    raise ValueError("Continue training requires unchanged optimizer settings")
            saved = torch.load(parent / "training-state.pt", map_location=device, weights_only=True)
            optimizer.load_state_dict(saved["optimizer"])
            torch.set_rng_state(saved["rng"].cpu())
            start_epoch = saved["epoch"]
    write_json(output / "config.json", {"model_version": VERSION,
               "item_version": encoder.item_version,
               "perception_model": encoder.perception_id,
               "perception_hash": digest(linked) if encoder.perception_id else None,
               "memory_model": encoder.memory_id,
               "memory_hash": digest(linked_memory) if encoder.memory_id else None,
               "dependencies": dependencies(teacher) if encoder.structured else {},
               "modules": str(model), "trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
               "verified_attempts": len(encoder.verified),
               "verified_hash": digest(attempts) if encoder.verified else None, "network": args.network,
               "branches": {k: len(v) for k, v in getattr(encoder, "groups", {}).items()},
               "teacher_hash": digest(TEACHER),
               "architecture": architecture, "features": {"objective": "explicit", "storage": "known and accessible encoded separately", "world": "separate observed value and known/unknown feature per field", "input_size": encoder.size},
               "goals": teacher.GOALS, "objectives": teacher.OBJECTIVES, "parameters": vars(args)})
    write_json(output / "dataset.json", metadata)
    baseline = evaluate(model, directory, "validation", encoder, args, device)
    notify("baseline", validation=baseline)
    best, stale, best_epoch = float("inf"), 0, 0
    if args.parent_dir:
        best = baseline["loss"]
        torch.save(model.state_dict(), output / "checkpoint.pt")
        torch.save({"optimizer": optimizer.state_dict(), "rng": torch.get_rng_state(),
                    "epoch": start_epoch}, output / "training-state.pt")
    history, best_epoch = recover_evaluation(output, metadata, model, args)
    recovered_seconds = history[-1]["elapsed_seconds"] if history else 0.
    for epoch in range(len(history)+1, args.epochs + 1):
        model.train()
        total_loss, rows = 0, 0
        for x, labels, soft, masks, objectives, scenarios, families, failures in batches(directory, "train", encoder, args.batch_size, args.seed + start_epoch + epoch, args.balance == "on"):
            optimizer.zero_grad(set_to_none=True)
            outputs = model(x.to(device))
            logits, blocked = outputs[:2]
            labels, soft, masks = labels.to(device), soft.to(device), masks.to(device)
            if args.balance == "on":
                loss = difficulty_loss(logits, labels, soft, masks, args.hard_weight)
                loss += torch.nn.functional.binary_cross_entropy_with_logits(blocked, (labels < 0).float())
            else:
                loss = objective_loss(logits, blocked, labels, soft, args.hard_weight)
            if encoder.multi:
                counts, attempts = failures
                proxy = torch.ones(len(labels), dtype=torch.bool, device=device)
                if attempts:
                    observed_rows, goals, successes, progress = zip(*attempts)
                    proxy[list(observed_rows)] = False
                    loss += torch.nn.functional.binary_cross_entropy_with_logits(
                        outputs[2][list(observed_rows), list(goals)], torch.tensor(successes, device=device))
                    loss += (outputs[3][list(observed_rows), list(goals)].sigmoid() -
                             torch.tensor(progress, device=device)).square().mean()
                if proxy.any():
                    loss += auxiliary_loss(tuple(o[proxy] for o in outputs), masks[proxy], soft[proxy], counts.to(device)[proxy])
            if not torch.isfinite(loss):
                raise ValueError("Nonfinite training loss")
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 5)
            optimizer.step()
            rows += len(labels)
            total_loss += float(loss.detach()) * len(labels)
            if rows % (args.batch_size * 100) == 0:
                notify("training_progress", epoch=epoch, rows=rows, total=metadata["split_sizes"]["train"])
        validation = evaluate(model, directory, "validation", encoder, args, device)
        metric = {"epoch": epoch, "train_loss": total_loss / rows, "validation_loss": validation["loss"],
                  "validation_top1": validation["top1"], "validation_top3": validation["top3"],
                  "validation_blocked_accuracy": validation["blocked_accuracy"], "elapsed_seconds": time.perf_counter() - start}
        history.append(metric)
        with (output / "history.jsonl").open("a") as handle:
            handle.write(json.dumps(metric) + "\n")
        if validation["loss"] < best - 1e-6:
            best, stale, best_epoch = validation["loss"], 0, epoch
            torch.save({k: v.detach().cpu() for k, v in model.state_dict().items()}, output / "checkpoint.pt")
            torch.save({"optimizer": optimizer.state_dict(), "rng": torch.get_rng_state(), "epoch": start_epoch + epoch}, output / "training-state.pt")
        else:
            stale += 1
        notify("epoch", **metric, best_epoch=best_epoch)
        if stale >= args.patience:
            break
    model.load_state_dict(torch.load(output / "checkpoint.pt", map_location=device, weights_only=True))
    reports = {}
    for split in SPLITS:
        notify("loading",split="evaluation · "+split)
        reports[split] = evaluate(model,directory,split,encoder,args,device)
    config = json.loads((output / "config.json").read_text())
    config["calibration"] = reports["validation"]["confidence_bins"]
    write_json(output / "config.json", config)
    predictor = GoalPredictor(output)
    with (directory / "validation.jsonl").open() as handle:
        example = json.loads(handle.readline())
    predictor.predict(example)
    latencies = [predictor.predict(example)["latency_ms"] for _ in range(20)]
    reordered = json.loads(json.dumps(example))
    reordered["inventory"]["slots"].reverse()
    reordered["storage_inventories"].reverse()
    write_json(output / "evaluation.json", {"best_epoch": best_epoch, "epochs_completed": len(history),
               "parameter_count": sum(p.numel() for p in model.parameters()), "training_seconds": recovered_seconds + time.perf_counter() - start,
               "baseline_validation": baseline, "splits": reports,
               "input_overlap": {"all_splits": 0}, "overlap_method": "disk-backed global semantic uniqueness at generation; split byte hashes verified before training",
               "slot_order_invariant": predictor.predict(example)["probabilities"] == predictor.predict(reordered)["probabilities"],
               "latency": {"device": "cpu", "samples": 20, "median_ms": float(np.median(latencies)),
                           "p95_ms": float(np.percentile(latencies, 95)), "includes": "features + model + teacher validity; warm process"}})
    from goal_review import review
    notify("loading", split="decision diagnostics")
    review(predictor, directory, output / "review")
    notify("completed", best_epoch=best_epoch)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["train"])
    for flag in ("dataset-dir", "output-dir"):
        parser.add_argument("--" + flag, required=True)
    parser.add_argument("--dataset-id", default="manual")
    parser.add_argument("--evaluation-from")
    parser.add_argument("--parent-dir")
    parser.add_argument("--parent-id")
    parser.add_argument("--continue-training", action="store_true")
    for flag, default in [("epochs", 30), ("batch-size", 256), ("width", 128), ("layers", 3), ("patience", 5), ("seed", 42), ("threads", 2)]:
        parser.add_argument("--" + flag, type=int, default=default)
    for flag, default in [("learning-rate", .001), ("dropout", .1), ("hard-weight", .5)]:
        parser.add_argument("--" + flag, type=float, default=default)
    parser.add_argument("--network", choices=["mlp", "multi", "state", "embedding", "partial", "candidate"], default="mlp")
    parser.add_argument("--balance", choices=["on", "off"], default="on")
    parser.add_argument("--device", choices=["cpu", "cuda"], default="cpu")
    args = parser.parse_args()
    bounds = {"epochs": (1,1000), "batch_size": (8,8192), "width": (16,1024), "layers": (1,8), "patience": (1,100), "seed": (0,2147483647), "threads": (1,16), "learning_rate": (1e-6,.1), "dropout": (0,.8), "hard_weight": (0,1)}
    for key, (low, high) in bounds.items():
        if not low <= getattr(args, key) <= high:
            parser.error(f"{key} must be in {low}..{high}")
    train(args)


if __name__ == "__main__":
    main()
