"""Reusable progression and perception embeddings."""
import hashlib
import json
from pathlib import Path
import torch
from torch import nn


# Keep embedding widths and the original hash mapping for existing artifacts.
ITEM_VERSION = "registry-1.18.1-v1"
LEGACY_ITEMS = "hash-4096"
_registry = json.loads((Path(__file__).resolve().parents[2] / "docs/player-outputs/items.json").read_text(encoding="utf8"))
ITEMS = {r["identifier"].removeprefix("minecraft:"): r["registryId"] + 1 for r in _registry["items"]}
if len(set(ITEMS.values())) != len(_registry["items"]) or not all(0 < i < 2048 for i in ITEMS.values()):
    raise ValueError("Invalid item registry")


def item_id(name, version=ITEM_VERSION):
    name = name.removeprefix("minecraft:")
    if version == LEGACY_ITEMS:
        return 1 + int.from_bytes(hashlib.sha256(name.encode()).digest()[:2], "big") % 4096
    if version != ITEM_VERSION:
        raise ValueError("Unsupported inventory encoding")
    return ITEMS.get(name, 4096)  # zero is padding


def inventory_tokens(slots, version=ITEM_VERSION):
    tokens = [[0, 0., 0.] for _ in range(46)]
    for index, slot in enumerate(slots):
        if not slot:
            continue
        i = int(slot.get("slot", index))
        item = slot.get("item")
        name = item.get("name") if isinstance(item, dict) else item
        count = item.get("count", 1) if isinstance(item, dict) else slot.get("count", 1)
        if name and 0 <= i < len(tokens):
            tokens[i] = [item_id(name, version), count / 64, (i + 1) / 46]
    return tokens


class InventoryEncoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.item = nn.Embedding(4097, 16, padding_idx=0)
        self.mix = nn.Sequential(nn.Linear(18, 32), nn.ReLU())

    def forward(self, slots):
        ids = slots[..., 0].long()
        x = self.mix(torch.cat((self.item(ids), slots[..., 1:]), -1))
        return (x * ids.ne(0).unsqueeze(-1)).sum(1)


def dependencies(teacher):
    graph = {"prepare:" + item: {"quantity": n, "requires": ingredients, "table": bool(table)}
             for item, (n, ingredients, table) in teacher.RECIPES.items()}
    for key, step in teacher.STEPS.items():
        graph["milestone:" + key] = {"requires": teacher.requirements(step)}
    return graph


class ProgressionNetwork(nn.Module):
    def __init__(self, encoder, width, layers, dropout):
        super().__init__()
        self.mode = encoder.mode
        self.inventory = InventoryEncoder()
        self.base = encoder.slot_offset
        self.state = nn.Sequential(nn.Linear(self.base + 32, width), nn.ReLU(), nn.Dropout(dropout),
                                   *[nn.Sequential(nn.Linear(width, width), nn.ReLU(), nn.Dropout(dropout))
                                     for _ in range(layers - 1)])
        self.blocked = nn.Linear(width, 1)
        goals = encoder.teacher.GOALS
        if self.mode in ("state", "partial"):
            self.head = nn.Linear(width, len(goals))
            return
        graph = dependencies(encoder.teacher)
        actions = sorted({g.split(":")[0] for g in goals})
        features = torch.zeros(len(goals), len(actions) + 2 + len(encoder.teacher.ITEMS))
        for i, goal in enumerate(goals):
            action, _, item = goal.partition(":")
            features[i, actions.index(action)] = 1
            node = graph.get(goal, {})
            features[i, len(actions)] = node.get("quantity", 1) / 64
            features[i, len(actions)+1] = node.get("table", False)
            for ingredient, count in node.get("requires", {}).items():
                if ingredient in encoder.item_indexes:
                    features[i, len(actions)+2+encoder.item_indexes[ingredient]] = count / 64
        self.register_buffer("graph", features)
        # Non-item goals retain independent identities in the frozen teacher order.
        ids = [item_id(g.split(":")[-1], encoder.item_version) for g in goals]
        if encoder.item_version == ITEM_VERSION:
            if len(goals) > 2048:
                raise ValueError("Goal catalogue exceeds reserved embedding space")
            ids = [2048 + i if token == 4096 else token for i, token in enumerate(ids)]
        self.register_buffer("ids", torch.tensor(ids))
        self.goal = nn.Linear(features.size(1) + 16, 32)
        self.query = nn.Linear(width, 32)
        if self.mode == "candidate":
            self.scorer = nn.Sequential(nn.Linear(33, 16), nn.ReLU(), nn.Linear(16, 1))

    def encode(self, x):
        slots = x[:, self.base:self.base+138].reshape(-1, 46, 3)
        return self.state(torch.cat([x[:, :self.base], self.inventory(slots)], 1))

    def forward(self, x):
        state = self.encode(x)
        if hasattr(self, "head"):
            logits = self.head(state)
        else:
            goals = self.goal(torch.cat([self.graph, self.inventory.item(self.ids)], 1))
            q = self.query(state)
            if self.mode == "candidate":
                quantities = x[:, self.base+138:].unsqueeze(-1)
                logits = self.scorer(torch.cat([q[:, None] * goals, quantities], -1)).squeeze(-1)
            else:
                logits = q @ goals.T
        return logits, self.blocked(state).squeeze(-1)
