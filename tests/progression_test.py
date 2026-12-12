"""Behavioral checks for goal conditioning, storage and broad dataset coverage."""
import importlib.util
import json
from pathlib import Path
import random
import tempfile
import unittest
import sys

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("teacher", ROOT / "scripts/datasets/progression.py")
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)


def example(objective="table", items=None, stores=None, context=None):
    return {"objective": objective, "inventory": t.pack(items or {}, random.Random(1)),
            "storage_inventories": stores or [], "context": context or {}}


class ProgressionTests(unittest.TestCase):
    def test_decision_policy_and_balancing(self):
        import torch
        sys.path.insert(0, str(ROOT / "scripts/learning"))
        from goal_policy import select, difficulty_loss, challenge
        scores = torch.tensor([[8., 3., 2.]] * 5, requires_grad=True)
        legal = torch.tensor([[True, True, True], [True, True, False], [True, False, False],
                              [False, False, False], [False, True, False]])
        failed = torch.tensor([[0, 2, 0], [0, 2, 0], [0, 0, 0], [0, 0, 0], [0, 2, 0]])
        self.assertEqual(select(scores, legal, 0, failed).int().tolist(),
                         [[0,0,1], [1,0,0], [1,0,0], [0,0,0], [0,1,0]])
        labels = torch.tensor([1,1,0,-1,1])
        loss = difficulty_loss(scores, labels, legal.float(), legal, 1.)
        loss.backward()
        self.assertTrue(torch.isfinite(scores.grad).all())
        self.assertGreater(abs(scores.grad[0,0]), abs(scores.grad[1,0]))
        self.assertEqual(float(scores.grad[3].abs().sum()), 0.)
        row = example(stores=[{"id":"box","accessible":True,**t.pack({"crafting_table":1},random.Random(2),27)}],
                      context={"exploration_allowed": True})
        self.assertIsNone(t.teach(challenge(row,"locked"))["goal"])
        self.assertEqual(t.teach(row)["goal"], "retrieve:crafting_table")

    def test_multi_encoder_covers_every_feature_and_trains_four_heads(self):
        import torch
        sys.path.insert(0, str(ROOT / "scripts/learning"))
        from progression import Encoder, network
        from goal_policy import auxiliary_loss
        enc = Encoder(t, True)
        self.assertEqual(len(enc.groups), 7)
        self.assertEqual(sorted(i for ids in enc.groups.values() for i in ids), list(range(enc.size)))
        row = example()
        base = enc.features(row)
        row["outcomes"] = [{"goal":"acquire:oak_log","failures":2}]
        self.assertNotEqual(base, enc.features(row))
        self.assertEqual(len(base), enc.size)
        model = network(enc, {"width":16,"layers":1,"dropout":0})
        out = model(torch.tensor([base,enc.features(row)]))
        self.assertEqual([tuple(v.shape) for v in out], [(2,len(t.GOALS)),(2,), (2,len(t.GOALS)),(2,len(t.GOALS))])
        (out[0].sum()+out[1].sum()+auxiliary_loss(out, torch.ones_like(out[0],dtype=torch.bool),
                                                 torch.zeros_like(out[0]),torch.zeros_like(out[0]))).backward()
        self.assertTrue(all(p.grad is not None and torch.isfinite(p.grad).all() for p in model.parameters()))

    def test_catalog_matches_all_application_milestones(self):
        catalog = json.loads((ROOT / "packages/core/src/progression-catalog.json").read_text(encoding="utf8"))
        self.assertEqual(t.MILESTONES, [{k: s[k] for k in ("id", "title", "group", "rules")} for s in catalog["steps"]])
        self.assertEqual(len(t.OBJECTIVES), 76)
        self.assertEqual(t.WORLD_FIELDS, json.loads((ROOT / "packages/core/src/goal-world-context.json").read_text()))

    def test_storage_is_a_retrieval_goal_and_not_carried_completion(self):
        store = {"id": "chest", "accessible": True, **t.pack({"crafting_table": 1}, random.Random(2), 27)}
        e = example(stores=[store])
        self.assertEqual(t.teach(e)["goal"], "retrieve:crafting_table")
        store["accessible"] = False
        self.assertIsNone(t.teach(e)["goal"])
        e["inventory"] = t.pack({"crafting_table": 1}, random.Random(3))
        self.assertEqual(t.teach(e)["goal"], "COMPLETE")

    def test_full_item_registry_stack_limits_and_distractors(self):
        registry = json.loads((ROOT / "docs/player-outputs/items.json").read_text())
        self.assertEqual(set(t.ITEMS), {i["identifier"].removeprefix("minecraft:") for i in registry["items"]})
        self.assertEqual(len(t.ITEMS), 1100)
        for item in registry["items"]:
            self.assertEqual(t.stack_limit(item["identifier"].removeprefix("minecraft:")), item["stackSize"])
        self.assertEqual(t.stack_limit("snowball"), 16)
        self.assertEqual(t.stack_limit("oak_boat"), 1)
        baseline = example("table", {"oak_planks": 4}, context={"safe_to_craft": True})
        distracted = example("table", {"oak_planks": 4, "music_disc_cat": 1, "redstone": 64, "oak_boat": 1}, context={"safe_to_craft": True})
        self.assertEqual(t.teach(baseline), t.teach(distracted))
        self.assertNotEqual(t.semantic_key(baseline), t.semantic_key(distracted))
        self.assertEqual(t.teach(example("bed", {"red_bed": 1}))["goal"], "COMPLETE")

    def test_objective_changes_goal_with_identical_state(self):
        e = example(items={"oak_planks": 4, "iron_ingot": 3, "crafting_table": 1})
        self.assertEqual(t.teach(e)["goal"], "COMPLETE")
        e["objective"] = "bucket"
        self.assertEqual(t.teach(e)["goal"], "prepare:bucket")

    def test_recipe_boundaries_material_aliases_and_tools(self):
        e = example(items={"spruce_planks": 3})
        self.assertIsNone(t.teach(e)["goal"])
        e["inventory"] = t.pack({"spruce_planks": 4}, random.Random(1))
        self.assertEqual(t.teach(e)["goal"], "prepare:crafting_table")
        e["inventory"] = t.pack({"spruce_log": 1}, random.Random(1))
        self.assertEqual(t.teach(e)["goal"], "prepare:spruce_planks")
        e = example("raw-iron", {"wooden_pickaxe": 1}, context={"source:raw_iron": True})
        self.assertNotIn("acquire:raw_iron", t.teach(e)["valid_goals"])
        e["inventory"] = t.pack({"iron_pickaxe": 1}, random.Random(1))
        self.assertEqual(t.teach(e)["goal"], "acquire:raw_iron")

    def test_historical_completion_not_inferred_from_storage(self):
        e = example("kill-dragon", {"iron_sword": 1}, context={"dimension_end": True, "main_end_island_nearby": True, "dragon_alive": True, "end_crystals_remaining": 0})
        self.assertEqual(t.teach(e)["goal"], "milestone:kill-dragon")
        e["context"]["completed:kill-dragon"] = True
        self.assertEqual(t.teach(e)["goal"], "COMPLETE")

    def test_urgency_and_blocked_states(self):
        e = example("bucket", {"bread": 1}, context={"hunger": 3})
        self.assertEqual(t.teach(e)["goal"], "EAT")
        self.assertEqual(t.teach(example())["label_status"], "blocked")

    def test_storage_and_slot_permutations_have_identical_semantic_input(self):
        e = example(stores=[{"id": "a", "accessible": True, **t.pack({"oak_planks": 4}, random.Random(3), 27)},
                            {"id": "b", "accessible": False, **t.pack({"stick": 2}, random.Random(4), 27)}])
        key = t.semantic_key(e)
        e["storage_inventories"].reverse()
        e["inventory"]["slots"].reverse()
        e["context"]["source:diamond"] = False
        self.assertEqual(key, t.semantic_key(e))

    def test_portal_facts_change_goal_with_identical_inventory(self):
        e = example("enter-nether", {"flint_and_steel": 1}, context={"dimension_overworld": True, "nether_portal_known": True, "nether_portal_accessible": True, "nether_portal_nearby": True, "nether_portal_frame_ready": True, "nether_portal_active": False, "exploration_allowed": True})
        self.assertEqual(t.teach(e)["goal"], "world:light_nether_portal")
        e["context"]["nether_portal_active"] = True
        self.assertEqual(t.teach(e)["goal"], "milestone:enter-nether")
        e["context"]["nether_portal_accessible"] = False
        self.assertNotIn("milestone:enter-nether", t.teach(e)["valid_goals"])
        self.assertEqual(t.teach(e)["goal"], "world:find_nether_portal")
        e["context"]["nether_portal_accessible"] = True
        e["context"].pop("nether_portal_active")
        self.assertEqual(t.teach(e)["goal"], "world:inspect_nether_portal")

    def test_end_portal_remaining_eyes_and_unknown_counts(self):
        c = {"dimension_overworld": True, "end_portal_known": True, "end_portal_accessible": True, "end_portal_nearby": True, "end_portal_frames_known": True, "end_portal_active": False, "end_portal_frames_remaining": 1}
        e = example("enter-end", {"ender_eye": 1}, context=c)
        self.assertEqual(t.teach(e)["goal"], "milestone:insert-eye")
        c.update(end_portal_active=True, end_portal_frames_remaining=0)
        self.assertEqual(t.teach(e)["goal"], "milestone:enter-end")
        c["end_portal_frames_remaining"] = 1
        with self.assertRaises(ValueError):
            t.teach(e)

    def test_dimensions_structures_hazards_and_workstations(self):
        e = example("kill-blaze", {"iron_sword": 1}, context={"dimension_overworld": True, "opportunity:kill-blaze": True})
        self.assertNotIn("milestone:kill-blaze", t.teach(e)["valid_goals"])
        e["context"] = {"dimension_nether": True, "fortress_accessible": True, "fortress_nearby": True, "blaze_spawner_accessible": True, "blaze_spawner_nearby": True}
        self.assertEqual(t.teach(e)["goal"], "milestone:kill-blaze")
        e["context"]["on_fire"] = True
        self.assertEqual(t.teach(e)["goal"], "SEEK_SAFETY")
        e = example("iron", {"raw_iron": 1, "coal": 1}, context={"furnace_accessible": True})
        self.assertEqual(t.teach(e)["goal"], "prepare:iron_ingot")
        e["context"]["safe_to_craft"] = False
        self.assertNotIn("prepare:iron_ingot", t.teach(e)["valid_goals"])

    def test_dragon_crystals_exit_portal_and_kill_credit(self):
        e = example("kill-dragon", {"iron_sword": 1, "bow": 1, "arrow": 8}, context={"dimension_end": True, "main_end_island_nearby": True, "dragon_alive": True, "end_crystals_remaining": 3})
        self.assertEqual(t.teach(e)["goal"], "milestone:destroy-crystals")
        e["context"]["end_crystals_remaining"] = 0
        self.assertEqual(t.teach(e)["goal"], "milestone:kill-dragon")
        e["context"]["dragon_alive"] = False
        self.assertNotEqual(t.teach(e)["goal"], "COMPLETE")
        e["objective"] = "credits"
        e["context"].update(end_exit_portal_active=True, end_exit_portal_accessible=True, end_exit_portal_nearby=True)
        self.assertEqual(t.teach(e)["goal"], "milestone:credits")

    def test_unknown_world_values_are_separate_from_observed_false(self):
        e = example("enter-nether")
        unknown = t.semantic_key(e)
        e["context"]["nether_portal_active"] = False
        self.assertNotEqual(unknown, t.semantic_key(e))
        with self.assertRaises(ValueError):
            t.state(example(context={"dimension_overworld": True, "dimension_nether": True}))

    def test_world_known_flags_enter_features_and_inventory_roles_remain_distinct(self):
        try:
            import torch
        except ImportError:
            self.skipTest("PyTorch unavailable")
        sys.path.insert(0, str(ROOT / "scripts/learning"))
        from progression import Encoder
        encoder = Encoder(t)
        e = example()
        unknown = encoder.features(e)
        e["context"]["nether_portal_active"] = False
        self.assertNotEqual(unknown, encoder.features(e))
        self.assertEqual(len(unknown), encoder.size)
        carried = example(items={"oak_planks": 4})
        stored = example(stores=[{"id": "chest", "accessible": False, **t.pack({"oak_planks": 4}, random.Random(1), 27)}])
        self.assertNotEqual(t.semantic_key(carried), t.semantic_key(stored))
        self.assertNotEqual(encoder.features(carried), encoder.features(stored))
        # Newly added, unrelated registry items must enter model inputs in all
        # roles even when the teacher's chosen goal stays the same.
        empty = encoder.features(example())
        disc = encoder.features(example(items={"music_disc_cat": 1}))
        known_disc = encoder.features(example(stores=[{"id": "disc", "accessible": False, **t.pack({"music_disc_cat": 1}, random.Random(2), 27)}]))
        accessible_disc = encoder.features(example(stores=[{"id": "disc", "accessible": True, **t.pack({"music_disc_cat": 1}, random.Random(2), 27)}]))
        self.assertNotEqual(empty, disc)
        self.assertNotEqual(disc, known_disc)
        self.assertNotEqual(known_disc, accessible_disc)

    def test_trade_price_stock_and_equipped_gold_change_goals(self):
        e = example("trade", {"emerald": 5}, context={"villager_accessible": True, "villager_nearby": True, "cleric_trade_unlocked": True, "cleric_stock_available": True, "cleric_pearl_price": 5})
        self.assertEqual(t.teach(e)["goal"], "milestone:trade")
        e["context"]["cleric_stock_available"] = False
        self.assertNotIn("milestone:trade", t.teach(e)["valid_goals"])
        e = example("barter", {"golden_boots": 1, "gold_ingot": 1}, context={"piglin_accessible": True, "piglin_nearby": True, "piglin_hostile": False, "gold_armor_equipped": False})
        self.assertEqual(t.teach(e)["goal"], "world:equip_gold_armor")
        e["context"]["gold_armor_equipped"] = True
        self.assertEqual(t.teach(e)["goal"], "milestone:barter")
        e["context"]["piglin_hostile"] = True
        self.assertEqual(t.teach(e)["goal"], "SEEK_SAFETY")
        e = example("kill-enderman", {"iron_sword": 1}, context={"enderman_accessible": False, "opportunity:kill-enderman": True})
        self.assertNotIn("milestone:kill-enderman", t.teach(e)["valid_goals"])
        e["context"]["enderman_accessible"] = True
        self.assertEqual(t.teach(e)["goal"], "milestone:kill-enderman")

    def test_world_sampling_includes_positive_negative_and_unknown_flags(self):
        rng = random.Random(123)
        for flag in ("piglin_hostile", "hostile_threat_nearby", "enderman_accessible"):
            observations = {t.world_context(s, rng).get(flag) for _ in range(100) for s in t.WORLD_SCENARIOS}
            self.assertEqual(observations, {True, False, None}, flag)

    def test_realistic_profiles_and_rare_items_follow_stage_priors(self):
        self.assertEqual({goal for goals in t.PROFILE_OBJECTIVES.values() for goal in goals.split()}, set(t.STEPS))
        for pool in t.STAGE_ITEMS.values():
            self.assertTrue(set(pool).issubset(t.ITEMS))
        rng = random.Random(791)
        extras = [t.stage_extra("iron", rng) for _ in range(20000)]
        common = sum(item in t.STAGE_ITEMS["iron"] for item in extras)
        self.assertGreater(common / len(extras), .99)
        self.assertLess(common, len(extras))
        self.assertNotIn("waxed_copper_block", t.STAGE_ITEMS["iron"])
        self.assertFalse(any(i.endswith("_spawn_egg") or i in ("bedrock", "barrier") for i in extras))
        for profile in ("spawn", "wood", "stone"):
            for _ in range(100):
                values = t.survival_loadout(profile, rng)
                self.assertFalse(any(i.startswith(("netherite", "purpur", "end_", "shulker")) or i in ("elytra", "ender_eye", "blaze_rod") for i in values))
        nether = t.sample(rng, "fortress", "realistic")
        self.assertEqual(nether["diagnostics"]["inventory_profile"], "nether")
        dragon = t.sample(rng, "fight-dragon", "realistic")
        self.assertTrue(dragon["context"]["dimension_end"])
        self.assertTrue(any(s["item"] == "minecraft:bow" for s in dragon["inventory"]["slots"]))

    def test_dataset_reproducible_unique_and_covers_every_objective(self):
        from argparse import Namespace
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            for path in (a, b):
                t.generate(Namespace(output_dir=path, seed=47, train_size=3300, validation_size=3300, test_size=3300, ood_size=3300))
            seen = set()
            for split in t.SPLITS:
                first = (Path(a) / (split + ".jsonl")).read_bytes()
                self.assertEqual(first, (Path(b) / (split + ".jsonl")).read_bytes())
                rows = [json.loads(line) for line in first.splitlines()]
                metadata = json.loads((Path(a) / "metadata.json").read_text())
                self.assertTrue(metadata["coverage"][split]["complete"])
                self.assertEqual(metadata["coverage"][split]["required_cases"], 3397)
                self.assertEqual(metadata["coverage"][split]["catalog_rows"], 414)
                ratio = metadata["coverage"][split]["families"]["realistic"] / len(rows)
                self.assertGreater(ratio, .65)
                self.assertLess(ratio, .75)
                for role, counts in metadata["coverage"][split]["item_counts"].items():
                    self.assertEqual(set(counts), set(t.ITEMS), role)
                self.assertEqual({r["objective"] for r in rows}, set(t.OBJECTIVES))
                self.assertEqual({r["diagnostics"]["world_scenario"] for r in rows}, set(t.WORLD_SCENARIOS))
                for row in rows:
                    key = t.semantic_key(row)
                    self.assertNotIn(key, seen)
                    seen.add(key)
                    self.assertEqual(t.teach(row), row["target"])
            with self.assertRaisesRegex(ValueError, "new output"):
                t.generate(Namespace(output_dir=a, seed=47, train_size=1, validation_size=0, test_size=0, ood_size=0))


if __name__ == "__main__":
    unittest.main()
