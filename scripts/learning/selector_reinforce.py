"""One on-policy REINFORCE update from a verified integrated Minecraft batch."""
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import torch
from torch import nn


def trajectories(root, data, model, child, lesson):
    path = root / child

    def records(name):
        with (path / (name + ".jsonl")).open() as stream:
            for line in stream:
                row = json.loads(line)
                if (row["child"] != child or row["heldOut"] is not False or
                        row["composition"] != data["composition"] or row["lesson"] != lesson):
                    raise ValueError("Mismatched or held-out evidence")
                yield (row["agent"], row["episode"]), row

    outcomes = {}
    for key, row in records("curriculum"):
        if key in outcomes or not all(isinstance(row[k], bool) for k in ("success", "survived")):
            raise ValueError("Invalid episode outcome")
        outcomes[key] = row
    decisions = defaultdict(list)
    for key, row in records("decisions"):
        if row.get("selectorSchema") != model["schema"] or not row.get("selection"):
            raise ValueError("Missing selector policy observation")
        decisions[key].append((row["selectorInput"], row["selection"]))
    if not outcomes or outcomes.keys() != decisions.keys() or len(outcomes) != data["episodes"]:
        raise ValueError("Incomplete rollout batch")

    for key, outcome in outcomes.items():
        # Terminal reward and a per-decision cost give earlier choices credit
        # for later completion, survival and efficient use of the skills.
        reward = -1.0 if not outcome["survived"] else 1.0 if outcome["success"] else -0.6
        future = reward
        steps = []
        for row in reversed(decisions[key]):
            future -= 0.005
            steps.append((row, future))
            future *= 0.99
        yield steps, reward - 0.005 * len(steps), outcome["success"]


def train(directory):
    torch.set_num_threads(1)
    data = json.loads((directory / "input.json").read_text())
    raw = (directory.parent / data["parent"] / "model.json").read_bytes()
    if hashlib.sha256(raw).hexdigest() != data["parentHash"]:
        raise ValueError("Parent selector changed")
    model = json.loads(raw)
    if model["version"] != 2 or any(data["hashes"].get(k) != v for k, v in model["hashes"].items()):
        raise ValueError("Incompatible frozen checkpoints")
    catalogue = model["catalogue"]
    available = [name for name in catalogue if name in data["hashes"]]
    if len(available) < 2:
        raise ValueError("Select at least two installed skills")
    indices = [catalogue.index(name) for name in available]
    if len(set(data["children"])) != len(data["lessons"]) or not data["lessons"]:
        raise ValueError("Invalid scenario manifest")
    expected = data["episodes"] * len(data["lessons"])
    weights = [nn.Parameter(torch.tensor(model[k], dtype=torch.float32))
               for k in ("hidden", "bias", "head", "offset")]
    hidden, bias, head, offset = weights
    features, actions, returns, probabilities = [], [], [], []

    # Accumulate one on-policy gradient for the full course without retaining
    # every Minecraft observation or computation graph in memory.
    def accumulate():
        x = torch.tensor(features, dtype=torch.float32)
        logits = torch.relu(x @ hidden.T + bias) @ head.T + offset
        policy = torch.distributions.Categorical(logits=logits[:, indices] / 2)
        logp = policy.log_prob(torch.tensor(actions))
        if not torch.allclose(logp.detach(), torch.tensor(probabilities).log(), atol=1e-4):
            raise ValueError("Behavior policy differs from the parent")
        loss = -(logp * torch.tensor(returns)).sum() / expected
        loss.backward()
        for array in (features, actions, returns, probabilities):
            array.clear()
        return loss.item()

    total_loss = total_reward = successes = samples = 0
    for child, lesson in zip(data["children"], data["lessons"], strict=True):
        for steps, reward, success in trajectories(directory.parent.parent, data, model, child, lesson):
            total_reward += reward
            successes += int(success)
            for (state, action), gain in steps:
                goals = state.get("goals") or {}
                features.append(state["features"] + [goals.get(g, 0) for g in model["vocabulary"]])
                actions.append(available.index(action["selected"]))
                probability = action.get("behaviorProbability", 0)
                if not math.isfinite(probability) or not 0 < probability <= 1:
                    raise ValueError("Missing sampled action probability")
                probabilities.append(probability)
                returns.append(gain)
                samples += 1
                if len(features) == 512:
                    total_loss += accumulate()
    if features:
        total_loss += accumulate()
    nn.utils.clip_grad_norm_(weights, 1.0, error_if_nonfinite=True)
    torch.optim.SGD(weights, lr=0.02).step()
    result = dict(version=2, schema=model["schema"], catalogue=catalogue,
                  vocabulary=model["vocabulary"], hashes=data["hashes"], runs=data["runs"],
                  method="reinforce", parent=data["parent"], parentHash=data["parentHash"],
                  stage=data["stage"], scenarios=data["lessons"],
                  samples=samples, episodes=expected, loss=[total_loss],
                  meanReward=total_reward / expected, successRate=successes / expected,
                  hidden=hidden.tolist(), bias=bias.tolist(), head=head.tolist(), offset=offset.tolist())
    (directory / "model.json").write_text(json.dumps(result, allow_nan=False))


if __name__ == "__main__":
    train(Path(sys.argv[1]))
