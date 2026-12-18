import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from scripts.learning.selector_reinforce import train, trajectories


class FullGameTest(unittest.TestCase):
    def test_six_bonuses_change_the_selector_update_without_recording_a_win(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            child = root / "game"
            parent = root / "arbitration" / "parent"
            child.mkdir()
            parent.mkdir(parents=True)
            model = dict(version=2, schema="schema", catalogue=["3B.1", "3C.1"],
                         hashes={"3B.1": "b", "3C.1": "c"}, vocabulary=[],
                         hidden=[[0.1]], bias=[0.0], head=[[0.0], [0.0]], offset=[0.0, 0.0])
            raw = json.dumps(model).encode()
            (parent / "model.json").write_bytes(raw)
            meta = dict(seed=8, lesson="10.survival", episode=1, child="game",
                        agent="player", heldOut=False, composition="agent")
            outcome = dict(meta, steps=2, success=False, survived=True, ms=1000)
            (child / "curriculum.jsonl").write_text(json.dumps(outcome))
            decisions = [dict(meta, tick=t, selectorSchema="schema", selectorInput={"features": [1]},
                              selection={"selected": "3B.1", "behaviorProbability": 0.5})
                         for t in (0, 20)]
            (child / "decisions.jsonl").write_text("\n".join(map(json.dumps, decisions)))
            events = [
                dict(id="stone", tick=0, source="inventory", evidence="stone_pickaxe"),
                dict(id="iron", tick=0, source="inventory", evidence="iron_pickaxe"),
                dict(id="nether", tick=0, source="dimension", evidence="the_nether"),
                dict(id="rod", tick=20, source="inventory", evidence="blaze_rod"),
                dict(id="stronghold", tick=20, source="advancement",
                     evidence="minecraft:story/follow_ender_eye"),
                dict(id="end", tick=20, source="dimension", evidence="the_end"),
            ]

            def update(name, progress):
                directory = parent.parent / name
                directory.mkdir()
                proof = dict(agent="agent", seed=8, generation="gen", child="game", steps=30,
                             success=False, deaths=0, ms=1000, progress=progress,
                             milestones={"enter-nether": 10, "stronghold": 400, "enter-end": 500},
                             netherMs=10, endMs=500)
                (child / "survival.json").write_text(json.dumps(proof))
                data = dict(episodes=1, composition="agent", stage="10", parent="parent",
                            parentHash=hashlib.sha256(raw).hexdigest(), hashes=model["hashes"],
                            children=["game"], lessons=["10.survival"], runs=["batch"],
                            progressByChild={"game": progress})
                (directory / "input.json").write_text(json.dumps(data))
                train(directory)
                return json.loads((directory / "model.json").read_text())

            baseline = update("baseline", [])
            shaped = update("shaped", events)
            self.assertAlmostEqual(shaped["meanReward"] - baseline["meanReward"], 0.60)
            self.assertEqual(shaped["successRate"], 0)
            self.assertGreater(shaped["offset"][0], baseline["offset"][0])
            self.assertEqual((parent / "model.json").read_bytes(), raw)

            def speed(name, finish, tamper=False):
                directory = parent.parent / name
                directory.mkdir()
                splits = {} if finish is None else {"enter-end": 100, "kill-dragon": 200, "credits": finish}
                timing = dict(id="game", generation="gen", speedrun=True, status="completed", splits=splits)
                proof = dict(agent="agent", seed=8, generation="gen", child="game", steps=30,
                             success=finish is not None, deaths=2, ms=finish or 5000, progress=events)
                if finish is not None:
                    proof.update(endMs=100, dragonMs=200, creditsMs=finish - int(tamper))
                (child / "survival.json").write_text(json.dumps(proof))
                lesson = "12.speedrun"
                result = dict(outcome, lesson=lesson, survived=False, success=proof["success"], ms=proof["ms"])
                (child / "curriculum.jsonl").write_text(json.dumps(result))
                rows = [dict(d, lesson=lesson) for d in decisions]
                (child / "decisions.jsonl").write_text("\n".join(map(json.dumps, rows)))
                data = dict(episodes=1, composition="agent", stage="12", parent="parent",
                            parentHash=hashlib.sha256(raw).hexdigest(), hashes=model["hashes"],
                            children=["game"], lessons=[lesson], runs=["batch"],
                            speedBaseline=0.5, timingsByChild={"game": timing})
                (directory / "input.json").write_text(json.dumps(data))
                train(directory)
                return json.loads((directory / "model.json").read_text())

            fast = speed("fast", 1800000)
            slow = speed("slow", 7200000)
            lost = speed("lost", None)
            self.assertEqual(fast["stage"], "12")
            self.assertAlmostEqual(fast["meanReward"], 2 / 3)
            self.assertAlmostEqual(slow["meanReward"], 1 / 3)
            self.assertEqual(lost["meanReward"], 0)
            self.assertGreater(fast["offset"][0], 0)
            self.assertLess(slow["offset"][0], 0)
            self.assertLess(lost["offset"][0], slow["offset"][0])
            with self.assertRaises(ValueError):
                speed("tampered", 1800000, True)
            self.assertEqual((parent / "model.json").read_bytes(), raw)

    def test_matches_survival_evidence_before_training(self):
        with tempfile.TemporaryDirectory() as temp:
            child = Path(temp) / "game"
            child.mkdir()
            data = dict(episodes=1, composition="parent", stage="10", progressByChild={"game": []})
            meta = dict(seed=8, lesson="10.survival", episode=1, child="game",
                        agent="player", heldOut=False, composition="parent")
            outcome = dict(meta, steps=2, survived=True, success=False, ms=4200)
            proof = dict(seed=8, generation="world", child="game", agent="parent", progress=[],
                         steps=30, deaths=0, success=False, ms=4200)
            (child / "curriculum.jsonl").write_text(json.dumps(outcome))
            (child / "survival.json").write_text(json.dumps(proof))

            def read(ticks):
                rows = [dict(meta, tick=t, selectorSchema="schema",
                             selection={"selected": "3C.1"}, selectorInput={}) for t in ticks]
                (child / "decisions.jsonl").write_text("\n".join(map(json.dumps, rows)))
                return list(trajectories(child.parent, data, {"schema": "schema"},
                                         "game", "10.survival"))

            baseline, total, success = read([0, 20])[0]
            self.assertEqual(len(baseline), 2)
            self.assertAlmostEqual(total, -0.61)
            self.assertFalse(success)
            for ticks in [[0], [0, 0], [0, 30], [20, 0]]:
                with self.assertRaises(ValueError):
                    read(ticks)
            stone = dict(id="stone", tick=0, source="inventory", evidence="stone_pickaxe")
            end = dict(id="end", tick=20, source="dimension", evidence="the_end")

            def ledger(events, **changes):
                data["progressByChild"]["game"] = events
                updated = dict(proof, progress=events, milestones={"enter-end": 3000}, endMs=3000)
                updated.update(changes)
                (child / "survival.json").write_text(json.dumps(updated))
                return read([0, 20])[0]

            first, reward, _ = ledger([stone])
            self.assertAlmostEqual(reward, total + 0.05)
            self.assertEqual(first[0], baseline[0])  # Later decision gets no earlier bonus.
            self.assertAlmostEqual(first[1][1], baseline[1][1] + 0.05)
            both, reward, won = ledger([stone, end])
            self.assertFalse(won)
            self.assertAlmostEqual(reward, total + 0.25)
            self.assertAlmostEqual(both[0][1], baseline[0][1] + 0.2)
            self.assertAlmostEqual(both[1][1], baseline[1][1] + 0.05 + 0.99 * 0.2)
            for events in [[stone, stone], [dict(stone, tick=5)], [dict(stone, id="fake")],
                           [dict(stone, evidence="dirt")], [end, stone], [dict(end, source="setup")]]:
                with self.assertRaises(ValueError):
                    ledger(events)
            with self.assertRaises(ValueError):
                ledger([end], endMs=1)
            with self.assertRaises(ValueError):
                ledger([stone], progress=[])
            data["progressByChild"]["game"] = []
            for change in [dict(seed=42), dict(deaths=1), dict(success=True)]:
                (child / "survival.json").write_text(json.dumps({**proof, **change}))
                with self.assertRaises(ValueError):
                    read([0, 20])
