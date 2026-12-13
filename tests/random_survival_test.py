import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts" / "learning"))
import torch
from random_survival import RandomSurvival


def observation(dimension="overworld"):
    return dict(
        dimension=dimension,
        frame={"channels": {"self.vitals": {"status": "ready", "data": {"health": 20, "food": 20}}}},
        candidates=[
            {"features": [0.] * 16, "item": "oak_log"},
            {"features": [1.] * 16, "item": "stone"},
        ],
        example={"inventory": {"slots": []}, "objective": "survival_complete",
                 "context": {"health": 20, "hunger": 20, "exploration_allowed": True}},
    )


class RandomSurvivalTests(unittest.TestCase):
    def test_world_reset_preserves_initialization_and_discards_observations(self):
        skills = ["3A.1", "3B.1", "3C.2"]
        first = RandomSurvival(42, skills)
        second = RandomSurvival(42, skills)
        other = RandomSurvival(43, skills)
        for name in ("perception", "memory", "goal", "router", "selector"):
            module = getattr(first, name)
            self.assertFalse(module.training)
            state = module.state_dict()
            self.assertTrue(all(torch.equal(t, state[k]) for k, t in getattr(second, name).state_dict().items()))
            self.assertTrue(any(not torch.equal(t, state[k]) for k, t in getattr(other, name).state_dict().items()))
        decision = first.decide(observation())
        self.assertCountEqual(decision["ranking"], skills)
        self.assertIn(decision["candidate"], (0, 1))
        self.assertTrue(0 <= decision["forecast"] <= 1)
        first.decide(observation())
        self.assertEqual(len(first.frames), 2)
        self.assertEqual(len(second.frames), 0)
        self.assertEqual(second.decide(observation()), decision)
        first.decide(observation("the_nether"))
        self.assertEqual(len(first.frames), 1)
