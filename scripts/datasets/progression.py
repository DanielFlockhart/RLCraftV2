"""Scalable, objective-conditioned progression teacher and inventory generator.

The embedded catalog is a frozen snapshot of the application's 75 milestones.
This is a deterministic curriculum policy, not an optimal Minecraft planner.
Source availability and historical completion must be supplied by observations.
"""
import argparse
from collections import Counter
import hashlib
import json
import math
from pathlib import Path
import random
import sqlite3

VERSION = "1.3.0"
SPLITS = ("train", "validation", "test", "ood_test")
# Populated below from the repository progression catalog; part of the teacher hash.
MILESTONES = []

RECIPES = {
    "oak_planks": (4, {"oak_log": 1}, False),
    "crafting_table": (1, {"oak_planks": 4}, False),
    "stick": (4, {"oak_planks": 2}, False),
    "wooden_pickaxe": (1, {"oak_planks": 3, "stick": 2}, True),
    "stone_pickaxe": (1, {"cobblestone": 3, "stick": 2}, True),
    "furnace": (1, {"cobblestone": 8}, True),
    "iron_pickaxe": (1, {"iron_ingot": 3, "stick": 2}, True),
    "iron_ingot": (1, {"raw_iron": 1, "coal": 1, "furnace": 1}, False),
    "iron_sword": (1, {"iron_ingot": 2, "stick": 1}, True),
    "shield": (1, {"oak_planks": 6, "iron_ingot": 1}, True),
    "iron_chestplate": (1, {"iron_ingot": 8}, True),
    "white_bed": (1, {"white_wool": 3, "oak_planks": 3}, True),
    "bucket": (1, {"iron_ingot": 3}, True),
    "water_bucket": (1, {"bucket": 1}, False),
    "lava_bucket": (1, {"bucket": 1}, False),
    "flint_and_steel": (1, {"iron_ingot": 1, "flint": 1}, False),
    "diamond_pickaxe": (1, {"diamond": 3, "stick": 2}, True),
    "golden_boots": (1, {"gold_ingot": 4}, True),
    "blaze_powder": (2, {"blaze_rod": 1}, False),
    "ender_eye": (1, {"ender_pearl": 1, "blaze_powder": 1}, False),
    "bow": (1, {"stick": 3, "string": 3}, True),
    "arrow": (4, {"flint": 1, "stick": 1, "feather": 1}, True),
    "carved_pumpkin": (1, {"pumpkin": 1, "shears": 1}, False),
    "shears": (1, {"iron_ingot": 2}, False),
    "end_crystal": (1, {"glass": 7, "ender_eye": 1, "ghast_tear": 1}, True),
}
for wood in ("spruce", "birch", "jungle", "acacia", "dark_oak", "crimson", "warped"):
    RECIPES[wood + "_planks"] = (4, {wood + ("_stem" if wood in ("crimson", "warped") else "_log"): 1}, False)
ACTION_REQUIREMENTS = {
    "craft-planks": {"oak_log": 1}, "use-table": {"crafting_table": 1},
    "mine-stone": {"wooden_pickaxe": 1}, "open-furnace": {"furnace": 1},
    "eat": {"bread": 1}, "spawn": {"white_bed": 1},
    "see-portal": {"obsidian": 10, "flint_and_steel": 1},
    "enter-nether": {}, "fortress": {}, "blaze-seen": {},
    "kill-blaze": {"iron_sword": 1}, "craft-powder": {"blaze_rod": 1},
    "return-overworld": {}, "kill-enderman": {"iron_sword": 1},
    "barter": {"gold_ingot": 1}, "cleric": {}, "trade": {"emerald": 1},
    "craft-eye": {"ender_pearl": 1, "blaze_powder": 1},
    "throw-eye": {"ender_eye": 1}, "stronghold": {"ender_eye": 1},
    "portal-room": {}, "insert-eye": {"ender_eye": 1},
    "active-end-portal": {"ender_eye": 12}, "enter-end": {},
    "reach-island": {"cobblestone": 16}, "crystal": {},
    "destroy-crystals": {"bow": 1, "arrow": 8},
    "fight-dragon": {"iron_sword": 1}, "kill-dragon": {"iron_sword": 1},
    "exit-portal": {}, "credits": {}, "return-end": {},
    "gateway": {"ender_pearl": 1}, "city": {},
    "respawn-dragon": {"end_crystal": 4},
}
TOOL_REQUIREMENTS = {"cobblestone": "wooden_pickaxe", "coal": "wooden_pickaxe",
                     "raw_iron": "stone_pickaxe", "diamond": "iron_pickaxe",
                     "gold_ingot": "iron_pickaxe", "obsidian": "diamond_pickaxe"}
SAFE_FOOD = ("bread", "cooked_beef", "cooked_porkchop", "baked_potato", "carrot")
FAMILIES = ("empty", "boundary", "prepared", "stored", "inaccessible_storage",
            "complete", "blocked", "mixed", "alternative", "urgent", "realistic")
FAMILY_WEIGHTS = (2, 8, 5, 4, 2, 2, 2, 2, 2, 1, 70)
RARE_EXTRA_PROBABILITY = .005
CATALOG_BATCH_SIZE = 8
# Hand-authored stage priors, not telemetry-derived probabilities. Ordinary rows
# emphasize correlated survival loadouts; the full registry sweep stays small.
PROFILE_POOLS = {
    "spawn": "dirt oak_log oak_sapling stick apple wheat_seeds dandelion",
    "wood": "oak_log oak_planks stick crafting_table dirt apple wheat_seeds oak_sapling wooden_pickaxe wooden_axe",
    "stone": "cobblestone dirt gravel granite diorite andesite oak_log oak_planks stick coal charcoal raw_iron torch furnace crafting_table stone_pickaxe stone_axe stone_sword bread apple",
    "iron": "cobblestone cobbled_deepslate dirt gravel oak_log oak_planks stick coal raw_iron iron_ingot torch bread cooked_beef iron_pickaxe iron_axe iron_sword shield bucket water_bucket flint white_wool redstone lapis_lazuli leather string rotten_flesh bone arrow",
    "portal": "cobblestone dirt oak_planks coal iron_ingot torch bread cooked_beef iron_pickaxe iron_sword shield water_bucket lava_bucket bucket flint_and_steel diamond obsidian gold_ingot golden_boots",
    "nether": "netherrack blackstone gravel quartz gold_nugget gold_ingot crimson_stem warped_stem soul_sand glowstone_dust magma_cream blaze_rod blaze_powder nether_wart ender_pearl cobblestone bread cooked_beef iron_pickaxe iron_sword shield golden_boots flint_and_steel",
    "stronghold": "cobblestone dirt oak_planks torch iron_ingot bread cooked_beef iron_pickaxe diamond_pickaxe iron_sword shield water_bucket bow arrow ender_pearl blaze_powder ender_eye emerald book paper string",
    "dragon": "cobblestone end_stone oak_planks torch bread cooked_beef golden_carrot iron_pickaxe diamond_pickaxe iron_sword diamond_sword shield water_bucket bow arrow ender_pearl ender_eye white_bed carved_pumpkin",
    "postgame": "end_stone purpur_block chorus_fruit shulker_shell diamond iron_ingot elytra diamond_pickaxe diamond_sword shield bow arrow ender_pearl golden_carrot cooked_beef firework_rocket experience_bottle totem_of_undying",
}
PROFILE_OBJECTIVES = {
    "spawn": "wood",
    "wood": "planks craft-planks table use-table sticks wood-pick",
    "stone": "mine-stone stone-material stone-pick furnace open-furnace fuel raw-iron",
    "iron": "iron food eat weapon shield armor blocks bed spawn bucket water lava flint igniter diamond diamond-pick obsidian",
    "portal": "see-portal enter-nether gold-armor",
    "nether": "fortress blaze-seen kill-blaze rod rods-six powder craft-powder return-overworld gold barter",
    "stronghold": "kill-enderman cleric trade pearl pearls-twelve eye craft-eye eyes-twelve throw-eye stronghold portal-room insert-eye active-end-portal",
    "dragon": "enter-end reach-island bow arrows pumpkin crystal destroy-crystals fight-dragon bed-fight kill-dragon exit-portal credits return-end",
    "postgame": "egg gateway city elytra respawn-dragon",
}
PROFILE_SCENARIOS = {
    "spawn": ("overworld_no_portal", "unknown"),
    "wood": ("overworld_no_portal", "overworld_no_portal", "hazard", "unknown"),
    "stone": ("overworld_no_portal", "overworld_no_portal", "nether_portal_inactive", "hazard", "unknown"),
    "iron": ("overworld_no_portal", "nether_portal_inactive", "nether_portal_ready", "nether_portal_unreachable", "hazard"),
    "portal": ("nether_portal_inactive", "nether_portal_inactive", "nether_portal_ready", "nether_portal_unreachable", "nether_portal_status_unknown"),
    "nether": ("nether_fortress_ready", "nether_fortress_ready", "nether_fortress_unreachable", "unknown"),
    "stronghold": ("end_portal_empty", "end_portal_partial", "end_portal_ready", "end_portal_status_unknown", "trading_unknown"),
    "dragon": ("end_crystals_alive", "end_crystals_alive", "end_dragon_exposed", "end_dragon_defeated", "end_crystals_unknown"),
    "postgame": ("postgame", "postgame", "end_dragon_defeated"),
}


def inventory_profile(objective, rng):
    if objective == "survival_complete":
        return rng.choices(list(PROFILE_POOLS), weights=(10,15,20,20,10,10,7,6,2))[0]
    return next(profile for profile, goals in PROFILE_OBJECTIVES.items() if objective in goals.split())


def stage_extra(profile, rng):
    if rng.random() < RARE_EXTRA_PROBABILITY:
        return rng.choice(STAGE_RARE_ITEMS[profile])
    return rng.choice(STAGE_ITEMS[profile])


def survival_loadout(profile, rng, storage=False):
    values = Counter()
    if profile == "spawn":
        if rng.random() < .4:
            values[rng.choice(("oak_log", "dirt", "apple"))] = rng.randint(1, 4)
        return values
    wood = rng.choice(("oak", "oak", "spruce", "birch"))
    values[wood + "_log"] = rng.randint(1, 12)
    values[wood + "_planks"] = rng.randint(2, 32)
    values["stick"] = rng.randint(2, 16)
    if rng.random() < .5:
        values["crafting_table"] = 1
    if profile == "wood":
        if rng.random() < .75:
            values[rng.choice(("wooden_pickaxe", "wooden_axe"))] = 1
        values["apple"] = rng.randint(1, 4)
    else:
        values["cobblestone"] = rng.randint(16, 64) if not storage else rng.randint(32, 160)
        values["coal"] = rng.randint(2, 24)
        values["torch"] = rng.randint(4, 48)
        values[rng.choice(("bread", "cooked_beef", "baked_potato"))] = rng.randint(3, 24)
        tier = "stone" if profile == "stone" else "diamond" if profile == "postgame" or profile in ("stronghold", "dragon") and rng.random() < .3 else "iron"
        values[tier + "_pickaxe"] = 1
        values[tier + "_sword"] = 1
        if rng.random() < .35:
            values["furnace"] = 1
        if profile != "stone":
            values["iron_ingot"] = rng.randint(1, 16)
            if rng.random() < .7:
                values["shield"] = 1
            if rng.random() < .6:
                values["iron_chestplate"] = 1
            if profile != "nether" and rng.random() < .6:
                values["water_bucket"] = 1
        if profile in ("portal", "nether"):
            values["flint_and_steel"] = 1
            if rng.random() < .5:
                values["golden_boots"] = 1
        if profile == "portal" and rng.random() < .35:
            values["obsidian"] = rng.randint(1, 10)
        if profile == "nether":
            values["netherrack"] = rng.randint(16, 64)
            if rng.random() < .6:
                values["blaze_rod"] = rng.randint(1, 8)
            if rng.random() < .4:
                values["gold_ingot"] = rng.randint(1, 16)
        if profile in ("stronghold", "dragon", "postgame"):
            values["ender_pearl"] = rng.randint(1, 12)
            values["bow"] = 1
            values["arrow"] = rng.randint(8, 64)
        if profile == "stronghold" and rng.random() < .7:
            values["ender_eye"] = rng.randint(1, 12)
        if profile == "dragon" and rng.random() < .25:
            values["white_bed"] = rng.randint(1, 3)
        if profile == "postgame":
            if rng.random() < .4:
                values["elytra"] = 1
                values["firework_rocket"] = rng.randint(8, 48)
            if rng.random() < .35:
                values["shulker_shell"] = rng.randint(1, 6)
    for _ in range(rng.randint(0, 3) if not storage else rng.randint(2, 6)):
        item = stage_extra(profile, rng)
        values[item] += rng.randint(1, min(stack_limit(item), 12))
    return values
SURVIVAL_ROUTE = ["wood", "table", "stone-pick", "furnace", "iron", "see-portal",
    "enter-nether", "fortress", "rods-six", "powder", "pearl", "eye", "stronghold",
    "portal-room", "active-end-portal", "enter-end", "destroy-crystals", "kill-dragon", "credits", "return-end"]

# Missing world fields mean unknown. False means observed false, not unknown.
WORLD_FIELDS = {}
def world_fields(group, names):
    for name in names.split():
        WORLD_FIELDS[name] = {"group": group, "type": "boolean", "label": name.replace("_", " ")}
world_fields("dimension", "dimension_overworld dimension_nether dimension_end")
world_fields("portals", "nether_portal_known nether_portal_accessible nether_portal_nearby nether_portal_active nether_portal_frame_ready portal_build_site_accessible end_portal_known end_portal_accessible end_portal_nearby end_portal_active end_portal_frames_known end_exit_portal_active end_exit_portal_accessible end_exit_portal_nearby")
world_fields("structures", "fortress_known fortress_accessible fortress_nearby blaze_spawner_known blaze_spawner_accessible blaze_spawner_nearby stronghold_known stronghold_accessible stronghold_nearby main_end_island_accessible main_end_island_nearby end_gateway_known end_gateway_accessible end_gateway_nearby end_city_known end_city_accessible end_city_nearby end_ship_known end_ship_accessible end_ship_nearby")
world_fields("combat", "dragon_alive hostile_threat_nearby")
world_fields("trading", "villager_known villager_accessible villager_nearby cleric_trade_unlocked cleric_stock_available piglin_known piglin_accessible piglin_nearby piglin_hostile gold_armor_equipped enderman_accessible")
world_fields("workstations", "furnace_accessible can_sleep water_source_accessible lava_source_accessible")
world_fields("safety", "safe_to_craft on_fire in_water")
for key, maximum, group in [("end_portal_frames_remaining", 12, "portals"), ("end_crystals_remaining", 10, "combat"), ("cleric_pearl_price", 64, "trading"), ("air", 300, "safety")]:
    WORLD_FIELDS[key] = {"group": group, "type": "integer", "min": 0, "max": maximum, "label": key.replace("_", " ")}
WORLD_GOALS = ["world:" + goal for goal in (
    "find_nether_portal", "reach_nether_portal", "inspect_nether_portal", "build_nether_portal", "light_nether_portal",
    "find_fortress", "reach_fortress", "find_blaze_spawner", "reach_blaze_spawner",
    "find_stronghold", "reach_stronghold", "find_end_portal", "reach_end_portal", "inspect_end_portal",
    "reach_end_island", "inspect_end_arena", "reach_end_exit_portal",
    "find_end_gateway", "reach_end_gateway", "find_end_city", "reach_end_city", "find_end_ship", "reach_end_ship", "inspect_end_ship",
    "find_villager", "reach_villager", "unlock_cleric_trade", "find_piglin", "reach_piglin", "equip_gold_armor")]
WORLD_GOALS.append("SEEK_SAFETY")
WORLD_SCENARIOS = ("unknown", "overworld_no_portal", "nether_portal_inactive", "nether_portal_unreachable", "nether_portal_ready",
                   "nether_fortress_ready", "nether_fortress_unreachable", "end_portal_empty", "end_portal_partial", "end_portal_ready",
                   "end_crystals_alive", "end_dragon_exposed", "end_dragon_defeated", "postgame", "trading_ready", "hazard",
                   "nether_portal_status_unknown", "end_portal_status_unknown", "end_crystals_unknown", "trading_unknown", "dimension_unknown")


def world_context(scenario, rng):
    if scenario == "unknown":
        return {}
    c = {k: False for k, spec in WORLD_FIELDS.items() if spec["type"] == "boolean"}
    c.update(dimension_overworld=True, safe_to_craft=True, portal_build_site_accessible=True, air=300)
    def at(location, nearby=True, accessible=True):
        c.update({location + "_known": True, location + "_accessible": accessible, location + "_nearby": nearby and accessible})
    if scenario.startswith("nether_portal") or scenario == "dimension_unknown":
        at("nether_portal", accessible=scenario != "nether_portal_unreachable")
        c.update(nether_portal_active=scenario != "nether_portal_inactive", nether_portal_frame_ready=True)
    if scenario.startswith("nether_fortress"):
        c.update(dimension_overworld=False, dimension_nether=True)
        at("nether_portal")
        c["nether_portal_active"] = True
        at("fortress", accessible=scenario != "nether_fortress_unreachable")
        at("blaze_spawner", nearby=rng.random() < .5, accessible=scenario != "nether_fortress_unreachable")
    if scenario.startswith("end_portal"):
        at("stronghold")
        at("end_portal")
        c.update(end_portal_frames_known=True, end_portal_active=scenario == "end_portal_ready",
                 end_portal_frames_remaining=0 if scenario == "end_portal_ready" else 12 if scenario == "end_portal_empty" else rng.randint(1, 11))
    if scenario in ("end_crystals_alive", "end_dragon_exposed", "end_dragon_defeated", "postgame", "end_crystals_unknown"):
        c.update(dimension_overworld=False, dimension_end=True, main_end_island_accessible=True, main_end_island_nearby=True,
                 dragon_alive=scenario in ("end_crystals_alive", "end_dragon_exposed", "end_crystals_unknown"),
                 end_crystals_remaining=rng.randint(1, 10) if scenario == "end_crystals_alive" else 0,
                 end_exit_portal_active=scenario in ("end_dragon_defeated", "postgame"),
                 end_exit_portal_accessible=True, end_exit_portal_nearby=rng.random() < .5)
        if scenario == "postgame":
            at("end_gateway")
            at("end_city", nearby=rng.random() < .5)
            at("end_ship", nearby=rng.random() < .5)
    if scenario in ("trading_ready", "trading_unknown"):
        at("villager")
        at("piglin")
        c.update(cleric_trade_unlocked=True, cleric_stock_available=True, cleric_pearl_price=rng.randint(1, 12), gold_armor_equipped=True)
    if scenario == "hazard":
        c.update(on_fire=rng.random() < .5, in_water=True, air=rng.randint(0, 39), safe_to_craft=False, hostile_threat_nearby=rng.random() < .5)
    c["enderman_accessible"] = rng.random() < .25
    c["piglin_hostile"] = c["piglin_nearby"] and rng.random() < .25
    c["portal_build_site_accessible"] = not c["dimension_end"] and rng.random() < .8
    # Independent workstation/source facts vary within each world scenario.
    c.update(furnace_accessible=rng.random() < .4, can_sleep=rng.random() < .5,
             water_source_accessible=rng.random() < .5, lava_source_accessible=rng.random() < .3)
    if scenario == "nether_portal_status_unknown":
        c.pop("nether_portal_active")
    if scenario == "end_portal_status_unknown":
        c.pop("end_portal_active")
        c.pop("end_portal_frames_remaining")
    if scenario == "end_crystals_unknown":
        c.pop("end_crystals_remaining")
    if scenario == "trading_unknown":
        for key in ("cleric_trade_unlocked", "cleric_stock_available", "cleric_pearl_price"):
            c.pop(key)
    if scenario == "dimension_unknown":
        for key in ("dimension_overworld", "dimension_nether", "dimension_end"):
            c.pop(key)
    # Partial observations vary independently of inventory and the underlying world scenario.
    for key in list(c):
        if not key.startswith("dimension_") and rng.random() < .08:
            c.pop(key)
    return c


