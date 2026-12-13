"""Fit a shared, masked skill scorer from completed practice episodes."""
import json
import sys
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

CATALOGUE = ["escape", "fight", "flee", "eat", "work", "wait"]


def examples(directory, children):
    for child in children:
        folder = directory / child
        outcomes = {}
        with (folder / "curriculum.jsonl").open() as stream:
            for line in stream:
                row = json.loads(line)
                if row["heldOut"] is not False or row["child"] != child:
                    raise ValueError("Only practice outcomes can be trained")
                outcomes[row["agent"], row["episode"]] = row
        with (folder / "decisions.jsonl").open() as stream:
            for line in stream:
                row = json.loads(line)
                if row["heldOut"] is not False or row["child"] != child:
                    raise ValueError("Ineligible decision")
                result = outcomes[row["agent"], row["episode"]]
                trace = row["arbitration"]
                decision = trace["decision"]
                ranking = {c["skill"]: c for c in decision["ranking"]}
                yield ([ranking[k]["features"] for k in CATALOGUE],
                       [ranking[k]["eligible"] for k in CATALOGUE],
                       CATALOGUE.index(decision["teacher"]),
                       CATALOGUE.index(trace.get("executed", decision["selected"])),
                       [float(result["success"]), float(not result["survived"]),
                        min(1., max(0., result["ms"] - row["ms"]) / 30000)])


def selector():
    return nn.Sequential(nn.Linear(21, 24), nn.Tanh(), nn.Linear(24, 4))


def fit(rows):
    torch.manual_seed(42)
    torch.set_num_threads(1)
    if not rows:
        raise ValueError("No practice decisions")
    x, mask, target, chosen, outcomes = map(torch.tensor, zip(*rows))
    x = x.float()
    if x.shape[2] != 21 or not mask.gather(1, target[:, None]).all():
        raise ValueError("Invalid observation or teacher mask")
    net = selector()
    layer, head = net[0], net[2]
    optimiser = torch.optim.Adam(net.parameters(), lr=0.015)
    history = []
    for epoch in range(60):
        total = 0.
        for idx in torch.randperm(len(x)).split(256):
            scores = net(x[idx])
            logits = scores[:, :, 0].masked_fill(~mask[idx], -1e9)
            loss = F.cross_entropy(logits, target[idx])
            if epoch >= 20:
                predictions = scores[torch.arange(len(idx)), chosen[idx]]
                loss = loss + F.binary_cross_entropy_with_logits(
                    predictions[:, 1:3], outcomes[idx, :2])
                loss = loss + F.mse_loss(predictions[:, 3], outcomes[idx, 2])
            optimiser.zero_grad()
            loss.backward()
            optimiser.step()
            total += loss.item() * len(idx)
        history.append(total / len(x))
    return dict(version=1, catalogue=CATALOGUE, weights=layer.weight.tolist(),
                bias=layer.bias.tolist(), head=head.weight.tolist(),
                offset=head.bias.tolist(), loss=history, samples=len(rows))


if __name__ == "__main__":
    folder = Path(sys.argv[1])
    data = json.loads((folder / "input.json").read_text())
    model = fit(list(examples(folder.parent.parent, data["children"])))
    model.update(hashes=data["hashes"], runs=data["runs"])
    (folder / "model.json").write_text(json.dumps(model, allow_nan=False))
