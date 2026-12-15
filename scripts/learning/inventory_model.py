"""Versioned slot encoder and its held-out inventory qualification."""
import json
import os
from pathlib import Path
import sqlite3
import time

import numpy as np
import torch
from torch import nn
from torch.nn import functional as F

from inventory_data import atomic, ITEM_VERSION


class SlotEncoder(nn.Module):
    """Expose per-slot features for decoding and a 32-value pool for fusion."""
    def __init__(self):
        super().__init__()
        self.item = nn.Embedding(4097, 16, padding_idx=0)
        self.layers = nn.Sequential(nn.Linear(16+13+3, 64), nn.SiLU(), nn.Linear(64, 32))
        self.register_buffer("bits", 2**torch.arange(13))

    def tokens(self, slots):
        ids = slots[..., 0].long()
        codes = (ids.unsqueeze(-1).bitwise_and(self.bits) > 0).float()
        features = self.layers(torch.cat((self.item(ids), codes, slots[..., 1:]), dim=-1))
        return features * (ids != 0).unsqueeze(-1)

    def unpack(self, out):
        ids = ((out[..., :13] > 0).long() * self.bits).sum(-1)
        return ids, out[..., 13], out[..., 14]

    def forward(self, slots):
        return self.tokens(slots).sum(1) / (slots[..., 0] != 0).sum(1, keepdim=True).clamp_min(1).sqrt()


class InventoryModel(nn.Module):
    stage = "2f"

    def __init__(self):
        super().__init__()
        self.encoders = nn.ModuleDict({"inventory":SlotEncoder()})
        self.decode = nn.Linear(32, 15)

    def forward(self, slots):
        return self.decode(self.encoders["inventory"].tokens(slots))

    def unpack(self, out):
        return self.encoders["inventory"].unpack(out)


def batches(conn, split, batch_size=512, shuffle=False):
    cursor = conn.execute("SELECT slots,recipe,family FROM examples WHERE split=? ORDER BY idx", (split,))
    while rows := cursor.fetchmany(batch_size):
        raw = np.frombuffer(b"".join(r[0] for r in rows), dtype="<u2").reshape(len(rows),41,3)
        slots = torch.zeros((len(rows),41,4))
        slots[..., :2] = torch.tensor(raw[..., :2].astype(np.float32))
        slots[..., 1] /= 64
        slots[..., 2] = torch.arange(1,42) / 46
        slots[..., 3] = torch.tensor(raw[..., 2].astype(np.float32)) / 2048
        if shuffle:
            slots = slots[torch.randperm(len(slots))]
        yield slots, rows


def epoch(model, conn, split, recipes, optimizer=None):
    model.train(optimizer is not None)
    count = correct = amounts = recipes_ok = asked = examples = 0
    error = base = loss_sum = damage_error = 0.
    for slots, rows in batches(conn, split, shuffle=optimizer is not None):
        examples += len(rows)
        occupied = slots[..., 0] > 0
        relevant = slots[occupied]
        if not len(relevant):
            continue
        out = model(relevant)
        item_ids = relevant[:, 0].long()
        bits = model.encoders["inventory"].bits
        labels = (item_ids[:,None].bitwise_and(bits) > 0).float()
        loss = (F.binary_cross_entropy_with_logits(out[:,:13], labels) +
                8 * F.smooth_l1_loss(out[:,13], relevant[:,1], beta=.01) +
                F.smooth_l1_loss(out[:,14], relevant[:,3], beta=.02))
        if not torch.isfinite(loss):
            raise ValueError("Invalid inventory loss")
        if optimizer:
            optimizer.zero_grad()
            loss.backward()
            optimizer.step()
        n = len(relevant)
        count += n
        loss_sum += loss.item()*n
        if not optimizer:
            ids, values, damage = model.unpack(out)
            quantities = (values*64).round().clamp(1,64).long()
            correct += int((ids==item_ids).sum())
            amounts += int((quantities==relevant[:,1]*64).sum())
            error += float((values-relevant[:,1]).square().sum())
            base += float((relevant[:,1]-model.training_mean).square().sum())
            damage_error += float((damage-relevant[:,3]).abs().sum())
            # Test readiness from reconstructed slots alone, without access to item labels.
            decoded = torch.zeros((*occupied.shape,2),dtype=torch.long)
            decoded[occupied] = torch.stack((ids,quantities),-1)
            for i, (_,recipe,family) in enumerate(rows):
                if recipe < 0:
                    continue
                bag = {}
                for identity,qty in decoded[i].tolist():
                    bag[identity] = bag.get(identity,0)+qty
                ready = all(bag.get(key,0)>=need for key,need in recipes[recipe]["needs"])
                recipes_ok += int(ready == (family=="recipe_ready"))
                asked += 1
    if not count:
        raise ValueError("No occupied slots in partition")
    result = {"loss":loss_sum/count, "examples":examples, "slots":count}
    if optimizer is None:
        result.update(identity=correct/count, quantity=amounts/count, recipe=recipes_ok/asked if asked else None,
                      recipes=asked, damage_mae=damage_error/count, mse=error/count, baseline=base/count)
    return result


