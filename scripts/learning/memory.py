"""Bounded, world-separated training for MLCraft memory and outcome models."""
import json
import math
import random
import sys
from collections import Counter
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

SPLITS = ["train", "validation", "test", "ood"]
SKILLS = ["MINE", "AIM", "CRAFT", "RETRIEVE", "TRAVEL", "EXPLORE", "SMELT", "USE"]
FAILURES = ["SUCCESS", "TIMEOUT", "TARGET_LOST", "TARGET_UNREACHABLE", "MISSING_TOOL",
            "MISSING_INGREDIENT", "MISSING_WORKSTATION", "CONTAINER_UNAVAILABLE",
            "INTERACTION_FAILED", "AGENT_DIED", "INTERRUPTED"]
TARGETS = ["success", "seconds", "risk", "progress", "health", "food", "quantity", "utility"]


def synthetic(rng, family, ood):
    skill = {"spatial": 4, "recovery": 0}.get(family, rng.randrange(8))
    x = [rng.random() for _ in range(8)] + [float(i == skill) for i in range(8)]
    if family == "retrieval":
        skill = rng.randrange(3)
        x[8:] = [float(i == skill) for i in range(8)]
        x[6] = (skill+1)/3
    if family == "plans":
        x[4] = .25
    if ood:
        x[2] += .5
    if family == "recovery":
        x[5] = 1.
    grid = [rng.choice([-1., 0., 1.]) for _ in range(125)]
    sequence = [[min(1., max(0., v+rng.uniform(-.2, .2))) for v in x[:8]] + x[8:]
                for _ in range(rng.randint(1, 7))] + [x]
    if family == "spatial":
        x[3] = sum(v == 1 for v in grid[50:75])/25
    if family == "retention":
        sequence[0][6] = rng.random()
        for event in sequence[1:]:
            event[6] = 0.
    confidence = sequence[0][6] if family == "retention" else x[6]
    probability = (x[0]+confidence+1-x[3]+1-x[5])/4
    won = float(rng.random() < probability)
    duration = 2+24*x[2]+6*x[4]
    hazard = float(rng.random() < x[3])
    profit = won*.8+.2*(1-hazard)
    return {"objective": "gather_supplies" if family == "plans" else SKILLS[skill],
            "features": x, "map": grid, "sequence": sequence, "skill": SKILLS[skill],
            "targets": [won, duration, hazard, profit, -hazard*3, -duration/20, won, profit-duration/180],
            "failure": "SUCCESS" if won else "TARGET_UNREACHABLE", "source": "synthetic"}


def measured(row):
    result = row["result"]
    # A bounded trial reaching its deadline is a failed attempt within budget.
    # Disconnections, manual stops and unknown postconditions stay censored.
    if (not row.get("verified") or result.get("status") not in ("SUCCESS", "FAILURE", "TIMEOUT")
            or not isinstance(result.get("duration_ms"), (int, float))
            or not math.isfinite(result["duration_ms"]) or result["duration_ms"] < 0
            or not isinstance(result.get("state_delta"), dict)):
        return None
    won = float(result["status"] == "SUCCESS")
    dt = result["duration_ms"]/1000
    health = row.get("healthDelta")
    danger = float(health < 0) if health is not None else None
    change = result["state_delta"].get("inventory")
    amount = change.get(row["item"], 0) if change is not None and row.get("item") else None
    if row.get("item") and "before" in row and "after" in row:
        amount = row["after"].get(row["item"], 0)-row["before"].get(row["item"], 0)
    reason = "TIMEOUT" if result["status"] == "TIMEOUT" else result.get("reason")
    if reason not in FAILURES[1:]:
        reason = "AGENT_DIED" if reason == "DEATH" else "INTERACTION_FAILED"
    return {**row, "targets": [won, dt, danger, row.get("progress"), health,
                               row.get("foodDelta"), amount, row.get("utility")],
            "failure": "SUCCESS" if won else reason}