def initialize():
    global OBJECTIVES, ITEMS, GOAL_ITEMS, GOALS, GOAL_IDS, CONTEXT_KEYS, STEPS, STAGE_ITEMS, SURVIVAL_RARE_ITEMS, STAGE_RARE_ITEMS
    STEPS = {s["id"]: s for s in MILESTONES}
    OBJECTIVES = list(STEPS) + ["survival_complete"]
    items = {"oak_log", "oak_planks", "bread", "emerald", "white_bed", "dirt"}
    for step in MILESTONES:
        for rule in step["rules"]:
            items.update(rule.get("items", []))
    for item, (_, ingredients, _) in RECIPES.items():
        items.add(item)
        items.update(ingredients)
    # Inventory inputs cover the complete pinned item registry. Goal outputs stay
    # scoped to the curriculum; irrelevant items are observations, not new goals.
    items.update(i for i in ITEM_CATALOG if i.endswith("_bed"))
    GOAL_ITEMS = sorted(items)
    ITEMS = sorted(ITEM_CATALOG)
    STAGE_ITEMS = {profile: pool.split() for profile, pool in PROFILE_POOLS.items()}
    unobtainable = {"barrier", "bedrock", "command_block", "chain_command_block", "repeating_command_block", "command_block_minecart", "structure_block", "structure_void", "jigsaw", "light", "debug_stick", "knowledge_book", "spawner", "end_portal_frame", "budding_amethyst", "infested_stone", "infested_cobblestone", "infested_stone_bricks", "infested_mossy_stone_bricks", "infested_cracked_stone_bricks", "infested_chiseled_stone_bricks", "infested_deepslate"}
    SURVIVAL_RARE_ITEMS = [item for item in ITEMS if item not in unobtainable and item not in GOAL_ITEMS
                           and not item.endswith(("_spawn_egg", "_pickaxe", "_axe", "_hoe", "_shovel", "_helmet", "_boots", "_leggings", "_chestplate"))]
    late_prefixes = ("netherite", "purpur", "end_", "shulker", "chorus")
    nether_prefixes = ("nether", "blackstone", "basalt", "quartz", "crimson", "warped", "soul_", "weeping_", "twisting_", "glowstone", "magma")
    late_items = {"beacon", "nether_star", "dragon_breath", "enchanted_book", "totem_of_undying"}
    STAGE_RARE_ITEMS = {profile: [item for item in SURVIVAL_RARE_ITEMS
        if (profile == "postgame" or not item.startswith(late_prefixes) and item not in late_items)
        and (profile in ("nether", "stronghold", "dragon", "postgame") or not item.startswith(nether_prefixes))]
        for profile in PROFILE_POOLS}
    GOALS = ["milestone:" + s for s in STEPS] + ["acquire:" + i for i in GOAL_ITEMS]
    GOALS += ["prepare:" + i for i in RECIPES] + ["retrieve:" + i for i in GOAL_ITEMS]
    GOALS += ["EXPLORE", "EAT", "COMPLETE"]
    GOALS += WORLD_GOALS
    GOAL_IDS = {g: i for i, g in enumerate(GOALS)}
    CONTEXT_KEYS = ["health", "hunger", "time", "exploration_allowed", "table_accessible"]
    CONTEXT_KEYS += ["completed:" + s for s in STEPS]
    CONTEXT_KEYS += ["opportunity:" + s for s in STEPS]
    CONTEXT_KEYS += ["source:" + i for i in GOAL_ITEMS]
    CONTEXT_KEYS += list(WORLD_FIELDS)


def totals(inventory, player=False):
    slots = inventory.get("slots", [])
    size = inventory.get("size", 41 if player else 27)
    if not isinstance(size, int) or not 1 <= size <= 256 or (player and size != 41):
        raise ValueError("Invalid inventory size")
    result, occupied = Counter(), set()
    for stack in slots:
        slot, item, count = stack["slot"], stack["item"], stack["count"]
        if not isinstance(slot, int) or not 0 <= slot < size or slot in occupied:
            raise ValueError("Invalid or duplicated slot")
        if not isinstance(count, int) or not 1 <= count <= stack_limit(item.removeprefix("minecraft:")):
            raise ValueError("Invalid stack count")
        occupied.add(slot)
        result[item.removeprefix("minecraft:")] += count
    return result


def state(example):
    objective = example.get("objective")
    if objective not in OBJECTIVES:
        raise ValueError("Choose an explicit progression objective")
    carried = totals(example["inventory"], True)
    known, accessible = Counter(), Counter()
    stores = example.get("storage_inventories", [])
    if len(stores) > 32:
        raise ValueError("Maximum 32 storage inventories")
    ids = set()
    for store in stores:
        if store["id"] in ids:
            raise ValueError("Duplicate storage inventory ID")
        ids.add(store["id"])
        values = totals(store)
        known.update(values)
        if store.get("accessible", False):
            accessible.update(values)
    context = example.get("context", {})
    if any(not isinstance(v, (int, float, bool)) or not math.isfinite(v) for v in context.values()):
        raise ValueError("Context values must be finite numbers or booleans")
    for key, spec in WORLD_FIELDS.items():
        if key not in context:
            continue
        value = context[key]
        if spec["type"] == "boolean" and not isinstance(value, bool):
            raise ValueError("World flag must be boolean: " + key)
        if spec["type"] == "integer" and (type(value) is not int or not spec["min"] <= value <= spec["max"]):
            raise ValueError("World count outside bounds: " + key)
    if sum(context.get("dimension_" + d, False) for d in ("overworld", "nether", "end")) > 1:
        raise ValueError("Player cannot be in multiple dimensions")
    if context.get("end_portal_active") and context.get("end_portal_frames_remaining", 0) != 0:
        raise ValueError("An active End portal cannot have missing eyes")
    return objective, carried, known, accessible, context


def requirements(step):
    inventory_rules = [r for r in step["rules"] if r["kind"] == "inventory"]
    if inventory_rules:
        rule = inventory_rules[0]
        return {rule.get("items", ["white_bed"])[0]: rule.get("count", 1)}
    return dict(ACTION_REQUIREMENTS.get(step["id"], {}))


def completed(step, carried, context):
    if context.get("completed:" + step["id"], False):
        return True
    observed = {
        "enter-nether": context.get("dimension_nether"), "enter-end": context.get("dimension_end"),
        "return-overworld": context.get("dimension_overworld") and context.get("completed:enter-nether"),
        "see-portal": context.get("nether_portal_active"), "active-end-portal": context.get("end_portal_active"),
        "fortress": context.get("fortress_nearby"), "stronghold": context.get("stronghold_nearby"),
        "portal-room": context.get("end_portal_frames_known") and context.get("end_portal_nearby"),
        "insert-eye": context.get("end_portal_frames_known") and context.get("end_portal_frames_remaining", 12) < 12,
        "reach-island": context.get("dimension_end") and context.get("main_end_island_nearby"),
        "crystal": context.get("dimension_end") and context.get("end_crystals_remaining", 0) > 0,
        "destroy-crystals": context.get("dimension_end") and context.get("end_crystals_remaining") == 0,
        "exit-portal": context.get("dimension_end") and context.get("end_exit_portal_active"),
        "city": context.get("end_city_nearby"),
    }
    if observed.get(step["id"]):
        return True
    for rule in step["rules"]:
        if rule["kind"] != "inventory":
            continue
        amount = sum(carried[i] for i in rule.get("items", []) if i in carried)
        if "suffix" in rule:
            amount = sum(n for i, n in carried.items() if i.endswith(rule["suffix"]))
        if amount >= rule.get("count", 1):
            return True
    return False


def teach(example):
    objective, carried, known, accessible, context = state(example)
    if objective == "survival_complete":
        # Explicit route subset; optional preparation and alternatives are not mandatory.
        pending = [STEPS[s] for s in SURVIVAL_ROUTE if not completed(STEPS[s], carried, context)]
        if context.get("completed:return-end"):
            pending = []
        step = pending[0] if pending else None
    else:
        step = STEPS[objective]
        if completed(step, carried, context):
            step = None
    candidates = {}
    materials = carried.copy()
    materials["oak_planks"] = sum(carried[i] for i in GOAL_ITEMS if i.endswith("_planks"))
    materials["cobblestone"] = carried["cobblestone"] + carried["cobbled_deepslate"]
    materials["coal"] = carried["coal"] + carried["charcoal"]
    def add(goal, utility):
        candidates[goal] = max(utility, candidates.get(goal, -1000))
    def need(item, count, depth=0, visited=()):
        if materials[item] >= count or item in visited or depth > 10:
            return
        alternatives = ([i for i in GOAL_ITEMS if i.endswith("_planks")] if item == "oak_planks" else
                        ["cobblestone", "cobbled_deepslate"] if item == "cobblestone" else
                        ["coal", "charcoal"] if item == "coal" else [])
        marker = "alternatives:" + item
        if alternatives and marker not in visited:
            for alternative in alternatives:
                need(alternative, count, depth, visited + (marker,))
            return
        if accessible[item] > 0:
            add("retrieve:" + item, 90 - depth)
        if item == "ender_pearl" and context.get("enderman_accessible"):
            if carried["iron_sword"]:
                add("milestone:kill-enderman", 50 - depth)
            else:
                need("iron_sword", 1, depth + 1, visited + (item,))
        if item == "elytra" and not context.get("source:elytra") and context.get("dimension_end"):
            if location("end_ship"):
                if "source:elytra" not in context:
                    add("world:inspect_end_ship", 95)
                elif context.get("exploration_allowed"):
                    add("world:find_end_ship", 40)
        if item == "ender_pearl" and context.get("villager_accessible") and context.get("villager_nearby") and context.get("cleric_trade_unlocked") and context.get("cleric_stock_available"):
            price = context.get("cleric_pearl_price")
            if price is not None and price > 0 and carried["emerald"] >= price:
                add("milestone:trade", 85 - depth)
        if item == "ender_pearl" and context.get("piglin_nearby") and context.get("piglin_accessible") and context.get("piglin_hostile") is False and carried["gold_ingot"]:
            add("milestone:barter", 75 - depth)
        recipe = RECIPES.get(item)
        if recipe:
            output, inputs, table = recipe
            inputs = dict(inputs)
            # A subgoal performs the next batch, then observes the updated state.
            if table and not (carried["crafting_table"] or context.get("table_accessible")):
                inputs["crafting_table"] = 1
            if item == "iron_ingot" and context.get("furnace_accessible"):
                inputs.pop("furnace", None)
            ready = all(materials[i] >= n for i, n in inputs.items())
            if item in ("water_bucket", "lava_bucket"):
                ready = ready and bool(context.get("source:" + item) or context.get("water_source_accessible" if item == "water_bucket" else "lava_source_accessible"))
            ready = ready and context.get("safe_to_craft") is not False
            if ready:
                add("prepare:" + item, 80 - depth)
            else:
                for i, n in inputs.items():
                    need(i, n, depth + 1, visited + (item,))
        tool = TOOL_REQUIREMENTS.get(item)
        tool_ready = not tool or has_tool(carried, tool)
        if context.get("source:" + item) and tool_ready:
            add("acquire:" + item, 60 - depth)
        elif tool and context.get("source:" + item):
            need(tool, 1, depth + 1, visited + (item,))

    def location(name):
        """Only navigate a known reachable route; an inaccessible location needs exploration."""
        if context.get(name + "_accessible") and context.get(name + "_nearby"):
            return True
        if context.get("exploration_allowed"):
            if context.get(name + "_known") and context.get(name + "_accessible"):
                add("world:reach_" + name, 95)
            else:
                add("world:find_" + name, 40)
        return False

    def exit_end(goal="milestone:return-end"):
        if context.get("end_exit_portal_active") and context.get("end_exit_portal_accessible"):
            if context.get("end_exit_portal_nearby"):
                add(goal, 100)
            elif context.get("exploration_allowed"):
                add("world:reach_end_exit_portal", 95)
        elif context.get("exploration_allowed"):
            add("world:inspect_end_arena", 40)

    def nether_portal(goal="milestone:enter-nether"):
        if context.get("dimension_end"):
            exit_end()
            return
        if not context.get("dimension_overworld") and not context.get("dimension_nether"):
            if context.get("exploration_allowed"):
                add("EXPLORE", 40)
            return
        reachable = context.get("nether_portal_accessible") and context.get("nether_portal_nearby")
        if context.get("nether_portal_active") and context.get("nether_portal_accessible"):
            if reachable:
                add(goal, 100)
            elif context.get("exploration_allowed"):
                add("world:reach_nether_portal", 95)
            return
        if reachable and context.get("nether_portal_frame_ready"):
            if context.get("nether_portal_active") is False:
                if carried["flint_and_steel"] or carried["fire_charge"]:
                    add("world:light_nether_portal", 100)
                else:
                    need("flint_and_steel", 1)
            else:
                add("world:inspect_nether_portal", 95)
            return
        if context.get("nether_portal_known") and context.get("nether_portal_accessible"):
            if context.get("exploration_allowed"):
                add("world:reach_nether_portal", 95)
            return
        if context.get("portal_build_site_accessible"):
            # The adapter confirms a legal construction site. Casting also needs a refillable lava source.
            casting = carried["water_bucket"] and (carried["bucket"] or carried["lava_bucket"]) and context.get("lava_source_accessible")
            if carried["obsidian"] >= 10 or casting:
                add("world:build_nether_portal", 85)
            else:
                need("obsidian", 10)
        if context.get("exploration_allowed"):
            add("world:find_nether_portal", 40)

    def dimension(name):
        if context.get("dimension_" + name):
            return True
        if name == "nether" and context.get("dimension_overworld"):
            nether_portal()
        elif name == "overworld" and context.get("dimension_nether"):
            nether_portal("milestone:return-overworld")
        elif context.get("dimension_end") and name != "end":
            exit_end()
        elif name == "end" and context.get("dimension_overworld"):
            end_portal()
        elif context.get("exploration_allowed"):
            add("EXPLORE", 40)
        return False

    def end_portal(goal="milestone:enter-end"):
        if not dimension("overworld"):
            return
        if not location("end_portal"):
            return
        if context.get("end_portal_active"):
            add(goal, 100)
        elif context.get("end_portal_active") is False and context.get("end_portal_frames_known"):
            remaining = context.get("end_portal_frames_remaining")
            if remaining is None or remaining == 0:
                add("world:inspect_end_portal", 95)
            elif carried["ender_eye"] >= 1:
                add("milestone:insert-eye", 100)
            else:
                need("ender_eye", 1)
        else:
            add("world:inspect_end_portal", 95)

    def world_action(s):
        if s in ("see-portal", "enter-nether"):
            nether_portal()
        elif s == "return-overworld":
            if context.get("dimension_nether"):
                nether_portal("milestone:return-overworld")
            elif context.get("dimension_end"):
                exit_end()
            elif context.get("opportunity:return-overworld") and context.get("completed:enter-nether") and context.get("dimension_overworld"):
                add("milestone:return-overworld", 100)
        elif s in ("fortress", "blaze-seen", "kill-blaze"):
            if dimension("nether") and location("fortress"):
                if s == "fortress":
                    add("milestone:fortress", 100)
                elif location("blaze_spawner"):
                    if s == "kill-blaze":
                        need("iron_sword", 1)
                    if s != "kill-blaze" or carried["iron_sword"]:
                        add("milestone:" + s, 100)
        elif s in ("stronghold", "portal-room"):
            if dimension("overworld"):
                location("stronghold" if s == "stronghold" else "end_portal")
        elif s in ("insert-eye", "active-end-portal", "enter-end"):
            end_portal()
        elif s in ("reach-island", "crystal", "destroy-crystals", "fight-dragon", "kill-dragon", "exit-portal", "credits", "return-end", "gateway", "city", "respawn-dragon"):
            if not dimension("end"):
                return True
            if s in ("exit-portal", "credits", "return-end"):
                exit_end("milestone:credits" if s == "credits" else "milestone:return-end")
            elif s in ("gateway", "city"):
                name = "end_gateway" if s == "gateway" else "end_city"
                if location(name):
                    add("milestone:" + s, 100)
            elif s == "respawn-dragon":
                if context.get("dragon_alive") is False and context.get("end_exit_portal_active") and context.get("end_exit_portal_accessible"):
                    need("end_crystal", 4)
                    if carried["end_crystal"] >= 4:
                        add("milestone:respawn-dragon", 100)
            elif not context.get("main_end_island_nearby"):
                if context.get("main_end_island_accessible") and context.get("exploration_allowed"):
                    add("world:reach_end_island", 95)
            elif s == "reach-island":
                add("milestone:reach-island", 100)
            elif context.get("dragon_alive"):
                crystals = context.get("end_crystals_remaining")
                if crystals is None:
                    add("world:inspect_end_arena", 95)
                elif crystals > 0 or s == "destroy-crystals":
                    need("bow", 1)
                    need("arrow", 8)
                    if carried["bow"] and carried["arrow"] >= 8:
                        add("milestone:destroy-crystals", 100)
                else:
                    need("iron_sword", 1)
                    if carried["iron_sword"]:
                        add("milestone:" + s, 100)
        elif s in ("cleric", "trade"):
            if location("villager"):
                if s == "cleric":
                    add("milestone:cleric", 100)
                elif not context.get("cleric_trade_unlocked"):
                    add("world:unlock_cleric_trade" if context.get("cleric_trade_unlocked") is False else "milestone:cleric", 80)
                elif context.get("cleric_stock_available") and context.get("cleric_pearl_price", 0) > 0:
                    price = context["cleric_pearl_price"]
                    need("emerald", price)
                    if carried["emerald"] >= price:
                        add("milestone:trade", 100)
                elif "cleric_stock_available" not in context or "cleric_pearl_price" not in context:
                    add("milestone:cleric", 80)
        elif s == "barter":
            if location("piglin") and context.get("piglin_hostile") is False:
                if context.get("gold_armor_equipped") is False and any(carried[i] for i in ("golden_boots", "golden_helmet", "golden_chestplate", "golden_leggings")):
                    add("world:equip_gold_armor", 110)
                need("gold_ingot", 1)
                if carried["gold_ingot"]:
                    add("milestone:barter", 100)
        elif s == "kill-enderman":
            if context.get("enderman_accessible"):
                need("iron_sword", 1)
                if carried["iron_sword"]:
                    add("milestone:kill-enderman", 100)
        elif s == "spawn":
            if dimension("overworld") and context.get("can_sleep"):
                need("white_bed", 1)
                if any(n for i, n in carried.items() if i.endswith("_bed")):
                    add("milestone:spawn", 100)
        else:
            return False
        return True
    if step is None:
        add("COMPLETE", 200)
    else:
        needed = requirements(step)
        # Any listed possession alternative may satisfy the requirement.
        invrules = [r for r in step["rules"] if r["kind"] == "inventory"]
        if invrules:
            rule = invrules[0]
            alternatives = rule.get("items", ["white_bed"])
            for item in alternatives:
                need(item, rule.get("count", 1))
        elif not world_action(step["id"]):
            if step["id"] == "use-table" and context.get("table_accessible"):
                needed = {}
                add("milestone:use-table", 100)
            if step["id"] == "open-furnace" and context.get("furnace_accessible"):
                needed = {}
                add("milestone:open-furnace", 100)
            for item, count in needed.items():
                need(item, count)
            if all(carried[i] >= n for i, n in needed.items()) and context.get("opportunity:" + step["id"]):
                add("milestone:" + step["id"], 100)
        if context.get("exploration_allowed"):
            add("EXPLORE", 10)
        if context.get("hunger", 20) <= 6 and any(carried[i] for i in SAFE_FOOD):
            add("EAT", 150)
        if context.get("on_fire") or (context.get("in_water") and context.get("air", 300) < 40) or (context.get("hostile_threat_nearby") and context.get("health", 20) <= 4) or (context.get("piglin_nearby") and context.get("piglin_hostile")):
            add("SEEK_SAFETY", 180)
        if context.get("health", 20) <= 0:
            candidates.clear()
    order = sorted(candidates, key=lambda g: (-candidates[g], GOAL_IDS[g]))
    weights = {g: math.exp((candidates[g] - candidates[order[0]]) / 8) for g in order} if order else {}
    total = sum(weights.values())
    goal = order[0] if order else None
    return {"goal": goal, "goal_id": GOAL_IDS[goal] if goal else None,
            "label_status": "blocked" if not goal else "complete" if goal == "COMPLETE" else "actionable",
            "valid_goals": {g: True for g in order},
            "probabilities": {g: w / total for g, w in weights.items()}}


