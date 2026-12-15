"""Deterministic inventory batches. Commit rows and deduplication together."""
from collections import Counter
from hashlib import blake2b, sha256
import json
import os
from pathlib import Path
import random
import sqlite3
import struct
import subprocess
import sys
from time import time

FORMAT = "inventory-1.18.1-v1"
ITEM_VERSION = "registry-1.18.1-v1"
FAMILIES = ("registry", "full", "equipment", "damaged", "stacks", "early_game",
            "mid_game", "late_game", "recipe_ready", "recipe_missing", "distractors", "sparse")
SPLITS = ("train", "validation", "test")
BATCH = 2000


def atomic(path, obj):
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(obj, separators=(",", ":")), encoding="utf8")
    os.replace(temp, path)


def registry():
    result = json.loads(subprocess.check_output(
        ["node", str(Path(__file__).with_name("inventory_registry.cjs"))]))
    source = Path(__file__).resolve().parents[2] / "docs/player-outputs/items.json"
    ids = {it["identifier"].split(":")[-1]: it["registryId"] + 1
           for it in json.loads(source.read_text(encoding="utf8"))["items"]}
    if ids != {it["name"]: it["id"] for it in result["items"]}:
        raise ValueError("Item registry changed. Version the new inventory encoder first.")
    return result


