"""Train a multiclass player-skill router on curriculum decisions."""
import json
import runpy
import sys
from pathlib import Path

import torch
from torch import nn


def practice(root, children, schema, legacy=None, padding=0):
    for child in set(children):
        path = root / child
        successes = set()
        with (path / "curriculum.jsonl").open() as stream:
            for line in stream:
                row = json.loads(line)
                if row["child"] != child or row["heldOut"] is not False:
                    raise ValueError("Only practice outcomes are eligible")
                if row["success"] and row["survived"]:
                    successes.add((row["agent"], row["episode"]))
        with (path / "decisions.jsonl").open() as stream:
            for line in stream:
                row = json.loads(line)
                if row["child"] != child or row["heldOut"] is not False:
                    raise ValueError("Only practice decisions are eligible")
                if (row["agent"], row["episode"]) not in successes:
                    continue
                # Use the executed task from a verified episode. Waiting and
                # predictions which were never executed have no training label.
                recorded = row.get("selectorSchema")
                if not row.get("selectorTarget") or not (recorded == schema or (legacy and recorded == legacy)):
                    continue
                example = dict(row["selectorInput"], target=row["selectorTarget"], heldOut=False)
                if recorded == legacy:
                    example["features"] = example["features"] + [0] * padding
                yield example


def train(directory):
    torch.set_num_threads(1)
    torch.manual_seed(714)
    data = json.loads((directory / "input.json").read_text())
    vocabulary = runpy.run_path(str(Path(__file__).resolve().parents[1] / "datasets/progression.py"))["GOALS"]
    catalogue = data["catalogue"]
    examples = data["samples"]
    # Use the progression model's own vocabulary. Both sides of a matched
    # scenario see the same long-term goal while the immediate evidence varies.
    families = {}
    for goal in vocabulary:
        families.setdefault(goal.split(":")[0], []).append(goal)
    for row in examples:
        if "familyVariant" in row:
            family = next(iter(row["goals"])).split(":")[0]
            options = families[family]
            row["goals"] = {options[row["familyVariant"] % len(options)]: 1.}
    real = list(practice(directory.parent.parent, data["children"], data["schema"],
                         data.get("legacySchema"), data["contextWidth"]-data.get("legacyWidth", 0)))
    if data["children"] and not real:
        raise ValueError("No verified skill-context decisions in those runs. Record new Practice episodes.")
    rows = examples + real
    goals = {goal: i for i, goal in enumerate(vocabulary)}
    width = data["contextWidth"]
    x = torch.zeros(len(rows), width + len(goals))
    x[:, :width] = torch.tensor([r["features"] for r in rows])
    for i, row in enumerate(rows):
        for name, probability in (row.get("goals") or {}).items():
            if name in goals:
                x[i, width + goals[name]] = probability
    y = torch.tensor([catalogue.index(r["target"]) for r in rows])
    test = torch.tensor([r["heldOut"] for r in rows])
    if not torch.isfinite(x).all():
        raise ValueError("Non-finite selector features")
    train_x, train_y = x[~test], y[~test]
    counts = train_y.bincount(minlength=len(catalogue))
    if counts.min() == 0:
        raise ValueError("Missing player skill examples")
    net = nn.Sequential(nn.Linear(x.shape[1], 64), nn.ReLU(), nn.Linear(64, len(catalogue)))
    # Unseen optional channels must be neutral until practice supplies evidence.
    with torch.no_grad():
        net[0].weight[:, train_x.abs().sum(0) == 0] = 0
    optimiser = torch.optim.AdamW(net.parameters(), lr=.006)
    schedule = torch.optim.lr_scheduler.CosineAnnealingLR(optimiser, T_max=24, eta_min=.0003)
    loss_fn = nn.CrossEntropyLoss(weight=counts.float().rsqrt())
    loss = []
    for _ in range(24):
        total = 0
        for idx in torch.randperm(len(train_y)).split(256):
            error = loss_fn(net(train_x[idx]), train_y[idx])
            optimiser.zero_grad()
            error.backward()
            optimiser.step()
            total += float(error.detach()) * len(idx)
        loss.append(total / len(train_y))
        schedule.step()
    with torch.inference_mode():
        actual = net(x[test]).argmax(1)
        correct = actual == y[test]
        tags = [r.get("channel", "Integration") for r in examples if r["heldOut"]]
        metrics = {name: float(correct[torch.tensor([t == name for t in tags])].float().mean())
                   for name in sorted(set(tags))}
        inputs = {name: int(train_x[:, start:end].ne(0).any(1).sum())
                  for name, (start, end) in data.get("inputRanges", {}).items()}
        inputs["Goal vocabulary"] = int(train_x[:, width:].ne(0).any(0).sum())
        first, last = net[0], net[2]
        result = dict(version=2, schema=data["schema"], catalogue=catalogue,
                      vocabulary=vocabulary, hashes=data["hashes"], runs=data["runs"],
                      samples=len(train_y), validation=len(correct), accuracy=float(correct.float().mean()),
                      contextAccuracy=metrics, inputs=inputs,
                      practiceRows=len(real), lessons=data["lessons"], coverage=counts.tolist(), loss=loss,
                      hidden=first.weight.tolist(), bias=first.bias.tolist(),
                      head=last.weight.tolist(), offset=last.bias.tolist())
    (directory / "model.json").write_text(json.dumps(result, allow_nan=False))


if __name__ == "__main__":
    train(Path(sys.argv[1]))