def save_state(file, state):
    tmp = file.with_suffix(".tmp")
    torch.save(state, tmp)
    os.replace(tmp, file)


def train_inventory(root, output, epochs):
    metadata = json.loads((root/"dataset.json").read_text())
    recipes = json.loads((root/"registry.json").read_text())["recipes"]
    if metadata["item_version"] != ITEM_VERSION:
        raise ValueError("Inventory registry mismatch")
    conn = sqlite3.connect((root/"inventory.sqlite").resolve().as_uri()+"?mode=ro",uri=True)
    model = InventoryModel()
    optimizer = torch.optim.AdamW(model.parameters(),lr=.003)
    cfg = {"stage":"2f","version":3,"inventory_slots":True,"item_version":ITEM_VERSION,
           "dataset":root.parent.name,"epochs":epochs,"profile":"structured","channels":metadata["counts"],
           "trainable":sum(p.numel() for p in model.parameters()),"frozen":0,"architecture":str(model)}
    state = output/"training-state.pt"
    history = []
    best = float("inf")
    if state.exists():
        if json.loads((output/"config.json").read_text()) != cfg:
            raise ValueError("Resume requires the original dataset and training configuration")
        snapshot = torch.load(state, weights_only=True, map_location="cpu")
        model.load_state_dict(snapshot["model"])
        optimizer.load_state_dict(snapshot["optimizer"])
        torch.set_rng_state(snapshot["rng"])
        best,history = snapshot["best"], snapshot["history"]
    atomic(output/"config.json",cfg)
    try:
        total, n = 0.,0
        for slots,_ in batches(conn,"train"):
            total += float(slots[...,1].sum())
            n += int((slots[...,0]>0).sum())
        model.training_mean = total/max(1,n)
        for index in range(len(history),epochs):
            trained = epoch(model,conn,"train",recipes,optimizer)
            with torch.no_grad():
                val = epoch(model,conn,"validation",recipes)
            row = {"epoch":index+1,"train":trained,"validation":val}
            history.append(row)
            if val["loss"] < best:
                best = val["loss"]
                save_state(output/"checkpoint.pt",model.state_dict())
            save_state(state,{"history":history,"model":model.state_dict(),"optimizer":optimizer.state_dict(),
                              "rng":torch.get_rng_state(),"best":best})
            (output/"history.jsonl").write_text("".join(json.dumps(r)+"\n" for r in history))
            print(json.dumps(row),flush=True)
        model.load_state_dict(torch.load(output/"checkpoint.pt",weights_only=True,map_location="cpu"))
        with torch.inference_mode():
            report = epoch(model,conn,"test",recipes)
        checks = {"identity":.99,"quantity":.99,"recipe":.98}
        report["qualification"] = {"thresholds":checks,"metrics":{k:report[k] for k in checks},
            "passed": all(report[k] is not None and report[k]>=v for k,v in checks.items())
                      and report["recipes"]>=100 and metadata["coverage"]["test"]==metadata["items"]}
        report["comparison"] = {"reference":"training mean per occupied slot","metric":"quantity MSE",
                                "targets":report["slots"],"model":report["mse"],"baseline":report["baseline"],
                                "passed":report["mse"]<report["baseline"]}
        atomic(output/"evaluation.json",report)
    finally:
        conn.close()


@torch.inference_mode()
def predict_inventory(model, folder, frame):
    from perception_data import encode
    inventory = encode(frame,"structured",version=3).get("inventory")
    if inventory is None:
        raise ValueError("Agent lacks inventory slots")
    slots = inventory[None]
    ids,amounts,damage = model.unpack(model(slots))
    values = torch.where(slots[...,0]>0,amounts.clamp(1/64,1),0.)
    return {"model":folder.parent.name,"frames":1,"profile":"structured","at":frame["at"],
            "channels":["inventory"],"missing":[],"features":model.encoders["inventory"](slots)[0].tolist(),
            "prediction":values[0].tolist(), "items":torch.where(slots[...,0]>0,ids,0)[0].tolist(),
            "damage":torch.where(slots[...,0]>0,damage,0)[0].tolist()}
