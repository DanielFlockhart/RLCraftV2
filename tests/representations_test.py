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
from perception import load_model, predict, train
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
    def setUp(self):
        torch.set_num_threads(1)
        torch.manual_seed(42)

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
                        print(json.dumps({"phase": "before", "username": "agent", "episode": tick//2,
                                          "frame": frame(tick)}), file=data)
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
                parents = [root / "2a"] if stage == "2d" else []
                train(folder, target, stage, 1, parents, True)
                self.assertEqual(load_model(target).stage, stage)
                report = predict(target, [frame(0), frame(1)])
                self.assertEqual(len(report["features"]), 32)
                if stage == "2g":
                    with self.assertRaises(ValueError):
                        predict(target, [frame(1), frame(0)])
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
