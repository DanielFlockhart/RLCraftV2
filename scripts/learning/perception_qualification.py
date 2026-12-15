"""Evaluate held-out predictions with phase-specific metrics and explicit support."""
from collections import Counter
import torch


@torch.inference_mode()
def qualify(model, loader, report):
    code = model.stage
    metrics, minimum, support = {}, {}, Counter()
    totals = Counter()

    def measure(name, predicted, actual, known):
        # Balanced accuracy prevents an always-absent class from passing.
        cutoff = getattr(model, 'presence_thresholds', {}).get(name, .5)
        for label in (0,1):
            target = (actual >= .5) == bool(label)
            selected = target & known.bool()
            totals[(name,label)] += int((((predicted>=cutoff)==bool(label)) & selected).sum())
            support[f"{name}_{label}"] += int(selected.sum())

    def accuracy(key, threshold, recall=False):
        k0,k1 = support[key+"_0"],support[key+"_1"]
        metrics[key] = (totals[(key,1)]/k1 if recall else
                        .5*(totals[(key,1)]/k1 + totals[(key,0)]/k0)) if min(k0,k1)>=10 else None
        minimum[key] = threshold

    if code == "2b":
        ious = report["iou"]
        present = [x for label,x in ious.items()
                   if x is not None and report.get("pixel_support",{}).get(label,1)>0]
        metrics["mean_iou"] = sum(present)/len(present) if len(present)==len(ious) else None
        minimum["mean_iou"] = .85
        support["classes"] = len(present)
    elif code in ("2a", "2c", "2e", "2g"):
        for batch in loader:
            out = model(batch)
            size = model.end-model.start
            if code == "2c":
                measure("occupancy",out[:,:size],batch["target"][:,36:379],batch["valid"][:,36:379])
            if code == "2e" and hasattr(model, "relevance"):
                from perception import entity_labels
                truth = entity_labels(batch)
                found = model.entity_scores(batch).argmax(2)
                positive = truth != 16
                for name,mask in (("relevant_entity",positive),("no_relevant_entity",~positive)):
                    support[name] += int(mask.sum())
                    totals[name] += int(((found==truth)&mask).sum())
            if code == "2g":
                full = batch["length"] == batch["known"].size(1)
                support["full_histories"] += int(full.sum())
                support["window"] = batch["known"].size(1)
                valid = batch["valid"]*batch["previous_valid"]*full[:,None]
                actual = batch["target"]
                totals["prediction"] += float(((out[:,:size]-actual).square()*valid).sum())
                totals["persistence"] += float(((batch["previous"]-actual).square()*valid).sum())
                support["shared_targets"] += int(valid.sum())
                support["changing_targets"] += int(((actual!=batch["previous"]) & valid.bool()).sum())
            for i,name in enumerate(model.extra):
                if name=="nearest_distance":
                    valid = batch["extra_valid"][:,i]
                    totals[name] += float(((out[:,size+i]-batch["extra"][:,i]).abs()*valid).sum())*32
                    support[name] += int(valid.sum())
                elif name in ("mob_pixels","resource_pixels","terrain_pixels","nearby_hazard",
                              "hostile","drop","livestock","vehicle","player"):
                    measure(name,out[:,size+i],batch["extra"][:,i],batch["extra_valid"][:,i])
        if code=="2g":
            metrics["gain_over_persistence"] = (1-totals["prediction"]/totals["persistence"]
                if totals["persistence"]>0 and support["changing_targets"]>=100 and
                support["full_histories"]>=100 else None)
            minimum["gain_over_persistence"] = .20
        elif code=="2a":
            for key in ("mob_pixels","resource_pixels","terrain_pixels"):
                accuracy(key,.95)
        elif code=="2e":
            for key in ("hostile","drop","livestock","vehicle","player"):
                accuracy(key,.95)
            if hasattr(model,"relevance"):
                for name in ("relevant_entity","no_relevant_entity"):
                    metrics[name] = totals[name]/support[name] if support[name]>=100 else None
                    minimum[name] = .95
            n = support["nearest_distance"]
            # One block mean absolute distance error on a 32 block observation radius.
            metrics["distance_score"] = 1-totals["nearest_distance"]/n/32 if n>=100 else None
            minimum["distance_score"] = 31/32
        else:
            accuracy("occupancy",.98)
            accuracy("nearby_hazard",.99,True)
            if min(support["nearby_hazard_0"],support["nearby_hazard_1"])>=10:
                metrics["safe_cells"] = totals[("nearby_hazard",0)]/support["nearby_hazard_0"]
            else:
                metrics["safe_cells"] = None
            minimum["safe_cells"] = .95
    elif code == "2f" and hasattr(model, "slot_decoder"):
        from perception_data import ITEMS, PLANKS
        # Only the occupied positions are given. Identity and quantity must
        # come from the recorded checkpoint's tokens via the frozen decoder.
        planks = torch.tensor([ITEMS[n] for n in PLANKS])
        for batch in loader:
            slots = batch["inventory"][:, 0]
            occupied = slots[..., 0] > 0
            ids, amounts = model.decode_slots(slots)
            qty = (amounts * 64).round()
            for name, correct in (("identity", ids == slots[..., 0]),
                                  ("quantity", qty == slots[..., 1] * 64)):
                support[name] += int(occupied.sum())
                totals[name] += int((correct & occupied).sum())
            stone = (ids == ITEMS["cobblestone"]) | (ids == ITEMS["cobbled_deepslate"])
            for name, ready in (
                ("enough_planks_for_table", (qty * torch.isin(ids, planks)).sum(1) >= 4),
                ("sticks_and_stone", ((qty * stone).sum(1) >= 3) &
                 ((qty * (ids == ITEMS["stick"])).sum(1) >= 2)),
            ):
                i = model.extra.index(name)
                measure(name, ready, batch["extra"][:, i], batch["extra_valid"][:, i])
        for name in ("identity", "quantity"):
            metrics[name] = totals[name] / support[name] if support[name] >= 100 else None
            minimum[name] = .99
        for name in ("enough_planks_for_table", "sticks_and_stone"):
            accuracy(name, .98)
    elif code == "2d":
        # Gameplay comparisons are added by the curriculum evaluator, never inferred from MSE.
        metrics["gameplay_improvement"] = None
        minimum["gameplay_improvement"] = 0.
    else:
        metrics["inventory_qualification"] = None
        minimum["inventory_qualification"] = 1.
    minimum_examples = 100
    passed = (report["comparison"]["passed"] and report["examples"]>=minimum_examples and
              all(metrics[k] is not None and metrics[k]>=value for k,value in minimum.items()))
    return {"thresholds":minimum,"metrics":metrics,"support":dict(support),
            "minimum_examples":minimum_examples,"passed":bool(passed)}
