"""One untrained, reproducible hierarchy per survival player. No checkpoint I/O."""
import json
import sys
from collections import deque

import torch
from torch import nn

import arbitration
import memory
import perception
import progression
from perception_data import encode, CHANNELS, SHAPES


class RandomSurvival:
    def __init__(self, seed, skills):
        torch.manual_seed(seed)
        teacher = progression.load_teacher(progression.TEACHER)
        self.encoder = progression.Encoder(teacher, "candidate")
        self.encoder.attach_perception("live")
        self.encoder.attach_memory("live")
        self.perception = perception.Perception("2g").eval()
        self.memory = memory.MemoryNetwork().eval()
        self.goal = progression.network(self.encoder, dict(width=256, layers=2, dropout=.1)).eval()
        self.selector = arbitration.selector().eval()
        self.skills = skills
        # A goal-conditioned link from the integrated state to the available skill tasks.
        self.router = nn.Sequential(nn.Linear(32 + 128 + 32 + 8 + 16, 128), nn.Tanh(),
                                    nn.Linear(128, len(skills))).eval()
        self.frames = deque(maxlen=3)
        self.dimension = None

    def metadata(self):
        layer, head = self.selector[0], self.selector[2]
        return dict(version=1, catalogue=arbitration.CATALOGUE, weights=layer.weight.tolist(),
                    bias=layer.bias.tolist(), head=head.weight.tolist(), offset=head.bias.tolist(),
                    samples=0, loss=[], hashes={}, runs=[])

    @torch.inference_mode()
    def decide(self, row):
        if self.dimension != row["dimension"]:
            self.frames.clear()
            self.dimension = row["dimension"]
        self.frames.append(encode(row["frame"], "instrumented"))
        batch = {k: torch.stack([f.get(k, torch.zeros(shape)) for f in self.frames])[None]
                 for k, shape in zip(CHANNELS, SHAPES)}
        batch["known"] = torch.tensor([[[k in f for k in CHANNELS] for f in self.frames]])
        batch["length"] = torch.tensor([len(self.frames)])
        vision = self.perception.encode(batch)[0]

        candidates = row["candidates"]
        state = memory.batch(candidates, "cpu")
        values, _, _, recall = self.memory(*state)
        example = row["example"]
        example["perception"] = dict(model="live", features=vision.tolist())
        example["memory"] = dict(model="live", features=recall[0].tolist())
        x = torch.tensor([self.encoder.features(example)], dtype=torch.float32)
        logits, _ = self.goal(x)
        teacher = self.encoder.teacher
        allowed = teacher.teach(example)["valid_goals"]
        mask = torch.tensor([bool(allowed.get(g)) for g in teacher.GOALS])
        if not mask.any():
            mask[teacher.GOALS.index("EXPLORE")] = True
        index = int(logits[0].masked_fill(~mask, -torch.inf).argmax())
        name = teacher.GOALS[index]
        goal = self.goal.goal(torch.cat([self.goal.graph[index],
                                        self.goal.inventory.item(self.goal.ids[index])]))
        scores = values[:, 7] + values[:, 0] - values[:, 2]
        for i, candidate in enumerate(candidates):
            if name.endswith(":" + candidate["item"]):
                scores[i] += 1
        chosen = int(scores.argmax())
        signal = torch.cat([vision, recall[chosen], goal, values[chosen], state[0][chosen]])
        ranking = self.router(signal).argsort(descending=True).tolist()
        return dict(goal=name, candidate=chosen, forecast=float(values[chosen, 0]),
                    ranking=[self.skills[i] for i in ranking])


if __name__ == "__main__":
    torch.set_num_threads(1)
    model = RandomSurvival(int(sys.argv[1]), json.loads(sys.argv[2]))
    print(json.dumps(model.metadata(), allow_nan=False), flush=True)
    for line in sys.stdin:
        print(json.dumps(model.decide(json.loads(line)), allow_nan=False), flush=True)