def prepare(out, opt, records):
    rng = random.Random(opt["seed"])
    groups = {k: [] for k in SPLITS}
    root = out.parents[2]
    seen = set()
    excluded = Counter()
    censored = []
    for run in opt.get("runs", []):
        if run["id"] in seen:
            continue
        seen.add(run["id"])
        with (root / run["id"] / "skill-results.jsonl").open(encoding="utf8") as f:
            for index, line in enumerate(f):
                if index >= max(1, opt["size"]//len(opt["runs"])):
                    break
                row = json.loads(line)
                if row.get("heldOut"):
                    continue
                request = row["request"]
                if not isinstance(request, dict):
                    continue
                skill = request.get("skill") or request.get("network", "unknown")
                skill = {"3C.1":"AIM","3C.2":"MINE","3C.3":"MINE","3E.1":"CRAFT","3G.2":"SMELT",
                         "3F.1":"PLACE","3B.1":"TRAVEL","3B.2":"TRAVEL","3B.3":"TRAVEL","3G.1":"RETRIEVE",
                         "3H.1":"USE","3H.2":"USE","3J.1":"EXPLORE"}.get(skill,skill)
                if request.get("network") == "3G.1" and request.get("step") not in (1, 2) and not request.get("skill"):
                    excluded["unsupported_storage_operation"] += 1
                    continue
                if not request.get("skill") and request.get("network") == "3G.1" and request.get("step") == 2:
                    skill = "STORE"
                if skill not in SKILLS and skill not in ("STORE","PLACE","OPEN"):
                    excluded["unsupported_skill"] += 1
                    continue
                target = request.get("target") or {}
                x = [row.get("beforeHealth", 0)/20, row.get("beforeFood", 0)/20, 0, 0, 0, 0, 0, 0]
                rec = dict(row, world=run["world"], source=run["id"], skill=skill,
                           verified=row.get("verified", True), item=target.get("item"), features=x+[float(skill == k) for k in SKILLS])
                if "context" not in rec:
                    rec["context"] = dict(skill=skill, item=target.get("item") or target.get("block"),
                                          quantity=(request.get("parameters") or {}).get("quantity"),
                                          objective=row.get("objective"), inventory=row.get("before") or {})
                for label in ("Health", "Food"):
                    if "after"+label in row and "before"+label in row:
                        rec[label.lower()+"Delta"] = row["after"+label]-row["before"+label]
                records.append(rec)

    if opt["mode"] != "synthetic":
        # Linked preview sessions can share past attempts. Keep each original observation once.
        unique = {}
        for i, row in enumerate(records):
            if row.get("heldOut"):
                continue
            key = row.get("origin", row.get("id", i))
            record = measured(row)
            if record:
                unique.setdefault(key, record)
            else:
                reason = row.get("result", {}).get("status", "unknown")
                excluded[reason] += 1
                censored.append(dict(id=key, world=row.get("world"), skill=row.get("skill"),
                                     source=row.get("source"), result=row.get("result")))
        records = sorted(unique.values(), key=lambda r: r.get("at", 0))
        worlds = sorted({r["world"] for r in records})
        if len(worlds) < 4:
            raise ValueError(f"Recorded training requires four independent world generations including OOD. Found {len(worlds)} with {len(records)} usable rows. Excluded {dict(excluded)}")
        assignment = {w: (SPLITS[i] if i < 4 else "train") for i, w in enumerate(worlds)}
        for row in records:
            groups[assignment[row["world"]]].append(row)
        if not all(groups.values()):
            raise ValueError("Some partitions lack verified outcomes")
    if opt["mode"] != "recorded":
        for i in range(opt["size"]):
            key = "train" if opt["mode"] == "hybrid" or i % 10 < 7 else SPLITS[i % 10 - 6]
            groups[key].append(synthetic(rng, opt["family"], key == "ood"))
    with (out/"censored.jsonl").open("w", encoding="utf8") as f:
        for record in censored:
            print(json.dumps(record), file=f)
    summary = {"version": 2, **opt, "counts": {}, "coverage": {}, "preview": {},
               "excluded": excluded, "readiness": {}}
    for split, rows in groups.items():
        with (out / (split+".jsonl")).open("w", encoding="utf8") as f:
            for row in rows:
                print(json.dumps(row), file=f)
        summary["counts"][split] = len(rows)
        summary["coverage"][split] = Counter(r["skill"] for r in rows)
        real = [r for r in rows if r.get("source") != "synthetic"]
        counts = Counter(r["failure"] for r in real)
        missing = [key for i,key in enumerate(TARGETS) if not any(r["targets"][i] is not None for r in real)]
        summary["readiness"][split] = {
            "worlds": len({r["world"] for r in real}), "outcomes": counts,
            "missingSkills": sorted((set(SKILLS)|{"STORE","PLACE"})-{r["skill"] for r in real}),
            "missingLabels": missing, "bothClasses": 0 < counts["SUCCESS"] < len(real)}
        summary["preview"][split] = {k: rows[0].get(k) for k in ("skill", "features", "targets", "source")}
    (out / "dataset.json").write_text(json.dumps(summary))


def context_values(row):
    """Only decision-time observations. Never encode outcomes or subsequent inventory."""
    c = row.get("context") or {}
    values = {field+"="+str(c[field]): 1. for field in ("item","objective","tool","workstation","skill") if c.get(field)}
    for field in ("inventory","needs"):
        for key,n in (c.get(field) or {}).items():
            if isinstance(n,(int,float)) and 0 < n < math.inf:
                values[field+"="+key] = math.log1p(min(n,4096))/9
    if "stationReady" in c:
        values["stationReady"] = float(c["stationReady"])
    if c.get("quantity"):
        values["amount"] = math.log1p(max(0,min(c["quantity"],4096)))/9
    return values


def context_vocab(rows):
    counts = Counter()
    for row in rows:
        counts.update(context_values(row).keys())
    return sorted(sorted(counts, key=lambda k: (-counts[k], k))[:4096])


class MemoryNetwork(nn.Module):
    def __init__(self, vocabulary=()):
        super().__init__()
        self.vocabulary = vocabulary
        self.local = nn.Sequential(nn.Conv3d(1, 4, 3, padding=1), nn.ReLU(), nn.Flatten(), nn.Linear(500, 64))
        self.graph = nn.ModuleList([nn.Linear(64, 64) for _ in range(2)])
        self.recurrent = nn.GRU(16, 128, batch_first=True)
        self.query = nn.Linear(16+len(vocabulary), 128)
        self.memory = nn.Linear(16, 128)
        self.attention = nn.ModuleList([nn.MultiheadAttention(128, 4, batch_first=True) for _ in range(2)])
        self.shared = nn.Sequential(nn.Linear(320, 256), nn.LayerNorm(256), nn.ReLU(), nn.Dropout(.1),
                                    nn.Linear(256, 256), nn.LayerNorm(256), nn.ReLU())
        self.outcomes = nn.Linear(256, 7+len(FAILURES))
        self.rank = nn.Sequential(nn.Linear(256, 128), nn.ReLU(), nn.Linear(128, 128), nn.ReLU(), nn.Linear(128, 1))

    def forward(self, x, grid, seq, memories):
        # Neighbourhoods comprise the target and its adjacent spatial patches.
        nodes = self.local(grid.reshape(-1, 1, 5, 5, 5)).reshape(len(x), -1, 64)
        for layer in self.graph:
            nodes = F.relu(layer(nodes + nodes.mean(1, keepdim=True)))
        temporal = self.recurrent(seq)[1][0]
        q, keys = self.query(x), self.memory(memories)
        scores = F.cosine_similarity(q[:, None], keys, dim=-1)
        padding = memories.abs().sum(-1) == 0
        # Keep one neutral slot for a cold start so softmax has a finite denominator.
        padding[:, -1] = False
        scores = scores.masked_fill(padding, -1.)
        fused = q[:, None]
        for layer in self.attention:
            fused = fused + layer(fused, keys, keys, key_padding_mask=padding, need_weights=False)[0]
        hidden = self.shared(torch.cat([nodes[:, 0], temporal, fused[:, 0]], 1))
        raw = self.outcomes(hidden)
        values = torch.cat([raw[:, :1].sigmoid(), F.softplus(raw[:, 1:2]), raw[:, 2:4].sigmoid(),
                            raw[:, 4:7], self.rank(hidden).sigmoid()], 1)
        return values, raw[:, 7:], scores, fused[:, 0]


def batch(rows, device, vocabulary=()):
    def tensor(v):
        return torch.tensor(v, dtype=torch.float32, device=device)
    def pad(values):
        return ([[0.]*16]*8 + values)[-8:]
    def patches(r):
        grid = tensor(r.get("map", [-1.]*125)).reshape(5, 5, 5)
        return torch.stack([grid, *[grid.roll(i, d) for i in [-1, 1] for d in [0, 2]]])
    def query(row):
        values = context_values(row)
        return row["features"] + [values.get(key, 0.) for key in vocabulary]
    return (tensor([query(r) for r in rows]), torch.stack([patches(r) for r in rows]),
            tensor([pad(r.get("sequence", [r["features"]])) for r in rows]),
            tensor([pad(r.get("memories", [])) for r in rows]))


def run(model, rows, device, optimizer=None):
    model.train(optimizer is not None)
    error, counts = torch.zeros(8), torch.zeros(8)
    correct = hits = top5 = pairs = retrieval = 0
    buckets = [[0, 0., 0.] for _ in range(10)]
    for start in range(0, len(rows), 64):
        chunk = rows[start:start+64]
        y = torch.tensor([[float("nan") if v is None else v for v in r["targets"]] for r in chunk], device=device)
        labels = torch.tensor([FAILURES.index(r["failure"]) for r in chunk], device=device)
        with torch.set_grad_enabled(bool(optimizer)):
            pred, failure, scores, _ = model(*batch(chunk, device, model.vocabulary))
            known = y.isfinite()
            diff = pred-y.nan_to_num()
            loss = F.smooth_l1_loss(pred[known], y[known]) + F.cross_entropy(failure, labels)
            valid = torch.tensor(["positive" in r for r in chunk], device=device)
            if valid.any():
                positives = torch.tensor([r.get("positive", 0) for r in chunk], device=device)
                loss = loss + F.cross_entropy(scores[valid]*10, positives[valid])
                hits += int((scores[valid].argmax(1) == positives[valid]).sum())
                top5 += int((scores[valid].topk(5).indices == positives[valid, None]).any(1).sum())
                retrieval += int(valid.sum())
            # Rank only attempts made for comparable objectives.
            for i in range(1, len(chunk)):
                if chunk[i].get("objective", chunk[i]["skill"]) != chunk[i-1].get("objective", chunk[i-1]["skill"]):
                    continue
                if known[i-1:i+1, 7].all() and y[i, 7] != y[i-1, 7]:
                    margin = (pred[i, 7]-pred[i-1, 7])*torch.sign(y[i, 7]-y[i-1, 7])
                    loss = loss + F.relu(.1-margin)/len(chunk)
                    pairs += 1
            if optimizer:
                optimizer.zero_grad()
                loss.backward()
                nn.utils.clip_grad_norm_(model.parameters(), 5.)
                optimizer.step()
        residual = diff.detach().abs()
        residual[:, 0] **= 2
        error += (residual*known).sum(0).cpu()
        counts += known.sum(0).cpu()
        correct += int((failure.argmax(1) == labels).sum())
        for p, actual in zip(pred[:, 0].detach().tolist(), y[:, 0].tolist()):
            b = buckets[min(9, int(p*10))]
            b[0] += 1
            b[1] += p
            b[2] += actual
    return {**{("brier" if i == 0 else k+"_mae"): float(error[i]/counts[i]) if counts[i] else None
               for i, k in enumerate(TARGETS)}, "calibration_error": sum(abs(p-t) for _,p,t in buckets)/len(rows),
            "class_accuracy": correct/len(rows), "recall_at_1": hits/retrieval if retrieval else None,
            "recall_at_5": top5/retrieval if retrieval else None, "retrieval_queries": retrieval,
            "pairs": pairs, "examples": len(rows)}


def train(out, opt):
    folder = out.parents[1]/opt["datasetId"]/"output"
    data = {}
    rng = random.Random(opt["seed"])
    for split in SPLITS:
        with (folder/(split+".jsonl")).open(encoding="utf8") as f:
            rows = list(map(json.loads, f))
        # Memory candidates must predate the decision. Never use the current target as an input.
        prior = {}
        for r in rows:
            pool = prior.setdefault((r.get("world"), r.get("source"), r.get("username"), r.get("episode")), [])
            candidates = rng.sample(pool, min(8, len(pool)))
            r["memories"] = [c["features"] for c in candidates]
            for index, c in enumerate(candidates):
                if c["skill"] == r["skill"] and c["targets"][0]:
                    r["positive"] = 8-len(candidates)+index
                    break
            pool.append(r)
        data[split] = rows
    device = torch.device(opt["device"])
    models = []
    vocabulary = context_vocab(data["train"])
    for seed in range(opt["ensemble"]):
        torch.manual_seed(opt["seed"]+seed)
        model = MemoryNetwork(vocabulary).to(device)
        optimizer = torch.optim.AdamW(model.parameters(), lr=.001)
        best = math.inf
        for epoch in range(opt["epochs"]):
            rng.shuffle(data["train"])
            run(model, data["train"], device, optimizer)
            scores = run(model, data["validation"], device)
            score = sum(v for k,v in scores.items() if v is not None and (k=="brier" or k.endswith("_mae")))
            if score < best:
                best = score
                checkpoint = {k: v.detach().cpu().clone() for k,v in model.state_dict().items()}
            line = json.dumps({"member":seed+1, "epoch":epoch+1, **scores})
            print(line, flush=True)
            with (out/"history.jsonl").open("a") as log:
                print(line, file=log)
        models.append(checkpoint)
    torch.save(models, out/"checkpoint.pt")
    coverage = {key: sum(row["targets"][i] is not None for row in data["train"])
                for i, key in enumerate(TARGETS)}
    summary = {"version":2, **opt, "context_vocabulary":vocabulary, "target_counts": coverage, "architecture": str(model), "parameters": sum(p.numel() for p in model.parameters())}
    metrics = {}
    base = sum(r["targets"][0] for r in data["train"])/len(data["train"])
    for split in SPLITS[1:]:
        reports = []
        for state in models:
            model.load_state_dict(state)
            reports.append(run(model, data[split], device))
        metrics[split] = {"members":reports, "baseline_brier":sum((r["targets"][0]-base)**2 for r in data[split])/len(data[split])}
    # Use only validation residuals to estimate a typical success error.
    validation = metrics["validation"]["members"]
    summary["uncertainty"] = sum(math.sqrt(r["brier"]) for r in validation)/len(validation)
    (out/"config.json").write_text(json.dumps(summary))
    (out/"evaluation.json").write_text(json.dumps(metrics))


@torch.inference_mode()
def predict(out, rows):
    config = json.loads((out/"config.json").read_text())
    coverage = config.get("target_counts", {})
    vocabulary = config.get("context_vocabulary", [])
    model = MemoryNetwork(vocabulary).eval()
    outputs = []
    for state in torch.load(out/"checkpoint.pt", map_location="cpu", weights_only=True):
        model.load_state_dict(state)
        outputs.append(model(*batch(rows, "cpu", vocabulary)))
    values, failures, scores, embeddings = [torch.stack(t) for t in zip(*outputs)]
    result = []
    for i, r in enumerate(rows):
        pred = dict(zip(TARGETS, values[:, i].mean(0).tolist()))
        pred["uncertainty"] = min(1., math.hypot(float(values[:, i, 0].std(unbiased=False)), config.get("uncertainty",.25)))
        pred["failures"] = dict(zip(FAILURES, failures[:, i].softmax(-1).mean(0).tolist()))
        for target, count in coverage.items():
            if not count:
                pred.pop(target, None)
        if "quantity" in pred and r.get("item") and (r.get("context") or {}).get("skill") not in ("TRAVEL","EXPLORE","INSPECT","OPEN"):
            pred["inventory"] = {r["item"]:pred.pop("quantity")}
        pred.pop("quantity", None)
        pred["embedding"] = embeddings[:, i].mean(0).tolist()
        pred["similarity"] = scores[:, i].mean(0).tolist()
        result.append(pred)
    return result


if __name__ == "__main__":
    torch.set_num_threads(2)
    output = Path(sys.argv[1])
    options = json.loads(sys.argv[2])
    records = json.load(sys.stdin)
    if options.get("predict"):
        print(json.dumps(predict(output, records), allow_nan=False))
    else:
        output.mkdir()
        if options.get("datasetId"):
            train(output, options)
        else:
            prepare(output, options, records)
