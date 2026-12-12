"""Train and inspect Phase 2 encoders from recorded policy observations."""
import argparse
import json
import time
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

from perception_data import SHAPES, encode, CHANNELS, CLASSES, Observations, prepare
from representations import InventoryEncoder

STAGES = {"2a": "rgb", "2b": "rgb", "2c": "geometry", "2e": "entities", "2f": "inventory"}
SLICES = {"2a": (0, 36), "2c": (36, 379), "2e": (379, 381), "2f": (381, 427)}


class Visual(nn.Module):
    def __init__(self):
        super().__init__()
        self.stem = nn.Sequential(nn.Conv2d(3, 32, 5, 2, 2), nn.ReLU())
        self.residual = nn.Sequential(nn.Conv2d(32, 32, 3, padding=1), nn.ReLU(),
                                      nn.Conv2d(32, 32, 3, padding=1))

    def forward(self, x):
        x = self.stem(x)
        return F.relu(x + self.residual(x))


class EntityEncoder(nn.Module):
    def __init__(self):
        super().__init__()
        self.input = nn.Linear(6, 32)
        self.attention = nn.MultiheadAttention(32, 4, batch_first=True)
        self.summary = nn.Parameter(torch.zeros(1, 1, 32))

    def forward(self, x):
        query = self.summary.expand(x.size(0), -1, -1)
        tokens = torch.cat([query, self.input(x)], 1)
        padding = F.pad(x[:, :, 0].eq(0), (1, 0))
        return self.attention(query, tokens, tokens, key_padding_mask=padding, need_weights=False)[0][:, 0]


class Perception(nn.Module):
    def __init__(self, stage):
        super().__init__()
        self.stage = stage
        self.start, self.end = SLICES.get(stage, (0, 431))
        factories = {
            "rgb": Visual,
            "geometry": lambda: nn.Sequential(nn.Conv3d(2, 8, 3, padding=1), nn.ReLU(),
                                               nn.Flatten(), nn.Linear(8*343, 32), nn.ReLU()),
            "entities": EntityEncoder, "inventory": InventoryEncoder,
            "vitals": lambda: nn.Linear(2, 32), "audio": lambda: nn.Linear(2, 32)}
        names = [STAGES[stage]] if stage in STAGES else CHANNELS
        self.encoders = nn.ModuleDict({k: factories[k]() for k in names})
        if stage in ("2d", "2g"):
            self.fusion = nn.Sequential(nn.Linear(33*len(names), 32), nn.ReLU())
        if stage == "2g":
            self.temporal = nn.GRU(32, 32, batch_first=True)
        self.head = (nn.Conv2d(32, len(CLASSES), 1) if stage == "2b"
                     else nn.Linear(32, self.end-self.start))

    def encode(self, batch):
        known = batch["known"].flatten(0, 1)
        if self.training and self.stage in ("2d", "2g"):
            keep = known & (torch.rand_like(known.float()) > .25)
            known = torch.where(keep.any(1, keepdim=True), keep, known)
        parts = []
        for name, encoder in self.encoders.items():
            features = encoder(batch[name].flatten(0, 1))
            if self.stage == "2b":
                return features
            if name == "rgb":
                features = features.mean((2, 3))
            parts.append(features * known[:, CHANNELS.index(name), None])
        if len(parts) == 1:
            return parts[0]
        state = self.fusion(torch.cat([*parts, known.float()], 1))
        if self.stage == "2d":
            return state
        lengths = batch["length"]
        sequence, _ = self.temporal(state.reshape(len(lengths), -1, 32))
        return sequence[torch.arange(len(lengths)), lengths-1]

    def forward(self, batch):
        out = self.head(self.encode(batch))
        return F.interpolate(out, scale_factor=2, mode="bilinear") if self.stage == "2b" else out

    def transfer(self, source, freeze):
        shared = set(source.encoders) & set(self.encoders)
        if not shared:
            raise ValueError("No compatible encoders")
        for key in shared:
            self.encoders[key].load_state_dict(source.encoders[key].state_dict())
            self.encoders[key].requires_grad_(not freeze)
        if hasattr(source, "fusion") and hasattr(self, "fusion"):
            self.fusion.load_state_dict(source.fusion.state_dict())
            self.fusion.requires_grad_(not freeze)


def load_model(folder):
    config = json.loads((folder / "config.json").read_text())
    model = Perception(config["stage"])
    model.load_state_dict(torch.load(folder / "checkpoint.pt", map_location="cpu", weights_only=True))
    return model.eval()


def run_epoch(model, loader, optimizer=None):
    model.train(optimizer is not None)
    total = count = 0
    confusion = torch.zeros(len(CLASSES), len(CLASSES))
    with torch.set_grad_enabled(optimizer is not None):
        for batch in loader:
            out = model(batch)
            if model.stage == "2b":
                target = batch["mask"]
                loss = F.cross_entropy(out, target)
                labels = target * len(CLASSES) + out.argmax(1)
                confusion += torch.bincount(labels.flatten(), minlength=confusion.numel()).view_as(confusion)
                n = len(out)
            else:
                target = batch["target"][:, model.start:model.end]
                valid = batch["valid"][:, model.start:model.end]
                n = int(valid.sum())
                loss = ((out-target).square()*valid).sum()/max(n, 1)
            if not torch.isfinite(loss):
                raise ValueError("Nonfinite loss")
            if optimizer:
                optimizer.zero_grad()
                loss.backward()
                optimizer.step()
            total += loss.item()*n
            count += n
    report = {"loss": total/max(1, count), "examples": len(loader.dataset)}
    if model.stage == "2b":
        union = confusion.sum(0)+confusion.sum(1)-confusion.diag()
        report["iou"] = {name: float(confusion[i,i]/union[i]) if union[i] else None
                         for i, name in enumerate(CLASSES)}
    return report


