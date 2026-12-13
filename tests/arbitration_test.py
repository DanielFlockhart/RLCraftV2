import json
import tempfile
import unittest
from pathlib import Path

from scripts.learning.arbitration import examples, fit


class ArbitrationTests(unittest.TestCase):
    def test_training_is_reproducible(self):
        rows = [([[float(i == k) for i in range(21)] for k in range(6)],
                 [True] * 6, 4, 4, [1., 0., .1])]
        result = fit(rows)
        self.assertEqual(result, fit(rows))
        self.assertLess(result["loss"][-1], result["loss"][0])
        self.assertEqual(len(result["head"]), 4)

    def test_excludes_held_out_outcomes(self):
        with tempfile.TemporaryDirectory() as base:
            child = Path(base) / "run"
            child.mkdir()
            (child / "curriculum.jsonl").write_text(json.dumps({"heldOut": True}))
            with self.assertRaisesRegex(ValueError, "practice"):
                list(examples(Path(base), ["run"]))
