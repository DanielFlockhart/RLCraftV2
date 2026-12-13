import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
LEARNING = ROOT / "scripts" / "learning"
sys.path.insert(0, str(LEARNING))


class CurriculumTests(unittest.TestCase):
    def test_frozen_memory_stream(self):
        import memory
        with tempfile.TemporaryDirectory() as work:
            out = Path(work) / "memory-models" / "one" / "output"
            out.mkdir(parents=True)
            (out / "config.json").write_text("{}")
            memory.torch.save([memory.MemoryNetwork().state_dict()], out / "checkpoint.pt")
            row = json.dumps({"example": {}, "candidate": {"features": [0.] * 16, "item": "stone"}})
            proc = subprocess.run(
                [sys.executable, str(LEARNING / "curriculum.py"), work, json.dumps({"memory": "one"})],
                input=(row + "\n") * 2, text=True, capture_output=True, timeout=60,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            rows = [json.loads(line) for line in proc.stdout.splitlines()]
            self.assertEqual(len(rows), 2)
            self.assertEqual(rows[0], rows[1])
            self.assertTrue(0 <= rows[0]["forecast"]["success"] <= 1)
