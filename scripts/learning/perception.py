"""Train and inspect Phase 2 encoders from recorded policy observations."""
import argparse
import json
import os
import time
from pathlib import Path

import torch
from torch import nn
from torch.nn import functional as F

from perception_data import visual_regions, targets, shapes_for, LEGACY_CLASSES, extra_names, encode, CHANNELS, CLASSES, observation_loader, prepare
from representations import InventoryEncoder, LEGACY_ITEMS

STAGES = {"2a": "rgb", "2b": "rgb", "2c": "geometry", "2e": "entities", "2f": "inventory"}
SLICES = {"2a": (0, 36), "2c": (36, 379), "2e": (379, 381), "2f": (381, 427)}


class Visual(nn.Module):
    def __init__(self, width=64, version=2):
        super().__init__()
        stride=width//32
        # Consume the native-width image and preserve the existing 24x32 latent grid.
        self.stem = nn.Sequential(nn.Conv2d(3, 32, stride+3, stride, 2), nn.ReLU())
        if version>=7:
            self.detail=nn.Sequential(nn.Conv2d(32,32,3,padding=2,dilation=2,groups=32),
                                      nn.Conv2d(32,32,1),nn.ReLU())
        self.residual = nn.Sequential(nn.Conv2d(32, 32, 3, padding=1), nn.ReLU(),
                                      nn.Conv2d(32, 32, 3, padding=1))

    def forward(self, x):
        x = self.stem(x)
        x = F.relu(x + self.residual(x))
        return x+self.detail(x) if hasattr(self,"detail") else x


class SemanticHead(nn.Module):
    """Combine the encoder grid with local colours and wider scene context."""
    def __init__(self, rgb_width, classes):
        super().__init__()
        stride = rgb_width // 64
        self.local = nn.Sequential(
            nn.Conv2d(3, 12, stride + 2, stride=stride, padding=1),
            nn.GroupNorm(3, 12), nn.SiLU())
        self.context = nn.Sequential(
            nn.Conv2d(32, 48, 3, stride=2, padding=1), nn.GroupNorm(6, 48), nn.SiLU(),
            nn.Conv2d(48, 48, 3, padding=1), nn.GroupNorm(6, 48), nn.SiLU(),
            nn.Conv2d(48, 32, 3, padding=2, dilation=2), nn.GroupNorm(4, 32), nn.SiLU())
        self.expand = nn.Sequential(
            nn.Conv2d(64, 64, 3, padding=1), nn.GroupNorm(8, 64), nn.SiLU(), nn.PixelShuffle(2))
        self.classifier = nn.Sequential(
            nn.Conv2d(28, 24, 3, padding=1), nn.GroupNorm(4, 24), nn.SiLU(),
            nn.Conv2d(24, classes, 1))

    def forward(self, features, rgb):
        context = F.interpolate(self.context(features), size=features.shape[-2:],
                                mode="bilinear", align_corners=False)
        grid = self.expand(torch.cat((features, context), 1))
        return self.classifier(torch.cat((grid, self.local(rgb)), 1))


class EntityEncoder(nn.Module):
    def __init__(self, width, radial=False):
        super().__init__()
        self.input = nn.Linear(width, 32)
        if radial:
            self.proximity = nn.Linear(3,32,bias=False)
        self.attention = nn.MultiheadAttention(32, 4, batch_first=True)
        self.summary = nn.Parameter(torch.zeros(1, 1, 32))

    def forward(self, x):
        query = self.summary.expand(x.size(0), -1, -1)
        tokens = torch.cat([query, self.input(x)], 1)
        padding = F.pad(x[:, :, 0].eq(0), (1, 0))
        summary = self.attention(query, tokens, tokens, key_padding_mask=padding, need_weights=False)[0][:, 0]
        if hasattr(self, "proximity"):
            # Pool relative range separately from direction. Missing slots must
            # never look like entities at the player's feet.
            distance = x[:,:,1:4].norm(dim=2).masked_fill(padding[:,1:],float("inf"))
            closest = distance.amin(dim=1)
            r = torch.where(closest.isfinite(),closest,0)
            summary = summary + self.proximity(torch.stack((r, r.square(), r.sqrt()),1))
        return summary