def train(root, output, stage, epochs, parents=(), freeze=False):
    torch.manual_seed(42)
    metadata = json.loads((root / "dataset.json").read_text())
    model = Perception(stage)
    loaders = {split: torch.utils.data.DataLoader(Observations(root, split, stage), batch_size=16,
                                                  shuffle=split == "train")
               for split in ("train", "validation", "test")}
    for parent in parents:
        saved = json.loads((parent / "config.json").read_text())
        if saved["dataset"] != root.parent.name:
            raise ValueError("Reuse requires identical data and world partitions")
        model.transfer(load_model(parent), freeze)
    config = {"stage": stage, "version": 1, "epochs": epochs, "dataset": root.parent.name,
              "parents": [p.parent.name for p in parents], "profile": metadata["profile"],
              "channels": metadata["counts"], "architecture": str(model),
              "trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
              "frozen": sum(p.numel() for p in model.parameters() if not p.requires_grad)}
    (output / "config.json").write_text(json.dumps(config))
    best = float("inf")
    with (output / "history.jsonl").open("w") as history:
        optimizer = torch.optim.AdamW(model.parameters(), lr=.001)
        for epoch in range(epochs):
            result = {"epoch": epoch+1, "train": run_epoch(model, loaders["train"], optimizer),
                      "validation": run_epoch(model, loaders["validation"])}
            print(json.dumps(result), file=history, flush=True)
            print(json.dumps(result), flush=True)
            if result["validation"]["loss"] < best:
                best = result["validation"]["loss"]
                torch.save(model.state_dict(), output / "checkpoint.pt")
    saved = load_model(output)
    report = run_epoch(saved, loaders["test"])
    batch = next(iter(loaders["test"]))
    with torch.inference_mode():
        start = time.perf_counter()
        prediction = saved(batch)
        report["batch_ms"] = (time.perf_counter()-start)*1000
        report["output_shape"] = list(prediction.shape)
        if stage in ("2d", "2g"):
            report["missing_channel_mse"] = {}
            for i, name in enumerate(CHANNELS):
                if not batch["known"][:, :, i].any():
                    continue
                masked = batch["known"].clone()
                masked[:, :, i] = False
                error = (saved({**batch, "known": masked})-batch["target"]).square()
                report["missing_channel_mse"][name] = float((error*batch["valid"]).sum()/batch["valid"].sum())
    (output / "evaluation.json").write_text(json.dumps(report))


@torch.inference_mode()
def predict(folder, frames):
    config = json.loads((folder / "config.json").read_text())
    model = load_model(folder)
    if model.stage != "2g":
        frames = frames[-1:]
    if not 1 <= len(frames) <= 3:
        raise ValueError("Expected one to three observations")
    for previous, current in zip(frames, frames[1:]):
        if current["tick"] <= previous["tick"] or not 0 < current["at"]-previous["at"] <= 1000:
            raise ValueError("Temporal input requires consecutive observations")
    samples = [encode(f, config["profile"]) for f in frames]
    required = STAGES.get(model.stage)
    if any(not sample or (required and required not in sample) for sample in samples):
        raise ValueError("Agent lacks required policy channels for this model and profile")
    batch = {k: torch.stack([f.get(k, torch.zeros(shape)) for f in samples])[None]
             for k, shape in zip(CHANNELS, SHAPES)}
    batch["known"] = torch.tensor([[[k in f for k in CHANNELS] for f in samples]])
    batch["length"] = torch.tensor([len(samples)])
    features = model.encode(batch)
    out = model(batch)[0]
    if model.stage == "2b":
        features = features.mean((2, 3))
        prediction = dict(zip(CLASSES, torch.bincount(out.argmax(0).flatten(), minlength=len(CLASSES)).tolist()))
    else:
        prediction = out.tolist()
    return {"model": folder.parent.name, "profile": config["profile"], "at": frames[-1]["at"], "channels": list(samples[-1]),
            "missing": sorted(set(CHANNELS)-samples[-1].keys()), "features": features[0].tolist(),
            "prediction": prediction}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("options", type=json.loads)
    args = parser.parse_args()
    torch.set_num_threads(2)
    output, options = args.output, args.options
    if options.get("predict"):
        import sys
        print(json.dumps(predict(output, json.load(sys.stdin)), allow_nan=False))
        sys.exit(0)
    output.mkdir()
    if "sources" in options:
        metadata = prepare(output, options["sources"], options["profile"], options["limit"])
        (output / "dataset.json").write_text(json.dumps(metadata))
    else:
        def job(key):
            return output.parent.parent / key / "output"
        train(job(options["datasetId"]), output, options["stage"], options["epochs"],
              [job(key) for key in options["parents"]], options["freeze"])
