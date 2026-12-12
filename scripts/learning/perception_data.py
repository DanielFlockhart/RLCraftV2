"""Turn selected policy observations into bounded, world-disjoint datasets."""
import base64
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F

from representations import inventory_tokens

CHANNELS = ("rgb", "geometry", "entities", "inventory", "vitals", "audio")
SHAPES = ((3, 48, 64), (2, 7, 7, 7), (16, 6), (46, 3), (2,), (2,))
SPLITS = ("train", "validation", "test")
CLASSES = ["background", "mob", "block", "resource", "terrain"]


def encode(frame, profile):
    def read(key):
        sample = frame["channels"].get(key, {})
        return sample.get("data") or {} if sample.get("status") == "ready" else {}

    if profile not in ("human", "structured", "instrumented"):
        raise ValueError("Unknown observation profile")
    data = {}
    rgb = read("vision.rgb").get("frame")
    if rgb and rgb.get("encoding") == "rgb8" and all(k in rgb for k in ("data", "height", "width")):
        raw = torch.frombuffer(bytearray(base64.b64decode(rgb["data"], validate=True)), dtype=torch.uint8)
        image = raw.reshape(rgb["height"], rgb["width"], 3).permute(2, 0, 1).float() / 255
        data["rgb"] = F.interpolate(image[None], (48, 64), mode="area")[0]
    audio = read("audio.capture").get("frame")
    if audio and audio.get("encoding") == "f32le" and audio.get("data"):
        pcm = np.frombuffer(base64.b64decode(audio["data"], validate=True), dtype="<f4")
        if pcm.size and np.isfinite(pcm).all():
            data["audio"] = torch.tensor([np.abs(pcm).mean(), np.abs(pcm).max()])
    if profile == "human":
        return data

    vitals = read("self.vitals")
    if all(k in vitals for k in ("health", "food")):
        data["vitals"] = torch.tensor([vitals["health"]/20, vitals["food"]/20])
    slots = read("self.inventory").get("slots")
    if isinstance(slots, list):
        normalized = []
        for entry in slots:
            if not isinstance(entry, dict):
                continue
            i = entry.get("slot", -1)
            slot = i-36 if 36 <= i <= 44 else i if 9 <= i <= 35 else 40 if i == 45 else 44-i if 5 <= i <= 8 else -1
            if slot >= 0:
                normalized.append({"slot": slot, "item": entry.get("item", entry)})
        data["inventory"] = torch.tensor(inventory_tokens(normalized))
    pos = read("self.pose").get("position")
    if not pos or not all(k in pos for k in "xyz"):
        return data
    entities = read("entities.visible").get("entities")
    if isinstance(entities, list):
        tokens = torch.zeros(16, 6)
        for i, entity in enumerate(entities[:16]):
            p = entity.get("position", {})
            if all(k in p for k in "xyz"):
                tokens[i] = torch.tensor([1, *((p[k]-pos[k])/32 for k in "xyz"),
                                          entity.get("width") or 0, entity.get("height") or 0])
        if not entities or tokens[:, 0].any():
            data["entities"] = tokens

    # Loaded blocks include occluded terrain. Restrict them to the instrumented profile.
    if profile == "instrumented":
        grid = torch.zeros(2, 7, 7, 7)
        for block in read("world.blocks").get("blocks", []):
            p = block.get("position", {})
            if not block.get("loaded") or "shapes" not in block or not all(k in p for k in "xyz"):
                continue
            index = tuple(math.floor(p[k]) - math.floor(pos[k]) + 3 for k in "xyz")
            if min(index) >= 0 and max(index) < 7:
                grid[(0, *index)] = 1
                grid[(1, *index)] = bool(block["shapes"])
        if grid[0].any():
            data["geometry"] = grid
    return data