class GridMotion(nn.Module):
    """Learn a distribution of local grid translations for the next observation."""
    def __init__(self, width):
        super().__init__()
        self.context = nn.Linear(8,width,bias=False)
        self.offsets = nn.Sequential(nn.Linear(40,48),nn.SiLU(),nn.Linear(48,15))
        with torch.no_grad():
            # Stationary is a useful starting prior, especially for rare jumps.
            self.offsets[-1].bias.view(3,5)[:,2] = 2.5

    @staticmethod
    def inputs(batch):
        motion = batch["motion"].flatten(0,1)
        if "history_index" in batch:
            motion = motion[batch["history_index"]]
        return motion * motion.new_tensor([1,1,1,8,5,8,1,1])

    def forward(self, batch, features, base, known):
        rows = torch.arange(len(features))
        motion = self.inputs(batch).view(len(features),-1,8)[rows,batch["length"]-1]
        logits = self.offsets(torch.cat((motion,features),1)).view(-1,3,5)
        prob = logits.softmax(-1)
        grid = base[:,36:379].reshape(-1,7,7,7)
        valid = batch["previous_valid"][:,36:379].reshape_as(grid).bool()
        original = grid
        for dim in range(1,4):
            # Moving towards +x means the new cell at x reads old x+1.
            # Fall back to persistence at the boundary, never wrap the grid.
            positions=torch.arange(7)
            shifted=[]
            for offset in range(-2,3):
                idx=positions+offset
                inside=((idx>=0)&(idx<7)).view(*[7 if i==dim else 1 for i in range(4)])
                src=idx.clamp(0,6)
                shifted.append(torch.where(inside & valid.index_select(dim,src),grid.index_select(dim,src),grid))
            grid=(torch.stack(shifted,1)*prob[:,dim-1,:,None,None,None]).sum(1)
        usable = known[:,1] & motion[:,7].bool()
        grid=torch.where(usable[:,None,None,None],grid,original)
        return torch.cat((base[:,:36],grid.flatten(1),base[:,379:]),1)


