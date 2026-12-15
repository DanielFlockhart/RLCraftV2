import base64
import json
from pathlib import Path
import sqlite3
import struct
import sys
import tempfile
import unittest

import torch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "learning"))
from inventory_data import generate, FAMILIES
from perception import train, predict
from perception_data import auto_mask, encode, CLASSES


class InventoryTests(unittest.TestCase):
    def test_recovery_partitioning_and_recipe_targets(self):
        with tempfile.TemporaryDirectory() as d:
            root = Path(d) / "first"
            progress = []
            self.assertIsNone(generate(root, 3000, 45, progress.append, lambda: bool(progress)))
            self.assertEqual(json.loads(progress[0])["completed"], 2000)
            with self.assertRaises(ValueError):
                generate(root, 3000, 46)
            meta = generate(root, 3000, 45, progress.append)
            fresh = generate(Path(d)/"other", 3000, 45, progress.append)
            self.assertEqual(meta["families"], fresh["families"])
            self.assertEqual(set(meta["families"]),set(FAMILIES)|{"empty"})
            self.assertEqual([part["inventory"] for part in meta["counts"].values()], [2400,300,300])
            db = sqlite3.connect(root/"inventory.sqlite")
            try:
                db.execute("ATTACH DATABASE ? AS other",(str(Path(d)/"other"/"inventory.sqlite"),))
                self.assertEqual(db.execute("SELECT count(*) FROM (SELECT * FROM main.examples EXCEPT SELECT * FROM other.examples)").fetchone()[0],0)
                catalog=json.loads((root/"registry.json").read_text())
                items={i["id"]:i for i in catalog["items"]}
                seen=set()
                for blob,family,recipe in db.execute("select slots,family,recipe from main.examples"):
                    self.assertNotIn(blob,seen)
                    seen.add(blob)
                    bag={}
                    for i,n,damage in struct.iter_unpack("<3H",blob):
                        if not i:
                            self.assertEqual((n,damage),(0,0))
                            continue
                        self.assertTrue(0<n<=items[i]["stack"])
                        self.assertTrue(0<=damage<max(1,items[i]["durability"]))
                        bag[i]=bag.get(i,0)+n
                    if recipe>=0:
                        ready=all(bag.get(i,0)>=n for i,n in catalog["recipes"][recipe]["needs"])
                        self.assertEqual(ready,family=="recipe_ready")
            finally:
                db.close()

    def test_slot_encoder_reload_with_real_screen_indices(self):
        with tempfile.TemporaryDirectory() as d:
            torch.set_num_threads(2)
            root=Path(d)/"dataset"/"output"
            folder=Path(d)/"model"/"output"
            folder.mkdir(parents=True)
            generate(root,1000,7,lambda _:None)
            train(root,folder,"2f",1)
            frame={"at":5,"channels":{"self.inventory":{"status":"ready","data":{"slots":[
                {"slot":36,"item":{"name":"iron_pickaxe","damage":12,"count":1}},
                {"slot":45,"name":"torch","count":2},None]}}}}
            data=encode(frame,"structured",version=3)["inventory"]
            self.assertEqual(data[0,3].item(),12/2048)
            self.assertEqual(data[40,1].item(),2/64)
            pred=predict(folder,[frame])
            self.assertEqual(len(pred["features"]),32)
            self.assertEqual(len(pred["prediction"]),46)
            train(root,folder,"2f",1)
            self.assertEqual(predict(folder,[frame]),pred)
            self.assertFalse(json.loads((folder/"evaluation.json").read_text())["qualification"]["passed"])

    def test_mask_must_match_render_and_vocabulary(self):
        row={"frame":{"channels":{"vision.rgb":{"data":{"frame":{"sequence":4}}}}},
             "annotation":{"sequence":4,"source":"fabric-raycast-v1","data":base64.b64encode(bytes([12])*3072).decode()}}
        self.assertEqual(auto_mask(row)[0][3],CLASSES.index("structure"))
        row["annotation"]["sequence"]=3
        with self.assertRaises(ValueError):
            auto_mask(row)
        row["annotation"].update(sequence=4,data=base64.b64encode(bytes([13])*3072).decode())
        with self.assertRaises(ValueError):
            auto_mask(row)
