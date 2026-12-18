import base64
import importlib.util
import json
from pathlib import Path
import random
import sys
import tempfile
import unittest

import torch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/learning"))
from perception import Perception, load_model, predict, train
from perception_data import extra_names, extra_targets
from representations import item_id, ITEMS, LEGACY_ITEMS
from perception_data import Observations, encode, prepare
from progression import Encoder, network



def frame(tick):
    samples = {
        "self.inventory": {"slots": [{"slot": 36, "item": {"name": "stone", "count": 2}}]},
        "self.pose": {"position": dict.fromkeys("xyz", 0)},
        "self.vitals": {"food": 19, "health": 18},
        "entities.visible": {"entities": []},
        "world.blocks": {"blocks": [{"loaded": True, "position": dict.fromkeys("xyz", 1), "shapes": [[1]]}]},
        "vision.rgb": {"frame": {"encoding": "rgb8", "width": 4, "height": 4,
                                "data": base64.b64encode(bytes(range(48))).decode()}},
    }
    return {"tick": tick, "at": tick*100, "channels": {k: {"status": "ready", "data": v}
                                                    for k, v in samples.items()}}


class RepresentationTests(unittest.TestCase):
    def test_prefetch_preserves_shuffled_batches_and_resume_rng(self):
        from perception_data import observation_loader
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            sources = []
            for index, world in enumerate(("a", "b", "c")):
                sources.append({"world": world, "id": world})
                (root / world).mkdir()
                with (root / world / "inputs.jsonl").open("w") as stream:
                    for tick in range(13):
                        f = frame(tick)
                        f["channels"]["self.vitals"]["data"]["health"] = 20 - (tick + 13 * index) / 10
                        print(json.dumps({"username": "a", "frame": f, "episode": 1, "phase": "before"}), file=stream)
            directory = root / "perception" / "dataset" / "output"
            directory.mkdir(parents=True)
            meta = prepare(directory, sources, "instrumented", 100)
            (directory / "dataset.json").write_text(json.dumps(meta))
            for stage in ("2d", "2g"):
                def collect(workers):
                    loader = observation_loader(directory, "train", stage, 8, 5, workers=workers)
                    try:
                        torch.manual_seed(42)
                        batches = [(batch, torch.rand(3)) for batch in loader]
                        return batches, torch.get_rng_state()
                    finally:
                        loader.dataset.release()

                serial, expected = collect(0)
                parallel, actual = collect(1)
                self.assertGreater(len(serial), 1)
                torch.testing.assert_close(parallel, serial, rtol=0, atol=0)
                self.assertTrue(torch.equal(actual, expected))

    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(42)

    def test_recorded_progression_uses_the_frozen_frame_and_distinct_worlds(self):
        from paired_progression import generate, benchmark
        from uuid import uuid4
        from progression import load_teacher, TEACHER
        teacher = load_teacher(TEACHER)
        with tempfile.TemporaryDirectory() as t:
            root = Path(t)
            folder = root/"perception"/str(uuid4())/"output"
            folder.mkdir(parents=True)
            sources = []
            for world in range(3):
                identity = str(uuid4())
                sources.append({"world":str(world), "id":identity, "capture": True})
                directory = root/"observations"/identity
                directory.mkdir(parents=True)
                with (directory/"inputs.jsonl").open("w") as journal:
                    for i in range(12):
                        f = frame(i)
                        f["channels"]["self.inventory"]["data"]["slots"][0]["item"] = {
                            "name":"oak_log","count":world*12+i+1}
                        print(json.dumps({"username":"a","frame":f,"phase":"before","episode":1,
                                          "scenario":"nether" if i<4 else "village"}),file=journal)
            meta = prepare(folder,sources,"instrumented",100)
            (folder/"dataset.json").write_text(json.dumps(meta))
            model = root/"perception"/str(uuid4())/"output"
            model.mkdir(parents=True)
            train(folder,model,"2d",1)
            dataset_id = generate(folder,model)
            self.assertEqual(generate(folder,model),dataset_id)
            dest = root/"datasets"/dataset_id
            seen = set()
            for split in ("train","validation","test","ood_test"):
                rows = [json.loads(row) for row in (dest/"output"/(split+".jsonl")).read_text().splitlines()]
                self.assertGreater(len(rows),0)
                for row in rows:
                    info=row["diagnostics"]["observation"]
                    self.assertEqual(row["inventory"]["slots"][0]["count"],int(info["world"])*12+info["tick"]+1)
                    self.assertEqual(row["diagnostics"]["world_scenario"]=="nether",split=="ood_test")
                    self.assertEqual(row["perception"]["model"],model.parent.name)
                    self.assertEqual(len(row["perception"]["features"]),32)
                    self.assertEqual(row["target"],teacher.teach(row))
                    fingerprint = teacher.semantic_key(row)
                    self.assertNotIn(fingerprint,seen)
                    seen.add(fingerprint)
            benchmark(folder,dataset_id,1)
            for net in ("mlp","state"):
                cfg = json.loads((dest/"benchmark"/net/"config.json").read_text())
                self.assertEqual(cfg.get("perception_model"),model.parent.name if net=="state" else None)

    def test_history_batches_preserve_predictions_masks_and_gradients(self):
        from torch.utils.data import default_collate
        from perception_data import pack_frame, unpack_frame, observation_loader, HistoryBatches
        import copy
        with tempfile.TemporaryDirectory() as t:
            root=Path(t)
            sources=[]
            for i in range(3):
                source={"world":str(i),"id":str(i)}
                sources.append(source)
                folder=root/source["id"]
                folder.mkdir()
                with (folder/"inputs.jsonl").open("w") as data:
                    for tick in range(36):
                        f=frame(tick)
                        f["channels"]["self.vitals"]["data"]["health"] = 20-(tick+36*i)/10
                        pose=f["channels"]["self.pose"]["data"]
                        pose.update(velocity={"x":tick/250,"y":0.,"z":0.},onGround=True)
                        if tick%5==0:
                            del f["channels"]["vision.rgb"]
                        print(json.dumps({"username":"a","frame":f,"episode":tick//28,"phase":"before"}),file=data)
            directory=root/"perception"/"dataset"/"output"
            directory.mkdir(parents=True)
            meta=prepare(directory,sources,"instrumented",100)
            (directory/"dataset.json").write_text(json.dumps(meta))
            tensors=encode(frame(1),"instrumented",version=6)
            tensors["mask"]=torch.randint(0,13,(48,64))
            restored=unpack_frame(pack_frame(tensors))
            for k in tensors:
                self.assertTrue(torch.equal(restored[k], tensors[k]))
            order=[i for group in HistoryBatches(39,16,True) for i in group]
            self.assertEqual(sorted(order),list(range(39)))
            loader=observation_loader(directory,"test","2g",32,8)
            self.addCleanup(loader.dataset.release)
            full=Perception("2g",version=meta["version"])
            # Zero-initialised residuals would make both results trivially equal.
            torch.nn.init.normal_(full.head.weight,std=.01)
            packed=copy.deepcopy(full)
            for i, batch in enumerate(loader):
                ids=range(i*8,min(len(loader.dataset),(i+1)*8))
                original=default_collate([loader.dataset[j] for j in ids])
                for k in ("known","length","target","valid","previous","previous_valid","extra","extra_valid"):
                    self.assertTrue(torch.equal(original[k],batch[k]))
                self.assertLess(len(batch["rgb"]),original["rgb"].numel()//(3*48*64))
                torch.manual_seed(100+i)
                expected=full(original)
                torch.manual_seed(100+i)
                actual=packed(batch)
                torch.testing.assert_close(actual,expected,atol=1e-6,rtol=1e-5)
                actual.sum().backward()
                expected.sum().backward()
            for p,q in zip(full.parameters(),packed.parameters()):
                torch.testing.assert_close(p.grad,q.grad,atol=1e-5,rtol=1e-4)
            loader.dataset.release()

    def test_grid_motion_is_causal_and_masked(self):
        from perception_data import pack_frame,unpack_frame
        raw=frame(1)
        pose=raw["channels"]["self.pose"]["data"]
        pose.update(velocity={"x":.2,"y":0,"z":0},onGround=True)
        pose["position"]["x"]=-.25
        encoded=encode(raw,"instrumented",version=8)
        self.assertNotIn("motion",encode(raw,"instrumented",version=7))
        motion=unpack_frame(pack_frame(encoded,8),8)["motion"]
        self.assertEqual(float(motion[0]),.75)
        model=Perception("2g",8).eval()
        with torch.no_grad():
            model.motion.offsets[-1].weight.zero_()
            model.motion.offsets[-1].bias.fill_(-100.)
            model.motion.offsets[-1].bias[[3,7,12]]=100.
        base=torch.zeros(1,431)
        grid=base[:,36:379].view(7,7,7)
        grid[4,3,3]=1
        grid[0,1,1]=1
        batch={"motion":motion.view(1,1,8),"length":torch.tensor([1]),"previous_valid":torch.ones_like(base)}
        known=torch.ones(1,6,dtype=torch.bool)
        def forecast():
            return model.motion(batch,torch.zeros(1,32),base,known)
        result=forecast()[:,36:379].view(7,7,7)
        self.assertEqual(result[3,3,3].item(),1.)
        self.assertEqual(result[6,1,1].item(),0.)
        known[:,1]=False
        torch.testing.assert_close(forecast(),base)
        known[:,1]=True
        batch["motion"].zero_()
        torch.testing.assert_close(forecast(),base)

    def test_native_rgb_and_legacy_model_sizes(self):
        from perception_data import pack_frame, unpack_frame
        for width in (64,128,256):
            height=width*3//4
            raw=frame(0)
            rgb=raw["channels"]["vision.rgb"]["data"]["frame"]
            rgb.update(width=width,height=height,data=base64.b64encode(bytes(range(256))*(width*height*3//256)).decode())
            data=encode(raw,"instrumented",version=7,rgb_width=width)
            restored=unpack_frame(pack_frame(data,7,width),7,width)
            self.assertTrue(torch.equal(data["rgb"],restored["rgb"]))
            self.assertEqual(tuple(restored["rgb"].shape),(3,height,width))
            with tempfile.TemporaryDirectory() as t:
                path=Path(t)
                model=Perception("2b",7,32,width)
                torch.save(model.state_dict(),path/"checkpoint.pt")
                (path/"config.json").write_text(json.dumps({"stage":"2b","profile":"instrumented","version":7,"rgb_width":width}))
                prediction=predict(path,[raw])
                self.assertEqual(sum(prediction["prediction"].values()),48*64)
                self.assertEqual(len(prediction["features"]),32)
        old=Perception("2b",6)
        self.assertEqual(old.encoders["rgb"].stem[0].stride,(2,2))
        self.assertEqual(old.encoders["rgb"].stem[0].kernel_size,(5,5))

    def test_radial_attention_is_direction_invariant_and_ignores_padding(self):
        model=Perception("2e",7,32,128,radial=True).eval()
        entities=torch.zeros(2,1,16,15)
        entities[0,0,:2,0]=1
        entities[0,0,:2,10]=1
        entities[0,0,0,1]=-.4
        entities[0,0,1,2]=.2
        score=model.entity_scores({"entities":entities})
        self.assertTrue((score[0,:,1]>score[0,:,0]).all())
        self.assertTrue((score[1].argmax(-1)==16).all())
        encoder=model.encoders["entities"]
        vector=encoder(entities[:,0])
        self.assertTrue(vector.isfinite().all())
        torch.testing.assert_close(vector,encoder(entities[:,0].flip(1)))
        vector.sum().backward()
        self.assertTrue(encoder.proximity.weight.grad.isfinite().all())
        model.transfer(Perception("2e",7,32,128,radial=True),False)
        self.assertFalse(hasattr(Perception("2e",7).encoders["entities"],"proximity"))

    def test_inventory_versions(self):
        self.assertEqual(len(ITEMS), 1100)
        self.assertEqual(len(set(ITEMS.values())), len(ITEMS))
        self.assertNotEqual(item_id("minecraft:diamond"), item_id("polished_diorite_stairs"))
        self.assertNotEqual(item_id("golden_boots"), item_id("golden_leggings"))
        self.assertEqual(item_id("golden_boots", LEGACY_ITEMS), 3976)
        self.assertEqual(item_id("minecraft:stone"), item_id("stone"))
        self.assertNotIn(item_id("unknown-item"), ITEMS.values())
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp)
            model = Perception("2d", version=1)
            torch.save(model.state_dict(), path / "checkpoint.pt")
            (path / "config.json").write_text(json.dumps({"stage":"2d","version":1,"profile":"instrumented"}))
            out = predict(path,[frame(0)])
            self.assertEqual(len(out["features"]), 32)
            self.assertEqual(len(out["prediction"]), 431)
            self.assertEqual(out["estimates"], {})

    def test_extra_targets_use_observed_evidence(self):
        f = frame(2)
        f["channels"]["entities.visible"]["data"]["entities"] = [
            {"kind":"Hostile mobs","position":{"x":3,"y":0,"z":0},"velocity":{"x":0.3,"y":0,"z":0.4}}]
        f["channels"]["self.inventory"]["data"]["slots"] = [
            {"slot":36,"item":{"name":"oak_planks","count":4}}]
        data = encode(f,"instrumented")
        values, mask = extra_targets(data,"2d")
        targets = dict(zip(extra_names("2d"), values.tolist()))
        observed = dict(zip(extra_names("2d"), mask.tolist()))
        self.assertEqual(targets["hostile"], 1)
        self.assertAlmostEqual(targets["nearest_speed"], 0.5)
        self.assertEqual(targets["enough_planks_for_table"], 1)
        self.assertEqual(observed["resource_pixels"], 0)
        self.assertEqual(observed["floor"], 0)

    def test_recorded_inventory_requires_decoded_counts_and_balanced_recipe_cases(self):
        from types import SimpleNamespace
        from perception_qualification import qualify
        # Exercise the scoring path with known decoded tokens, then corrupt them.
        model = SimpleNamespace(stage="2f", extra=extra_names("2f"))
        report = {"examples":100,"comparison":{"passed":True}}
        slots = torch.zeros(100, 1, 46, 4)
        for i, name in enumerate(("oak_planks", "stick", "cobblestone")):
            slots[:, 0, i, 0] = ITEMS[name]
        slots[:, 0, :3, 1] = 1/64
        slots[:50, 0, :3, 1] = torch.tensor([4, 2, 3]) / 64
        truth = [extra_targets({"inventory":s[0]},"2f") for s in slots]
        data = {"inventory":slots,"extra":torch.stack([r[0] for r in truth]),
                "extra_valid":torch.stack([r[1] for r in truth])}
        self.assertFalse(qualify(model,[data],report)["passed"])
        model.slot_decoder = True
        model.decode_slots = lambda x: (x[...,0].long(),x[...,1])
        self.assertTrue(qualify(model,[data],report)["passed"])
        model.decode_slots = lambda x: (torch.zeros_like(x[...,0]).long(),torch.zeros_like(x[...,1]))
        failed = qualify(model,[data],report)
        self.assertFalse(failed["passed"])
        self.assertEqual(failed["metrics"]["identity"],0.)
        self.assertEqual(failed["metrics"]["sticks_and_stone"],.5)
        data["extra"].zero_()
        self.assertIsNone(qualify(model,[data],report)["metrics"]["enough_planks_for_table"])

    def test_recorded_slots_survive_reloading_and_fusion_transfer(self):
        from inventory_model import InventoryModel
        registry = InventoryModel()
        model = Perception("2f", version=8)
        model.attach_slot_decoder(registry)
        model.transfer(registry, True)
        slots = torch.zeros(2, 46, 4)
        slots[:, 9, :2] = torch.tensor([ITEMS["bread"], .125])
        data = {"inventory": slots[:,None], "known":torch.ones(2,1,6,dtype=torch.bool)}
        with tempfile.TemporaryDirectory() as tmp:
            directory = Path(tmp)
            torch.save(model.state_dict(), directory/"checkpoint.pt")
            (directory/"config.json").write_text(json.dumps({"stage":"2f","version":8,"slot_decoder":True}))
            restored = load_model(directory)
            self.assertEqual(restored(data).shape,(2,51))
            torch.testing.assert_close(restored(data),model(data))
            self.assertEqual(restored(data)[0,:46].nonzero().flatten().tolist(),[9])
            self.assertEqual(restored.encode(data).shape,(2,32))
            self.assertTrue(restored.head.weight.requires_grad)
            self.assertFalse(restored.slot_decoder.weight.requires_grad)
            fusion = Perception("2d",version=8)
            fusion.transfer(restored,True)
            torch.testing.assert_close(fusion.encoders["inventory"](slots),restored.encode(data))

    def test_region_supervision_is_target_only_and_unlabelled_rows_have_no_gradient(self):
        from perception import region_loss, SemanticHead
        from perception_data import visual_regions
        mask = torch.full((2,48,64),-1)
        mask[0].zero_()
        mask[0,0,:5] = torch.tensor([1,7,8,3,4])
        self.assertEqual(visual_regions(mask[0]).sum((1,2)).tolist(),[3,1,1])
        logits = torch.zeros(2,3,24,32,requires_grad=True)
        region_loss(logits,mask).backward()
        self.assertLess(logits.grad[0,0,0,0].item(),0)
        self.assertEqual(logits.grad[1].abs().sum().item(),0)
        self.assertEqual(region_loss(logits[1:],mask[1:]).item(),0)
        model = Perception("2a", version=8)
        model.regions = torch.nn.Conv2d(32,3,1)
        data = {"rgb": torch.rand(2,1,3,48,64), "known": torch.ones(2,1,6,dtype=torch.bool)}
        torch.testing.assert_close(model(data), model({**data,"mask":mask}))
        for w in (64,128,256):
            head = SemanticHead(w,13)
            image = torch.rand(2,3,w*3//4,w)
            self.assertEqual(head(torch.rand(2,32,24,32),image).shape,(2,13,48,64))

    def test_validation_cutoffs_require_both_labels_and_ignore_missing_rows(self):
        from perception import presence_cutoffs
        labels = torch.tensor([[0.,0.]]*10+[[1.,0.]]*10+[[1.,1.]]*80)
        scores = torch.tensor([[.1,.4]]*10+[[.3,.1]]*10+[[0.,.7]]*80)
        known = torch.ones_like(scores)
        known[20:] = 0
        cutoffs, scores = presence_cutoffs(scores,labels,known,["mob","terrain"])
        self.assertEqual(cutoffs,{"mob":.3})
        self.assertEqual(scores,{"mob":1.})

    def test_profiles(self):
        f = frame(1)
        self.assertEqual(set(encode(f, "human")), {"rgb"})
        self.assertNotIn("geometry", encode(f, "structured"))
        f["channels"]["vision.rgb"]["status"] = "unavailable"
        self.assertEqual(encode(f, "human"), {})

    def test_perception_roundtrip_and_boundaries(self):
        with tempfile.TemporaryDirectory() as path:
            root = Path(path)
            sources = []
            for i in range(3):
                source = root / str(i)
                source.mkdir()
                sources.append({"world": str(i), "id": str(i)})
                with (source / "inputs.jsonl").open("w") as data, (source / "semantic-masks.jsonl").open("w") as labels:
                    for tick in range(4):
                        example = frame(tick)
                        example["channels"]["self.vitals"]["data"]["food"] = 1+i*4+tick
                        print(json.dumps({"phase": "before", "username": "agent", "episode": tick//2,
                                          "frame": example}), file=data)
                        print(json.dumps({"username": "agent", "at": tick*100,
                                          "mask": [[tick]*64]*48}), file=labels)
            folder = root / "perception" / "dataset" / "output"
            folder.mkdir(parents=True)
            meta = prepare(folder, sources, "instrumented", 10)
            (folder / "dataset.json").write_text(json.dumps(meta))
            self.assertEqual(len(Observations(folder, "test", "2g")), 2)
            for stage in ("2a", "2b", "2c", "2e", "2f", "2d", "2g"):
                target = root / stage
                target.mkdir()
                parents = [root / "2a",root / "2b"] if stage == "2d" else [root / "2d"] if stage == "2g" else []
                train(folder, target, stage, 1, parents, True, 64 if parents else 32, 8)
                self.assertEqual(load_model(target).stage, stage)
                evaluation = json.loads((target / "evaluation.json").read_text())
                self.assertGreater(evaluation["comparison"]["targets"], 0)
                self.assertEqual(evaluation["comparison"]["passed"],
                                 evaluation["comparison"]["model"] < evaluation["comparison"]["baseline"])
                report = predict(target, [frame(0), frame(1)])
                self.assertEqual(len(report["features"]), 32)
                if stage == "2g":
                    with self.assertRaises(ValueError):
                        predict(target, [frame(1), frame(0)])
                self.assertFalse(evaluation["qualification"]["passed"])
                if stage=="2d":
                    fused=load_model(target)
                    for branch, source in [(fused.semantic,"2b"),(fused.encoders["rgb"],"2a")]:
                        for a,b in zip(branch.parameters(),load_model(root/source).encoders["rgb"].parameters()):
                            self.assertTrue(torch.equal(a,b))
                    train(folder, target, stage, 1, parents, True, 64, 8)
                    self.assertEqual(report["features"],predict(target,[frame(0), frame(1)])["features"])
                if parents:
                    self.assertGreater(json.loads((target / "config.json").read_text())["frozen"], 0)
            with self.assertRaises(ValueError):
                prepare(folder, sources[:2], "instrumented", 10)

    def test_progression_variants(self):
        spec = importlib.util.spec_from_file_location("teacher", ROOT / "scripts/datasets/progression.py")
        teacher = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(teacher)
        row = {"objective": "table", "inventory": teacher.pack({"oak_log": 2}, random.Random(1)),
               "context": {}, "storage_inventories": []}
        args = {"width": 16, "layers": 1, "dropout": 0}
        for mode in ("mlp", "state", "embedding", "partial", "multi", "candidate"):
            encoder = Encoder(teacher, mode)
            if mode == "state":
                encoder.attach_perception("frozen")
                encoder.attach_memory("memory")
                recalled = {**row, "memory": {"model": "memory", "features": [1.] * 128}}
                self.assertEqual(len(encoder.features(recalled)), encoder.size)
                self.assertNotEqual(encoder.features(row), encoder.features(recalled))
                with self.assertRaises(ValueError):
                    encoder.features({**row, "memory": {"model": "other", "features": [0.] * 128}})
                linked = {**row, "perception": {"model": "frozen", "features": [1.] * 32}}
                self.assertNotEqual(encoder.features(row), encoder.features(linked))
                with self.assertRaises(ValueError):
                    encoder.features({**row, "perception": {"model": "other", "features": [1.] * 32}})
            model = network(encoder, args)
            x = torch.tensor([encoder.features(row)])
            self.assertEqual(x.size(1), encoder.size)
            logits = model(x)[0]
            logits.mean().backward()
            copy = network(encoder, args)
            copy.load_state_dict(model.state_dict())
            torch.testing.assert_close(copy(x)[0], logits)
            if mode == "candidate":
                changed = encoder.features({**row, "quantities": {"acquire:oak_log": 8}})
                self.assertFalse(torch.equal(x, torch.tensor([changed])))