class Perception(nn.Module):
    def __init__(self, stage, version=2, width=32, rgb_width=64, radial=False):
        super().__init__()
        self.stage = stage
        self.residual = stage == "2g" and version >= 5
        self.version = version
        self.extra = extra_names(stage) if version >= 2 else []
        self.shapes = shapes_for(version,rgb_width)
        self.classes = CLASSES if version >= 4 else LEGACY_CLASSES
        from inventory_model import SlotEncoder
        self.start, self.end = SLICES.get(stage, (0, 431))
        factories = {
            "rgb": lambda: Visual(rgb_width,version),
            "geometry": lambda: nn.Sequential(nn.Conv3d(self.shapes[1][0], 8, 3, padding=1), nn.ReLU(),
                                               nn.Flatten(), nn.Linear(8*343, 32), nn.ReLU()),
            "entities": lambda: EntityEncoder(self.shapes[2][1],radial), "inventory": SlotEncoder if version >= 3 else InventoryEncoder,
            "vitals": lambda: nn.Linear(2, 32), "audio": lambda: nn.Linear(2, 32)}
        names = [STAGES[stage]] if stage in STAGES else CHANNELS
        self.encoders = nn.ModuleDict({k: factories[k]() for k in names})
        if stage in ("2d", "2g"):
            if version>=4:
                self.semantic = Visual(rgb_width,version)
            self.width = width
            self.fusion = nn.Sequential(nn.Linear(33*len(names)+(32 if version>=4 else 0), width), nn.ReLU())
            self.export = nn.Linear(width,32) if width!=32 else nn.Identity()
        if stage == "2g":
            self.temporal = nn.GRU(width, width, batch_first=True)
            if version>=8:
                self.motion = GridMotion(width)
        if stage == "2e" and version >= 5:
            self.relevance = nn.Sequential(nn.Linear(32,32),nn.ReLU(),nn.Linear(32,5))
            self.absent = nn.Parameter(torch.zeros(5))
        self.head = (nn.Conv2d(32, len(self.classes), 1) if stage == "2b"
                     else nn.Linear(32, self.end-self.start+len(self.extra)))

        if stage=="2b" and version>=7:
            self.head=nn.Sequential(nn.Conv2d(32,4*len(self.classes),1),nn.PixelShuffle(2))
        if self.residual:
            nn.init.zeros_(self.head.weight)
            nn.init.zeros_(self.head.bias)

    def attach_slot_decoder(self, source=None):
        # Only the bag-level objectives use the pooled representation. Individual
        # slot quantities must retain the slot dimension all the way to decoding.
        self.slot_decoder = nn.Linear(32, 15)
        if source is not None:
            self.slot_decoder.load_state_dict(source.decode.state_dict())
        self.slot_decoder.requires_grad_(False)
        self.head = nn.Linear(32, len(self.extra))

    def decode_slots(self, slots):
        encoder = self.encoders["inventory"]
        ids, amounts, _ = encoder.unpack(self.slot_decoder(encoder.tokens(slots)))
        occupied = slots[..., 0] > 0
        return ids.masked_fill(~occupied, 0), amounts.clamp(1/64, 1).masked_fill(~occupied, 0)

    def entity_scores(self, batch):
        # Five goal queries, each with an explicit no-relevant-entity option.
        x = batch["entities"][:,0]
        encoder = self.encoders["entities"]
        if hasattr(encoder,"proximity"):
            # Learn type compatibility independently of pose, velocity and
            # direction. Within each type, attention decays with relative range.
            kind = F.pad(x[:,:,10:],(10,0))
            logits = self.relevance(encoder.input(kind)).transpose(1,2)
            logits = logits - torch.log1p(x[:,:,1:4].norm(dim=2)*32)[:,None]
        else:
            logits = self.relevance(encoder.input(x)).transpose(1,2)
        scores = logits.masked_fill(x[:,None,:,0] == 0, -1e9)
        return torch.cat((scores, self.absent[None,:,None].expand(len(x),-1,1)),2)

    def branches(self, batch):
        # No branch has dropout or batch-normalisation. Shared observations have
        # the same features, and gradients accumulate through the gather below.
        values = {}
        for name, encoder in self.encoders.items():
            x = encoder(batch[name].flatten(0, 1))
            if name=="rgb" and self.stage!="2b":
                pooled=x.mean((2,3))
                x = pooled+.25*x.amax((2,3)) if self.version>=7 else pooled
            values[name] = x
        if hasattr(self, "semantic"):
            values["semantic"] = self.semantic(batch["rgb"].flatten(0,1)).mean((2,3))
        if "history_index" in batch:
            return {k: v[batch["history_index"]] for k,v in values.items()}
        return values

    def encode(self, batch):
        branches = batch["encoded"] if "encoded" in batch else self.branches(batch)
        known = batch["known"].flatten(0, 1)
        if self.training and self.stage in ("2d", "2g"):
            keep = known & (torch.rand_like(known.float()) > .25)
            known = torch.where(keep.any(1, keepdim=True), keep, known)
        parts = []
        if self.stage == "2b":
            return branches["rgb"]
        for name in self.encoders:
            parts.append(branches[name] * known[:, CHANNELS.index(name), None])
        if len(parts) == 1:
            return parts[0]
        if hasattr(self, "semantic"):
            parts.append(branches["semantic"] * known[:,0,None])
        state = self.fusion(torch.cat([*parts, known.float()], 1))
        if self.stage == "2d":
            return self.export(state)
        lengths = batch["length"]
        if hasattr(self,"motion"):
            state = state + self.motion.context(self.motion.inputs(batch))*known[:,1,None]
        sequence, _ = self.temporal(state.reshape(len(lengths), -1, self.width))
        return self.export(sequence[torch.arange(len(lengths)), lengths-1])

    def forward(self, batch):
        features = self.encode(batch)
        if isinstance(self.head, SemanticHead):
            return self.head(features, batch["rgb"][:, 0])
        out = self.head(features)
        if hasattr(self, "slot_decoder"):
            _, amounts = self.decode_slots(batch["inventory"][:, 0])
            out = torch.cat((amounts, out), 1)
        if self.stage=="2a" and self.version>=8:
            # Colour and contrast remain continuous. The last three targets
            # are probabilities of visible mobs, resources and terrain.
            out = torch.cat((out[:,:-3],out[:,-3:].sigmoid()),1)
        if self.residual:
            # Predict changes from the last observed values. Never use the future
            # target, nor a held-back channel in the missing-input experiment.
            i = torch.arange(len(out))
            known = batch["known"][i,batch["length"]-1]
            mask = torch.repeat_interleave(known,torch.tensor([36,343,2,46,2,2]),dim=1)
            base = batch["previous"]*batch["previous_valid"]*mask
            if hasattr(self,"motion"):
                base = self.motion(batch,features,base,known)
            out = torch.cat((out[:,:431] + base,out[:,431:]),1)
        return F.interpolate(out, scale_factor=2, mode="bilinear") if self.stage == "2b" and self.version<7 else out

    def transfer(self, source, freeze):
        if source.stage=="2b" and hasattr(self,"semantic"):
            self.semantic.load_state_dict(source.encoders["rgb"].state_dict())
            self.semantic.requires_grad_(not freeze)
            return
        shared = set(source.encoders) & set(self.encoders)
        if not shared:
            raise ValueError("No compatible encoders")
        for key in shared:
            self.encoders[key].load_state_dict(source.encoders[key].state_dict())
            self.encoders[key].requires_grad_(not freeze)
        if hasattr(source, "fusion") and hasattr(self, "fusion"):
            if source.width!=self.width:
                raise ValueError("Choose a fusion parent with the same hidden width")
            for name in ("semantic","export"):
                if hasattr(source,name) and hasattr(self,name):
                    getattr(self,name).load_state_dict(getattr(source,name).state_dict())
                    getattr(self,name).requires_grad_(not freeze)
            self.fusion.load_state_dict(source.fusion.state_dict())
            self.fusion.requires_grad_(not freeze)


