import json
from pathlib import Path
import runpy
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts/learning"))


class PlanningTests(unittest.TestCase):
    def test_catalog(self):
        teacher = runpy.run_path(str(ROOT / "scripts/datasets/progression.py"))
        text = (ROOT / "packages/core/src/planning-catalog.ts").read_text()
        graph = json.loads(text.split("export const knowledge = ")[1].split(" as const;")[0])
        self.assertEqual(graph["route"], teacher["SURVIVAL_ROUTE"])
        self.assertEqual(graph["recipes"], json.loads(json.dumps(teacher["RECIPES"])))
        self.assertEqual({k: v["requires"] for k, v in graph["milestones"].items()},
                         {k: teacher["requirements"](s) for k, s in teacher["STEPS"].items()})

    def test_learning(self):
        import memory
        memory.torch.set_num_threads(1)
        with tempfile.TemporaryDirectory() as d:
            source = Path(d)/"source"/"output"
            model = Path(d)/"model"/"output"
            source.mkdir(parents=True)
            model.mkdir(parents=True)
            memory.prepare(source, dict(seed=3, family="transition", mode="synthetic", size=100), [])
            memory.train(model, dict(datasetId="source", seed=1, epochs=1, ensemble=3, device="cpu"))
            pred = memory.predict(model, [{"features":[0.]*16,"item":"stone"}])[0]
            self.assertEqual(len(pred["embedding"]),128)
            self.assertTrue(0 <= pred["success"] <= 1)
            self.assertIsNone(memory.measured({"result":{"status":"INTERRUPTED"},"verified":True}))
            with self.assertRaises(ValueError):
                memory.prepare(source, dict(seed=3, family="plans", mode="recorded", size=100), [])

    def test_recorded_isolation_and_missing_labels(self):
        import memory
        memory.torch.set_num_threads(1)
        with tempfile.TemporaryDirectory() as d:
            source = Path(d)/"source"/"output"
            model = Path(d)/"model"/"output"
            source.mkdir(parents=True)
            model.mkdir(parents=True)
            rows = [dict(world=str(i), source=str(i), id=str(i), verified=True, skill="MINE",
                         features=[0.]*16, result=dict(status="SUCCESS", duration_ms=500, state_delta={}))
                    for i in range(4)]
            rows.extend([{**rows[0], "id":"new", "origin":"0"},
                         {**rows[0], "id":"held", "heldOut":True},
                         {**rows[0], "id":"unknown", "result":{"status":"TIMEOUT"}}])
            memory.prepare(source, dict(seed=3, family="transition", mode="recorded", size=100), rows)
            self.assertEqual(json.loads((source/"dataset.json").read_text())["counts"],
                             dict.fromkeys(memory.SPLITS, 1))
            memory.train(model, dict(datasetId="source", seed=4, epochs=1, ensemble=1, device="cpu"))
            pred = memory.predict(model, [{"features":[0.]*16,"item":"stone"}])[0]
            for key in ("health", "risk", "progress", "food", "inventory", "utility"):
                self.assertNotIn(key, pred)
            self.assertIn("success", pred)
