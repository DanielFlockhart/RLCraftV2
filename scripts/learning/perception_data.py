"""Turn selected policy observations into bounded, world-disjoint datasets."""
import base64
import hashlib
import io
import sqlite3
import sys
import zlib
import weakref
from functools import lru_cache
from inventory_data import atomic
import json
import math
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from torch.nn import functional as F

from representations import ITEMS, ITEM_VERSION, inventory_tokens

PICKAXES = [name for name in ITEMS if name.endswith("_pickaxe")]
PLANKS = [name for name in ITEMS if name.endswith("_planks")]

CHANNELS = ("rgb", "geometry", "entities", "inventory", "vitals", "audio")
SHAPES = ((3, 48, 64), (2, 7, 7, 7), (16, 6), (46, 3), (2,), (2,))
CONTEXT_SHAPES = (SHAPES[0], (3, 7, 7, 7), (16, 15), *SHAPES[3:])
SPLITS = ("train", "validation", "test")
LEGACY_CLASSES = ["background", "mob", "block", "resource", "terrain"]
CLASSES = LEGACY_CLASSES + ["wood", "water", "passive", "hostile", "interactive", "item", "hazard", "structure"]
FUSION_SHAPES = (*CONTEXT_SHAPES[:3], (46, 4), *CONTEXT_SHAPES[4:])