def load_model(folder):
    config = json.loads((folder / "config.json").read_text())
    if config.get("inventory_slots"):
        from inventory_model import InventoryModel
        model = InventoryModel()
    else:
        model = Perception(config["stage"],config.get("version",1),config.get("width",32),config.get("rgb_width",64),config.get("radial",False))
        model.presence_thresholds = config.get("presence_thresholds", {})
        if config.get("region_supervision"):
            model.regions = nn.Conv2d(32, 3, 1)
        if config.get("semantic_detail"):
            model.head = SemanticHead(config["rgb_width"], len(model.classes))
        if config.get("slot_decoder"):
            model.attach_slot_decoder()
    model.load_state_dict(torch.load(folder / "checkpoint.pt", map_location="cpu", weights_only=True))
    return model.eval()


def entity_labels(batch):
    x = batch["entities"][:,0]
    distances = x[:,:,1:4].norm(dim=2)[:,None,:].expand(-1,5,-1)
    eligible = (x[:,:,10:15].transpose(1,2)>0) & (x[:,None,:,0]>0)
    best = distances.masked_fill(~eligible,float("inf")).argmin(2)
    return torch.where(eligible.any(2),best,x.size(1))


def progress_batches(loader, phase, epoch=0):
    """Report committed batches at bounded frequency, including slow evaluation passes."""
    start = last = time.monotonic()
    seen, total = 0, len(loader.dataset)
    for batch in loader:
        yield batch
        seen += len(batch["length"])
        now = time.monotonic()
        if now-last >= 10 or seen == total:
            print(json.dumps({"event":"perception_progress", "phase":phase, "current_epoch":epoch,
                              "rows":seen, "total":total, "seconds":round(now-start,2)}),flush=True)
            last = now


def presence_cutoffs(scores, labels, known, names):
    """Fit a balanced operating point per class on validation worlds only."""
    grid = torch.arange(5, 96) / 100
    cutoffs, accuracy = {}, {}
    for i, name in enumerate(names):
        present = (labels[:, i] >= .5) & known[:, i].bool()
        absent = (labels[:, i] < .5) & known[:, i].bool()
        if min(int(present.sum()), int(absent.sum())) < 10:
            continue
        votes = scores[:, i, None] >= grid
        balanced = (votes[present].float().mean(0) + (~votes[absent]).float().mean(0)) / 2
        tied = grid[balanced == balanced.max()]
        cutoffs[name] = round(float(tied[(tied - .5).abs().argmin()]), 2)
        accuracy[name] = float(balanced.max())
    return cutoffs, accuracy


def region_loss(logits, mask):
    # A positive target indicates that the 2x2 mask tile contains at least one
    # object pixel. Ignore images where the camera had no matched annotation.
    known = mask[:,0,0] >= 0
    if not known.any():
        return logits.new_zeros(())
    targets = F.max_pool2d(visual_regions(mask[known]).float(), 2)
    positive = targets.sum((0,2,3))
    negative = targets.numel() // 3 - positive
    weight = (negative / positive.clamp_min(1)).sqrt().clamp(1, 12)
    return F.binary_cross_entropy_with_logits(logits[known], targets, pos_weight=weight[:,None,None])