def has_tool(carried, tool):
    tiers = ["wooden_pickaxe", "stone_pickaxe", "iron_pickaxe", "diamond_pickaxe", "netherite_pickaxe"]
    return any(carried[t] for t in tiers[tiers.index(tool):]) or (tool == "wooden_pickaxe" and carried["golden_pickaxe"] > 0)


def stack_limit(item):
    return ITEM_CATALOG.get(item, {}).get("stackSize", 64)


def pack(values, rng, size=41):
    free = list(range(36 if size == 41 else size))
    rng.shuffle(free)
    slots = []
    for item, total in values.items():
        equipment = next((slot for suffix, slot in [("_boots", 36), ("_leggings", 37), ("_chestplate", 38), ("_helmet", 39)] if item.endswith(suffix)), None)
        if size == 41 and total and rng.random() < .4:
            equipment = equipment if equipment is not None else (40 if item in ("shield", "arrow", "totem_of_undying") else None)
            if equipment is not None and all(s["slot"] != equipment for s in slots):
                slots.append({"slot": equipment, "item": "minecraft:" + item, "count": 1})
                total -= 1
        while total > 0 and free:
            count = min(total, stack_limit(item), rng.randint(1, stack_limit(item)))
            slots.append({"slot": free.pop(), "item": "minecraft:" + item, "count": count})
            total -= count
        if total:
            raise ValueError("Sample inventory exceeds capacity")
    return {"size": size, "selected_hotbar_slot": rng.randrange(9), "slots": slots} if size == 41 else {"size": size, "slots": slots}


def sample(rng, objective, family, ood=False, scenario="unknown", coverage_item=None, coverage_role=None):
    profile = inventory_profile(objective, rng)
    route_ranges = {"spawn": (0,1), "wood": (0,3), "stone": (2,5), "iron": (4,6), "portal": (5,7), "nether": (6,11), "stronghold": (10,15), "dragon": (15,19), "postgame": (18,20)}
    route_index = rng.randrange(*route_ranges[profile])
    if family == "realistic":
        scenario = rng.choice(PROFILE_SCENARIOS[profile])
    step = STEPS[objective] if objective in STEPS else STEPS[SURVIVAL_ROUTE[route_index]]
    needed = requirements(step)
    values, stores = Counter(), []
    context = {"health": rng.randint(1, 20), "hunger": rng.randint(7, 20), "time": rng.randrange(24000),
               "exploration_allowed": True, "table_accessible": rng.random() < .3}
    context.update(world_context(scenario, rng))
    if family == "realistic":
        context["health"] = rng.randint(12, 20) if rng.random() < .9 else rng.randint(1, 11)
        context["hunger"] = rng.randint(12, 20) if rng.random() < .9 else rng.randint(1, 11)
        if context.get("dimension_overworld"):
            for key in ("piglin_known", "piglin_accessible", "piglin_nearby", "piglin_hostile"):
                context[key] = False
        if context.get("dimension_nether"):
            context["water_source_accessible"] = False
    if objective == "survival_complete":
        context.update({"completed:" + s: True for s in SURVIVAL_ROUTE[:route_index]})
    # Resource observations are independent of possession; unavailable is not unknown possession.
    for item in (STAGE_ITEMS[profile] if family == "realistic" else GOAL_ITEMS):
        if rng.random() < .18:
            context["source:" + item] = True
    context["opportunity:" + step["id"]] = rng.random() < .5
    if family == "realistic":
        values.update(survival_loadout(profile, rng))
        storage_chance = .05 if profile == "spawn" else .15 if profile == "wood" else .45
        if rng.random() < storage_chance:
            for k in range(rng.randint(1, 3)):
                stores.append({"id": "base-chest-" + str(k), "accessible": rng.random() < .8,
                               **pack(survival_loadout(profile, rng, storage=True), rng, 54)})
    if family in ("prepared", "boundary", "alternative", "mixed", "urgent"):
        values.update(needed)
        if family == "boundary" and needed:
            item = rng.choice(list(needed))
            values[item] = max(0, needed[item] + rng.choice([-1, 0, 1]))
        if family == "prepared" and needed:
            item = rng.choice(list(needed))
            values[item] = 0
            if item in RECIPES:
                _, ingredients, table = RECIPES[item]
                values.update(ingredients)
                if table:
                    values["crafting_table"] = 1
        if family == "alternative" and needed:
            rules = [r for r in step["rules"] if r["kind"] == "inventory" and r.get("items")]
            if rules:
                values.clear()
                values[rng.choice(rules[0]["items"])] = rules[0].get("count", 1)
        if family == "urgent":
            values["bread"] += 1
            context["hunger"] = rng.randrange(7)
    if family in ("stored", "inaccessible_storage", "mixed"):
        for k in range(rng.randint(1, 4)):
            stored = Counter(needed)
            for _ in range(rng.randint(1, 4)):
                item = stage_extra(profile, rng)
                stored[item] += rng.randint(1, min(32, stack_limit(item)))
            stores.append({"id": "storage-" + str(k), "accessible": family != "inaccessible_storage" and rng.random() < .8,
                           **pack(stored, rng, rng.choice([27, 54]))})
    if family == "complete":
        context["completed:" + ("return-end" if objective == "survival_complete" else step["id"])] = True
    if family == "blocked":
        values.clear()
        stores.clear()
        context = {"health": rng.randint(1, 20), "hunger": 20, "time": rng.randrange(24000), "exploration_allowed": False}
        scenario = "unknown"
    # Irrelevant resources, stack layouts, and quantities vary independently.
    if family not in ("blocked", "realistic"):
        for _ in range(rng.randint(8, 20) if family == "mixed" else rng.randint(0, 5)):
            item = stage_extra(profile, rng)
            values[item] += rng.randint(1, min(12, stack_limit(item)))
        if ood and family == "mixed":
            values["dirt"] += rng.randint(65, 256)
    # The first registry sweep in each split guarantees every item appears in
    # carried, accessible-storage and inaccessible-storage inputs, even when it
    # has no role in the selected goal.
    if coverage_item is not None:
        coverage_items = [coverage_item] if isinstance(coverage_item, str) else coverage_item
        if coverage_role == "carried":
            for item in coverage_items:
                values[item] = max(1, values[item])
        else:
            stores.append({"id": "catalog-coverage", "accessible": coverage_role == "accessible_storage",
                           **pack({item: 1 for item in coverage_items}, rng, 27)})
    result = {"schema_version": 3, "objective": objective, "inventory": pack(values, rng),
              "storage_inventories": stores, "context": context}
    if "gold_armor_equipped" in context:
        context["gold_armor_equipped"] = any(36 <= s["slot"] <= 39 and s["item"].startswith("minecraft:golden_") for s in result["inventory"]["slots"])
    result["target"] = teach(result)
    result["diagnostics"] = {"progression_stage": list(STEPS).index(step["id"]), "sampling_family": family,
                             "world_scenario": scenario, "inventory_profile": profile, "catalog_coverage": coverage_item is not None}
    return result


def semantic_key(example):
    objective, carried, known, accessible, context = state(example)
    # Layout and distractor metadata never make an otherwise identical model input unique.
    return hashlib.sha256(json.dumps([objective,
        [sorted([i, count] for i, count in values.items() if count and i in ITEM_CATALOG) for values in (carried, known, accessible)],
        [float(context.get(k, 20 if k in ("health", "hunger") else 0)) for k in CONTEXT_KEYS],
        [k in context for k in WORLD_FIELDS]],
        separators=(",", ":")).encode()).digest()