def shapes_for(version, rgb_width=64):
    if rgb_width not in (64,128,256) or (rgb_width != 64 and version<7):
        raise ValueError("Unsupported encoder input resolution")
    if version >= 7:
        return ((3, rgb_width*3//4, rgb_width), *FUSION_SHAPES[1:])
    return FUSION_SHAPES if version >= 3 else CONTEXT_SHAPES if version >= 2 else SHAPES


def auto_mask(row):
    annotation = row.get("annotation")
    if annotation is None:
        return None
    rgb = row["frame"]["channels"].get("vision.rgb", {}).get("data", {}).get("frame", {})
    if (annotation.get("source") != "fabric-raycast-v1" or
            annotation.get("sequence") != rgb.get("sequence") or "sequence" not in rgb):
        raise ValueError("Scene label and camera frame do not match")
    raw = base64.b64decode(annotation["data"], validate=True)
    if len(raw) != 64*48 or max(raw) >= len(CLASSES):
        raise ValueError("Malformed scene labels")
    return np.frombuffer(raw, dtype=np.uint8).reshape(48, 64).tolist()


def encode(frame, profile, item_version=ITEM_VERSION, version=2, rgb_width=64):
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
        size = shapes_for(version, rgb_width)[0][1:]
        data["rgb"] = image if tuple(image.shape[1:])==size else F.interpolate(image[None], size, mode="area")[0]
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
                normalized.append({"slot": slot, "item": entry.get("item", entry), "count":entry.get("count",1)})
        tokens = inventory_tokens(normalized, item_version)
        if version >= 3:
            for token in tokens:
                token.append(0.)
            for entry in normalized:
                item = entry["item"]
                if isinstance(item,dict):
                    damage = item.get("durabilityUsed", item.get("damage", 0))
                    if isinstance(damage,(int,float)) and math.isfinite(damage):
                        tokens[entry["slot"]][3] = min(max(damage,0),2048)/2048
        data["inventory"] = torch.tensor(tokens)
    pos = read("self.pose").get("position")
    if not pos or not all(k in pos for k in "xyz"):
        return data
    entities = read("entities.visible").get("entities")
    if isinstance(entities, list):
        tokens = torch.zeros(16, 15 if version >= 2 else 6)
        for i, entity in enumerate(entities[:16]):
            p = entity.get("position", {})
            if all(k in p for k in "xyz"):
                tokens[i, :6] = torch.tensor([1, *((p[k]-pos[k])/32 for k in "xyz"),
                                          entity.get("width") or 0, entity.get("height") or 0])
                if version >= 2:
                    name = str(entity.get("name", "")).removeprefix("minecraft:")
                    velocity = entity.get("velocity") or {}
                    if all(isinstance(velocity.get(k), (int, float)) for k in "xyz"):
                        tokens[i, 6:10] = torch.tensor([*(velocity[k] for k in "xyz"), 1])
                    tokens[i, 10:] = torch.tensor([
                        entity.get("type") == "hostile" or entity.get("kind") == "Hostile mobs"
                        or name in ("zombie","skeleton","creeper","spider","cave_spider","drowned","husk",
                                    "stray","pillager","blaze","ghast","witch","slime","wither_skeleton"),
                        name == "item", name in ("cow", "pig", "sheep", "chicken", "mooshroom"),
                        name.endswith(("boat", "minecart")), name=="player" or entity.get("type") == "player"])
        if not entities or tokens[:, 0].any():
            data["entities"] = tokens

    # Loaded blocks include occluded terrain. Restrict them to the instrumented profile.
    if profile == "instrumented":
        grid = torch.zeros(3 if version >= 2 else 2, 7, 7, 7)
        for block in read("world.blocks").get("blocks", []):
            p = block.get("position", {})
            if not block.get("loaded") or "shapes" not in block or not all(k in p for k in "xyz"):
                continue
            index = tuple(math.floor(p[k]) - math.floor(pos[k]) + 3 for k in "xyz")
            if min(index) >= 0 and max(index) < 7:
                grid[(0, *index)] = 1
                grid[(1, *index)] = bool(block["shapes"])
                if version >= 2:
                    grid[(2, *index)] = str(block.get("name", "")).removeprefix("minecraft:") in (
                        "lava", "fire", "soul_fire", "cactus", "magma_block", "campfire", "soul_campfire")
        if grid[0].any():
            data["geometry"] = grid
            if version >= 8:
                pose = read("self.pose")
                velocity = pose.get("velocity") or {}
                if all(isinstance(velocity.get(k),(int,float)) and math.isfinite(velocity[k]) for k in "xyz"):
                    # Local sub-block offset and current velocity only. No absolute
                    # coordinates, action labels or future displacement in the policy.
                    data["motion"] = torch.tensor([*(pos[k]%1 for k in "xyz"),
                        *(velocity[k] for k in "xyz"),float(bool(pose.get("onGround"))),1.])
    return data


# Fixed shapes and a presence bitset avoid deserialising a Torch archive for
# every frame of every epoch. Masks use exact byte labels, all other channels
# preserve their float32 values. Versions through 5 still use torch.load.
FRAME_FIELDS = tuple(zip(CHANNELS, FUSION_SHAPES)) + (("mask", (48, 64)),)


def packed_fields(version, rgb_width):
    fields = (("rgb", shapes_for(version,rgb_width)[0]), *FRAME_FIELDS[1:])
    return fields + (("motion",(8,)),) if version>=8 else fields


def pack_frame(data, version=6, rgb_width=64):
    fields = [bytes([sum(1 << i for i, (k, _) in enumerate(packed_fields(version,rgb_width)) if k in data)])]
    for name, shape in packed_fields(version, rgb_width):
        if name not in data:
            continue
        x = data[name]
        if tuple(x.shape) != shape:
            raise ValueError(f"Invalid {name} shape {tuple(x.shape)}")
        # Preserve native RGB8 bytes. Interpolated sources keep float32 values.
        if name=="rgb" and version>=7:
            pixels=(x*255).round().to(torch.uint8)
            exact=torch.equal(pixels.float()/255,x)
            fields.append(bytes([int(exact)]))
            if exact:
                fields.append(pixels.numpy().tobytes())
                continue
        fields.append(x.numpy().astype("u1" if name == "mask" else "<f4", copy=False).tobytes())
    return zlib.compress(b"".join(fields), 1)


def unpack_frame(content, version=6, rgb_width=64):
    raw = bytearray(zlib.decompress(content))
    if not raw or not 0 < raw[0] < 1 << len(packed_fields(version,rgb_width)):
        raise ValueError("Invalid observation channel bitmap")
    offset, data = 1, {}
    for i, (name, shape) in enumerate(packed_fields(version, rgb_width)):
        if raw[0] & (1 << i):
            compact = False
            if name=="rgb" and version>=7:
                if offset>=len(raw) or raw[offset] not in (0,1):
                    raise ValueError("Invalid RGB storage type")
                compact = raw[offset]==1
                offset += 1
            dtype = "u1" if name == "mask" or compact else "<f4"
            array = np.frombuffer(raw, dtype=dtype, count=math.prod(shape), offset=offset)
            value = torch.from_numpy(array.reshape(shape))
            data[name] = value.long() if name == "mask" else value.float()/255 if compact else value
            offset += array.nbytes
    if offset != len(raw):
        raise ValueError("Trailing observation data")
    return data


def prepare(root, sources, profile, limit):
    if len({source["world"] for source in sources}) < 3:
        raise ValueError("Select recordings from at least three distinct world generations")
    if (root/"frames.sqlite").exists():
        raise ValueError("Use a new output folder for each dataset version")
    # Random access through a single compressed archive avoids hundreds of thousands of files.
    db = sqlite3.connect(root / "frames.sqlite")
    try:
        db.execute("CREATE TABLE frames (id TEXT PRIMARY KEY, content BLOB)")
        return _prepare(root,sources,profile,limit,db)
    finally:
        db.close()


def recording_resolution(root, sources):
    """Use the largest common native 4:3 collection size, with a 64px legacy fallback."""
    sizes = []
    for source in sources:
        folder = root.parents[2]/("observations" if source.get("capture") else "")/source["id"]
        with (folder/"inputs.jsonl").open(encoding="utf8") as journal:
            for i,line in enumerate(journal):
                if i >= 8:
                    break
                row = json.loads(line)
                data = row.get("frame",{}).get("channels",{}).get("vision.rgb",{}).get("data") or {}
                rgb = data.get("frame") or {}
                if rgb.get("encoding")=="rgb8":
                    w,h = rgb["width"],rgb["height"]
                    sizes.append(max((r for r in (64,128,256) if r<=w and r*3//4<=h),default=64))
                    break
    return min(sizes,default=64)


def _prepare(root, sources, profile, limit, db):
    rgb_width = recording_resolution(root, sources)
    worlds = sorted(set(s["world"] for s in sources))
    if len(worlds) < 3:
        raise ValueError("Select recordings from at least three distinct world generations")
    registry = root.parent.parent / "world-splits.json"
    pinned = json.loads(registry.read_text()) if registry.exists() else {}
    split_for = {w:pinned[w] for w in worlds if w in pinned}
    for world in worlds:
        if world in split_for:
            continue
        missing = [s for s in ("test","validation","train") if s not in split_for.values()]
        counts = Counter(split_for.values())
        split_for[world] = missing[0] if missing else min(SPLITS,key=lambda s:counts[s]/(3 if s=="train" else 1))
    if len(set(split_for.values())) < 3:
        raise ValueError("Select worlds covering all permanently assigned splits")
    duplicates = 0
    fingerprints = set()
    families = {s:Counter() for s in SPLITS}
    counts = {s: Counter() for s in SPLITS}
    for source in sources:
        split = split_for[source["world"]]
        folder = root.parent.parent.parent / ("observations" if source.get("capture") else "") / source["id"]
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
                data = encode(frame, profile, version=8, rgb_width=rgb_width)
                agent, episode, at = row["username"], row.get("episode"), frame["at"]
                if not agent or not isinstance(at, (int,float)) or not math.isfinite(at) or not isinstance(frame.get("tick"), int):
                    raise ValueError("Invalid observation identity, time or tick")
                # Identities may be reissued by different runs. Compare actual inputs across sources.
                digest = hashlib.blake2b(digest_size=16)
                for k,v in sorted(data.items()):
                    digest.update(k.encode())
                    digest.update(v.contiguous().numpy().tobytes())
                key = digest.digest()
                if key in fingerprints:
                    duplicates += 1
                    continue
                fingerprints.add(key)
                if not data:
                    previous.pop(agent, None)
                    continue
                mask = masks.get((agent, at))
                if mask is None and "rgb" in data:
                    mask = auto_mask(row)
                    if mask is not None:
                        counts[split]["automatic_masks"] += 1
                if mask is not None and "rgb" in data:
                    labels = torch.tensor(mask, dtype=torch.long)
                    if labels.shape != (48, 64) or ((labels < 0) | (labels >= len(CLASSES))).any():
                        raise ValueError("Expected 48 x 64 semantic masks with class IDs 0-12")
                    data["mask"] = labels
                old = previous.get(agent)
                index = counts[split]["frames"]
                name = f"{split}-{index}.pt"
                db.execute("INSERT INTO frames VALUES(?,?)", (name, pack_frame(data, 8, rgb_width)))
                families[split][row.get("scenario","unclassified")] += 1
                history = []
                if episode is not None and old and old[0] == episode and 0 < at-old[1] <= 1000 and frame["tick"] > old[2]:
                    history = old[3][-32:]
                previous[agent] = (episode, at, frame["tick"], history + [name])
                counts[split].update(data.keys())
                counts[split]["frames"] += 1
                counts[split]["multimodal"] += sum(k in data for k in CHANNELS) >= 2
                counts[split]["sequences"] += bool(history)
                for length in (3, 8, 16, 32):
                    counts[split][f"history_{length}"] += len(history) >= length
                print(json.dumps({**source, "scenario":row.get("scenario"),"agent": agent, "episode": episode, "at": at, "tick": frame["tick"],
                                  "selected": (frame["channels"].get("self.inventory",{}).get("data") or {}).get("quickBarSlot",0),
                                  "file": name, "history": history, "channels": list(data)}), file=out)
                if counts[split]["frames"]%500==0:
                    db.commit()
                    atomic(root/"progress.json",{"counts":counts,"completed":sum(c["frames"] for c in counts.values()),"duplicates":duplicates})
                    print(json.dumps({"split":split,"frames":counts[split]["frames"]}),flush=True)
        db.commit()
    if not all(c["frames"] for c in counts.values()):
        raise ValueError("No usable policy frames in one or more splits. Check profile and recording settings.")
    atomic(registry,{**pinned,**split_for})
    return {"profile": profile, "version": 8, "rgb_width":rgb_width, "storage":"sqlite","duplicates":duplicates,"families_by_split":families, "item_version": ITEM_VERSION, "worlds": split_for, "counts": counts, "classes": CLASSES, "sources": sources}


def load_frame(path):
    return torch.load(path, map_location="cpu", weights_only=True)


# Local labels derived from the same frame. A missing channel or label
# contributes no loss. Coordinates are indexed x, y, z relative to the feet.
EXTRA = {
    "2a": ["image_contrast", "mob_pixels", "resource_pixels", "terrain_pixels"],
    "2c": ["floor", "free_headroom", "step_west", "step_east", "step_north", "step_south", "nearby_hazard"],
    "2e": ["nearest_distance", "nearest_speed", "hostile", "drop", "livestock", "vehicle", "player"],
    "2f": ["pickaxe", "spare_food", "workbench", "enough_planks_for_table", "sticks_and_stone"],
}


def extra_names(stage):
    return sum(EXTRA.values(), []) if stage in ("2d", "2g") else EXTRA.get(stage, [])


def visual_regions(mask):
    return torch.stack(((mask == 1) | (mask == 7) | (mask == 8), mask == 3, mask == 4), -3)


def extra_targets(data, stage):
    values = {}

    def put(key, value, known=True):
        if known:
            values[key] = float(value)

    combined = stage in ("2d", "2g")
    if (combined or stage=="2a") and "rgb" in data:
        put("image_contrast", data["rgb"].std())
        if "mask" in data:
            for k, region in zip(EXTRA["2a"][1:], visual_regions(data["mask"])):
                put(k, region.any())
    if (combined or stage=="2c") and "geometry" in data:
        known, occupied, hazard = data["geometry"]
        put("floor", occupied[3, 2, 3], known[3, 2, 3])
        put("free_headroom", 1 - occupied[3, 4, 3], known[3, 4, 3])
        for key, x, z in (("west", 2, 3), ("east", 4, 3), ("north", 3, 2), ("south", 3, 4)):
            supported = occupied[x, 2, z] and not occupied[x, 3:5, z].any()
            put("step_" + key, supported and not hazard[x, 2:5, z].any(), known[x, 2:5, z].all())
        put("nearby_hazard", hazard[2:5, 2:5, 2:5].any(), known[2:5, 2:5, 2:5].any())
    if (combined or stage=="2e") and "entities" in data:
        entries = data["entities"]
        present = entries[entries[:, 0] > 0]
        if len(present):
            distances = present[:, 1:4].norm(dim=1)
            nearest = present[distances.argmin()]
            put("nearest_distance", distances.min())
            put("nearest_speed", nearest[6:9].norm(), nearest[9])
        for i, key in enumerate(EXTRA["2e"][2:]):
            put(key, entries[:, 10+i].any())
    if (combined or stage=="2f") and "inventory" in data:
        slots = data["inventory"]
        counts = Counter()
        for token, count, *_ in slots.tolist():
            if token:
                counts[token] += round(count * 64)
        def quantity(*names):
            return sum(counts[ITEMS[n]] for n in names if n in ITEMS)
        put("pickaxe", quantity(*PICKAXES) > 0)
        put("spare_food", quantity("bread", "apple", "cooked_beef", "baked_potato") > 0)
        put("workbench", quantity("crafting_table") > 0)
        put("enough_planks_for_table", quantity(*PLANKS) >= 4)
        put("sticks_and_stone", quantity("stick") >= 2 and quantity("cobblestone", "cobbled_deepslate") >= 3)
    names = extra_names(stage)
    return (torch.tensor([values.get(name, 0.) for name in names]),
            torch.tensor([float(name in values) for name in names]))


class Observations(torch.utils.data.Dataset):
    # Spawned loaders need their own read-only connection and frame cache.
    # Keep the parsed index, but never pickle SQLite handles or local functions.
    def __getstate__(self):
        return {k: v for k, v in vars(self).items() if k not in ("db", "fetch", "release")}

    def __setstate__(self, state):
        vars(self).update(state)
        self._open_frames()

    def __init__(self, root, split, stage, window=3):
        self.window = window
        self.root = root
        meta = json.loads((root / "dataset.json").read_text())
        self.version = meta.get("version",1)
        self.sqlite = meta.get("storage") == "sqlite"
        self.rgb_width = meta.get("rgb_width", 64)
        self._open_frames()
        self.stage = stage
        self.zeros = {k:torch.zeros(shape) for k,shape in zip(CHANNELS,shapes_for(self.version, self.rgb_width))}
        if stage=="2g" and self.version>=8:
            self.zeros["motion"]=torch.zeros(8)
        required = {"2a": "rgb", "2b": "mask", "2c": "geometry", "2e": "entities", "2f": "inventory"}
        with (root / f"{split}.jsonl").open() as f:
            self.rows = [(sys.intern(row["file"]),tuple(map(sys.intern,row["history"][-window:])) if stage=="2g" else ()) for row in map(json.loads, f)
                         if (stage not in required or required[stage] in row["channels"])
                         and (stage != "2g" or row["history"])]
        if not self.rows:
            raise ValueError(f"No compatible {split} frames for {stage}. Check dataset channel counts.")

    def _open_frames(self):
        root = self.root
        self.db = sqlite3.connect((root/"frames.sqlite").resolve().as_uri()+"?mode=ro",uri=True) if self.sqlite else None
        if self.db:
            db=self.db
            version = self.version
            rgb_width = self.rgb_width
            self.release = weakref.finalize(self, db.close)
            @lru_cache(maxsize=128)
            def fetch(name):
                value = db.execute("SELECT content FROM frames WHERE id=?",(name,)).fetchone()
                if version >= 6:
                    return unpack_frame(value[0],version,rgb_width)
                return torch.load(io.BytesIO(zlib.decompress(value[0])),map_location="cpu",weights_only=True)
            self.fetch=fetch
        else:
            self.fetch=lambda name:load_frame(root/name)

    def __len__(self):
        return len(self.rows)

    def temporal_batch(self, indices):
        """Encode each distinct observation once. Reconstruct sequence order before dropout."""
        unique, frames, gather, lengths = {}, [], [], []
        target, previous, extra = [], [], []
        for index in indices:
            name, history = self.rows[index]
            positions = []
            for key in history:
                if key not in unique:
                    unique[key] = len(frames)
                    frames.append(self.fetch(key))
                positions.append(unique[key])
            lengths.append(len(positions))
            previous.append(targets(frames[positions[-1]]))
            current = self.fetch(name)
            target.append(targets(current))
            extra.append(extra_targets(current, self.stage))
            # The extra row points to an all-missing frame. Every channel is
            # masked there, and the GRU reads only up to the last valid step.
            gather.append(positions + [-1] * (self.window - len(positions)))
        frames.append({})
        result = {k:torch.stack([f.get(k, zero) for f in frames])[:,None]
                  for k,zero in self.zeros.items()}
        index = torch.tensor(gather)
        present = torch.tensor([[k in f for k in CHANNELS] for f in frames])
        result.update(history_index=index.flatten(), known=present[index], length=torch.tensor(lengths))
        for pair, rows in ((("target","valid"),target), (("previous","previous_valid"),previous),
                           (("extra","extra_valid"),extra)):
            result.update({key: torch.stack(values) for key,values in zip(pair,zip(*rows))})
        return result

    def __getitem__(self, index):
        if isinstance(index, range):
            return self.temporal_batch(index)
        name,history = self.rows[index]
        current = self.fetch(name)
        frames = [current]
        if self.stage == "2g":
            frames = [self.fetch(previous) for previous in history]
        result = {}
        for k, zero in self.zeros.items():
            result[k] = torch.stack([f.get(k, zero) for f in frames])
        result["known"] = torch.tensor([[k in f for k in CHANNELS] for f in frames])
        result["length"] = torch.tensor(len(frames))
        if self.stage == "2g":
            for k in (*self.zeros, "known"):
                result[k] = F.pad(result[k], (0, 0)*(result[k].ndim-1)+(0, self.window-len(frames)))
        if self.stage == "2g":
            result["previous"], result["previous_valid"] = targets(frames[-1])
        if self.stage == "2b":
            result["mask"] = current["mask"]
        if self.stage == "2a" and self.version >= 8:
            # Loss target only. Unlabelled frames have no contribution to this loss.
            result["mask"] = current["mask"] if "mask" in current else torch.full((48,64), -1)
        result["target"], result["valid"] = targets(current)
        if self.version >= 2:
            result["extra"], result["extra_valid"] = extra_targets(current, self.stage)
        return result


class HistoryBatches:
    """Shuffle chunks instead of individual overlapping windows, retaining every target."""
    def __init__(self, count, size, shuffle):
        self.count, self.size, self.shuffle = count, size, shuffle

    def __len__(self):
        return (self.count + self.size - 1) // self.size

    def __iter__(self):
        for n in torch.randperm(len(self)).tolist() if self.shuffle else range(len(self)):
            yield range(n*self.size, min(self.count,(n+1)*self.size))


def observation_loader(root, split, stage, window, batch_size=16, *, workers=0):
    rows = Observations(root, split, stage, window)
    # Recreate workers per pass so resumed and uninterrupted runs consume the
    # same sampler seeds. Spawn avoids inheriting a live SQLite connection.
    options = dict(num_workers=workers, multiprocessing_context="spawn", prefetch_factor=2) if workers else {}
    if stage == "2g" and rows.version >= 6:
        sampler = HistoryBatches(len(rows), batch_size, split=="train")
        return torch.utils.data.DataLoader(rows, batch_size=None, sampler=sampler, **options)
    return torch.utils.data.DataLoader(rows, batch_size=batch_size, shuffle=split=="train", **options)


def targets(data):
    rgb, grid, entities, slots, vitals, audio = [data[k] if k in data else torch.zeros(shape) for k, shape in zip(CHANNELS, SHAPES)]
    values = [F.adaptive_avg_pool2d(rgb, (3, 4)).flatten(), grid[1].flatten(),
              torch.stack([entities[:, 0].mean(), entities[:, 1:4].norm(dim=1).max()]),
              slots[:, 1], vitals, audio]
    valid = [torch.full_like(v, k in data) for k, v in zip(CHANNELS, values)]
    valid[1] = grid[0].flatten()
    return torch.cat(values), torch.cat(valid)
