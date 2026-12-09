import hashlib
import importlib.util
import io
from pathlib import Path
import tarfile
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("cloud_backup", Path(__file__).resolve().parents[1] / "deploy/backup.py")
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)


class CloudBackupTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.state = self.root / "state"
        for name in ("data", "artifacts", "server"):
            (self.state / name).mkdir(parents=True)
        (self.state / "control-token").write_text("a" * 64)
        (self.state / "data/control.sqlite").write_bytes(b"test-sqlite")
        (self.state / "data/fabric").mkdir()
        (self.state / "data/fabric/runtime.json").write_text('{"version":1}')
        (self.state / "artifacts/checkpoint.json").write_text('{"episode":4}')
        (self.state / "server/level.dat").write_bytes(b"world")

    def tearDown(self):
        self.temp.cleanup()

    def test_roundtrip_and_no_overwrite(self):
        result = backup.backup(self.state, self.root / "backups")
        target = self.root / "restored"
        backup.restore(result["archive"], target)
        self.assertEqual((target / "data/control.sqlite").read_bytes(), b"test-sqlite")
        self.assertTrue((target / "data/fabric/runtime.json").exists())
        self.assertEqual((target / "control-token").read_text(), "a" * 64)
        with self.assertRaisesRegex(ValueError, "empty"):
            backup.restore(result["archive"], target)

    def test_corruption_is_rejected_before_extraction(self):
        result = backup.backup(self.state, self.root / "backups")
        with open(result["archive"], "ab") as file:
            file.write(b"corrupt")
        with self.assertRaisesRegex(ValueError, "checksum"):
            backup.restore(result["archive"], self.root / "restored")
        self.assertFalse((self.root / "restored").exists())

    def test_traversal_and_escaping_links_are_rejected(self):
        for name, link in [("../escape", None), ("data/link", "../../escape")]:
            archive = self.root / "unsafe.tar.gz"
            with tarfile.open(archive, "w:gz") as output:
                info = tarfile.TarInfo(name)
                if link:
                    info.type, info.linkname = tarfile.SYMTYPE, link
                    output.addfile(info)
                else:
                    info.size = 1
                    output.addfile(info, io.BytesIO(b"x"))
            Path(str(archive) + ".sha256").write_text(hashlib.sha256(archive.read_bytes()).hexdigest())
            with self.assertRaises((ValueError, tarfile.FilterError)):
                backup.restore(archive, self.root / "restored")
            self.assertFalse((self.root / "escape").exists())

    def test_backup_cannot_contain_itself(self):
        with self.assertRaisesRegex(ValueError, "outside"):
            backup.backup(self.state, self.state / "backups")


if __name__ == "__main__":
    unittest.main()