def run_epoch(model, loader, optimizer=None, phase="test", epoch=0):
    model.train(optimizer is not None)
    total = count = 0
    calibration = []
    confusion = torch.zeros(len(model.classes), len(model.classes))
    with torch.set_grad_enabled(optimizer is not None):
        for batch in progress_batches(loader,phase,epoch):
            if hasattr(model, "regions"):
                grid = model.encoders["rgb"](batch["rgb"][:,0])
                pooled = grid.mean((2,3)) + .25 * grid.amax((2,3))
                out = model({**batch, "encoded":{"rgb":pooled}})
            else:
                out = model(batch)
            if model.stage == "2b":
                target = batch["mask"]
                weights = None
                if model.version >= 5:
                    freq = torch.bincount(target.flatten(),minlength=out.size(1)).float()
                    weights = (freq.max()/freq.clamp_min(1)).sqrt().clamp_max(12)
                loss = F.cross_entropy(out, target, weight=weights)
                if model.version>=8:
                    # A small object should still contribute when background
                    # pixels dominate. Optimise overlap on classes in the batch.
                    prob = out.softmax(1)
                    matched = prob.gather(1,target[:,None]).flatten()
                    intersection = prob.new_zeros(len(model.classes)).scatter_add(0,target.flatten(),matched)
                    union = prob.sum((0,2,3))+freq-intersection
                    loss = loss + 1 - (intersection/union.clamp_min(1))[freq>0].mean()
                labels = target * len(model.classes) + out.argmax(1)
                confusion += torch.bincount(labels.flatten(), minlength=confusion.numel()).view_as(confusion)
                n = len(out)
            else:
                target = batch["target"][:, model.start:model.end]
                valid = batch["valid"][:, model.start:model.end]
                n = int(valid.sum())
                base = out[:, :target.size(1)]
                loss = ((base-target).square()*valid).sum()/max(n, 1)
                if hasattr(model, "regions"):
                    loss = loss + .25 * region_loss(model.regions(grid), batch["mask"])
                if hasattr(model,"relevance"):
                    loss = loss + F.cross_entropy(model.entity_scores(batch).flatten(0,1),
                                                   entity_labels(batch).flatten())
                if model.extra:
                    extra = out[:, target.size(1):]
                    mask = batch["extra_valid"]
                    aux = (extra-batch["extra"]).square()*mask
                    if model.version>=8 and model.stage=="2a":
                        if phase == "validation" and hasattr(model, "regions"):
                            calibration.append((extra[:,1:], batch["extra"][:,1:], mask[:,1:]))
                        presence = F.binary_cross_entropy(extra[:,1:],batch["extra"][:,1:],reduction="none")
                        aux = torch.cat((aux[:,:1],presence*mask[:,1:]),1)
                    if model.stage=="2e" and hasattr(model.encoders["entities"],"proximity"):
                        aux[:,0] *= 8
                    if model.version >= 6 and model.stage in ("2a","2c","2e"):
                        # Prevent frequent absent classes from swamping sparse objectives.
                        positive = (batch["extra"] >= .5).float()*mask
                        neg = mask-positive
                        weight = (neg.sum(0)/positive.sum(0).clamp_min(1)).clamp(1,8)
                        scale = neg + positive * weight
                        loss = loss + (aux*scale).sum()/scale.sum().clamp_min(1)
                    else:
                        loss = loss + aux.sum()/mask.sum().clamp_min(1)
            if not torch.isfinite(loss):
                raise ValueError("Nonfinite loss")
            if optimizer:
                optimizer.zero_grad()
                loss.backward()
                optimizer.step()
            total += loss.item()*n
            count += n
    report = {"loss": total/max(1, count), "examples": len(loader.dataset)}
    if calibration:
        scores, labels, known = [torch.cat(col) for col in zip(*calibration)]
        thresholds, balanced = presence_cutoffs(scores, labels, known, model.extra[1:])
        report["presence_thresholds"] = thresholds
        report.update(balanced)
    if model.stage == "2b":
        union = confusion.sum(0)+confusion.sum(1)-confusion.diag()
        report["pixel_support"] = {name:int(confusion[i].sum()) for i,name in enumerate(model.classes)}
        report["iou"] = {name: float(confusion[i,i]/union[i]) if union[i] else None
                         for i, name in enumerate(model.classes)}
    return report


