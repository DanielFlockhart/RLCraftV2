"""Policy and challenge cases shared by both progression architectures."""
import torch
from torch import nn
from torch.nn import functional as F


def select(logits, legal, explore, failures=None):
    """Explore only when nothing else works. Never revoke the last legal action."""
    allowed = legal.clone()
    if failures is not None:
        remaining = allowed & (failures < 2)
        allowed = torch.where(remaining.any(1, keepdim=True), remaining, allowed)
    non_explore = allowed.clone()
    non_explore[:, explore] = False
    return torch.where(non_explore.any(1, keepdim=True), non_explore, allowed)


def difficulty_loss(logits, labels, soft, legal, hard_weight):
    # Preserve the unmasked learning signal. Balance choice complexity rather
    # than sampling new rows into the validation/test populations.
    active = labels >= 0
    if not active.any():
        return logits.sum() * 0
    choices = legal[active].sum(1)
    weights = choices.clamp(1, 4).float()
    scores = logits[active]
    hard = F.cross_entropy(scores, labels[active], reduction="none")
    smooth = -(soft[active] * scores.log_softmax(1)).sum(1)
    ranking = F.cross_entropy(scores.masked_fill(~legal[active], -1e9), labels[active], reduction="none")
    return ((hard_weight * hard + (1 - hard_weight) * smooth + .5 * ranking) * weights).sum() / weights.sum()


def challenge(example, variant):
    """Deterministic counterfactual of a held-out observation. Relabel after editing."""
    ctx = dict(example["context"])
    stores = example.get("storage_inventories", [])
    if variant == "partial":
        stores = []
        ctx = {k: v for k, v in ctx.items() if k in (
            "health", "hunger", "table_accessible", "exploration_allowed",
            "source:oak_log", "source:cobblestone", "source:raw_iron",
            "dimension_overworld", "dimension_nether", "dimension_end",
            "in_water", "on_fire", "air")}
    elif variant == "stale":
        ctx = {k: v for k, v in ctx.items() if not k.startswith(("source:", "opportunity:"))}
        stores = [{**s, "accessible": False} for s in stores]
    elif variant == "locked":
        stores = [{**s, "accessible": False} for s in stores]
        ctx["exploration_allowed"] = False
    elif variant == "lost_inventory":
        return {**example, "inventory": {**example["inventory"], "slots": []},
                "context": ctx, "storage_inventories": stores}
    elif variant == "urgent":
        ctx.update(health=3, hostile_threat_nearby=True, hunger=4)
    else:
        raise ValueError("Unknown challenge")
    return {**example, "context": ctx, "storage_inventories": stores}


class DecisionNetwork(nn.Module):
    """Seven separately learned projections with a shared decision trunk."""
    def __init__(self, encoder, goals, width, layers, dropout):
        super().__init__()
        self.groups = list(encoder.groups)
        branch = max(8, width // 4)
        self.encoders = nn.ModuleDict()
        for name, indexes in encoder.groups.items():
            self.register_buffer("idx_" + name, torch.tensor(indexes), persistent=False)
            self.encoders[name] = nn.Sequential(nn.Linear(len(indexes), branch), nn.ReLU())
        body = []
        for i in range(layers):
            body.extend([nn.Linear(width if i else branch * len(self.groups), width),
                         nn.ReLU(), nn.Dropout(dropout)])
        self.shared = nn.Sequential(*body)
        self.goal = nn.Linear(width, goals)
        self.blocked = nn.Linear(width, 1)
        self.feasible = nn.Linear(width, goals)
        self.progress = nn.Linear(width, goals)

    def forward(self, x):
        parts = [self.encoders[name](x.index_select(1, getattr(self, "idx_" + name)))
                 for name in self.groups]
        state = self.shared(torch.cat(parts, dim=1))
        return self.goal(state), self.blocked(state).squeeze(1), self.feasible(state), self.progress(state)


def auxiliary_loss(outputs, legal, soft, failures):
    # Surrogate supervision only. A teacher preference is not a measured game outcome.
    feasible, progress = outputs[2:]
    possible = legal & (failures < 2)
    positives = F.softplus(-feasible)[possible].sum() / possible.sum().clamp_min(1)
    negatives = F.softplus(feasible)[~possible].sum() / (~possible).sum().clamp_min(1)
    target = soft * possible.float()
    error = (progress.sigmoid() - target).square()
    return .25 * (positives + negatives) + .5 * error[legal].sum() / legal.sum().clamp_min(1)
