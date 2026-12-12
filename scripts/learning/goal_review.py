"""Offline, bounded-memory review of a frozen progression checkpoint."""
import argparse
from collections import Counter, defaultdict
import hashlib
import json
import random
from pathlib import Path
import torch

from goal_policy import challenge, select

VARIANTS = ("partial", "locked", "lost_inventory", "urgent")


def cases(path, teacher, count=256):
    # Sample the whole test split. The first rows are a deliberate item catalog sweep.
    rng = random.Random(1729)
    samples = {v: [] for v in VARIANTS}
    sizes = Counter()
    with path.open(encoding="utf8") as source:
        for index, line in enumerate(source, 1):
            row = json.loads(line)
            for variant in VARIANTS:
                if variant == "locked" and not any(s["accessible"] for s in row["storage_inventories"]):
                    continue
                example = challenge(row, variant)
                if example == row:
                    continue
                sizes[variant] += 1
                group = samples[variant]
                offset = len(group) if len(group) < count else rng.randrange(sizes[variant])
                if offset < count:
                    example["diagnostics"] = {**row["diagnostics"], "challenge": variant, "source": index}
                    if offset == len(group):
                        group.append(example)
                    else:
                        group[offset] = example
    for group in samples.values():
        for example in group:
            example["target"] = teacher.teach(example)
            yield example


def evaluate(predictor, lines):
    teacher = predictor.teacher
    names = teacher.GOALS
    stats = defaultdict(Counter)
    confusion = Counter()
    errors = []
    bins = defaultdict(Counter)
    samples = []

    @torch.inference_mode()
    def score():
        features = torch.tensor([predictor.encoder.features(row) for _, row in samples], dtype=torch.float32)
        outputs = predictor.model(features)
        logits, blocked = outputs[:2]
        masks = torch.tensor([[bool(row["target"]["valid_goals"].get(g)) for g in names]
                              for _, row in samples], dtype=torch.bool)
        allowed = select(logits, masks, names.index("EXPLORE"))
        raw = logits.argmax(1).tolist()
        masked = logits.masked_fill(~masks, -torch.inf).argmax(1).tolist()
        policy = logits.masked_fill(~allowed, -torch.inf).argmax(1).tolist()
        confidence = logits.softmax(1).amax(1).tolist()
        for i, (index, row) in enumerate(samples):
            target = row["target"]
            diag = row["diagnostics"]
            n = int(masks[i].sum())
            truth = target["goal"]
            chosen = names[policy[i]] if n else None
            preferred = names[masked[i]] if n else None
            predicted_block = bool(blocked[i] >= 0)
            groups = ["all", "choices/" + ("4+" if n >= 4 else str(n)),
                      "family/" + diag["sampling_family"], "objective/" + row["objective"]]
            if n >= 2:
                groups.append("multiple")
            if "challenge" in diag:
                groups.append("challenge/" + diag["challenge"])
            for key in groups:
                c = stats[key]
                c.update(rows=1, blocked=int(not n), detected=int(not n and predicted_block),
                         false_blocks=int(n > 0 and predicted_block))
                if n:
                    c.update(active=1, raw=int(names[raw[i]] == truth), masked=int(preferred == truth),
                             policy=int(chosen == truth), invalid=int(not masks[i, raw[i]]),
                             equivalent=int(target["probabilities"][chosen] == target["probabilities"][truth]))
            if n:
                bins[min(9, int(confidence[i]*10))].update(rows=1, confidence=confidence[i],
                                                            correct=int(names[raw[i]] == truth))
            if chosen != truth:
                confusion[truth, chosen] += 1
            if (chosen != truth or preferred != truth or predicted_block != (not n)) and len(errors) < 600:
                errors.append(dict(index=index, objective=row["objective"], family=diag["sampling_family"],
                                   teacher=truth, raw=names[raw[i]], masked=preferred, policy=chosen,
                                   choices=n, confidence=confidence[i], blocked=predicted_block))
        samples.clear()

    for index, line in enumerate(lines, 1):
        samples.append((index, json.loads(line)))
        if len(samples) == 128:
            score()
    if samples:
        score()
    return {"groups": stats, "errors": errors, "confidence": bins,
            "confusion": [[a, b, count] for (a, b), count in confusion.most_common(50)]}


def review(predictor, dataset, destination):
    destination.mkdir(parents=True, exist_ok=True)
    metadata = json.loads((predictor.directory / "dataset.json").read_text(encoding="utf8"))
    challenge_path = destination / "challenges.jsonl"
    reports = {}
    for split in ("validation", "test", "ood_test"):
        path = dataset / (split + ".jsonl")
        with path.open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != metadata["split_hashes"][split]:
                raise ValueError("Review dataset differs from checkpoint")
        with path.open(encoding="utf8") as source:
            reports[split] = evaluate(predictor, source)
    with challenge_path.open("w", encoding="utf8") as out:
        for row in cases(dataset / "test.jsonl", predictor.teacher):
            out.write(json.dumps(row, separators=(",", ":")) + "\n")
    with challenge_path.open(encoding="utf8") as source:
        reports["challenges"] = evaluate(predictor, source)
    tmp = destination / "decisions.tmp"
    tmp.write_text(json.dumps(reports, allow_nan=False), encoding="utf8")
    tmp.replace(destination / "decisions.json")


if __name__ == "__main__":
    from progression import GoalPredictor
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--dataset-dir", type=Path, required=True)
    args = parser.parse_args()
    torch.set_num_threads(1)
    review(GoalPredictor(args.model_dir), args.dataset_dir, args.model_dir.parent / "review")