def generate(args):
    output = Path(args.output_dir)
    output.mkdir(parents=True, exist_ok=True)
    if (output / "uniqueness.sqlite").exists() or (output / "metadata.json").exists():
        raise ValueError("Use a new output directory for a reproducible immutable dataset")
    sizes = dict(zip(SPLITS, [args.train_size, args.validation_size, args.test_size, args.ood_size]))
    if not 1 <= sum(sizes.values()) <= 10_000_000 or min(sizes.values()) < 0:
        raise ValueError("Request 1..10,000,000 total rows")
    rng = random.Random(args.seed)
    # Disk-backed global semantic deduplication keeps RAM bounded across all splits.
    db = sqlite3.connect(output / "uniqueness.sqlite")
    db.execute("CREATE TABLE IF NOT EXISTS inputs (key BLOB PRIMARY KEY) WITHOUT ROWID")
    metadata = {"generator": "progression", "generator_version": VERSION, "schema_version": 3,
                "source_hash": hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
                "split_sizes": sizes, "seed": args.seed, "objectives": OBJECTIVES, "goals": GOALS,
                "items": ITEMS, "item_catalog": ITEM_CATALOG, "minecraft_version": "1.18.1", "context_keys": CONTEXT_KEYS, "coverage": {}, "split_hashes": {},
                "world_fields": WORLD_FIELDS, "world_scenarios": WORLD_SCENARIOS,
                "sampling_policy": {"realistic_weight": .7, "family_weights": dict(zip(FAMILIES, FAMILY_WEIGHTS)),
                                    "inventory_profiles": PROFILE_POOLS, "rare_extra_probability": RARE_EXTRA_PROBABILITY,
                                    "catalog_batch_size": CATALOG_BATCH_SIZE, "catalog_rows_per_full_split": 3 * math.ceil(len(ITEMS) / CATALOG_BATCH_SIZE),
                                    "scope": "Hand-authored synthetic survival stage priors; not measured agent telemetry. Catalog-only unobtainable items excluded from ordinary draws."},
                "teacher_scope": "Heuristic curriculum policy; milestone opportunity and completion observations supplied explicitly. Alternative possession, retrieval and recipe prerequisites included; not a simulator or optimal planner."}
    for split, size in sizes.items():
        offsets, coverage, counts, families, worlds, first_world, blocked = [], Counter(), Counter(), Counter(), Counter(), {}, 0
        item_counts = {role: Counter() for role in ("carried", "accessible_storage", "inaccessible_storage")}
        first_items = {role: {} for role in item_counts}
        profile_counts, catalog_rows = Counter(), 0
        with (output / (split + ".jsonl")).open("wb") as handle:
            digest = hashlib.sha256()
            for index in range(size):
                objective = OBJECTIVES[index % len(OBJECTIVES)]
                family = rng.choices(FAMILIES, weights=FAMILY_WEIGHTS)[0]
                scenario = WORLD_SCENARIOS[(index + index // len(OBJECTIVES) + index // (len(OBJECTIVES) * len(FAMILIES))) % len(WORLD_SCENARIOS)]
                for attempt in range(1000):
                    try:
                        batches_per_role = math.ceil(len(ITEMS) / CATALOG_BATCH_SIZE)
                        sweep_role = list(item_counts)[index // batches_per_role] if index < batches_per_role * 3 else None
                        start = (index % batches_per_role) * CATALOG_BATCH_SIZE
                        example = sample(rng, objective, family, split == "ood_test", scenario,
                                         ITEMS[start:start + CATALOG_BATCH_SIZE] if sweep_role else None, sweep_role)
                    except ValueError:
                        continue
                    key = semantic_key(example)
                    if db.execute("INSERT OR IGNORE INTO inputs VALUES (?)", (key,)).rowcount:
                        break
                else:
                    raise ValueError("Cannot generate unique rows")
                if index % 256 == 0:
                    offsets.append(handle.tell())
                line = (json.dumps(example, separators=(",", ":"), allow_nan=False) + "\n").encode()
                handle.write(line)
                digest.update(line)
                coverage[objective] += 1
                families[family] += 1
                profile_counts[example["diagnostics"]["inventory_profile"]] += 1
                catalog_rows += example["diagnostics"]["catalog_coverage"]
                actual_world = example["diagnostics"]["world_scenario"]
                worlds[actual_world] += 1
                first_world.setdefault(actual_world, index)
                counts[example["target"]["goal"] or "BLOCKED"] += 1
                groups = [("carried", example["inventory"])] + [("accessible_storage" if store["accessible"] else "inaccessible_storage", store) for store in example["storage_inventories"]]
                for role, inventory in groups:
                    for item in {stack["item"].removeprefix("minecraft:") for stack in inventory["slots"]}:
                        item_counts[role][item] += 1
                        first_items[role].setdefault(item, index)
                blocked += example["target"]["goal"] is None
                if (index + 1) % 10000 == 0:
                    db.commit()
                    print(json.dumps({"split": split, "rows": index + 1, "total": size}), flush=True)
        db.commit()
        (output / (split + ".index.json")).write_text(json.dumps({"stride": 256, "rows": size, "offsets": offsets}))
        metadata["split_hashes"][split] = digest.hexdigest()
        missing = [o for o in OBJECTIVES if not coverage[o]] + ["world:" + s for s in WORLD_SCENARIOS if not worlds[s]]
        missing += [role + ":" + item for role in item_counts for item in ITEMS if not item_counts[role][item]]
        metadata["coverage"][split] = {"required_cases": len(OBJECTIVES) + len(WORLD_SCENARIOS) + 3 * len(ITEMS), "covered_cases": len(coverage) + len(worlds) + sum(len(v) for v in item_counts.values()), "complete": not missing,
            "missing_cases": missing, "families": dict(families), "goal_counts": dict(counts), "blocked_rows": blocked,
            "cases": [{"id": o, "family": "objective", "description": STEPS[o]["title"] if o in STEPS else "Survival completion",
                       "count": coverage[o], "first_index": OBJECTIVES.index(o) if coverage[o] else None} for o in OBJECTIVES] +
                     [{"id": "world:" + s, "family": "world_state", "description": s.replace("_", " "), "count": worlds[s], "first_index": first_world.get(s)} for s in WORLD_SCENARIOS] +
                     [{"id": role + ":" + item, "family": role, "description": ITEM_CATALOG[item]["displayName"], "count": item_counts[role][item], "first_index": first_items[role].get(item)} for role in item_counts for item in ITEMS],
            "world_scenarios": dict(worlds), "item_counts": {role: dict(v) for role, v in item_counts.items()},
            "inventory_profiles": dict(profile_counts), "catalog_rows": catalog_rows}
        print(json.dumps({"split": split, "rows": size, "total": size}), flush=True)
    db.close()
    (output / "catalog.json").write_text(json.dumps({"milestones": MILESTONES, "objectives": OBJECTIVES, "goals": GOALS, "world_fields": WORLD_FIELDS}, indent=2))
    (output / "metadata.json").write_text(json.dumps(metadata, indent=2))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", required=True)
    parser.add_argument("--seed", type=int, default=42)
    for flag, default in [("train-size", 1_000_000), ("validation-size", 25_000), ("test-size", 25_000), ("ood-size", 25_000)]:
        parser.add_argument("--" + flag, type=int, default=default)
    generate(parser.parse_args())

MILESTONES = json.loads('[{"id":"wood","title":"Obtain wood","group":"foundation","rules":[{"kind":"inventory","items":["oak_log","spruce_log","birch_log","jungle_log","acacia_log","dark_oak_log","oak_wood","spruce_wood","birch_wood","jungle_wood","acacia_wood","dark_oak_wood","crimson_stem","warped_stem"],"count":1}]},{"id":"planks","title":"Obtain planks","group":"foundation","rules":[{"kind":"inventory","items":["oak_planks","spruce_planks","birch_planks","jungle_planks","acacia_planks","dark_oak_planks","crimson_planks","warped_planks"],"count":1}]},{"id":"craft-planks","title":"Craft planks","group":"foundation","rules":[{"kind":"statistic","category":"crafted","names":["oak_planks","spruce_planks","birch_planks","jungle_planks","acacia_planks","dark_oak_planks","crimson_planks","warped_planks"],"count":1}]},{"id":"table","title":"Obtain a crafting table","group":"foundation","rules":[{"kind":"inventory","items":["crafting_table"],"count":1}]},{"id":"use-table","title":"Open a crafting table","group":"foundation","rules":[{"kind":"window","type":"crafting"}]},{"id":"sticks","title":"Obtain sticks","group":"foundation","rules":[{"kind":"inventory","items":["stick"],"count":1}]},{"id":"wood-pick","title":"Obtain a wooden pickaxe","group":"foundation","rules":[{"kind":"inventory","items":["wooden_pickaxe"],"count":1}]},{"id":"mine-stone","title":"Mine stone-tier material","group":"foundation","rules":[{"kind":"statistic","category":"mined","names":["stone","cobblestone","deepslate","cobbled_deepslate"],"count":1}]},{"id":"stone-material","title":"Hold 11 stone-tier blocks","group":"foundation","rules":[{"kind":"inventory","items":["cobblestone","cobbled_deepslate"],"count":11}]},{"id":"stone-pick","title":"Obtain a stone pickaxe","group":"foundation","rules":[{"kind":"inventory","items":["stone_pickaxe"],"count":1},{"kind":"advancement","id":"minecraft:story/upgrade_tools"}]},{"id":"furnace","title":"Obtain a furnace","group":"foundation","rules":[{"kind":"inventory","items":["furnace"],"count":1}]},{"id":"open-furnace","title":"Open a furnace","group":"foundation","rules":[{"kind":"window","type":"furnace"}]},{"id":"fuel","title":"Obtain smelting fuel","group":"foundation","rules":[{"kind":"inventory","items":["coal","charcoal"],"count":1}]},{"id":"raw-iron","title":"Obtain raw iron","group":"foundation","rules":[{"kind":"inventory","items":["raw_iron"],"count":1}]},{"id":"iron","title":"Obtain four iron ingots","group":"foundation","rules":[{"kind":"inventory","items":["iron_ingot"],"count":4}]},{"id":"food","title":"Obtain food","group":"equipment","rules":[{"kind":"inventory","items":["bread","apple","baked_potato","cooked_beef","cooked_porkchop","cooked_chicken","cooked_mutton","cooked_cod","cooked_salmon","carrot","potato","sweet_berries","glow_berries","melon_slice","beetroot","mushroom_stew","rabbit_stew","beetroot_soup","dried_kelp","porkchop","beef","chicken","mutton","rabbit","cooked_rabbit","cod","salmon","tropical_fish","pufferfish","rotten_flesh","spider_eye","poisonous_potato","cookie","pumpkin_pie","golden_carrot","golden_apple","enchanted_golden_apple","suspicious_stew"],"count":1}]},{"id":"eat","title":"Eat food","group":"equipment","rules":[{"kind":"statistic","category":"used","names":["bread","apple","cooked_beef","cooked_porkchop","cooked_chicken","baked_potato","carrot","golden_carrot"],"count":1}]},{"id":"weapon","title":"Obtain a conventional melee weapon","group":"equipment","rules":[{"kind":"inventory","items":["wooden_sword","stone_sword","iron_sword","golden_sword","diamond_sword","netherite_sword","wooden_axe","stone_axe","iron_axe","golden_axe","diamond_axe","netherite_axe","trident"],"count":1}]},{"id":"shield","title":"Obtain a shield","group":"equipment","rules":[{"kind":"inventory","items":["shield"],"count":1}]},{"id":"armor","title":"Obtain iron chest armor","group":"equipment","rules":[{"kind":"inventory","items":["iron_chestplate"],"count":1},{"kind":"advancement","id":"minecraft:story/obtain_armor"}]},{"id":"blocks","title":"Hold building blocks","group":"equipment","rules":[{"kind":"inventory","items":["cobblestone","cobbled_deepslate","dirt","netherrack","end_stone"],"count":64}]},{"id":"bed","title":"Obtain a bed","group":"equipment","rules":[{"kind":"inventory","suffix":"_bed","count":1}]},{"id":"spawn","title":"Sleep in the Overworld","group":"equipment","rules":[{"kind":"advancement","id":"minecraft:adventure/sleep_in_bed"}]},{"id":"bucket","title":"Obtain a bucket","group":"portal","rules":[{"kind":"inventory","items":["bucket","water_bucket","lava_bucket"],"count":1}]},{"id":"water","title":"Obtain a water bucket","group":"portal","rules":[{"kind":"inventory","items":["water_bucket"],"count":1}]},{"id":"lava","title":"Obtain a lava bucket","group":"portal","rules":[{"kind":"inventory","items":["lava_bucket"],"count":1}]},{"id":"flint","title":"Obtain flint","group":"portal","rules":[{"kind":"inventory","items":["flint"],"count":1}]},{"id":"igniter","title":"Obtain a portal igniter","group":"portal","rules":[{"kind":"inventory","items":["flint_and_steel","fire_charge"],"count":1}]},{"id":"diamond","title":"Obtain three diamonds (mining alternative)","group":"portal","rules":[{"kind":"inventory","items":["diamond"],"count":3}]},{"id":"diamond-pick","title":"Obtain an obsidian-capable pickaxe","group":"portal","rules":[{"kind":"inventory","items":["diamond_pickaxe","netherite_pickaxe"],"count":1}]},{"id":"obsidian","title":"Hold ten obsidian (mining/loot alternative)","group":"portal","rules":[{"kind":"inventory","items":["obsidian"],"count":10}]},{"id":"see-portal","title":"Observe an active Nether portal","group":"portal","rules":[{"kind":"block","names":["nether_portal"]}]},{"id":"enter-nether","title":"Enter the Nether","group":"portal","rules":[{"kind":"dimension","name":"the_nether"},{"kind":"advancement","id":"minecraft:story/enter_the_nether"}]},{"id":"gold-armor","title":"Obtain gold armor for piglin safety","group":"nether","rules":[{"kind":"inventory","items":["golden_boots","golden_helmet","golden_chestplate","golden_leggings"],"count":1}]},{"id":"fortress","title":"Reach a Nether fortress","group":"nether","rules":[{"kind":"advancement","id":"minecraft:nether/find_fortress"}]},{"id":"blaze-seen","title":"Observe a blaze spawner","group":"nether","rules":[{"kind":"server-event","event":"blaze-seen"}]},{"id":"kill-blaze","title":"Kill a blaze","group":"nether","rules":[{"kind":"statistic","category":"killed","names":["blaze"],"count":1}]},{"id":"rod","title":"Obtain a blaze rod","group":"nether","rules":[{"kind":"inventory","items":["blaze_rod"],"count":1},{"kind":"advancement","id":"minecraft:nether/obtain_blaze_rod"}]},{"id":"rods-six","title":"Hold six blaze rods","group":"nether","rules":[{"kind":"inventory","items":["blaze_rod"],"count":6}]},{"id":"powder","title":"Obtain blaze powder","group":"nether","rules":[{"kind":"inventory","items":["blaze_powder"],"count":1}]},{"id":"craft-powder","title":"Craft blaze powder","group":"nether","rules":[{"kind":"statistic","category":"crafted","names":["blaze_powder"],"count":1}]},{"id":"return-overworld","title":"Return to the Overworld","group":"nether","rules":[{"kind":"dimension","name":"overworld_after_nether"}]},{"id":"kill-enderman","title":"Kill an Enderman (hunting route)","group":"pearls","rules":[{"kind":"statistic","category":"killed","names":["enderman"],"count":1}]},{"id":"gold","title":"Obtain gold ingots (bartering route)","group":"pearls","rules":[{"kind":"inventory","items":["gold_ingot"],"count":1}]},{"id":"barter","title":"Confirm a piglin barter","group":"pearls","rules":[{"kind":"advancement","id":"minecraft:nether/distract_piglin"}]},{"id":"cleric","title":"Open a villager trade menu (cleric route)","group":"pearls","rules":[{"kind":"window","type":"merchant"}]},{"id":"trade","title":"Complete a villager trade","group":"pearls","rules":[{"kind":"advancement","id":"minecraft:adventure/trade"}]},{"id":"pearl","title":"Obtain an Ender pearl","group":"pearls","rules":[{"kind":"inventory","items":["ender_pearl"],"count":1}]},{"id":"pearls-twelve","title":"Hold twelve Ender pearls","group":"pearls","rules":[{"kind":"inventory","items":["ender_pearl"],"count":12}]},{"id":"eye","title":"Obtain an Eye of Ender","group":"stronghold","rules":[{"kind":"inventory","items":["ender_eye"],"count":1}]},{"id":"craft-eye","title":"Craft an Eye of Ender","group":"stronghold","rules":[{"kind":"statistic","category":"crafted","names":["ender_eye"],"count":1}]},{"id":"eyes-twelve","title":"Hold twelve Eyes of Ender","group":"stronghold","rules":[{"kind":"inventory","items":["ender_eye"],"count":12}]},{"id":"throw-eye","title":"Use an Eye of Ender for navigation","group":"stronghold","rules":[{"kind":"statistic","category":"used","names":["ender_eye"],"count":1}]},{"id":"stronghold","title":"Reach a stronghold","group":"stronghold","rules":[{"kind":"advancement","id":"minecraft:story/follow_ender_eye"}]},{"id":"portal-room","title":"Observe End portal frames","group":"stronghold","rules":[{"kind":"block","names":["end_portal_frame"]}]},{"id":"insert-eye","title":"Observe a filled End portal frame","group":"stronghold","rules":[{"kind":"block","names":["end_portal_frame"],"properties":{"eye":"true"}}]},{"id":"active-end-portal","title":"Observe an active End portal","group":"stronghold","rules":[{"kind":"block","names":["end_portal"]}]},{"id":"enter-end","title":"Enter the End","group":"dragon","rules":[{"kind":"dimension","name":"the_end"},{"kind":"advancement","id":"minecraft:story/enter_the_end"}]},{"id":"reach-island","title":"Reach the main End island","group":"dragon","rules":[{"kind":"block","names":["end_stone"]}]},{"id":"bow","title":"Obtain a bow (ranged route)","group":"dragon","rules":[{"kind":"inventory","items":["bow","crossbow"],"count":1}]},{"id":"arrows","title":"Obtain ammunition","group":"dragon","rules":[{"kind":"inventory","items":["arrow","spectral_arrow","tipped_arrow"],"count":1}]},{"id":"pumpkin","title":"Obtain carved pumpkin (optional)","group":"dragon","rules":[{"kind":"inventory","items":["carved_pumpkin"],"count":1}]},{"id":"crystal","title":"Observe an End crystal","group":"dragon","rules":[{"kind":"server-event","event":"crystal"}]},{"id":"destroy-crystals","title":"Destroy healing End crystals","group":"dragon","rules":[{"kind":"server-event","event":"destroy-crystals"}]},{"id":"fight-dragon","title":"Damage the Ender Dragon","group":"dragon","rules":[{"kind":"server-event","event":"fight-dragon"},{"kind":"advancement","id":"minecraft:end/kill_dragon"},{"kind":"statistic","category":"killed","names":["ender_dragon"],"count":1}]},{"id":"bed-fight","title":"Prepare beds for explosive combat (alternative)","group":"dragon","rules":[{"kind":"inventory","suffix":"_bed","count":1},{"kind":"statistic","category":"used","names":["white_bed","red_bed","blue_bed","black_bed","yellow_bed","green_bed","pink_bed","orange_bed","purple_bed","cyan_bed","light_blue_bed","light_gray_bed","gray_bed","lime_bed","brown_bed","magenta_bed"],"count":1}]},{"id":"kill-dragon","title":"Receive Ender Dragon kill credit","group":"dragon","rules":[{"kind":"advancement","id":"minecraft:end/kill_dragon"},{"kind":"statistic","category":"killed","names":["ender_dragon"],"count":1}]},{"id":"exit-portal","title":"Observe the active End exit portal","group":"finish","rules":[{"kind":"block","names":["end_portal"]}]},{"id":"credits","title":"Trigger the End completion/credits event","group":"finish","rules":[{"kind":"credits"}]},{"id":"return-end","title":"Return from the End via the completion route","group":"finish","rules":[{"kind":"end-return"}]},{"id":"egg","title":"Obtain the dragon egg (not required)","group":"postgame","rules":[{"kind":"inventory","items":["dragon_egg"],"count":1}]},{"id":"gateway","title":"Use an End gateway (not required)","group":"postgame","rules":[{"kind":"advancement","id":"minecraft:end/enter_end_gateway"}]},{"id":"city","title":"Reach an End city (not required)","group":"postgame","rules":[{"kind":"advancement","id":"minecraft:end/find_end_city"}]},{"id":"elytra","title":"Obtain elytra (not required)","group":"postgame","rules":[{"kind":"inventory","items":["elytra"],"count":1},{"kind":"advancement","id":"minecraft:end/elytra"}]},{"id":"respawn-dragon","title":"Respawn the dragon (not required)","group":"postgame","rules":[{"kind":"advancement","id":"minecraft:end/respawn_dragon"}]}]')

ITEM_CATALOG = json.loads('{"acacia_boat":{"displayName":"Acacia Boat","stackSize":1},"acacia_button":{"displayName":"Acacia Button","stackSize":64},"acacia_door":{"displayName":"Acacia Door","stackSize":64},"acacia_fence":{"displayName":"Acacia Fence","stackSize":64},"acacia_fence_gate":{"displayName":"Acacia Fence Gate","stackSize":64},"acacia_leaves":{"displayName":"Acacia Leaves","stackSize":64},"acacia_log":{"displayName":"Acacia Log","stackSize":64},"acacia_planks":{"displayName":"Acacia Planks","stackSize":64},"acacia_pressure_plate":{"displayName":"Acacia Pressure Plate","stackSize":64},"acacia_sapling":{"displayName":"Acacia Sapling","stackSize":64},"acacia_sign":{"displayName":"Acacia Sign","stackSize":16},"acacia_slab":{"displayName":"Acacia Slab","stackSize":64},"acacia_stairs":{"displayName":"Acacia Stairs","stackSize":64},"acacia_trapdoor":{"displayName":"Acacia Trapdoor","stackSize":64},"acacia_wood":{"displayName":"Acacia Wood","stackSize":64},"activator_rail":{"displayName":"Activator Rail","stackSize":64},"allium":{"displayName":"Allium","stackSize":64},"amethyst_block":{"displayName":"Block of Amethyst","stackSize":64},"amethyst_cluster":{"displayName":"Amethyst Cluster","stackSize":64},"amethyst_shard":{"displayName":"Amethyst Shard","stackSize":64},"ancient_debris":{"displayName":"Ancient Debris","stackSize":64},"andesite":{"displayName":"Andesite","stackSize":64},"andesite_slab":{"displayName":"Andesite Slab","stackSize":64},"andesite_stairs":{"displayName":"Andesite Stairs","stackSize":64},"andesite_wall":{"displayName":"Andesite Wall","stackSize":64},"anvil":{"displayName":"Anvil","stackSize":64},"apple":{"displayName":"Apple","stackSize":64},"armor_stand":{"displayName":"Armor Stand","stackSize":16},"arrow":{"displayName":"Arrow","stackSize":64},"axolotl_bucket":{"displayName":"Bucket of Axolotl","stackSize":1},"axolotl_spawn_egg":{"displayName":"Axolotl Spawn Egg","stackSize":64},"azalea":{"displayName":"Azalea","stackSize":64},"azalea_leaves":{"displayName":"Azalea Leaves","stackSize":64},"azure_bluet":{"displayName":"Azure Bluet","stackSize":64},"baked_potato":{"displayName":"Baked Potato","stackSize":64},"bamboo":{"displayName":"Bamboo","stackSize":64},"barrel":{"displayName":"Barrel","stackSize":64},"barrier":{"displayName":"Barrier","stackSize":64},"basalt":{"displayName":"Basalt","stackSize":64},"bat_spawn_egg":{"displayName":"Bat Spawn Egg","stackSize":64},"beacon":{"displayName":"Beacon","stackSize":64},"bedrock":{"displayName":"Bedrock","stackSize":64},"bee_nest":{"displayName":"Bee Nest","stackSize":64},"bee_spawn_egg":{"displayName":"Bee Spawn Egg","stackSize":64},"beef":{"displayName":"Raw Beef","stackSize":64},"beehive":{"displayName":"Beehive","stackSize":64},"beetroot":{"displayName":"Beetroot","stackSize":64},"beetroot_seeds":{"displayName":"Beetroot Seeds","stackSize":64},"beetroot_soup":{"displayName":"Beetroot Soup","stackSize":1},"bell":{"displayName":"Bell","stackSize":64},"big_dripleaf":{"displayName":"Big Dripleaf","stackSize":64},"birch_boat":{"displayName":"Birch Boat","stackSize":1},"birch_button":{"displayName":"Birch Button","stackSize":64},"birch_door":{"displayName":"Birch Door","stackSize":64},"birch_fence":{"displayName":"Birch Fence","stackSize":64},"birch_fence_gate":{"displayName":"Birch Fence Gate","stackSize":64},"birch_leaves":{"displayName":"Birch Leaves","stackSize":64},"birch_log":{"displayName":"Birch Log","stackSize":64},"birch_planks":{"displayName":"Birch Planks","stackSize":64},"birch_pressure_plate":{"displayName":"Birch Pressure Plate","stackSize":64},"birch_sapling":{"displayName":"Birch Sapling","stackSize":64},"birch_sign":{"displayName":"Birch Sign","stackSize":16},"birch_slab":{"displayName":"Birch Slab","stackSize":64},"birch_stairs":{"displayName":"Birch Stairs","stackSize":64},"birch_trapdoor":{"displayName":"Birch Trapdoor","stackSize":64},"birch_wood":{"displayName":"Birch Wood","stackSize":64},"black_banner":{"displayName":"Black Banner","stackSize":16},"black_bed":{"displayName":"Black Bed","stackSize":1},"black_candle":{"displayName":"Black Candle","stackSize":64},"black_carpet":{"displayName":"Black Carpet","stackSize":64},"black_concrete":{"displayName":"Black Concrete","stackSize":64},"black_concrete_powder":{"displayName":"Black Concrete Powder","stackSize":64},"black_dye":{"displayName":"Black Dye","stackSize":64},"black_glazed_terracotta":{"displayName":"Black Glazed Terracotta","stackSize":64},"black_shulker_box":{"displayName":"Black Shulker Box","stackSize":1},"black_stained_glass":{"displayName":"Black Stained Glass","stackSize":64},"black_stained_glass_pane":{"displayName":"Black Stained Glass Pane","stackSize":64},"black_terracotta":{"displayName":"Black Terracotta","stackSize":64},"black_wool":{"displayName":"Black Wool","stackSize":64},"blackstone":{"displayName":"Blackstone","stackSize":64},"blackstone_slab":{"displayName":"Blackstone Slab","stackSize":64},"blackstone_stairs":{"displayName":"Blackstone Stairs","stackSize":64},"blackstone_wall":{"displayName":"Blackstone Wall","stackSize":64},"blast_furnace":{"displayName":"Blast Furnace","stackSize":64},"blaze_powder":{"displayName":"Blaze Powder","stackSize":64},"blaze_rod":{"displayName":"Blaze Rod","stackSize":64},"blaze_spawn_egg":{"displayName":"Blaze Spawn Egg","stackSize":64},"blue_banner":{"displayName":"Blue Banner","stackSize":16},"blue_bed":{"displayName":"Blue Bed","stackSize":1},"blue_candle":{"displayName":"Blue Candle","stackSize":64},"blue_carpet":{"displayName":"Blue Carpet","stackSize":64},"blue_concrete":{"displayName":"Blue Concrete","stackSize":64},"blue_concrete_powder":{"displayName":"Blue Concrete Powder","stackSize":64},"blue_dye":{"displayName":"Blue Dye","stackSize":64},"blue_glazed_terracotta":{"displayName":"Blue Glazed Terracotta","stackSize":64},"blue_ice":{"displayName":"Blue Ice","stackSize":64},"blue_orchid":{"displayName":"Blue Orchid","stackSize":64},"blue_shulker_box":{"displayName":"Blue Shulker Box","stackSize":1},"blue_stained_glass":{"displayName":"Blue Stained Glass","stackSize":64},"blue_stained_glass_pane":{"displayName":"Blue Stained Glass Pane","stackSize":64},"blue_terracotta":{"displayName":"Blue Terracotta","stackSize":64},"blue_wool":{"displayName":"Blue Wool","stackSize":64},"bone":{"displayName":"Bone","stackSize":64},"bone_block":{"displayName":"Bone Block","stackSize":64},"bone_meal":{"displayName":"Bone Meal","stackSize":64},"book":{"displayName":"Book","stackSize":64},"bookshelf":{"displayName":"Bookshelf","stackSize":64},"bow":{"displayName":"Bow","stackSize":1},"bowl":{"displayName":"Bowl","stackSize":64},"brain_coral":{"displayName":"Brain Coral","stackSize":64},"brain_coral_block":{"displayName":"Brain Coral Block","stackSize":64},"brain_coral_fan":{"displayName":"Brain Coral Fan","stackSize":64},"bread":{"displayName":"Bread","stackSize":64},"brewing_stand":{"displayName":"Brewing Stand","stackSize":64},"brick":{"displayName":"Brick","stackSize":64},"brick_slab":{"displayName":"Brick Slab","stackSize":64},"brick_stairs":{"displayName":"Brick Stairs","stackSize":64},"brick_wall":{"displayName":"Brick Wall","stackSize":64},"bricks":{"displayName":"Bricks","stackSize":64},"brown_banner":{"displayName":"Brown Banner","stackSize":16},"brown_bed":{"displayName":"Brown Bed","stackSize":1},"brown_candle":{"displayName":"Brown Candle","stackSize":64},"brown_carpet":{"displayName":"Brown Carpet","stackSize":64},"brown_concrete":{"displayName":"Brown Concrete","stackSize":64},"brown_concrete_powder":{"displayName":"Brown Concrete Powder","stackSize":64},"brown_dye":{"displayName":"Brown Dye","stackSize":64},"brown_glazed_terracotta":{"displayName":"Brown Glazed Terracotta","stackSize":64},"brown_mushroom":{"displayName":"Brown Mushroom","stackSize":64},"brown_mushroom_block":{"displayName":"Brown Mushroom Block","stackSize":64},"brown_shulker_box":{"displayName":"Brown Shulker Box","stackSize":1},"brown_stained_glass":{"displayName":"Brown Stained Glass","stackSize":64},"brown_stained_glass_pane":{"displayName":"Brown Stained Glass Pane","stackSize":64},"brown_terracotta":{"displayName":"Brown Terracotta","stackSize":64},"brown_wool":{"displayName":"Brown Wool","stackSize":64},"bubble_coral":{"displayName":"Bubble Coral","stackSize":64},"bubble_coral_block":{"displayName":"Bubble Coral Block","stackSize":64},"bubble_coral_fan":{"displayName":"Bubble Coral Fan","stackSize":64},"bucket":{"displayName":"Bucket","stackSize":16},"budding_amethyst":{"displayName":"Budding Amethyst","stackSize":64},"bundle":{"displayName":"Bundle","stackSize":1},"cactus":{"displayName":"Cactus","stackSize":64},"cake":{"displayName":"Cake","stackSize":1},"calcite":{"displayName":"Calcite","stackSize":64},"campfire":{"displayName":"Campfire","stackSize":64},"candle":{"displayName":"Candle","stackSize":64},"carrot":{"displayName":"Carrot","stackSize":64},"carrot_on_a_stick":{"displayName":"Carrot on a Stick","stackSize":1},"cartography_table":{"displayName":"Cartography Table","stackSize":64},"carved_pumpkin":{"displayName":"Carved Pumpkin","stackSize":64},"cat_spawn_egg":{"displayName":"Cat Spawn Egg","stackSize":64},"cauldron":{"displayName":"Cauldron","stackSize":64},"cave_spider_spawn_egg":{"displayName":"Cave Spider Spawn Egg","stackSize":64},"chain":{"displayName":"Chain","stackSize":64},"chain_command_block":{"displayName":"Chain Command Block","stackSize":64},"chainmail_boots":{"displayName":"Chainmail Boots","stackSize":1},"chainmail_chestplate":{"displayName":"Chainmail Chestplate","stackSize":1},"chainmail_helmet":{"displayName":"Chainmail Helmet","stackSize":1},"chainmail_leggings":{"displayName":"Chainmail Leggings","stackSize":1},"charcoal":{"displayName":"Charcoal","stackSize":64},"chest":{"displayName":"Chest","stackSize":64},"chest_minecart":{"displayName":"Minecart with Chest","stackSize":1},"chicken":{"displayName":"Raw Chicken","stackSize":64},"chicken_spawn_egg":{"displayName":"Chicken Spawn Egg","stackSize":64},"chipped_anvil":{"displayName":"Chipped Anvil","stackSize":64},"chiseled_deepslate":{"displayName":"Chiseled Deepslate","stackSize":64},"chiseled_nether_bricks":{"displayName":"Chiseled Nether Bricks","stackSize":64},"chiseled_polished_blackstone":{"displayName":"Chiseled Polished Blackstone","stackSize":64},"chiseled_quartz_block":{"displayName":"Chiseled Quartz Block","stackSize":64},"chiseled_red_sandstone":{"displayName":"Chiseled Red Sandstone","stackSize":64},"chiseled_sandstone":{"displayName":"Chiseled Sandstone","stackSize":64},"chiseled_stone_bricks":{"displayName":"Chiseled Stone Bricks","stackSize":64},"chorus_flower":{"displayName":"Chorus Flower","stackSize":64},"chorus_fruit":{"displayName":"Chorus Fruit","stackSize":64},"chorus_plant":{"displayName":"Chorus Plant","stackSize":64},"clay":{"displayName":"Clay","stackSize":64},"clay_ball":{"displayName":"Clay Ball","stackSize":64},"clock":{"displayName":"Clock","stackSize":64},"coal":{"displayName":"Coal","stackSize":64},"coal_block":{"displayName":"Block of Coal","stackSize":64},"coal_ore":{"displayName":"Coal Ore","stackSize":64},"coarse_dirt":{"displayName":"Coarse Dirt","stackSize":64},"cobbled_deepslate":{"displayName":"Cobbled Deepslate","stackSize":64},"cobbled_deepslate_slab":{"displayName":"Cobbled Deepslate Slab","stackSize":64},"cobbled_deepslate_stairs":{"displayName":"Cobbled Deepslate Stairs","stackSize":64},"cobbled_deepslate_wall":{"displayName":"Cobbled Deepslate Wall","stackSize":64},"cobblestone":{"displayName":"Cobblestone","stackSize":64},"cobblestone_slab":{"displayName":"Cobblestone Slab","stackSize":64},"cobblestone_stairs":{"displayName":"Cobblestone Stairs","stackSize":64},"cobblestone_wall":{"displayName":"Cobblestone Wall","stackSize":64},"cobweb":{"displayName":"Cobweb","stackSize":64},"cocoa_beans":{"displayName":"Cocoa Beans","stackSize":64},"cod":{"displayName":"Raw Cod","stackSize":64},"cod_bucket":{"displayName":"Bucket of Cod","stackSize":1},"cod_spawn_egg":{"displayName":"Cod Spawn Egg","stackSize":64},"command_block":{"displayName":"Command Block","stackSize":64},"command_block_minecart":{"displayName":"Minecart with Command Block","stackSize":1},"comparator":{"displayName":"Redstone Comparator","stackSize":64},"compass":{"displayName":"Compass","stackSize":64},"composter":{"displayName":"Composter","stackSize":64},"conduit":{"displayName":"Conduit","stackSize":64},"cooked_beef":{"displayName":"Steak","stackSize":64},"cooked_chicken":{"displayName":"Cooked Chicken","stackSize":64},"cooked_cod":{"displayName":"Cooked Cod","stackSize":64},"cooked_mutton":{"displayName":"Cooked Mutton","stackSize":64},"cooked_porkchop":{"displayName":"Cooked Porkchop","stackSize":64},"cooked_rabbit":{"displayName":"Cooked Rabbit","stackSize":64},"cooked_salmon":{"displayName":"Cooked Salmon","stackSize":64},"cookie":{"displayName":"Cookie","stackSize":64},"copper_block":{"displayName":"Block of Copper","stackSize":64},"copper_ingot":{"displayName":"Copper Ingot","stackSize":64},"copper_ore":{"displayName":"Copper Ore","stackSize":64},"cornflower":{"displayName":"Cornflower","stackSize":64},"cow_spawn_egg":{"displayName":"Cow Spawn Egg","stackSize":64},"cracked_deepslate_bricks":{"displayName":"Cracked Deepslate Bricks","stackSize":64},"cracked_deepslate_tiles":{"displayName":"Cracked Deepslate Tiles","stackSize":64},"cracked_nether_bricks":{"displayName":"Cracked Nether Bricks","stackSize":64},"cracked_polished_blackstone_bricks":{"displayName":"Cracked Polished Blackstone Bricks","stackSize":64},"cracked_stone_bricks":{"displayName":"Cracked Stone Bricks","stackSize":64},"crafting_table":{"displayName":"Crafting Table","stackSize":64},"creeper_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"creeper_head":{"displayName":"Creeper Head","stackSize":64},"creeper_spawn_egg":{"displayName":"Creeper Spawn Egg","stackSize":64},"crimson_button":{"displayName":"Crimson Button","stackSize":64},"crimson_door":{"displayName":"Crimson Door","stackSize":64},"crimson_fence":{"displayName":"Crimson Fence","stackSize":64},"crimson_fence_gate":{"displayName":"Crimson Fence Gate","stackSize":64},"crimson_fungus":{"displayName":"Crimson Fungus","stackSize":64},"crimson_hyphae":{"displayName":"Crimson Hyphae","stackSize":64},"crimson_nylium":{"displayName":"Crimson Nylium","stackSize":64},"crimson_planks":{"displayName":"Crimson Planks","stackSize":64},"crimson_pressure_plate":{"displayName":"Crimson Pressure Plate","stackSize":64},"crimson_roots":{"displayName":"Crimson Roots","stackSize":64},"crimson_sign":{"displayName":"Crimson Sign","stackSize":16},"crimson_slab":{"displayName":"Crimson Slab","stackSize":64},"crimson_stairs":{"displayName":"Crimson Stairs","stackSize":64},"crimson_stem":{"displayName":"Crimson Stem","stackSize":64},"crimson_trapdoor":{"displayName":"Crimson Trapdoor","stackSize":64},"crossbow":{"displayName":"Crossbow","stackSize":1},"crying_obsidian":{"displayName":"Crying Obsidian","stackSize":64},"cut_copper":{"displayName":"Cut Copper","stackSize":64},"cut_copper_slab":{"displayName":"Cut Copper Slab","stackSize":64},"cut_copper_stairs":{"displayName":"Cut Copper Stairs","stackSize":64},"cut_red_sandstone":{"displayName":"Cut Red Sandstone","stackSize":64},"cut_red_sandstone_slab":{"displayName":"Cut Red Sandstone Slab","stackSize":64},"cut_sandstone":{"displayName":"Cut Sandstone","stackSize":64},"cut_sandstone_slab":{"displayName":"Cut Sandstone Slab","stackSize":64},"cyan_banner":{"displayName":"Cyan Banner","stackSize":16},"cyan_bed":{"displayName":"Cyan Bed","stackSize":1},"cyan_candle":{"displayName":"Cyan Candle","stackSize":64},"cyan_carpet":{"displayName":"Cyan Carpet","stackSize":64},"cyan_concrete":{"displayName":"Cyan Concrete","stackSize":64},"cyan_concrete_powder":{"displayName":"Cyan Concrete Powder","stackSize":64},"cyan_dye":{"displayName":"Cyan Dye","stackSize":64},"cyan_glazed_terracotta":{"displayName":"Cyan Glazed Terracotta","stackSize":64},"cyan_shulker_box":{"displayName":"Cyan Shulker Box","stackSize":1},"cyan_stained_glass":{"displayName":"Cyan Stained Glass","stackSize":64},"cyan_stained_glass_pane":{"displayName":"Cyan Stained Glass Pane","stackSize":64},"cyan_terracotta":{"displayName":"Cyan Terracotta","stackSize":64},"cyan_wool":{"displayName":"Cyan Wool","stackSize":64},"damaged_anvil":{"displayName":"Damaged Anvil","stackSize":64},"dandelion":{"displayName":"Dandelion","stackSize":64},"dark_oak_boat":{"displayName":"Dark Oak Boat","stackSize":1},"dark_oak_button":{"displayName":"Dark Oak Button","stackSize":64},"dark_oak_door":{"displayName":"Dark Oak Door","stackSize":64},"dark_oak_fence":{"displayName":"Dark Oak Fence","stackSize":64},"dark_oak_fence_gate":{"displayName":"Dark Oak Fence Gate","stackSize":64},"dark_oak_leaves":{"displayName":"Dark Oak Leaves","stackSize":64},"dark_oak_log":{"displayName":"Dark Oak Log","stackSize":64},"dark_oak_planks":{"displayName":"Dark Oak Planks","stackSize":64},"dark_oak_pressure_plate":{"displayName":"Dark Oak Pressure Plate","stackSize":64},"dark_oak_sapling":{"displayName":"Dark Oak Sapling","stackSize":64},"dark_oak_sign":{"displayName":"Dark Oak Sign","stackSize":16},"dark_oak_slab":{"displayName":"Dark Oak Slab","stackSize":64},"dark_oak_stairs":{"displayName":"Dark Oak Stairs","stackSize":64},"dark_oak_trapdoor":{"displayName":"Dark Oak Trapdoor","stackSize":64},"dark_oak_wood":{"displayName":"Dark Oak Wood","stackSize":64},"dark_prismarine":{"displayName":"Dark Prismarine","stackSize":64},"dark_prismarine_slab":{"displayName":"Dark Prismarine Slab","stackSize":64},"dark_prismarine_stairs":{"displayName":"Dark Prismarine Stairs","stackSize":64},"daylight_detector":{"displayName":"Daylight Detector","stackSize":64},"dead_brain_coral":{"displayName":"Dead Brain Coral","stackSize":64},"dead_brain_coral_block":{"displayName":"Dead Brain Coral Block","stackSize":64},"dead_brain_coral_fan":{"displayName":"Dead Brain Coral Fan","stackSize":64},"dead_bubble_coral":{"displayName":"Dead Bubble Coral","stackSize":64},"dead_bubble_coral_block":{"displayName":"Dead Bubble Coral Block","stackSize":64},"dead_bubble_coral_fan":{"displayName":"Dead Bubble Coral Fan","stackSize":64},"dead_bush":{"displayName":"Dead Bush","stackSize":64},"dead_fire_coral":{"displayName":"Dead Fire Coral","stackSize":64},"dead_fire_coral_block":{"displayName":"Dead Fire Coral Block","stackSize":64},"dead_fire_coral_fan":{"displayName":"Dead Fire Coral Fan","stackSize":64},"dead_horn_coral":{"displayName":"Dead Horn Coral","stackSize":64},"dead_horn_coral_block":{"displayName":"Dead Horn Coral Block","stackSize":64},"dead_horn_coral_fan":{"displayName":"Dead Horn Coral Fan","stackSize":64},"dead_tube_coral":{"displayName":"Dead Tube Coral","stackSize":64},"dead_tube_coral_block":{"displayName":"Dead Tube Coral Block","stackSize":64},"dead_tube_coral_fan":{"displayName":"Dead Tube Coral Fan","stackSize":64},"debug_stick":{"displayName":"Debug Stick","stackSize":1},"deepslate":{"displayName":"Deepslate","stackSize":64},"deepslate_brick_slab":{"displayName":"Deepslate Brick Slab","stackSize":64},"deepslate_brick_stairs":{"displayName":"Deepslate Brick Stairs","stackSize":64},"deepslate_brick_wall":{"displayName":"Deepslate Brick Wall","stackSize":64},"deepslate_bricks":{"displayName":"Deepslate Bricks","stackSize":64},"deepslate_coal_ore":{"displayName":"Deepslate Coal Ore","stackSize":64},"deepslate_copper_ore":{"displayName":"Deepslate Copper Ore","stackSize":64},"deepslate_diamond_ore":{"displayName":"Deepslate Diamond Ore","stackSize":64},"deepslate_emerald_ore":{"displayName":"Deepslate Emerald Ore","stackSize":64},"deepslate_gold_ore":{"displayName":"Deepslate Gold Ore","stackSize":64},"deepslate_iron_ore":{"displayName":"Deepslate Iron Ore","stackSize":64},"deepslate_lapis_ore":{"displayName":"Deepslate Lapis Lazuli Ore","stackSize":64},"deepslate_redstone_ore":{"displayName":"Deepslate Redstone Ore","stackSize":64},"deepslate_tile_slab":{"displayName":"Deepslate Tile Slab","stackSize":64},"deepslate_tile_stairs":{"displayName":"Deepslate Tile Stairs","stackSize":64},"deepslate_tile_wall":{"displayName":"Deepslate Tile Wall","stackSize":64},"deepslate_tiles":{"displayName":"Deepslate Tiles","stackSize":64},"detector_rail":{"displayName":"Detector Rail","stackSize":64},"diamond":{"displayName":"Diamond","stackSize":64},"diamond_axe":{"displayName":"Diamond Axe","stackSize":1},"diamond_block":{"displayName":"Block of Diamond","stackSize":64},"diamond_boots":{"displayName":"Diamond Boots","stackSize":1},"diamond_chestplate":{"displayName":"Diamond Chestplate","stackSize":1},"diamond_helmet":{"displayName":"Diamond Helmet","stackSize":1},"diamond_hoe":{"displayName":"Diamond Hoe","stackSize":1},"diamond_horse_armor":{"displayName":"Diamond Horse Armor","stackSize":1},"diamond_leggings":{"displayName":"Diamond Leggings","stackSize":1},"diamond_ore":{"displayName":"Diamond Ore","stackSize":64},"diamond_pickaxe":{"displayName":"Diamond Pickaxe","stackSize":1},"diamond_shovel":{"displayName":"Diamond Shovel","stackSize":1},"diamond_sword":{"displayName":"Diamond Sword","stackSize":1},"diorite":{"displayName":"Diorite","stackSize":64},"diorite_slab":{"displayName":"Diorite Slab","stackSize":64},"diorite_stairs":{"displayName":"Diorite Stairs","stackSize":64},"diorite_wall":{"displayName":"Diorite Wall","stackSize":64},"dirt":{"displayName":"Dirt","stackSize":64},"dirt_path":{"displayName":"Dirt Path","stackSize":64},"dispenser":{"displayName":"Dispenser","stackSize":64},"dolphin_spawn_egg":{"displayName":"Dolphin Spawn Egg","stackSize":64},"donkey_spawn_egg":{"displayName":"Donkey Spawn Egg","stackSize":64},"dragon_breath":{"displayName":"Dragon\u0027s Breath","stackSize":64},"dragon_egg":{"displayName":"Dragon Egg","stackSize":64},"dragon_head":{"displayName":"Dragon Head","stackSize":64},"dried_kelp":{"displayName":"Dried Kelp","stackSize":64},"dried_kelp_block":{"displayName":"Dried Kelp Block","stackSize":64},"dripstone_block":{"displayName":"Dripstone Block","stackSize":64},"dropper":{"displayName":"Dropper","stackSize":64},"drowned_spawn_egg":{"displayName":"Drowned Spawn Egg","stackSize":64},"egg":{"displayName":"Egg","stackSize":16},"elder_guardian_spawn_egg":{"displayName":"Elder Guardian Spawn Egg","stackSize":64},"elytra":{"displayName":"Elytra","stackSize":1},"emerald":{"displayName":"Emerald","stackSize":64},"emerald_block":{"displayName":"Block of Emerald","stackSize":64},"emerald_ore":{"displayName":"Emerald Ore","stackSize":64},"enchanted_book":{"displayName":"Enchanted Book","stackSize":1},"enchanted_golden_apple":{"displayName":"Enchanted Golden Apple","stackSize":64},"enchanting_table":{"displayName":"Enchanting Table","stackSize":64},"end_crystal":{"displayName":"End Crystal","stackSize":64},"end_portal_frame":{"displayName":"End Portal Frame","stackSize":64},"end_rod":{"displayName":"End Rod","stackSize":64},"end_stone":{"displayName":"End Stone","stackSize":64},"end_stone_brick_slab":{"displayName":"End Stone Brick Slab","stackSize":64},"end_stone_brick_stairs":{"displayName":"End Stone Brick Stairs","stackSize":64},"end_stone_brick_wall":{"displayName":"End Stone Brick Wall","stackSize":64},"end_stone_bricks":{"displayName":"End Stone Bricks","stackSize":64},"ender_chest":{"displayName":"Ender Chest","stackSize":64},"ender_eye":{"displayName":"Eye of Ender","stackSize":64},"ender_pearl":{"displayName":"Ender Pearl","stackSize":16},"enderman_spawn_egg":{"displayName":"Enderman Spawn Egg","stackSize":64},"endermite_spawn_egg":{"displayName":"Endermite Spawn Egg","stackSize":64},"evoker_spawn_egg":{"displayName":"Evoker Spawn Egg","stackSize":64},"experience_bottle":{"displayName":"Bottle o\u0027 Enchanting","stackSize":64},"exposed_copper":{"displayName":"Exposed Copper","stackSize":64},"exposed_cut_copper":{"displayName":"Exposed Cut Copper","stackSize":64},"exposed_cut_copper_slab":{"displayName":"Exposed Cut Copper Slab","stackSize":64},"exposed_cut_copper_stairs":{"displayName":"Exposed Cut Copper Stairs","stackSize":64},"farmland":{"displayName":"Farmland","stackSize":64},"feather":{"displayName":"Feather","stackSize":64},"fermented_spider_eye":{"displayName":"Fermented Spider Eye","stackSize":64},"fern":{"displayName":"Fern","stackSize":64},"filled_map":{"displayName":"Map","stackSize":64},"fire_charge":{"displayName":"Fire Charge","stackSize":64},"fire_coral":{"displayName":"Fire Coral","stackSize":64},"fire_coral_block":{"displayName":"Fire Coral Block","stackSize":64},"fire_coral_fan":{"displayName":"Fire Coral Fan","stackSize":64},"firework_rocket":{"displayName":"Firework Rocket","stackSize":64},"firework_star":{"displayName":"Firework Star","stackSize":64},"fishing_rod":{"displayName":"Fishing Rod","stackSize":1},"fletching_table":{"displayName":"Fletching Table","stackSize":64},"flint":{"displayName":"Flint","stackSize":64},"flint_and_steel":{"displayName":"Flint and Steel","stackSize":1},"flower_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"flower_pot":{"displayName":"Flower Pot","stackSize":64},"flowering_azalea":{"displayName":"Flowering Azalea","stackSize":64},"flowering_azalea_leaves":{"displayName":"Flowering Azalea Leaves","stackSize":64},"fox_spawn_egg":{"displayName":"Fox Spawn Egg","stackSize":64},"furnace":{"displayName":"Furnace","stackSize":64},"furnace_minecart":{"displayName":"Minecart with Furnace","stackSize":1},"ghast_spawn_egg":{"displayName":"Ghast Spawn Egg","stackSize":64},"ghast_tear":{"displayName":"Ghast Tear","stackSize":64},"gilded_blackstone":{"displayName":"Gilded Blackstone","stackSize":64},"glass":{"displayName":"Glass","stackSize":64},"glass_bottle":{"displayName":"Glass Bottle","stackSize":64},"glass_pane":{"displayName":"Glass Pane","stackSize":64},"glistering_melon_slice":{"displayName":"Glistering Melon Slice","stackSize":64},"globe_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"glow_berries":{"displayName":"Glow Berries","stackSize":64},"glow_ink_sac":{"displayName":"Glow Ink Sac","stackSize":64},"glow_item_frame":{"displayName":"Glow Item Frame","stackSize":64},"glow_lichen":{"displayName":"Glow Lichen","stackSize":64},"glow_squid_spawn_egg":{"displayName":"Glow Squid Spawn Egg","stackSize":64},"glowstone":{"displayName":"Glowstone","stackSize":64},"glowstone_dust":{"displayName":"Glowstone Dust","stackSize":64},"goat_spawn_egg":{"displayName":"Goat Spawn Egg","stackSize":64},"gold_block":{"displayName":"Block of Gold","stackSize":64},"gold_ingot":{"displayName":"Gold Ingot","stackSize":64},"gold_nugget":{"displayName":"Gold Nugget","stackSize":64},"gold_ore":{"displayName":"Gold Ore","stackSize":64},"golden_apple":{"displayName":"Golden Apple","stackSize":64},"golden_axe":{"displayName":"Golden Axe","stackSize":1},"golden_boots":{"displayName":"Golden Boots","stackSize":1},"golden_carrot":{"displayName":"Golden Carrot","stackSize":64},"golden_chestplate":{"displayName":"Golden Chestplate","stackSize":1},"golden_helmet":{"displayName":"Golden Helmet","stackSize":1},"golden_hoe":{"displayName":"Golden Hoe","stackSize":1},"golden_horse_armor":{"displayName":"Golden Horse Armor","stackSize":1},"golden_leggings":{"displayName":"Golden Leggings","stackSize":1},"golden_pickaxe":{"displayName":"Golden Pickaxe","stackSize":1},"golden_shovel":{"displayName":"Golden Shovel","stackSize":1},"golden_sword":{"displayName":"Golden Sword","stackSize":1},"granite":{"displayName":"Granite","stackSize":64},"granite_slab":{"displayName":"Granite Slab","stackSize":64},"granite_stairs":{"displayName":"Granite Stairs","stackSize":64},"granite_wall":{"displayName":"Granite Wall","stackSize":64},"grass":{"displayName":"Grass","stackSize":64},"grass_block":{"displayName":"Grass Block","stackSize":64},"gravel":{"displayName":"Gravel","stackSize":64},"gray_banner":{"displayName":"Gray Banner","stackSize":16},"gray_bed":{"displayName":"Gray Bed","stackSize":1},"gray_candle":{"displayName":"Gray Candle","stackSize":64},"gray_carpet":{"displayName":"Gray Carpet","stackSize":64},"gray_concrete":{"displayName":"Gray Concrete","stackSize":64},"gray_concrete_powder":{"displayName":"Gray Concrete Powder","stackSize":64},"gray_dye":{"displayName":"Gray Dye","stackSize":64},"gray_glazed_terracotta":{"displayName":"Gray Glazed Terracotta","stackSize":64},"gray_shulker_box":{"displayName":"Gray Shulker Box","stackSize":1},"gray_stained_glass":{"displayName":"Gray Stained Glass","stackSize":64},"gray_stained_glass_pane":{"displayName":"Gray Stained Glass Pane","stackSize":64},"gray_terracotta":{"displayName":"Gray Terracotta","stackSize":64},"gray_wool":{"displayName":"Gray Wool","stackSize":64},"green_banner":{"displayName":"Green Banner","stackSize":16},"green_bed":{"displayName":"Green Bed","stackSize":1},"green_candle":{"displayName":"Green Candle","stackSize":64},"green_carpet":{"displayName":"Green Carpet","stackSize":64},"green_concrete":{"displayName":"Green Concrete","stackSize":64},"green_concrete_powder":{"displayName":"Green Concrete Powder","stackSize":64},"green_dye":{"displayName":"Green Dye","stackSize":64},"green_glazed_terracotta":{"displayName":"Green Glazed Terracotta","stackSize":64},"green_shulker_box":{"displayName":"Green Shulker Box","stackSize":1},"green_stained_glass":{"displayName":"Green Stained Glass","stackSize":64},"green_stained_glass_pane":{"displayName":"Green Stained Glass Pane","stackSize":64},"green_terracotta":{"displayName":"Green Terracotta","stackSize":64},"green_wool":{"displayName":"Green Wool","stackSize":64},"grindstone":{"displayName":"Grindstone","stackSize":64},"guardian_spawn_egg":{"displayName":"Guardian Spawn Egg","stackSize":64},"gunpowder":{"displayName":"Gunpowder","stackSize":64},"hanging_roots":{"displayName":"Hanging Roots","stackSize":64},"hay_block":{"displayName":"Hay Bale","stackSize":64},"heart_of_the_sea":{"displayName":"Heart of the Sea","stackSize":64},"heavy_weighted_pressure_plate":{"displayName":"Heavy Weighted Pressure Plate","stackSize":64},"hoglin_spawn_egg":{"displayName":"Hoglin Spawn Egg","stackSize":64},"honey_block":{"displayName":"Honey Block","stackSize":64},"honey_bottle":{"displayName":"Honey Bottle","stackSize":16},"honeycomb":{"displayName":"Honeycomb","stackSize":64},"honeycomb_block":{"displayName":"Honeycomb Block","stackSize":64},"hopper":{"displayName":"Hopper","stackSize":64},"hopper_minecart":{"displayName":"Minecart with Hopper","stackSize":1},"horn_coral":{"displayName":"Horn Coral","stackSize":64},"horn_coral_block":{"displayName":"Horn Coral Block","stackSize":64},"horn_coral_fan":{"displayName":"Horn Coral Fan","stackSize":64},"horse_spawn_egg":{"displayName":"Horse Spawn Egg","stackSize":64},"husk_spawn_egg":{"displayName":"Husk Spawn Egg","stackSize":64},"ice":{"displayName":"Ice","stackSize":64},"infested_chiseled_stone_bricks":{"displayName":"Infested Chiseled Stone Bricks","stackSize":64},"infested_cobblestone":{"displayName":"Infested Cobblestone","stackSize":64},"infested_cracked_stone_bricks":{"displayName":"Infested Cracked Stone Bricks","stackSize":64},"infested_deepslate":{"displayName":"Infested Deepslate","stackSize":64},"infested_mossy_stone_bricks":{"displayName":"Infested Mossy Stone Bricks","stackSize":64},"infested_stone":{"displayName":"Infested Stone","stackSize":64},"infested_stone_bricks":{"displayName":"Infested Stone Bricks","stackSize":64},"ink_sac":{"displayName":"Ink Sac","stackSize":64},"iron_axe":{"displayName":"Iron Axe","stackSize":1},"iron_bars":{"displayName":"Iron Bars","stackSize":64},"iron_block":{"displayName":"Block of Iron","stackSize":64},"iron_boots":{"displayName":"Iron Boots","stackSize":1},"iron_chestplate":{"displayName":"Iron Chestplate","stackSize":1},"iron_door":{"displayName":"Iron Door","stackSize":64},"iron_helmet":{"displayName":"Iron Helmet","stackSize":1},"iron_hoe":{"displayName":"Iron Hoe","stackSize":1},"iron_horse_armor":{"displayName":"Iron Horse Armor","stackSize":1},"iron_ingot":{"displayName":"Iron Ingot","stackSize":64},"iron_leggings":{"displayName":"Iron Leggings","stackSize":1},"iron_nugget":{"displayName":"Iron Nugget","stackSize":64},"iron_ore":{"displayName":"Iron Ore","stackSize":64},"iron_pickaxe":{"displayName":"Iron Pickaxe","stackSize":1},"iron_shovel":{"displayName":"Iron Shovel","stackSize":1},"iron_sword":{"displayName":"Iron Sword","stackSize":1},"iron_trapdoor":{"displayName":"Iron Trapdoor","stackSize":64},"item_frame":{"displayName":"Item Frame","stackSize":64},"jack_o_lantern":{"displayName":"Jack o\u0027Lantern","stackSize":64},"jigsaw":{"displayName":"Jigsaw Block","stackSize":64},"jukebox":{"displayName":"Jukebox","stackSize":64},"jungle_boat":{"displayName":"Jungle Boat","stackSize":1},"jungle_button":{"displayName":"Jungle Button","stackSize":64},"jungle_door":{"displayName":"Jungle Door","stackSize":64},"jungle_fence":{"displayName":"Jungle Fence","stackSize":64},"jungle_fence_gate":{"displayName":"Jungle Fence Gate","stackSize":64},"jungle_leaves":{"displayName":"Jungle Leaves","stackSize":64},"jungle_log":{"displayName":"Jungle Log","stackSize":64},"jungle_planks":{"displayName":"Jungle Planks","stackSize":64},"jungle_pressure_plate":{"displayName":"Jungle Pressure Plate","stackSize":64},"jungle_sapling":{"displayName":"Jungle Sapling","stackSize":64},"jungle_sign":{"displayName":"Jungle Sign","stackSize":16},"jungle_slab":{"displayName":"Jungle Slab","stackSize":64},"jungle_stairs":{"displayName":"Jungle Stairs","stackSize":64},"jungle_trapdoor":{"displayName":"Jungle Trapdoor","stackSize":64},"jungle_wood":{"displayName":"Jungle Wood","stackSize":64},"kelp":{"displayName":"Kelp","stackSize":64},"knowledge_book":{"displayName":"Knowledge Book","stackSize":1},"ladder":{"displayName":"Ladder","stackSize":64},"lantern":{"displayName":"Lantern","stackSize":64},"lapis_block":{"displayName":"Block of Lapis Lazuli","stackSize":64},"lapis_lazuli":{"displayName":"Lapis Lazuli","stackSize":64},"lapis_ore":{"displayName":"Lapis Lazuli Ore","stackSize":64},"large_amethyst_bud":{"displayName":"Large Amethyst Bud","stackSize":64},"large_fern":{"displayName":"Large Fern","stackSize":64},"lava_bucket":{"displayName":"Lava Bucket","stackSize":1},"lead":{"displayName":"Lead","stackSize":64},"leather":{"displayName":"Leather","stackSize":64},"leather_boots":{"displayName":"Leather Boots","stackSize":1},"leather_chestplate":{"displayName":"Leather Tunic","stackSize":1},"leather_helmet":{"displayName":"Leather Cap","stackSize":1},"leather_horse_armor":{"displayName":"Leather Horse Armor","stackSize":1},"leather_leggings":{"displayName":"Leather Pants","stackSize":1},"lectern":{"displayName":"Lectern","stackSize":64},"lever":{"displayName":"Lever","stackSize":64},"light":{"displayName":"Light","stackSize":64},"light_blue_banner":{"displayName":"Light Blue Banner","stackSize":16},"light_blue_bed":{"displayName":"Light Blue Bed","stackSize":1},"light_blue_candle":{"displayName":"Light Blue Candle","stackSize":64},"light_blue_carpet":{"displayName":"Light Blue Carpet","stackSize":64},"light_blue_concrete":{"displayName":"Light Blue Concrete","stackSize":64},"light_blue_concrete_powder":{"displayName":"Light Blue Concrete Powder","stackSize":64},"light_blue_dye":{"displayName":"Light Blue Dye","stackSize":64},"light_blue_glazed_terracotta":{"displayName":"Light Blue Glazed Terracotta","stackSize":64},"light_blue_shulker_box":{"displayName":"Light Blue Shulker Box","stackSize":1},"light_blue_stained_glass":{"displayName":"Light Blue Stained Glass","stackSize":64},"light_blue_stained_glass_pane":{"displayName":"Light Blue Stained Glass Pane","stackSize":64},"light_blue_terracotta":{"displayName":"Light Blue Terracotta","stackSize":64},"light_blue_wool":{"displayName":"Light Blue Wool","stackSize":64},"light_gray_banner":{"displayName":"Light Gray Banner","stackSize":16},"light_gray_bed":{"displayName":"Light Gray Bed","stackSize":1},"light_gray_candle":{"displayName":"Light Gray Candle","stackSize":64},"light_gray_carpet":{"displayName":"Light Gray Carpet","stackSize":64},"light_gray_concrete":{"displayName":"Light Gray Concrete","stackSize":64},"light_gray_concrete_powder":{"displayName":"Light Gray Concrete Powder","stackSize":64},"light_gray_dye":{"displayName":"Light Gray Dye","stackSize":64},"light_gray_glazed_terracotta":{"displayName":"Light Gray Glazed Terracotta","stackSize":64},"light_gray_shulker_box":{"displayName":"Light Gray Shulker Box","stackSize":1},"light_gray_stained_glass":{"displayName":"Light Gray Stained Glass","stackSize":64},"light_gray_stained_glass_pane":{"displayName":"Light Gray Stained Glass Pane","stackSize":64},"light_gray_terracotta":{"displayName":"Light Gray Terracotta","stackSize":64},"light_gray_wool":{"displayName":"Light Gray Wool","stackSize":64},"light_weighted_pressure_plate":{"displayName":"Light Weighted Pressure Plate","stackSize":64},"lightning_rod":{"displayName":"Lightning Rod","stackSize":64},"lilac":{"displayName":"Lilac","stackSize":64},"lily_of_the_valley":{"displayName":"Lily of the Valley","stackSize":64},"lily_pad":{"displayName":"Lily Pad","stackSize":64},"lime_banner":{"displayName":"Lime Banner","stackSize":16},"lime_bed":{"displayName":"Lime Bed","stackSize":1},"lime_candle":{"displayName":"Lime Candle","stackSize":64},"lime_carpet":{"displayName":"Lime Carpet","stackSize":64},"lime_concrete":{"displayName":"Lime Concrete","stackSize":64},"lime_concrete_powder":{"displayName":"Lime Concrete Powder","stackSize":64},"lime_dye":{"displayName":"Lime Dye","stackSize":64},"lime_glazed_terracotta":{"displayName":"Lime Glazed Terracotta","stackSize":64},"lime_shulker_box":{"displayName":"Lime Shulker Box","stackSize":1},"lime_stained_glass":{"displayName":"Lime Stained Glass","stackSize":64},"lime_stained_glass_pane":{"displayName":"Lime Stained Glass Pane","stackSize":64},"lime_terracotta":{"displayName":"Lime Terracotta","stackSize":64},"lime_wool":{"displayName":"Lime Wool","stackSize":64},"lingering_potion":{"displayName":"Lingering Potion","stackSize":1},"llama_spawn_egg":{"displayName":"Llama Spawn Egg","stackSize":64},"lodestone":{"displayName":"Lodestone","stackSize":64},"loom":{"displayName":"Loom","stackSize":64},"magenta_banner":{"displayName":"Magenta Banner","stackSize":16},"magenta_bed":{"displayName":"Magenta Bed","stackSize":1},"magenta_candle":{"displayName":"Magenta Candle","stackSize":64},"magenta_carpet":{"displayName":"Magenta Carpet","stackSize":64},"magenta_concrete":{"displayName":"Magenta Concrete","stackSize":64},"magenta_concrete_powder":{"displayName":"Magenta Concrete Powder","stackSize":64},"magenta_dye":{"displayName":"Magenta Dye","stackSize":64},"magenta_glazed_terracotta":{"displayName":"Magenta Glazed Terracotta","stackSize":64},"magenta_shulker_box":{"displayName":"Magenta Shulker Box","stackSize":1},"magenta_stained_glass":{"displayName":"Magenta Stained Glass","stackSize":64},"magenta_stained_glass_pane":{"displayName":"Magenta Stained Glass Pane","stackSize":64},"magenta_terracotta":{"displayName":"Magenta Terracotta","stackSize":64},"magenta_wool":{"displayName":"Magenta Wool","stackSize":64},"magma_block":{"displayName":"Magma Block","stackSize":64},"magma_cream":{"displayName":"Magma Cream","stackSize":64},"magma_cube_spawn_egg":{"displayName":"Magma Cube Spawn Egg","stackSize":64},"map":{"displayName":"Empty Map","stackSize":64},"medium_amethyst_bud":{"displayName":"Medium Amethyst Bud","stackSize":64},"melon":{"displayName":"Melon","stackSize":64},"melon_seeds":{"displayName":"Melon Seeds","stackSize":64},"melon_slice":{"displayName":"Melon Slice","stackSize":64},"milk_bucket":{"displayName":"Milk Bucket","stackSize":1},"minecart":{"displayName":"Minecart","stackSize":1},"mojang_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"mooshroom_spawn_egg":{"displayName":"Mooshroom Spawn Egg","stackSize":64},"moss_block":{"displayName":"Moss Block","stackSize":64},"moss_carpet":{"displayName":"Moss Carpet","stackSize":64},"mossy_cobblestone":{"displayName":"Mossy Cobblestone","stackSize":64},"mossy_cobblestone_slab":{"displayName":"Mossy Cobblestone Slab","stackSize":64},"mossy_cobblestone_stairs":{"displayName":"Mossy Cobblestone Stairs","stackSize":64},"mossy_cobblestone_wall":{"displayName":"Mossy Cobblestone Wall","stackSize":64},"mossy_stone_brick_slab":{"displayName":"Mossy Stone Brick Slab","stackSize":64},"mossy_stone_brick_stairs":{"displayName":"Mossy Stone Brick Stairs","stackSize":64},"mossy_stone_brick_wall":{"displayName":"Mossy Stone Brick Wall","stackSize":64},"mossy_stone_bricks":{"displayName":"Mossy Stone Bricks","stackSize":64},"mule_spawn_egg":{"displayName":"Mule Spawn Egg","stackSize":64},"mushroom_stem":{"displayName":"Mushroom Stem","stackSize":64},"mushroom_stew":{"displayName":"Mushroom Stew","stackSize":1},"music_disc_11":{"displayName":"11 Disc","stackSize":1},"music_disc_13":{"displayName":"13 Disc","stackSize":1},"music_disc_blocks":{"displayName":"Blocks Disc","stackSize":1},"music_disc_cat":{"displayName":"Cat Disc","stackSize":1},"music_disc_chirp":{"displayName":"Chirp Disc","stackSize":1},"music_disc_far":{"displayName":"Far Disc","stackSize":1},"music_disc_mall":{"displayName":"Mall Disc","stackSize":1},"music_disc_mellohi":{"displayName":"Mellohi Disc","stackSize":1},"music_disc_otherside":{"displayName":"Music Disc","stackSize":1},"music_disc_pigstep":{"displayName":"Music Disc","stackSize":1},"music_disc_stal":{"displayName":"Stal Disc","stackSize":1},"music_disc_strad":{"displayName":"Strad Disc","stackSize":1},"music_disc_wait":{"displayName":"Wait Disc","stackSize":1},"music_disc_ward":{"displayName":"Ward Disc","stackSize":1},"mutton":{"displayName":"Raw Mutton","stackSize":64},"mycelium":{"displayName":"Mycelium","stackSize":64},"name_tag":{"displayName":"Name Tag","stackSize":64},"nautilus_shell":{"displayName":"Nautilus Shell","stackSize":64},"nether_brick":{"displayName":"Nether Brick","stackSize":64},"nether_brick_fence":{"displayName":"Nether Brick Fence","stackSize":64},"nether_brick_slab":{"displayName":"Nether Brick Slab","stackSize":64},"nether_brick_stairs":{"displayName":"Nether Brick Stairs","stackSize":64},"nether_brick_wall":{"displayName":"Nether Brick Wall","stackSize":64},"nether_bricks":{"displayName":"Nether Bricks","stackSize":64},"nether_gold_ore":{"displayName":"Nether Gold Ore","stackSize":64},"nether_quartz_ore":{"displayName":"Nether Quartz Ore","stackSize":64},"nether_sprouts":{"displayName":"Nether Sprouts","stackSize":64},"nether_star":{"displayName":"Nether Star","stackSize":64},"nether_wart":{"displayName":"Nether Wart","stackSize":64},"nether_wart_block":{"displayName":"Nether Wart Block","stackSize":64},"netherite_axe":{"displayName":"Netherite Axe","stackSize":1},"netherite_block":{"displayName":"Block of Netherite","stackSize":64},"netherite_boots":{"displayName":"Netherite Boots","stackSize":1},"netherite_chestplate":{"displayName":"Netherite Chestplate","stackSize":1},"netherite_helmet":{"displayName":"Netherite Helmet","stackSize":1},"netherite_hoe":{"displayName":"Netherite Hoe","stackSize":1},"netherite_ingot":{"displayName":"Netherite Ingot","stackSize":64},"netherite_leggings":{"displayName":"Netherite Leggings","stackSize":1},"netherite_pickaxe":{"displayName":"Netherite Pickaxe","stackSize":1},"netherite_scrap":{"displayName":"Netherite Scrap","stackSize":64},"netherite_shovel":{"displayName":"Netherite Shovel","stackSize":1},"netherite_sword":{"displayName":"Netherite Sword","stackSize":1},"netherrack":{"displayName":"Netherrack","stackSize":64},"note_block":{"displayName":"Note Block","stackSize":64},"oak_boat":{"displayName":"Oak Boat","stackSize":1},"oak_button":{"displayName":"Oak Button","stackSize":64},"oak_door":{"displayName":"Oak Door","stackSize":64},"oak_fence":{"displayName":"Oak Fence","stackSize":64},"oak_fence_gate":{"displayName":"Oak Fence Gate","stackSize":64},"oak_leaves":{"displayName":"Oak Leaves","stackSize":64},"oak_log":{"displayName":"Oak Log","stackSize":64},"oak_planks":{"displayName":"Oak Planks","stackSize":64},"oak_pressure_plate":{"displayName":"Oak Pressure Plate","stackSize":64},"oak_sapling":{"displayName":"Oak Sapling","stackSize":64},"oak_sign":{"displayName":"Oak Sign","stackSize":16},"oak_slab":{"displayName":"Oak Slab","stackSize":64},"oak_stairs":{"displayName":"Oak Stairs","stackSize":64},"oak_trapdoor":{"displayName":"Oak Trapdoor","stackSize":64},"oak_wood":{"displayName":"Oak Wood","stackSize":64},"observer":{"displayName":"Observer","stackSize":64},"obsidian":{"displayName":"Obsidian","stackSize":64},"ocelot_spawn_egg":{"displayName":"Ocelot Spawn Egg","stackSize":64},"orange_banner":{"displayName":"Orange Banner","stackSize":16},"orange_bed":{"displayName":"Orange Bed","stackSize":1},"orange_candle":{"displayName":"Orange Candle","stackSize":64},"orange_carpet":{"displayName":"Orange Carpet","stackSize":64},"orange_concrete":{"displayName":"Orange Concrete","stackSize":64},"orange_concrete_powder":{"displayName":"Orange Concrete Powder","stackSize":64},"orange_dye":{"displayName":"Orange Dye","stackSize":64},"orange_glazed_terracotta":{"displayName":"Orange Glazed Terracotta","stackSize":64},"orange_shulker_box":{"displayName":"Orange Shulker Box","stackSize":1},"orange_stained_glass":{"displayName":"Orange Stained Glass","stackSize":64},"orange_stained_glass_pane":{"displayName":"Orange Stained Glass Pane","stackSize":64},"orange_terracotta":{"displayName":"Orange Terracotta","stackSize":64},"orange_tulip":{"displayName":"Orange Tulip","stackSize":64},"orange_wool":{"displayName":"Orange Wool","stackSize":64},"oxeye_daisy":{"displayName":"Oxeye Daisy","stackSize":64},"oxidized_copper":{"displayName":"Oxidized Copper","stackSize":64},"oxidized_cut_copper":{"displayName":"Oxidized Cut Copper","stackSize":64},"oxidized_cut_copper_slab":{"displayName":"Oxidized Cut Copper Slab","stackSize":64},"oxidized_cut_copper_stairs":{"displayName":"Oxidized Cut Copper Stairs","stackSize":64},"packed_ice":{"displayName":"Packed Ice","stackSize":64},"painting":{"displayName":"Painting","stackSize":64},"panda_spawn_egg":{"displayName":"Panda Spawn Egg","stackSize":64},"paper":{"displayName":"Paper","stackSize":64},"parrot_spawn_egg":{"displayName":"Parrot Spawn Egg","stackSize":64},"peony":{"displayName":"Peony","stackSize":64},"petrified_oak_slab":{"displayName":"Petrified Oak Slab","stackSize":64},"phantom_membrane":{"displayName":"Phantom Membrane","stackSize":64},"phantom_spawn_egg":{"displayName":"Phantom Spawn Egg","stackSize":64},"pig_spawn_egg":{"displayName":"Pig Spawn Egg","stackSize":64},"piglin_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"piglin_brute_spawn_egg":{"displayName":"Piglin Brute Spawn Egg","stackSize":64},"piglin_spawn_egg":{"displayName":"Piglin Spawn Egg","stackSize":64},"pillager_spawn_egg":{"displayName":"Pillager Spawn Egg","stackSize":64},"pink_banner":{"displayName":"Pink Banner","stackSize":16},"pink_bed":{"displayName":"Pink Bed","stackSize":1},"pink_candle":{"displayName":"Pink Candle","stackSize":64},"pink_carpet":{"displayName":"Pink Carpet","stackSize":64},"pink_concrete":{"displayName":"Pink Concrete","stackSize":64},"pink_concrete_powder":{"displayName":"Pink Concrete Powder","stackSize":64},"pink_dye":{"displayName":"Pink Dye","stackSize":64},"pink_glazed_terracotta":{"displayName":"Pink Glazed Terracotta","stackSize":64},"pink_shulker_box":{"displayName":"Pink Shulker Box","stackSize":1},"pink_stained_glass":{"displayName":"Pink Stained Glass","stackSize":64},"pink_stained_glass_pane":{"displayName":"Pink Stained Glass Pane","stackSize":64},"pink_terracotta":{"displayName":"Pink Terracotta","stackSize":64},"pink_tulip":{"displayName":"Pink Tulip","stackSize":64},"pink_wool":{"displayName":"Pink Wool","stackSize":64},"piston":{"displayName":"Piston","stackSize":64},"player_head":{"displayName":"Player Head","stackSize":64},"podzol":{"displayName":"Podzol","stackSize":64},"pointed_dripstone":{"displayName":"Pointed Dripstone","stackSize":64},"poisonous_potato":{"displayName":"Poisonous Potato","stackSize":64},"polar_bear_spawn_egg":{"displayName":"Polar Bear Spawn Egg","stackSize":64},"polished_andesite":{"displayName":"Polished Andesite","stackSize":64},"polished_andesite_slab":{"displayName":"Polished Andesite Slab","stackSize":64},"polished_andesite_stairs":{"displayName":"Polished Andesite Stairs","stackSize":64},"polished_basalt":{"displayName":"Polished Basalt","stackSize":64},"polished_blackstone":{"displayName":"Polished Blackstone","stackSize":64},"polished_blackstone_brick_slab":{"displayName":"Polished Blackstone Brick Slab","stackSize":64},"polished_blackstone_brick_stairs":{"displayName":"Polished Blackstone Brick Stairs","stackSize":64},"polished_blackstone_brick_wall":{"displayName":"Polished Blackstone Brick Wall","stackSize":64},"polished_blackstone_bricks":{"displayName":"Polished Blackstone Bricks","stackSize":64},"polished_blackstone_button":{"displayName":"Polished Blackstone Button","stackSize":64},"polished_blackstone_pressure_plate":{"displayName":"Polished Blackstone Pressure Plate","stackSize":64},"polished_blackstone_slab":{"displayName":"Polished Blackstone Slab","stackSize":64},"polished_blackstone_stairs":{"displayName":"Polished Blackstone Stairs","stackSize":64},"polished_blackstone_wall":{"displayName":"Polished Blackstone Wall","stackSize":64},"polished_deepslate":{"displayName":"Polished Deepslate","stackSize":64},"polished_deepslate_slab":{"displayName":"Polished Deepslate Slab","stackSize":64},"polished_deepslate_stairs":{"displayName":"Polished Deepslate Stairs","stackSize":64},"polished_deepslate_wall":{"displayName":"Polished Deepslate Wall","stackSize":64},"polished_diorite":{"displayName":"Polished Diorite","stackSize":64},"polished_diorite_slab":{"displayName":"Polished Diorite Slab","stackSize":64},"polished_diorite_stairs":{"displayName":"Polished Diorite Stairs","stackSize":64},"polished_granite":{"displayName":"Polished Granite","stackSize":64},"polished_granite_slab":{"displayName":"Polished Granite Slab","stackSize":64},"polished_granite_stairs":{"displayName":"Polished Granite Stairs","stackSize":64},"popped_chorus_fruit":{"displayName":"Popped Chorus Fruit","stackSize":64},"poppy":{"displayName":"Poppy","stackSize":64},"porkchop":{"displayName":"Raw Porkchop","stackSize":64},"potato":{"displayName":"Potato","stackSize":64},"potion":{"displayName":"Potion","stackSize":1},"powder_snow_bucket":{"displayName":"Powder Snow Bucket","stackSize":1},"powered_rail":{"displayName":"Powered Rail","stackSize":64},"prismarine":{"displayName":"Prismarine","stackSize":64},"prismarine_brick_slab":{"displayName":"Prismarine Brick Slab","stackSize":64},"prismarine_brick_stairs":{"displayName":"Prismarine Brick Stairs","stackSize":64},"prismarine_bricks":{"displayName":"Prismarine Bricks","stackSize":64},"prismarine_crystals":{"displayName":"Prismarine Crystals","stackSize":64},"prismarine_shard":{"displayName":"Prismarine Shard","stackSize":64},"prismarine_slab":{"displayName":"Prismarine Slab","stackSize":64},"prismarine_stairs":{"displayName":"Prismarine Stairs","stackSize":64},"prismarine_wall":{"displayName":"Prismarine Wall","stackSize":64},"pufferfish":{"displayName":"Pufferfish","stackSize":64},"pufferfish_bucket":{"displayName":"Bucket of Pufferfish","stackSize":1},"pufferfish_spawn_egg":{"displayName":"Pufferfish Spawn Egg","stackSize":64},"pumpkin":{"displayName":"Pumpkin","stackSize":64},"pumpkin_pie":{"displayName":"Pumpkin Pie","stackSize":64},"pumpkin_seeds":{"displayName":"Pumpkin Seeds","stackSize":64},"purple_banner":{"displayName":"Purple Banner","stackSize":16},"purple_bed":{"displayName":"Purple Bed","stackSize":1},"purple_candle":{"displayName":"Purple Candle","stackSize":64},"purple_carpet":{"displayName":"Purple Carpet","stackSize":64},"purple_concrete":{"displayName":"Purple Concrete","stackSize":64},"purple_concrete_powder":{"displayName":"Purple Concrete Powder","stackSize":64},"purple_dye":{"displayName":"Purple Dye","stackSize":64},"purple_glazed_terracotta":{"displayName":"Purple Glazed Terracotta","stackSize":64},"purple_shulker_box":{"displayName":"Purple Shulker Box","stackSize":1},"purple_stained_glass":{"displayName":"Purple Stained Glass","stackSize":64},"purple_stained_glass_pane":{"displayName":"Purple Stained Glass Pane","stackSize":64},"purple_terracotta":{"displayName":"Purple Terracotta","stackSize":64},"purple_wool":{"displayName":"Purple Wool","stackSize":64},"purpur_block":{"displayName":"Purpur Block","stackSize":64},"purpur_pillar":{"displayName":"Purpur Pillar","stackSize":64},"purpur_slab":{"displayName":"Purpur Slab","stackSize":64},"purpur_stairs":{"displayName":"Purpur Stairs","stackSize":64},"quartz":{"displayName":"Nether Quartz","stackSize":64},"quartz_block":{"displayName":"Block of Quartz","stackSize":64},"quartz_bricks":{"displayName":"Quartz Bricks","stackSize":64},"quartz_pillar":{"displayName":"Quartz Pillar","stackSize":64},"quartz_slab":{"displayName":"Quartz Slab","stackSize":64},"quartz_stairs":{"displayName":"Quartz Stairs","stackSize":64},"rabbit":{"displayName":"Raw Rabbit","stackSize":64},"rabbit_foot":{"displayName":"Rabbit\u0027s Foot","stackSize":64},"rabbit_hide":{"displayName":"Rabbit Hide","stackSize":64},"rabbit_spawn_egg":{"displayName":"Rabbit Spawn Egg","stackSize":64},"rabbit_stew":{"displayName":"Rabbit Stew","stackSize":1},"rail":{"displayName":"Rail","stackSize":64},"ravager_spawn_egg":{"displayName":"Ravager Spawn Egg","stackSize":64},"raw_copper":{"displayName":"Raw Copper","stackSize":64},"raw_copper_block":{"displayName":"Block of Raw Copper","stackSize":64},"raw_gold":{"displayName":"Raw Gold","stackSize":64},"raw_gold_block":{"displayName":"Block of Raw Gold","stackSize":64},"raw_iron":{"displayName":"Raw Iron","stackSize":64},"raw_iron_block":{"displayName":"Block of Raw Iron","stackSize":64},"red_banner":{"displayName":"Red Banner","stackSize":16},"red_bed":{"displayName":"Red Bed","stackSize":1},"red_candle":{"displayName":"Red Candle","stackSize":64},"red_carpet":{"displayName":"Red Carpet","stackSize":64},"red_concrete":{"displayName":"Red Concrete","stackSize":64},"red_concrete_powder":{"displayName":"Red Concrete Powder","stackSize":64},"red_dye":{"displayName":"Red Dye","stackSize":64},"red_glazed_terracotta":{"displayName":"Red Glazed Terracotta","stackSize":64},"red_mushroom":{"displayName":"Red Mushroom","stackSize":64},"red_mushroom_block":{"displayName":"Red Mushroom Block","stackSize":64},"red_nether_brick_slab":{"displayName":"Red Nether Brick Slab","stackSize":64},"red_nether_brick_stairs":{"displayName":"Red Nether Brick Stairs","stackSize":64},"red_nether_brick_wall":{"displayName":"Red Nether Brick Wall","stackSize":64},"red_nether_bricks":{"displayName":"Red Nether Bricks","stackSize":64},"red_sand":{"displayName":"Red Sand","stackSize":64},"red_sandstone":{"displayName":"Red Sandstone","stackSize":64},"red_sandstone_slab":{"displayName":"Red Sandstone Slab","stackSize":64},"red_sandstone_stairs":{"displayName":"Red Sandstone Stairs","stackSize":64},"red_sandstone_wall":{"displayName":"Red Sandstone Wall","stackSize":64},"red_shulker_box":{"displayName":"Red Shulker Box","stackSize":1},"red_stained_glass":{"displayName":"Red Stained Glass","stackSize":64},"red_stained_glass_pane":{"displayName":"Red Stained Glass Pane","stackSize":64},"red_terracotta":{"displayName":"Red Terracotta","stackSize":64},"red_tulip":{"displayName":"Red Tulip","stackSize":64},"red_wool":{"displayName":"Red Wool","stackSize":64},"redstone":{"displayName":"Redstone Dust","stackSize":64},"redstone_block":{"displayName":"Block of Redstone","stackSize":64},"redstone_lamp":{"displayName":"Redstone Lamp","stackSize":64},"redstone_ore":{"displayName":"Redstone Ore","stackSize":64},"redstone_torch":{"displayName":"Redstone Torch","stackSize":64},"repeater":{"displayName":"Redstone Repeater","stackSize":64},"repeating_command_block":{"displayName":"Repeating Command Block","stackSize":64},"respawn_anchor":{"displayName":"Respawn Anchor","stackSize":64},"rooted_dirt":{"displayName":"Rooted Dirt","stackSize":64},"rose_bush":{"displayName":"Rose Bush","stackSize":64},"rotten_flesh":{"displayName":"Rotten Flesh","stackSize":64},"saddle":{"displayName":"Saddle","stackSize":1},"salmon":{"displayName":"Raw Salmon","stackSize":64},"salmon_bucket":{"displayName":"Bucket of Salmon","stackSize":1},"salmon_spawn_egg":{"displayName":"Salmon Spawn Egg","stackSize":64},"sand":{"displayName":"Sand","stackSize":64},"sandstone":{"displayName":"Sandstone","stackSize":64},"sandstone_slab":{"displayName":"Sandstone Slab","stackSize":64},"sandstone_stairs":{"displayName":"Sandstone Stairs","stackSize":64},"sandstone_wall":{"displayName":"Sandstone Wall","stackSize":64},"scaffolding":{"displayName":"Scaffolding","stackSize":64},"sculk_sensor":{"displayName":"Sculk Sensor","stackSize":64},"scute":{"displayName":"Scute","stackSize":64},"sea_lantern":{"displayName":"Sea Lantern","stackSize":64},"sea_pickle":{"displayName":"Sea Pickle","stackSize":64},"seagrass":{"displayName":"Seagrass","stackSize":64},"shears":{"displayName":"Shears","stackSize":1},"sheep_spawn_egg":{"displayName":"Sheep Spawn Egg","stackSize":64},"shield":{"displayName":"Shield","stackSize":1},"shroomlight":{"displayName":"Shroomlight","stackSize":64},"shulker_box":{"displayName":"Shulker Box","stackSize":1},"shulker_shell":{"displayName":"Shulker Shell","stackSize":64},"shulker_spawn_egg":{"displayName":"Shulker Spawn Egg","stackSize":64},"silverfish_spawn_egg":{"displayName":"Silverfish Spawn Egg","stackSize":64},"skeleton_horse_spawn_egg":{"displayName":"Skeleton Horse Spawn Egg","stackSize":64},"skeleton_skull":{"displayName":"Skeleton Skull","stackSize":64},"skeleton_spawn_egg":{"displayName":"Skeleton Spawn Egg","stackSize":64},"skull_banner_pattern":{"displayName":"Banner Pattern","stackSize":1},"slime_ball":{"displayName":"Slimeball","stackSize":64},"slime_block":{"displayName":"Slime Block","stackSize":64},"slime_spawn_egg":{"displayName":"Slime Spawn Egg","stackSize":64},"small_amethyst_bud":{"displayName":"Small Amethyst Bud","stackSize":64},"small_dripleaf":{"displayName":"Small Dripleaf","stackSize":64},"smithing_table":{"displayName":"Smithing Table","stackSize":64},"smoker":{"displayName":"Smoker","stackSize":64},"smooth_basalt":{"displayName":"Smooth Basalt","stackSize":64},"smooth_quartz":{"displayName":"Smooth Quartz Block","stackSize":64},"smooth_quartz_slab":{"displayName":"Smooth Quartz Slab","stackSize":64},"smooth_quartz_stairs":{"displayName":"Smooth Quartz Stairs","stackSize":64},"smooth_red_sandstone":{"displayName":"Smooth Red Sandstone","stackSize":64},"smooth_red_sandstone_slab":{"displayName":"Smooth Red Sandstone Slab","stackSize":64},"smooth_red_sandstone_stairs":{"displayName":"Smooth Red Sandstone Stairs","stackSize":64},"smooth_sandstone":{"displayName":"Smooth Sandstone","stackSize":64},"smooth_sandstone_slab":{"displayName":"Smooth Sandstone Slab","stackSize":64},"smooth_sandstone_stairs":{"displayName":"Smooth Sandstone Stairs","stackSize":64},"smooth_stone":{"displayName":"Smooth Stone","stackSize":64},"smooth_stone_slab":{"displayName":"Smooth Stone Slab","stackSize":64},"snow":{"displayName":"Snow","stackSize":64},"snow_block":{"displayName":"Snow Block","stackSize":64},"snowball":{"displayName":"Snowball","stackSize":16},"soul_campfire":{"displayName":"Soul Campfire","stackSize":64},"soul_lantern":{"displayName":"Soul Lantern","stackSize":64},"soul_sand":{"displayName":"Soul Sand","stackSize":64},"soul_soil":{"displayName":"Soul Soil","stackSize":64},"soul_torch":{"displayName":"Soul Torch","stackSize":64},"spawner":{"displayName":"Spawner","stackSize":64},"spectral_arrow":{"displayName":"Spectral Arrow","stackSize":64},"spider_eye":{"displayName":"Spider Eye","stackSize":64},"spider_spawn_egg":{"displayName":"Spider Spawn Egg","stackSize":64},"splash_potion":{"displayName":"Splash Potion","stackSize":1},"sponge":{"displayName":"Sponge","stackSize":64},"spore_blossom":{"displayName":"Spore Blossom","stackSize":64},"spruce_boat":{"displayName":"Spruce Boat","stackSize":1},"spruce_button":{"displayName":"Spruce Button","stackSize":64},"spruce_door":{"displayName":"Spruce Door","stackSize":64},"spruce_fence":{"displayName":"Spruce Fence","stackSize":64},"spruce_fence_gate":{"displayName":"Spruce Fence Gate","stackSize":64},"spruce_leaves":{"displayName":"Spruce Leaves","stackSize":64},"spruce_log":{"displayName":"Spruce Log","stackSize":64},"spruce_planks":{"displayName":"Spruce Planks","stackSize":64},"spruce_pressure_plate":{"displayName":"Spruce Pressure Plate","stackSize":64},"spruce_sapling":{"displayName":"Spruce Sapling","stackSize":64},"spruce_sign":{"displayName":"Spruce Sign","stackSize":16},"spruce_slab":{"displayName":"Spruce Slab","stackSize":64},"spruce_stairs":{"displayName":"Spruce Stairs","stackSize":64},"spruce_trapdoor":{"displayName":"Spruce Trapdoor","stackSize":64},"spruce_wood":{"displayName":"Spruce Wood","stackSize":64},"spyglass":{"displayName":"Spyglass","stackSize":1},"squid_spawn_egg":{"displayName":"Squid Spawn Egg","stackSize":64},"stick":{"displayName":"Stick","stackSize":64},"sticky_piston":{"displayName":"Sticky Piston","stackSize":64},"stone":{"displayName":"Stone","stackSize":64},"stone_axe":{"displayName":"Stone Axe","stackSize":1},"stone_brick_slab":{"displayName":"Stone Brick Slab","stackSize":64},"stone_brick_stairs":{"displayName":"Stone Brick Stairs","stackSize":64},"stone_brick_wall":{"displayName":"Stone Brick Wall","stackSize":64},"stone_bricks":{"displayName":"Stone Bricks","stackSize":64},"stone_button":{"displayName":"Stone Button","stackSize":64},"stone_hoe":{"displayName":"Stone Hoe","stackSize":1},"stone_pickaxe":{"displayName":"Stone Pickaxe","stackSize":1},"stone_pressure_plate":{"displayName":"Stone Pressure Plate","stackSize":64},"stone_shovel":{"displayName":"Stone Shovel","stackSize":1},"stone_slab":{"displayName":"Stone Slab","stackSize":64},"stone_stairs":{"displayName":"Stone Stairs","stackSize":64},"stone_sword":{"displayName":"Stone Sword","stackSize":1},"stonecutter":{"displayName":"Stonecutter","stackSize":64},"stray_spawn_egg":{"displayName":"Stray Spawn Egg","stackSize":64},"strider_spawn_egg":{"displayName":"Strider Spawn Egg","stackSize":64},"string":{"displayName":"String","stackSize":64},"stripped_acacia_log":{"displayName":"Stripped Acacia Log","stackSize":64},"stripped_acacia_wood":{"displayName":"Stripped Acacia Wood","stackSize":64},"stripped_birch_log":{"displayName":"Stripped Birch Log","stackSize":64},"stripped_birch_wood":{"displayName":"Stripped Birch Wood","stackSize":64},"stripped_crimson_hyphae":{"displayName":"Stripped Crimson Hyphae","stackSize":64},"stripped_crimson_stem":{"displayName":"Stripped Crimson Stem","stackSize":64},"stripped_dark_oak_log":{"displayName":"Stripped Dark Oak Log","stackSize":64},"stripped_dark_oak_wood":{"displayName":"Stripped Dark Oak Wood","stackSize":64},"stripped_jungle_log":{"displayName":"Stripped Jungle Log","stackSize":64},"stripped_jungle_wood":{"displayName":"Stripped Jungle Wood","stackSize":64},"stripped_oak_log":{"displayName":"Stripped Oak Log","stackSize":64},"stripped_oak_wood":{"displayName":"Stripped Oak Wood","stackSize":64},"stripped_spruce_log":{"displayName":"Stripped Spruce Log","stackSize":64},"stripped_spruce_wood":{"displayName":"Stripped Spruce Wood","stackSize":64},"stripped_warped_hyphae":{"displayName":"Stripped Warped Hyphae","stackSize":64},"stripped_warped_stem":{"displayName":"Stripped Warped Stem","stackSize":64},"structure_block":{"displayName":"Structure Block","stackSize":64},"structure_void":{"displayName":"Structure Void","stackSize":64},"sugar":{"displayName":"Sugar","stackSize":64},"sugar_cane":{"displayName":"Sugar Cane","stackSize":64},"sunflower":{"displayName":"Sunflower","stackSize":64},"suspicious_stew":{"displayName":"Suspicious Stew","stackSize":1},"sweet_berries":{"displayName":"Sweet Berries","stackSize":64},"tall_grass":{"displayName":"Tall Grass","stackSize":64},"target":{"displayName":"Target","stackSize":64},"terracotta":{"displayName":"Terracotta","stackSize":64},"tinted_glass":{"displayName":"Tinted Glass","stackSize":64},"tipped_arrow":{"displayName":"Tipped Arrow","stackSize":64},"tnt":{"displayName":"TNT","stackSize":64},"tnt_minecart":{"displayName":"Minecart with TNT","stackSize":1},"torch":{"displayName":"Torch","stackSize":64},"totem_of_undying":{"displayName":"Totem of Undying","stackSize":1},"trader_llama_spawn_egg":{"displayName":"Trader Llama Spawn Egg","stackSize":64},"trapped_chest":{"displayName":"Trapped Chest","stackSize":64},"trident":{"displayName":"Trident","stackSize":1},"tripwire_hook":{"displayName":"Tripwire Hook","stackSize":64},"tropical_fish":{"displayName":"Tropical Fish","stackSize":64},"tropical_fish_bucket":{"displayName":"Bucket of Tropical Fish","stackSize":1},"tropical_fish_spawn_egg":{"displayName":"Tropical Fish Spawn Egg","stackSize":64},"tube_coral":{"displayName":"Tube Coral","stackSize":64},"tube_coral_block":{"displayName":"Tube Coral Block","stackSize":64},"tube_coral_fan":{"displayName":"Tube Coral Fan","stackSize":64},"tuff":{"displayName":"Tuff","stackSize":64},"turtle_egg":{"displayName":"Turtle Egg","stackSize":64},"turtle_helmet":{"displayName":"Turtle Shell","stackSize":1},"turtle_spawn_egg":{"displayName":"Turtle Spawn Egg","stackSize":64},"twisting_vines":{"displayName":"Twisting Vines","stackSize":64},"vex_spawn_egg":{"displayName":"Vex Spawn Egg","stackSize":64},"villager_spawn_egg":{"displayName":"Villager Spawn Egg","stackSize":64},"vindicator_spawn_egg":{"displayName":"Vindicator Spawn Egg","stackSize":64},"vine":{"displayName":"Vines","stackSize":64},"wandering_trader_spawn_egg":{"displayName":"Wandering Trader Spawn Egg","stackSize":64},"warped_button":{"displayName":"Warped Button","stackSize":64},"warped_door":{"displayName":"Warped Door","stackSize":64},"warped_fence":{"displayName":"Warped Fence","stackSize":64},"warped_fence_gate":{"displayName":"Warped Fence Gate","stackSize":64},"warped_fungus":{"displayName":"Warped Fungus","stackSize":64},"warped_fungus_on_a_stick":{"displayName":"Warped Fungus on a Stick","stackSize":64},"warped_hyphae":{"displayName":"Warped Hyphae","stackSize":64},"warped_nylium":{"displayName":"Warped Nylium","stackSize":64},"warped_planks":{"displayName":"Warped Planks","stackSize":64},"warped_pressure_plate":{"displayName":"Warped Pressure Plate","stackSize":64},"warped_roots":{"displayName":"Warped Roots","stackSize":64},"warped_sign":{"displayName":"Warped Sign","stackSize":16},"warped_slab":{"displayName":"Warped Slab","stackSize":64},"warped_stairs":{"displayName":"Warped Stairs","stackSize":64},"warped_stem":{"displayName":"Warped Stem","stackSize":64},"warped_trapdoor":{"displayName":"Warped Trapdoor","stackSize":64},"warped_wart_block":{"displayName":"Warped Wart Block","stackSize":64},"water_bucket":{"displayName":"Water Bucket","stackSize":1},"waxed_copper_block":{"displayName":"Waxed Block of Copper","stackSize":64},"waxed_cut_copper":{"displayName":"Waxed Cut Copper","stackSize":64},"waxed_cut_copper_slab":{"displayName":"Waxed Cut Copper Slab","stackSize":64},"waxed_cut_copper_stairs":{"displayName":"Waxed Cut Copper Stairs","stackSize":64},"waxed_exposed_copper":{"displayName":"Waxed Exposed Copper","stackSize":64},"waxed_exposed_cut_copper":{"displayName":"Waxed Exposed Cut Copper","stackSize":64},"waxed_exposed_cut_copper_slab":{"displayName":"Waxed Exposed Cut Copper Slab","stackSize":64},"waxed_exposed_cut_copper_stairs":{"displayName":"Waxed Exposed Cut Copper Stairs","stackSize":64},"waxed_oxidized_copper":{"displayName":"Waxed Oxidized Copper","stackSize":64},"waxed_oxidized_cut_copper":{"displayName":"Waxed Oxidized Cut Copper","stackSize":64},"waxed_oxidized_cut_copper_slab":{"displayName":"Waxed Oxidized Cut Copper Slab","stackSize":64},"waxed_oxidized_cut_copper_stairs":{"displayName":"Waxed Oxidized Cut Copper Stairs","stackSize":64},"waxed_weathered_copper":{"displayName":"Waxed Weathered Copper","stackSize":64},"waxed_weathered_cut_copper":{"displayName":"Waxed Weathered Cut Copper","stackSize":64},"waxed_weathered_cut_copper_slab":{"displayName":"Waxed Weathered Cut Copper Slab","stackSize":64},"waxed_weathered_cut_copper_stairs":{"displayName":"Waxed Weathered Cut Copper Stairs","stackSize":64},"weathered_copper":{"displayName":"Weathered Copper","stackSize":64},"weathered_cut_copper":{"displayName":"Weathered Cut Copper","stackSize":64},"weathered_cut_copper_slab":{"displayName":"Weathered Cut Copper Slab","stackSize":64},"weathered_cut_copper_stairs":{"displayName":"Weathered Cut Copper Stairs","stackSize":64},"weeping_vines":{"displayName":"Weeping Vines","stackSize":64},"wet_sponge":{"displayName":"Wet Sponge","stackSize":64},"wheat":{"displayName":"Wheat","stackSize":64},"wheat_seeds":{"displayName":"Wheat Seeds","stackSize":64},"white_banner":{"displayName":"White Banner","stackSize":16},"white_bed":{"displayName":"White Bed","stackSize":1},"white_candle":{"displayName":"White Candle","stackSize":64},"white_carpet":{"displayName":"White Carpet","stackSize":64},"white_concrete":{"displayName":"White Concrete","stackSize":64},"white_concrete_powder":{"displayName":"White Concrete Powder","stackSize":64},"white_dye":{"displayName":"White Dye","stackSize":64},"white_glazed_terracotta":{"displayName":"White Glazed Terracotta","stackSize":64},"white_shulker_box":{"displayName":"White Shulker Box","stackSize":1},"white_stained_glass":{"displayName":"White Stained Glass","stackSize":64},"white_stained_glass_pane":{"displayName":"White Stained Glass Pane","stackSize":64},"white_terracotta":{"displayName":"White Terracotta","stackSize":64},"white_tulip":{"displayName":"White Tulip","stackSize":64},"white_wool":{"displayName":"White Wool","stackSize":64},"witch_spawn_egg":{"displayName":"Witch Spawn Egg","stackSize":64},"wither_rose":{"displayName":"Wither Rose","stackSize":64},"wither_skeleton_skull":{"displayName":"Wither Skeleton Skull","stackSize":64},"wither_skeleton_spawn_egg":{"displayName":"Wither Skeleton Spawn Egg","stackSize":64},"wolf_spawn_egg":{"displayName":"Wolf Spawn Egg","stackSize":64},"wooden_axe":{"displayName":"Wooden Axe","stackSize":1},"wooden_hoe":{"displayName":"Wooden Hoe","stackSize":1},"wooden_pickaxe":{"displayName":"Wooden Pickaxe","stackSize":1},"wooden_shovel":{"displayName":"Wooden Shovel","stackSize":1},"wooden_sword":{"displayName":"Wooden Sword","stackSize":1},"writable_book":{"displayName":"Book and Quill","stackSize":1},"written_book":{"displayName":"Written Book","stackSize":16},"yellow_banner":{"displayName":"Yellow Banner","stackSize":16},"yellow_bed":{"displayName":"Yellow Bed","stackSize":1},"yellow_candle":{"displayName":"Yellow Candle","stackSize":64},"yellow_carpet":{"displayName":"Yellow Carpet","stackSize":64},"yellow_concrete":{"displayName":"Yellow Concrete","stackSize":64},"yellow_concrete_powder":{"displayName":"Yellow Concrete Powder","stackSize":64},"yellow_dye":{"displayName":"Yellow Dye","stackSize":64},"yellow_glazed_terracotta":{"displayName":"Yellow Glazed Terracotta","stackSize":64},"yellow_shulker_box":{"displayName":"Yellow Shulker Box","stackSize":1},"yellow_stained_glass":{"displayName":"Yellow Stained Glass","stackSize":64},"yellow_stained_glass_pane":{"displayName":"Yellow Stained Glass Pane","stackSize":64},"yellow_terracotta":{"displayName":"Yellow Terracotta","stackSize":64},"yellow_wool":{"displayName":"Yellow Wool","stackSize":64},"zoglin_spawn_egg":{"displayName":"Zoglin Spawn Egg","stackSize":64},"zombie_head":{"displayName":"Zombie Head","stackSize":64},"zombie_horse_spawn_egg":{"displayName":"Zombie Horse Spawn Egg","stackSize":64},"zombie_spawn_egg":{"displayName":"Zombie Spawn Egg","stackSize":64},"zombie_villager_spawn_egg":{"displayName":"Zombie Villager Spawn Egg","stackSize":64},"zombified_piglin_spawn_egg":{"displayName":"Zombified Piglin Spawn Egg","stackSize":64}}')

initialize()
if __name__ == "__main__":
    main()
