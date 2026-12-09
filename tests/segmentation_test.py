import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image
from pycocotools import mask as coco

spec = importlib.util.spec_from_file_location("segmentation", Path(__file__).resolve().parents[1] / "scripts/learning/segmentation.py")
seg = importlib.util.module_from_spec(spec)
spec.loader.exec_module(seg)


class SegmentationTest(unittest.TestCase):
    def test_masks_ignore_unselected_and_crowd(self):
        task = seg.validate_task(seg.read_json(seg.TASK))
        def obj(name, array, crowd=0):
            rle = coco.encode(np.asfortranarray(array.astype(np.uint8)))
            rle["counts"] = rle["counts"].decode("ascii")
            return {"category": name, "iscrowd": crowd, "segmentation": rle}
        selected = np.zeros((3, 4)); selected[0, :2] = 1
        unknown = np.zeros((3, 4)); unknown[0, 1:3] = 1
        crowd = np.zeros((3, 4)); crowd[1, 0] = 1
        result = seg.mob_mask([obj("creeper", selected), obj("slime", unknown), obj("cow", crowd, 1)], (4, 3), task)
        self.assertEqual(result.tolist(), [[1, 255, 255, 0], [255, 0, 0, 0], [0, 0, 0, 0]])

    def test_letterbox_and_training_round_trip(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary); data = root / "data"; data.mkdir()
            task = seg.validate_task(seg.read_json(seg.TASK))
            (data / "dataset.json").write_text(json.dumps({"schema_version": 1, "task": task}), encoding="utf-8")
            for split in seg.SPLITS:
                image = Image.new("RGB", (16, 8), (80, 120, 40))
                mask = Image.fromarray(np.pad(np.ones((8, 8), dtype=np.uint8), ((0, 0), (0, 8))))
                image.save(data / f"{split}.png"); mask.save(data / f"{split}.mask.png")
                (data / f"{split}.jsonl").write_text(json.dumps({"image": f"{split}.png", "mask": f"{split}.mask.png"}) + "\n", encoding="utf-8")
            _, resized = seg.resize_pair(image, mask, 16, 16)
            self.assertTrue(np.all(np.asarray(resized)[:4] == 255))
            class Args: pass
            a = Args(); a.dataset_dir = data; a.output_dir = root / "model"; a.width = 16; a.height = 16; a.epochs = 1; a.batch_size = 1; a.learning_rate = 0.001; a.seed = 1; a.threads = 1; a.device = "cpu"
            seg.train(a)
            self.assertTrue((a.output_dir / "checkpoint.pt").is_file())
            report = seg.read_json(a.output_dir / "evaluation.json")
            self.assertEqual(report["test"]["classes"]["creeper"]["support_pixels"], 64)
            p = Args(); p.model_dir = a.output_dir; p.image = data / "test.png"; p.output = str(root / "prediction.png")
            seg.predict(p)
            with Image.open(p.output) as prediction:
                self.assertEqual(prediction.size, (16, 8))


if __name__ == "__main__": unittest.main()