@torch.inference_mode()
def compare_baseline(model, train_rows, test_rows):
    # Only use the training partition to fit the constant reference.
    # Compare identical target elements on independent test worlds.
    semantic = model.stage == "2b"
    size = len(model.classes) if semantic else model.end-model.start
    total, support = torch.zeros(size), torch.zeros(size)
    extra_support = torch.zeros(len(model.extra))
    for batch in progress_batches(train_rows,"fit baseline"):
        if semantic:
            total += torch.bincount(batch["mask"].flatten(), minlength=size)
        else:
            valid = batch["valid"][:, model.start:model.end]
            total += (batch["target"][:, model.start:model.end] * valid).sum(0)
            support += valid.sum(0)
            if model.extra:
                extra_support += batch["extra_valid"].sum(0)
    reference = total.argmax() if semantic else total / support.clamp_min(1)
    error = baseline = count = 0
    for batch in progress_batches(test_rows,"compare baseline"):
        output = model(batch)
        if semantic:
            truth = batch["mask"]
            error += int((output.argmax(1) != truth).sum())
            baseline += int((reference != truth).sum())
            count += truth.numel()
        else:
            truth = batch["target"][:, model.start:model.end]
            valid = batch["valid"][:, model.start:model.end] * (support > 0)
            error += float(((output[:, :size]-truth).square()*valid).sum())
            baseline += float(((reference-truth).square()*valid).sum())
            count += int(valid.sum())
    return {"reference": "majority pixel class" if semantic else "training mean per target",
            "metric": "pixel error" if semantic else "reconstruction MSE",
            "targets": count, "model": error/count if count else None,
            "baseline": baseline/count if count else None, "passed": bool(count and error < baseline),
            "training_support": dict(zip(model.extra, extra_support.int().tolist()))}


