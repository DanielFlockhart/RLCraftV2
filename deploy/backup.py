"""Offline full-runtime backups. Called by scripts/cloud.ts inside the image."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import tarfile
import tempfile
from datetime import datetime, timezone
from uuid import uuid4

ROOTS = {"data", "artifacts", "server", "control-token"}
EXTRAS = {"backup.json", "cloud.env.backup"}


def digest(path):
    with open(path, "rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def backup(state, directory, config=None):
    state, directory = Path(state).resolve(), Path(directory).resolve()
    if directory == state or state in directory.parents:
        raise ValueError("Backup directory must be outside runtime state")
    if not all((state / name).exists() for name in ROOTS):
        raise ValueError("Incomplete runtime: data, artifacts, server and control-token are required")
    # Refuse external symlinks: these would make the snapshot incomplete.
    for base, dirs, files in os.walk(state, followlinks=False):
        for name in dirs + files:
            path = Path(base) / name
            if path.is_symlink() and not path.resolve().is_relative_to(state):
                raise ValueError(f"External symlink cannot be backed up: {path}")
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    destination = directory / f"mlcraft-{stamp}-{uuid4().hex[:8]}.tar.gz"
    temporary = destination.with_suffix(".partial")
    metadata = {"version": 1, "createdAt": datetime.now(timezone.utc).isoformat(), "roots": sorted(ROOTS)}
    try:
        with tarfile.open(temporary, "w:gz", dereference=False) as archive:
            for name in sorted(ROOTS):
                archive.add(state / name, arcname=name)
            content = json.dumps(metadata, indent=2).encode()
            info = tarfile.TarInfo("backup.json")
            info.size, info.mode = len(content), 0o600
            archive.addfile(info, io.BytesIO(content))
            if config:
                archive.add(config, arcname="cloud.env.backup", recursive=False)
        os.chmod(temporary, 0o600)
        checksum = digest(temporary)
        temporary.rename(destination)
        sidecar = Path(str(destination) + ".sha256")
        sidecar.write_text(checksum + "\n", encoding="ascii")
        os.chmod(sidecar, 0o600)
        return {**metadata, "archive": str(destination), "sha256": checksum}
    finally:
        temporary.unlink(missing_ok=True)


def restore(source, target):
    source, target = Path(source).resolve(), Path(target).resolve()
    expected = Path(str(source) + ".sha256").read_text(encoding="ascii").strip()
    if not re.fullmatch(r"[a-f0-9]{64}", expected) or digest(source) != expected:
        raise ValueError("Backup checksum mismatch")
    target.mkdir(parents=True, exist_ok=True, mode=0o700)
    if any(target.iterdir()):
        raise ValueError("Restore target must be empty")
    staging = Path(tempfile.mkdtemp(prefix=".restore-", dir=target))
    try:
        with tarfile.open(source, "r:gz") as archive:
            members = archive.getmembers()
            for member in members:
                path = PurePosixPath(member.name)
                if path.is_absolute() or ".." in path.parts or "\\" in member.name or not path.parts or path.parts[0] not in ROOTS | EXTRAS:
                    raise ValueError("Unsafe backup path")
                if not (member.isfile() or member.isdir() or member.issym() or member.islnk()):
                    raise ValueError("Unsupported backup entry")
            # Python's data filter checks link targets and traversal through links.
            archive.extractall(staging, members=members, filter="data")
        metadata = json.loads((staging / "backup.json").read_text(encoding="utf8"))
        if metadata.get("version") != 1 or not all((staging / name).is_dir() for name in ("data", "artifacts", "server")) or not (staging / "control-token").is_file():
            raise ValueError("Incomplete or unsupported backup")
        token = (staging / "control-token").read_text(encoding="utf8").strip()
        if len(token) < 32 or re.search(r"\s", token):
            raise ValueError("Invalid restored control token")
        os.chmod(staging / "control-token", 0o600)
        for path in staging.iterdir():
            path.rename(target / path.name)
        return {"restoredTo": str(target), **metadata}
    finally:
        shutil.rmtree(staging)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["backup", "restore"])
    parser.add_argument("source")
    parser.add_argument("destination")
    parser.add_argument("--config")
    args = parser.parse_args()
    result = backup(args.source, args.destination, args.config) if args.action == "backup" else restore(args.source, args.destination)
    print(json.dumps(result, indent=2))
