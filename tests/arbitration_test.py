import json
import tempfile
import unittest
from pathlib import Path

from scripts.learning.arbitration import examples, fit
from scripts.learning.skill_selector import practice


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

    def test_selector_only_uses_verified_practice_decisions(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            child = root / "run"
            child.mkdir()
            base = dict(child="run", agent="agent", heldOut=False, survived=True)
            (child / "curriculum.jsonl").write_text("\n".join(
                json.dumps(dict(base, episode=i, success=i == 1)) for i in (1, 2)))
            events = child / "decisions.jsonl"
            record = dict(base, selectorSchema="v2", selectorInput={"features": [1, 0]}, selectorTarget="3C.1")
            events.write_text("\n".join(json.dumps(dict(record, episode=i)) for i in (1, 2)))
            rows = list(practice(root, ["run"], "v2"))
            self.assertEqual([r["target"] for r in rows], ["3C.1"])
            extended = list(practice(root, ["run"], "v3", "v2", 2))
            self.assertEqual(extended[0]["features"], [1, 0, 0, 0])
            events.write_text(json.dumps(dict(record, episode=1, heldOut=True)))
            with self.assertRaisesRegex(ValueError, "practice"):
                list(practice(root, ["run"], "v2"))