def train(root, output, stage, epochs, parents=(), freeze=False, width=32, window=3, *, workers=0):
    torch.manual_seed(42)
    metadata = json.loads((root / "dataset.json").read_text())
    version = metadata.get("version", 1)
    if metadata.get("generator") == "inventory":
        if stage != "2f" or parents:
            raise ValueError("Synthetic inventories train the standalone inventory encoder")
        from inventory_model import train_inventory
        return train_inventory(root, output, epochs)
    # Preserve architecture on resume and when transferring older 1D/1H weights.
    radial = stage in ("2e","2d","2g") and version>=7
    for parent in parents:
        saved = json.loads((parent/"config.json").read_text())
        if saved.get("stage") in ("2e","2d","2g"):
            radial = saved.get("radial",False)
    if (output/"training-state.pt").exists():
        radial = json.loads((output/"config.json").read_text()).get("radial",False)
    model = Perception(stage, version, width, metadata.get("rgb_width",64),radial)
    if stage == "2a" and version >= 8 and metadata["counts"]["train"].get("mask"):
        previous = output / "training-state.pt"
        if not previous.exists() or json.loads((output / "config.json").read_text()).get("region_supervision"):
            model.regions = nn.Conv2d(32, 3, 1)
    if stage == "2b" and version >= 8:
        previous = output / "training-state.pt"
        if not previous.exists() or json.loads((output / "config.json").read_text()).get("semantic_detail"):
            model.head = SemanticHead(metadata["rgb_width"], len(model.classes))
    loaders = {split: observation_loader(root, split, stage, window, workers=workers)
               for split in ("train", "validation", "test")}
    for parent in parents:
        saved = json.loads((parent / "config.json").read_text())
        standalone = saved.get("inventory_slots") and version>=4 and stage in ("2d","2g","2f")
        if not standalone and saved.get("version", 1) != version:
            raise ValueError("Observation schema mismatch")
        if saved.get("item_version", LEGACY_ITEMS) != metadata.get("item_version", LEGACY_ITEMS):
            raise ValueError("Incompatible inventory encoding")
        if not standalone and saved["dataset"] != root.parent.name:
            raise ValueError("Reuse requires identical data and world partitions")
        source = load_model(parent)
        # Preserve the registry-trained slot representation. Learn the recorded
        # inventory readout separately and verify transfer with the original decoder.
        preserve_slots = False
        if standalone and stage == "2f":
            resume = (output / "training-state.pt").exists()
            preserve_slots = (json.loads((output / "config.json").read_text()).get("slot_decoder", False)
                              if resume else json.loads((parent / "evaluation.json").read_text())["qualification"]["passed"])
            if preserve_slots:
                model.attach_slot_decoder(source)
        model.transfer(source, freeze or preserve_slots)
    config = {"stage": stage, "version": version, "width":width, "window":window if stage=="2g" else 1, "additional_targets": model.extra, "item_version": metadata.get("item_version", LEGACY_ITEMS), "epochs": epochs, "dataset": root.parent.name,
              "parents": [p.parent.name for p in parents], "profile": metadata["profile"],
              "channels": metadata["counts"], "architecture": str(model),
              "trainable": sum(p.numel() for p in model.parameters() if p.requires_grad),
              "frozen": sum(p.numel() for p in model.parameters() if not p.requires_grad)}
    if version>=7:
        config["rgb_width"] = metadata["rgb_width"]
    if radial:
        config["radial"] = True
    if hasattr(model, "regions"):
        config["region_supervision"] = True
    if isinstance(model.head, SemanticHead):
        config["semantic_detail"] = True
    if hasattr(model, "slot_decoder"):
        config["slot_decoder"] = True
    from inventory_model import save_state
    from inventory_data import atomic
    path = output / "training-state.pt"
    best, history = float("inf"), []
    params = model.parameters()
    if hasattr(model,"motion"):
        params = [{"params":[p for k,p in model.named_parameters() if not k.startswith("motion.offsets.")]},
                  {"params":model.motion.offsets.parameters(),"lr":.01}]
    optimizer = torch.optim.AdamW(params, lr=.001)
    if path.exists():
        original = json.loads((output/"config.json").read_text())
        original.pop("training_support",None)
        original.pop("presence_thresholds",None)
        if original != config:
            raise ValueError("Resume requires the original dataset, network and training configuration")
        snapshot = torch.load(path,weights_only=True,map_location="cpu")
        model.load_state_dict(snapshot["model"])
        optimizer.load_state_dict(snapshot["optimizer"])
        torch.set_rng_state(snapshot["rng"])
        best,history = snapshot["best"],snapshot["history"]
    atomic(output/"config.json",config)
    for epoch in range(len(history),epochs):
        result = {"epoch": epoch+1, "train": run_epoch(model, loaders["train"], optimizer,"train",epoch+1),
                  "validation": run_epoch(model, loaders["validation"],phase="validation",epoch=epoch+1)}
        history.append(result)
        if result["validation"]["loss"] < best:
            best = result["validation"]["loss"]
            save_state(output / "checkpoint.pt", model.state_dict())
        save_state(path,{"model":model.state_dict(),"optimizer":optimizer.state_dict(),
                         "rng":torch.get_rng_state(),"best":best,"history":history})
        (output/"history.jsonl").write_text("".join(json.dumps(r)+"\n" for r in history))
        print(json.dumps(result), flush=True)
    if hasattr(model, "regions"):
        best_validation = min(history, key=lambda row: row["validation"]["loss"])["validation"]
        config["presence_thresholds"] = best_validation.get("presence_thresholds", {})
        atomic(output/"config.json", config)
    saved = load_model(output)
    report = run_epoch(saved, loaders["test"])
    report["comparison"] = compare_baseline(saved, loaders["train"], loaders["test"])
    from perception_qualification import qualify
    report["qualification"] = qualify(saved,progress_batches(loaders["test"],"qualification"),report)
    if config.get("presence_thresholds"):
        report["qualification"]["decision_thresholds"] = config["presence_thresholds"]
    config["training_support"] = report["comparison"]["training_support"]
    (output / "config.json").write_text(json.dumps(config))
    batch = next(iter(loaders["test"]))
    with torch.inference_mode():
        start = time.perf_counter()
        prediction = saved(batch)
        report["batch_ms"] = (time.perf_counter()-start)*1000
        report["output_shape"] = list(prediction.shape)
        if stage in ("2d", "2g"):
            errors, counts = {}, {}
            for rows in progress_batches(loaders["test"],"missing channels"):
                rows["encoded"] = saved.branches(rows)
                for i, name in enumerate(CHANNELS):
                    present = rows["known"][:, :, i].any(1)
                    if not present.any():
                        continue
                    masked = rows["known"].clone()
                    masked[:, :, i] = False
                    error = (saved({**rows, "known": masked})[:, :431]-rows["target"]).square()
                    valid = rows["valid"] * present[:, None]
                    errors[name] = errors.get(name, 0.) + float((error*valid).sum())
                    counts[name] = counts.get(name, 0) + int(valid.sum())
            report["missing_channel_mse"] = {k: v/counts[k] for k, v in errors.items() if counts[k]}
    (output / "evaluation.json").write_text(json.dumps(report))
    for loader in loaders.values():
        if loader.dataset.db:
            loader.dataset.release()