def prepare(root, sources, profile, limit):
    worlds = sorted(set(s["world"] for s in sources))
    if len(worlds) < 3:
        raise ValueError("Select recordings from at least three distinct world generations")
    split_for = {w: ("test" if i % 5 == 0 else "validation" if i % 5 == 1 else "train")
                 for i, w in enumerate(worlds)}
    counts = {s: Counter() for s in SPLITS}
    for source in sources:
        split = split_for[source["world"]]
        folder = root.parent.parent.parent / source["id"]
        annotations = folder / "semantic-masks.jsonl"
        masks = {}
        if annotations.exists():
            with annotations.open(encoding="utf8") as labels:
                for row in map(json.loads, labels):
                    masks[row["username"], row["at"]] = row["mask"]
        previous = {}
        with (folder / "inputs.jsonl").open(encoding="utf8") as journal, (root / f"{split}.jsonl").open("a") as out:
            for line in journal:
                if counts[split]["frames"] >= limit:
                    break
                row = json.loads(line)
                if row.get("phase") != "before":
                    continue
                frame = row["frame"]
                data = encode(frame, profile)
                agent, episode, at = row["username"], row.get("episode"), frame["at"]
                if not data:
                    previous.pop(agent, None)
                    continue
                mask = masks.get((agent, at))
                if mask is not None and "rgb" in data:
                    labels = torch.tensor(mask, dtype=torch.long)
                    if labels.shape != (48, 64) or ((labels < 0) | (labels >= len(CLASSES))).any():
                        raise ValueError("Expected 48 x 64 semantic masks with class IDs 0-4")
                    data["mask"] = labels
                old = previous.get(agent)
                index = counts[split]["frames"]
                name = f"{split}-{index}.pt"
                torch.save(data, root / name)
                history = []
                if episode is not None and old and old[0] == episode and 0 < at-old[1] <= 1000 and frame["tick"] > old[2]:
                    history = old[3][-3:]
                previous[agent] = (episode, at, frame["tick"], history + [name])
                counts[split].update(data.keys())
                counts[split]["frames"] += 1
                counts[split]["sequences"] += bool(history)
                print(json.dumps({**source, "agent": agent, "episode": episode, "at": at, "tick": frame["tick"],
                                  "file": name, "history": history, "channels": list(data)}), file=out)
    if not all(c["frames"] for c in counts.values()):
        raise ValueError("No usable policy frames in one or more splits. Check profile and recording settings.")
    return {"profile": profile, "worlds": split_for, "counts": counts, "classes": CLASSES, "sources": sources}


def load_frame(path):
    return torch.load(path, map_location="cpu", weights_only=True)


class Observations(torch.utils.data.Dataset):
    def __init__(self, root, split, stage):
        self.root = root
        self.stage = stage
        required = {"2a": "rgb", "2b": "mask", "2c": "geometry", "2e": "entities", "2f": "inventory"}
        with (root / f"{split}.jsonl").open() as f:
            self.rows = [row for row in map(json.loads, f)
                         if (stage not in required or required[stage] in row["channels"])
                         and (stage != "2g" or row["history"])]
        if not self.rows:
            raise ValueError(f"No compatible {split} frames for {stage}. Check dataset channel counts.")

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, index):
        row = self.rows[index]
        current = load_frame(self.root / row["file"])
        frames = [current]
        if self.stage == "2g":
            frames = [load_frame(self.root / name) for name in row["history"]]
        result = {}
        for k, shape in zip(CHANNELS, SHAPES):
            result[k] = torch.stack([f.get(k, torch.zeros(shape)) for f in frames])
        result["known"] = torch.tensor([[k in f for k in CHANNELS] for f in frames])
        result["length"] = torch.tensor(len(frames))
        if self.stage == "2g":
            for k in (*CHANNELS, "known"):
                result[k] = F.pad(result[k], (0, 0)*(result[k].ndim-1)+(0, 3-len(frames)))
        if self.stage == "2b":
            result["mask"] = current["mask"]
        result["target"], result["valid"] = targets(current)
        return result


def targets(data):
    rgb, grid, entities, slots, vitals, audio = [data.get(k, torch.zeros(shape)) for k, shape in zip(CHANNELS, SHAPES)]
    values = [F.adaptive_avg_pool2d(rgb, (3, 4)).flatten(), grid[1].flatten(),
              torch.stack([entities[:, 0].mean(), entities[:, 1:4].norm(dim=1).max()]),
              slots[:, 1], vitals, audio]
    valid = [torch.full_like(v, k in data) for k, v in zip(CHANNELS, values)]
    valid[1] = grid[0].flatten()
    return torch.cat(values), torch.cat(valid)
