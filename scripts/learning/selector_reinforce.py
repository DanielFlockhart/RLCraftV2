"""One on-policy REINFORCE update from a verified integrated Minecraft batch."""
import hashlib
import json
import math
import sys
from collections import defaultdict
from pathlib import Path

import torch
from torch import nn


def progress_returns(data, proof, child, ticks):
    """Credit each verified first occurrence to the skill that earned it."""
    events = proof.get("progress")
    checked = data.get("progressByChild", {}).get(child)
    if data.get("stage") != "10" or not isinstance(events, list) or events != checked:
        raise ValueError("Missing or changed full-game progression ledger")
    path = Path(__file__).resolve().parents[2] / "packages/core/src/game-rewards.json"
    schedule = json.loads(path.read_text(encoding="utf8"))
    seen = set()
    gains = defaultdict(float)
    previous = 0
    for event in events:
        key, tick = event["id"], event["tick"]
        if (key not in schedule or key in seen or type(tick) is not int or
                tick < previous or tick not in ticks):
            raise ValueError("Invalid progression reward or decision tick")
        rule = schedule[key]
        source, evidence = event["source"], event["evidence"]
        elapsed = proof.get("milestones", {}).get(rule["milestone"])
        live = type(elapsed) in (int, float) and math.isfinite(elapsed) and elapsed >= 0
        if not (
            (source == "inventory" and evidence in rule.get("items", [])) or
            (source == "advancement" and live and "advancement" in rule and
             rule["advancement"] == evidence) or
            (source == "dimension" and live and "dimension" in rule and
             rule["dimension"] == evidence and elapsed == proof.get(key + "Ms"))
        ):
            raise ValueError("Unverified progression evidence")
        gains[tick] += rule["bonus"]
        previous = tick
        seen.add(key)
    return gains


def speed_return(data, proof, child):
    """Use terminal time alone, with a fixed pre-attempt baseline."""
    timing = data.get("timingsByChild", {}).get(child, {})
    baseline = data.get("speedBaseline")
    splits = timing.get("splits", {})
    if (timing.get("id") != child or timing.get("generation") != proof["generation"] or
            timing.get("status") != "completed" or timing.get("speedrun") is not True or
            type(baseline) not in (int, float) or not 0 < baseline < 1):
        raise ValueError("Missing speed qualification or verified attempt")
    for key, field in [("enter-nether", "netherMs"), ("enter-end", "endMs"),
                       ("kill-dragon", "dragonMs"), ("credits", "creditsMs")]:
        value = proof.get(field)
        if (splits.get(key) != value or (value is not None and
                (type(value) not in (int, float) or not math.isfinite(value) or
                 not 0 <= value <= proof["ms"]))):
            raise ValueError("Changed or invalid speed split")
    finish = proof.get("creditsMs")
    if finish is None:
        if proof["success"]:
            raise ValueError("Missing finish")
        return 0.0, -baseline
    if (not proof["success"] or finish <= 0 or finish != proof["ms"] or
            not 0 <= proof.get("endMs", -1) <= proof.get("dragonMs", -1) <= finish):
        raise ValueError("Unverified finish")
    reward = 3_600_000 / (3_600_000 + finish)
    return reward, reward - baseline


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
    speed = lesson == "12.speedrun"
    if speed != (data.get("stage") == "12"):
        raise ValueError("Speed objective requires a dedicated rollout")
    game = speed or lesson == "10.survival"
    if game:
        proof = json.loads((path / "survival.json").read_text())
        if (len(outcomes) != 1 or proof["agent"] != data["composition"] or
                proof["child"] != child or not proof["generation"] or proof["steps"] < 1):
            raise ValueError("Missing full-game evidence")
        last_tick = -1
        decision_ticks = []
    decisions = defaultdict(list)
    for key, row in records("decisions"):
        if row.get("selectorSchema") != model["schema"] or not row.get("selection"):
            raise ValueError("Missing selector policy observation")
        if game:
            tick = row["tick"]
            if (row["seed"] != proof["seed"] or not isinstance(tick, int) or
                    not last_tick < tick < proof["steps"]):
                raise ValueError("Invalid full-game decision sequence")
            last_tick = tick
            decision_ticks.append(tick)
        decisions[key].append((row["selectorInput"], row["selection"]))
    if not outcomes or outcomes.keys() != decisions.keys() or len(outcomes) != data["episodes"]:
        raise ValueError("Incomplete rollout batch")

    for key, outcome in outcomes.items():
        if game and (key[1] != 1 or outcome["steps"] != len(decisions[key]) or
                     outcome["seed"] != proof["seed"] or outcome["ms"] != proof["ms"] or
                     outcome["success"] != proof["success"] or
                     outcome["survived"] != (proof["deaths"] == 0)):
            raise ValueError("Full-game outcome differs from survival evidence")
        if speed:
            reward, advantage = speed_return(data, proof, child)
            yield [(row, advantage) for row in decisions[key]], reward, outcome["success"]
            continue
        # Terminal reward and a per-decision cost give earlier choices credit
        # for later completion, survival and efficient use of the skills.
        reward = -1.0 if not outcome["survived"] else 1.0 if outcome["success"] else -0.6
        gains = progress_returns(data, proof, child, set(decision_ticks)) if game else {}
        future = reward
        steps = []
        for i in range(len(decisions[key]) - 1, -1, -1):
            row = decisions[key][i]
            if game:
                future += gains.get(decision_ticks[i], 0.0)
            future -= 0.005
            steps.append((row, future))
            future *= 0.99
        yield steps, reward + sum(gains.values()) - 0.005 * len(steps), outcome["success"]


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