@torch.inference_mode()
def predict(folder, frames, loaded=None):
    config, model = loaded if loaded else (json.loads((folder / "config.json").read_text()), load_model(folder))
    if config.get("inventory_slots"):
        from inventory_model import predict_inventory
        return predict_inventory(model,folder,frames[-1])
    if model.stage != "2g":
        frames = frames[-1:]
    if not 1 <= len(frames) <= config.get("window",3):
        raise ValueError("Observation count exceeds trained temporal window")
    for previous, current in zip(frames, frames[1:]):
        if current["tick"] <= previous["tick"] or not 0 < current["at"]-previous["at"] <= 1000:
            raise ValueError("Temporal input requires consecutive observations")
    samples = [encode(f, config["profile"], config.get("item_version", LEGACY_ITEMS), config.get("version", 1),config.get("rgb_width",64)) for f in frames]
    required = STAGES.get(model.stage)
    if any(not sample or (required and required not in sample) for sample in samples):
        raise ValueError("Agent lacks required policy channels for this model and profile")
    batch = {k: torch.stack([f.get(k, torch.zeros(shape)) for f in samples])[None]
             for k, shape in zip(CHANNELS, model.shapes)}
    batch["known"] = torch.tensor([[[k in f for k in CHANNELS] for f in samples]])
    batch["length"] = torch.tensor([len(samples)])
    if hasattr(model,"motion"):
        batch["motion"]=torch.stack([s.get("motion",torch.zeros(8)) for s in samples])[None]
    if model.residual:
        prev, valid = targets(samples[-1])
        batch.update(previous=prev[None],previous_valid=valid[None])
    features = model.encode(batch)
    out = model(batch)[0]
    if model.stage == "2b":
        features = features.mean((2, 3))
        prediction = dict(zip(model.classes, torch.bincount(out.argmax(0).flatten(), minlength=len(model.classes)).tolist()))
    else:
        prediction = out[:model.end-model.start].tolist()
    return {"model": folder.parent.name, "frames": len(frames), "profile": config["profile"], "at": frames[-1]["at"], "channels": list(samples[-1]),
            "missing": sorted(set(CHANNELS)-samples[-1].keys()), "features": features[0].tolist(),
            "presence": {name: {"threshold":cutoff, "detected":bool(out[model.end-model.start+model.extra.index(name)] >= cutoff)}
                         for name,cutoff in config.get("presence_thresholds",{}).items()},
            "estimates": {name: score for name, score in zip(model.extra, out[model.end-model.start:].tolist())
                          if config.get("training_support", {}).get(name)} if model.extra else {},
            **({"relevant_entity_index": dict(zip(("hostile","drop","livestock","vehicle","player"),
                  [i if i < 16 else None for i in model.entity_scores(batch)[0].argmax(1).tolist()]))}
                if hasattr(model,"relevance") else {}),
            "prediction": prediction}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("options", type=json.loads)
    args = parser.parse_args()
    output, options = args.output, args.options
    if options.get("manifest"):
        options = json.loads((output.parent/"sources.json").read_text())
    training = not options.get("predict") and "sources" not in options
    torch.set_num_threads(int(os.getenv("PERCEPTION_THREADS", "4")) if training else 2)
    if options.get("predict"):
        import sys
        print(json.dumps(predict(output, json.load(sys.stdin)), allow_nan=False))
        sys.exit(0)
    output.mkdir(exist_ok=options.get("resume", False))
    if "sources" in options:
        metadata = prepare(output, options["sources"], options["profile"], options["limit"])
        (output / "dataset.json").write_text(json.dumps(metadata))
    else:
        def job(key):
            return output.parent.parent / key / "output"
        workers = int(os.getenv("PERCEPTION_WORKERS", "1"))
        print(json.dumps({"event": "perception_runtime", "threads": torch.get_num_threads(), "workers": workers}))
        train(job(options["datasetId"]), output, options["stage"], options["epochs"],
              [job(key) for key in options["parents"]], options["freeze"], options.get("width",32),options.get("window",3),
              workers=workers)
        if (options["stage"] == "2d" and options.get("width",32) == 32 and
                not options["freeze"] and len(options["parents"]) == 5):
            dataset = job(options["datasetId"])
            metadata = json.loads((dataset/"dataset.json").read_text())
            families = metadata.get("families_by_split",{})
            if all({"nether", "end", "village"}.issubset(families.get(s,{})) for s in ("train","validation","test")):
                from paired_progression import generate, benchmark
                key = generate(dataset, output)
                print(json.dumps({"recorded_progression": key}),flush=True)
                benchmark(dataset, key, options["epochs"])