class Generator:
    def __init__(self, catalog):
        self.items = {it["id"]: it for it in catalog["items"]}
        self.ids = list(self.items)
        self.recipes = catalog["recipes"]
        by_name = {it["name"]: it["id"] for it in self.items.values()}
        self.equipment = [[i for i in self.ids if self.items[i]["name"].endswith(suffix)]
                          for suffix in ("_boots", "_leggings", "_chestplate", "_helmet")]
        self.tools = [i for i in self.ids if self.items[i]["durability"]]
        self.eras = {}
        for era, names in [
            ("early_game", "oak_log oak_planks cobblestone stick crafting_table dirt wooden_pickaxe apple stone_axe"),
            ("mid_game", "iron_ore raw_iron iron_ingot iron_pickaxe coal torch bread furnace bucket iron_sword"),
            ("late_game", "blaze_rod ender_pearl ender_eye diamond_pickaxe obsidian netherrack potion cooked_beef")]:
            self.eras[era] = [by_name[n] for n in names.split()]
        self.offhand = [by_name[n] for n in ("shield", "totem_of_undying", "torch", "bread")]

    def draw(self, index, rng, attempt):
        # 41 player slots, each recorded as registry token, stack count and damage.
        slots = [0] * 123
        family = FAMILIES[(index // 10 + index % 10) % len(FAMILIES)]
        if not index:
            return "empty", slots, -1
        available = list(range(36))
        rng.shuffle(available)

        def put(i, count=None, pos=None, damage=None):
            entry = self.items[i]
            if pos is None:
                pos = available.pop()
            if count is None:
                count = rng.randint(1, entry["stack"])
            if damage is None:
                damage = rng.randrange(entry["durability"]) if entry["durability"] else 0
            slots[pos*3:pos*3+3] = (i, count, damage)

        recipe = -1
        pool = self.ids
        n = rng.randint(2, 9)
        if family == "registry":
            put(self.ids[(index // 10 + index % 10 + attempt + index // 120) % len(self.ids)])
        elif family in ("full", "equipment"):
            for offset, options in enumerate(self.equipment):
                if family == "full" or rng.random() < .75:
                    put(rng.choice(options), pos=36 + offset)
            put(rng.choice(self.offhand), pos=40)
            if family == "full":
                n = 36
        elif family == "damaged":
            pool = self.tools
            i = rng.choice(pool)
            put(i, damage=max(0, self.items[i]["durability"] - 1))
        elif family == "stacks":
            i = rng.choice(pool)
            put(i, 1)
            put(i, self.items[i]["stack"])
        elif family in self.eras:
            pool = self.eras[family]
            n = rng.randint(3, 14)
        elif family in ("recipe_ready", "recipe_missing"):
            recipe = rng.randrange(len(self.recipes))
            needs = self.recipes[recipe]["needs"]
            missing = rng.choice(needs)[0] if family == "recipe_missing" else None
            for i, count in needs:
                count -= int(i == missing)
                while count:
                    take = min(self.items[i]["stack"], count)
                    put(i, take, damage=0)
                    count -= take
            # Distractors cannot supply the missing ingredient.
            for _ in range(n):
                i = rng.choice(pool)
                if i != missing:
                    put(i)
            n = 0
        elif family == "distractors":
            put(rng.choice(self.eras["early_game"]))
            n = rng.randint(20, 35)
        elif family == "sparse":
            n = rng.randint(1, 3)
        for _ in range(n):
            put(rng.choice(pool))
        return family, slots, recipe


def generate(root, size, seed, progress=print, stop=lambda: False):
    root.mkdir(parents=True, exist_ok=True)
    source = root / "registry.json"
    if not source.exists():
        atomic(source, registry())
    catalog = json.loads(source.read_text())
    generator = Generator(catalog)
    version = {"format": FORMAT, "size": size, "seed": seed,
               "registryHash": sha256(source.read_bytes()).hexdigest()}
    db = sqlite3.connect(root / "inventory.sqlite")
    try:
        db.executescript("""CREATE TABLE IF NOT EXISTS examples(
            idx INTEGER PRIMARY KEY, split TEXT, family TEXT, recipe INTEGER,
            fingerprint BLOB UNIQUE NOT NULL, slots BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS resume(id INTEGER PRIMARY KEY, data TEXT);""")
        state = db.execute("SELECT data FROM resume WHERE id=1").fetchone()
        info = json.loads(state[0]) if state else {
            **version, "createdAt": int(time()*1000), "completed": 0, "duplicates": 0,
            "counts": {k: {"inventory": 0, "frames": 0} for k in SPLITS},
            "families": {}, "coverage": {k: [] for k in SPLITS}}
        if any(info[k] != v for k,v in version.items()):
            raise ValueError("Cannot change a partially generated inventory dataset")
        seen = {k: set(v) for k, v in info["coverage"].items()}
        families = Counter(info["families"])
        while info["completed"] < size:
            if stop():
                return None
            start = info["completed"]
            rng = random.Random(seed * 100000000 + start)
            with db:
                for idx in range(start, min(size, start+BATCH)):
                    split = SPLITS[0 if idx % 10 < 8 else idx % 10 - 7]
                    for attempt in range(100):
                        family, slots, recipe = generator.draw(idx, rng, attempt)
                        payload = struct.pack("<123H", *slots)
                        fingerprint = blake2b(payload, digest_size=16).digest()
                        inserted = db.execute("INSERT OR IGNORE INTO examples VALUES(?,?,?,?,?,?)",
                                              (idx, split, family, recipe, fingerprint, payload)).rowcount
                        if inserted:
                            break
                        info["duplicates"] += 1
                    else:
                        raise RuntimeError("Unable to generate a distinct inventory")
                    seen[split].update(i for i in slots[::3] if i)
                    families[family] += 1
                    info["counts"][split]["frames"] += 1
                    info["counts"][split]["inventory"] += 1
                    info["completed"] += 1
                info.update(coverage={k: sorted(v) for k,v in seen.items()}, families=dict(families))
                db.execute("INSERT OR REPLACE INTO resume VALUES(1,?)", (json.dumps(info),))
            summary = {**info, "coverage": {k:len(v) for k,v in seen.items()},
                       "items": len(generator.items), "recipes": len(generator.recipes)}
            atomic(root / "progress.json", summary)
            progress(json.dumps({"completed":info["completed"], "size":size}))
        if not state or info["completed"] == size:
            summary = {**info, "coverage": {k:len(v) for k,v in seen.items()},
                       "items": len(generator.items), "recipes": len(generator.recipes)}
            if db.execute("SELECT count(*) FROM examples").fetchone()[0] != size:
                raise ValueError("Incomplete inventory batch")
            metadata = {**summary, "version": 3, "item_version": ITEM_VERSION,
                        "profile":"structured", "generator":"inventory", "sources":[],
                        "classes":[], "worlds":{}}
            atomic(root / "dataset.json", metadata)
            return metadata
    finally:
        db.close()


if __name__ == "__main__":
    options = json.loads(sys.argv[2])
    generate(Path(sys.argv[1]), options["size"], options["seed"])
