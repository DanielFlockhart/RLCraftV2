import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/"scripts/learning"))
import memory
import planning_links


class ReviewTests(unittest.TestCase):
    def test_censoring(self):
        row = dict(verified=True, result=dict(status="TIMEOUT", duration_ms=900, state_delta={}))
        label = memory.measured(row)
        self.assertEqual(label["failure"], "TIMEOUT")
        self.assertEqual(label["targets"][:2], [0, .9])
        self.assertIsNone(memory.measured(dict(row,verified=False)))
        row["result"]["status"]="INTERRUPTED"
        self.assertIsNone(memory.measured(row))
        row["result"].update(status="FAILURE",reason="FALL")
        self.assertIn(memory.measured(row)["failure"], memory.FAILURES)

    def test_versioned_queries_and_legacy_reload(self):
        memory.torch.set_num_threads(1)
        row = dict(item="oak_log",features=[0.]*16,context={"item":"oak_log","tool":"pickaxe",
            "needs":{"planks":2},"inventory":{"stick":3},"objective":"wood","stationReady":False})
        vocabulary=memory.context_vocab([row])
        self.assertIn("item=oak_log",vocabulary)
        self.assertNotIn("after",memory.context_values(dict(row,after={"oak_log":3})))
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            for keys in [[],vocabulary]:
                config = {"version":2,"context_vocabulary":keys,"uncertainty":.08} if keys else {"version":1}
                (root/"config.json").write_text(json.dumps(config))
                memory.torch.save([memory.MemoryNetwork(keys).state_dict()],root/"checkpoint.pt")
                res=memory.predict(root,[row])[0]
                self.assertEqual(len(res["embedding"]),128)
                self.assertAlmostEqual(res["uncertainty"],.08 if keys else .25)

    def test_recorded_links_and_leakage(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d)
            out=root/"source"/"output"
            out.mkdir(parents=True)
            model="7025c238-16fd-45ee-9c17-215b6d0ac8cd"
            rows=[dict(verified=True,id=str(i),source="run",world=str(i),observedAt=10,skill="MINE",item="oak_log",
                       features=[0.]*16,goalInput={"objective":"wood","inventory":{"size":41,"slots":[]},"context":{"source:oak_log":True}},
                       memoryInput={"model":model,"features":[0.]*128},goalLabel="acquire:oak_log",
                       progress=1,result=dict(status="SUCCESS",duration_ms=100,state_delta={})) for i in range(4)]
            rows.extend([dict(rows[0],id="a",result=dict(status="TIMEOUT",duration_ms=100,state_delta={})),
                         dict(rows[0],id="b",result=dict(status="INTERRUPTED",duration_ms=99,state_delta={}))])
            memory.prepare(out, dict(seed=4,family="transition",mode="recorded",size=100),rows)
            summary=json.loads((out/"dataset.json").read_text())
            self.assertTrue(summary["readiness"]["train"]["bothClasses"])
            self.assertEqual(summary["excluded"]["INTERRUPTED"],1)
            frozen=root/"readings.jsonl"
            reading=dict(world="0",source="run",observedAt=10,attempt_id="0",model=model,features=[0.]*32)
            frozen.write_text(json.dumps(reading))
            target=planning_links.build(out,root/"datasets",frozen)
            meta=json.loads((target/"metadata.json").read_text())
            self.assertEqual(meta["linked_rows"],{"memory":1,"verified":1,"perception":1})
            for kind in meta["linked_rows"]:
                link=json.loads((target/(kind+"-train.jsonl")).read_text())
                self.assertEqual(link["train_hash"],meta["split_hashes"]["train"])
                self.assertEqual(link["train_line"],1)
            frozen.write_text(json.dumps(dict(reading,attempt_id="1")))
            with self.assertRaises(ValueError):
                planning_links.build(out,root/"datasets",frozen)
            self.assertEqual(len(list((root/"datasets").glob("*/job.json"))),1)
