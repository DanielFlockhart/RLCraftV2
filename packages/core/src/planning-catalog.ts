// Snapshot of the progression teacher. See tests/planning_test.py.
export const knowledge = {
 "recipes": {
  "oak_planks": [
   4,
   {
    "oak_log": 1
   },
   false
  ],
  "crafting_table": [
   1,
   {
    "oak_planks": 4
   },
   false
  ],
  "stick": [
   4,
   {
    "oak_planks": 2
   },
   false
  ],
  "wooden_pickaxe": [
   1,
   {
    "oak_planks": 3,
    "stick": 2
   },
   true
  ],
  "stone_pickaxe": [
   1,
   {
    "cobblestone": 3,
    "stick": 2
   },
   true
  ],
  "furnace": [
   1,
   {
    "cobblestone": 8
   },
   true
  ],
  "iron_pickaxe": [
   1,
   {
    "iron_ingot": 3,
    "stick": 2
   },
   true
  ],
  "iron_ingot": [
   1,
   {
    "raw_iron": 1,
    "coal": 1,
    "furnace": 1
   },
   false
  ],
  "iron_sword": [
   1,
   {
    "iron_ingot": 2,
    "stick": 1
   },
   true
  ],
  "shield": [
   1,
   {
    "oak_planks": 6,
    "iron_ingot": 1
   },
   true
  ],
  "iron_chestplate": [
   1,
   {
    "iron_ingot": 8
   },
   true
  ],
  "white_bed": [
   1,
   {
    "white_wool": 3,
    "oak_planks": 3
   },
   true
  ],
  "bucket": [
   1,
   {
    "iron_ingot": 3
   },
   true
  ],
  "water_bucket": [
   1,
   {
    "bucket": 1
   },
   false
  ],
  "lava_bucket": [
   1,
   {
    "bucket": 1
   },
   false
  ],
  "flint_and_steel": [
   1,
   {
    "iron_ingot": 1,
    "flint": 1
   },
   false
  ],
  "diamond_pickaxe": [
   1,
   {
    "diamond": 3,
    "stick": 2
   },
   true
  ],
  "golden_boots": [
   1,
   {
    "gold_ingot": 4
   },
   true
  ],
  "blaze_powder": [
   2,
   {
    "blaze_rod": 1
   },
   false
  ],
  "ender_eye": [
   1,
   {
    "ender_pearl": 1,
    "blaze_powder": 1
   },
   false
  ],
  "bow": [
   1,
   {
    "stick": 3,
    "string": 3
   },
   true
  ],
  "arrow": [
   4,
   {
    "flint": 1,
    "stick": 1,
    "feather": 1
   },
   true
  ],
  "carved_pumpkin": [
   1,
   {
    "pumpkin": 1,
    "shears": 1
   },
   false
  ],
  "shears": [
   1,
   {
    "iron_ingot": 2
   },
   false
  ],
  "end_crystal": [
   1,
   {
    "glass": 7,
    "ender_eye": 1,
    "ghast_tear": 1
   },
   true
  ],
  "spruce_planks": [
   4,
   {
    "spruce_log": 1
   },
   false
  ],
  "birch_planks": [
   4,
   {
    "birch_log": 1
   },
   false
  ],
  "jungle_planks": [
   4,
   {
    "jungle_log": 1
   },
   false
  ],
  "acacia_planks": [
   4,
   {
    "acacia_log": 1
   },
   false
  ],
  "dark_oak_planks": [
   4,
   {
    "dark_oak_log": 1
   },
   false
  ],
  "crimson_planks": [
   4,
   {
    "crimson_stem": 1
   },
   false
  ],
  "warped_planks": [
   4,
   {
    "warped_stem": 1
   },
   false
  ]
 },
 "route": [
  "wood",
  "table",
  "stone-pick",
  "furnace",
  "iron",
  "see-portal",
  "enter-nether",
  "fortress",
  "rods-six",
  "powder",
  "pearl",
  "eye",
  "stronghold",
  "portal-room",
  "active-end-portal",
  "enter-end",
  "destroy-crystals",
  "kill-dragon",
  "credits",
  "return-end"
 ],
 "milestones": {
  "wood": {
   "title": "Obtain wood",
   "requires": {
    "oak_log": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "oak_log",
      "spruce_log",
      "birch_log",
      "jungle_log",
      "acacia_log",
      "dark_oak_log",
      "oak_wood",
      "spruce_wood",
      "birch_wood",
      "jungle_wood",
      "acacia_wood",
      "dark_oak_wood",
      "crimson_stem",
      "warped_stem"
     ],
     "count": 1
    }
   ]
  },
  "planks": {
   "title": "Obtain planks",
   "requires": {
    "oak_planks": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "oak_planks",
      "spruce_planks",
      "birch_planks",
      "jungle_planks",
      "acacia_planks",
      "dark_oak_planks",
      "crimson_planks",
      "warped_planks"
     ],
     "count": 1
    }
   ]
  },
  "craft-planks": {
   "title": "Craft planks",
   "requires": {
    "oak_log": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "crafted",
     "names": [
      "oak_planks",
      "spruce_planks",
      "birch_planks",
      "jungle_planks",
      "acacia_planks",
      "dark_oak_planks",
      "crimson_planks",
      "warped_planks"
     ],
     "count": 1
    }
   ]
  },
  "table": {
   "title": "Obtain a crafting table",
   "requires": {
    "crafting_table": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "crafting_table"
     ],
     "count": 1
    }
   ]
  },
  "use-table": {
   "title": "Open a crafting table",
   "requires": {
    "crafting_table": 1
   },
   "rules": [
    {
     "kind": "window",
     "type": "crafting"
    }
   ]
  },
  "sticks": {
   "title": "Obtain sticks",
   "requires": {
    "stick": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "stick"
     ],
     "count": 1
    }
   ]
  },
  "wood-pick": {
   "title": "Obtain a wooden pickaxe",
   "requires": {
    "wooden_pickaxe": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "wooden_pickaxe"
     ],
     "count": 1
    }
   ]
  },
  "mine-stone": {
   "title": "Mine stone-tier material",
   "requires": {
    "wooden_pickaxe": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "mined",
     "names": [
      "stone",
      "cobblestone",
      "deepslate",
      "cobbled_deepslate"
     ],
     "count": 1
    }
   ]
  },
  "stone-material": {
   "title": "Hold 11 stone-tier blocks",
   "requires": {
    "cobblestone": 11
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "cobblestone",
      "cobbled_deepslate"
     ],
     "count": 11
    }
   ]
  },
  "stone-pick": {
   "title": "Obtain a stone pickaxe",
   "requires": {
    "stone_pickaxe": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "stone_pickaxe"
     ],
     "count": 1
    },
    {
     "kind": "advancement",
     "id": "minecraft:story/upgrade_tools"
    }
   ]
  },
  "furnace": {
   "title": "Obtain a furnace",
   "requires": {
    "furnace": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "furnace"
     ],
     "count": 1
    }
   ]
  },
  "open-furnace": {
   "title": "Open a furnace",
   "requires": {
    "furnace": 1
   },
   "rules": [
    {
     "kind": "window",
     "type": "furnace"
    }
   ]
  },
  "fuel": {
   "title": "Obtain smelting fuel",
   "requires": {
    "coal": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "coal",
      "charcoal"
     ],
     "count": 1
    }
   ]
  },
  "raw-iron": {
   "title": "Obtain raw iron",
   "requires": {
    "raw_iron": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "raw_iron"
     ],
     "count": 1
    }
   ]
  },
  "iron": {
   "title": "Obtain four iron ingots",
   "requires": {
    "iron_ingot": 4
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "iron_ingot"
     ],
     "count": 4
    }
   ]
  },
  "food": {
   "title": "Obtain food",
   "requires": {
    "bread": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "bread",
      "apple",
      "baked_potato",
      "cooked_beef",
      "cooked_porkchop",
      "cooked_chicken",
      "cooked_mutton",
      "cooked_cod",
      "cooked_salmon",
      "carrot",
      "potato",
      "sweet_berries",
      "glow_berries",
      "melon_slice",
      "beetroot",
      "mushroom_stew",
      "rabbit_stew",
      "beetroot_soup",
      "dried_kelp",
      "porkchop",
      "beef",
      "chicken",
      "mutton",
      "rabbit",
      "cooked_rabbit",
      "cod",
      "salmon",
      "tropical_fish",
      "pufferfish",
      "rotten_flesh",
      "spider_eye",
      "poisonous_potato",
      "cookie",
      "pumpkin_pie",
      "golden_carrot",
      "golden_apple",
      "enchanted_golden_apple",
      "suspicious_stew"
     ],
     "count": 1
    }
   ]
  },
  "eat": {
   "title": "Eat food",
   "requires": {
    "bread": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "used",
     "names": [
      "bread",
      "apple",
      "cooked_beef",
      "cooked_porkchop",
      "cooked_chicken",
      "baked_potato",
      "carrot",
      "golden_carrot"
     ],
     "count": 1
    }
   ]
  },
  "weapon": {
   "title": "Obtain a conventional melee weapon",
   "requires": {
    "wooden_sword": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "wooden_sword",
      "stone_sword",
      "iron_sword",
      "golden_sword",
      "diamond_sword",
      "netherite_sword",
      "wooden_axe",
      "stone_axe",
      "iron_axe",
      "golden_axe",
      "diamond_axe",
      "netherite_axe",
      "trident"
     ],
     "count": 1
    }
   ]
  },
  "shield": {
   "title": "Obtain a shield",
   "requires": {
    "shield": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "shield"
     ],
     "count": 1
    }
   ]
  },
  "armor": {
   "title": "Obtain iron chest armor",
   "requires": {
    "iron_chestplate": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "iron_chestplate"
     ],
     "count": 1
    },
    {
     "kind": "advancement",
     "id": "minecraft:story/obtain_armor"
    }
   ]
  },
  "blocks": {
   "title": "Hold building blocks",
   "requires": {
    "cobblestone": 64
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "cobblestone",
      "cobbled_deepslate",
      "dirt",
      "netherrack",
      "end_stone"
     ],
     "count": 64
    }
   ]
  },
  "bed": {
   "title": "Obtain a bed",
   "requires": {
    "white_bed": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "suffix": "_bed",
     "count": 1
    }
   ]
  },
  "spawn": {
   "title": "Sleep in the Overworld",
   "requires": {
    "white_bed": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:adventure/sleep_in_bed"
    }
   ]
  },
  "bucket": {
   "title": "Obtain a bucket",
   "requires": {
    "bucket": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "bucket",
      "water_bucket",
      "lava_bucket"
     ],
     "count": 1
    }
   ]
  },
  "water": {
   "title": "Obtain a water bucket",
   "requires": {
    "water_bucket": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "water_bucket"
     ],
     "count": 1
    }
   ]
  },
  "lava": {
   "title": "Obtain a lava bucket",
   "requires": {
    "lava_bucket": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "lava_bucket"
     ],
     "count": 1
    }
   ]
  },
  "flint": {
   "title": "Obtain flint",
   "requires": {
    "flint": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "flint"
     ],
     "count": 1
    }
   ]
  },
  "igniter": {
   "title": "Obtain a portal igniter",
   "requires": {
    "flint_and_steel": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "flint_and_steel",
      "fire_charge"
     ],
     "count": 1
    }
   ]
  },
  "diamond": {
   "title": "Obtain three diamonds (mining alternative)",
   "requires": {
    "diamond": 3
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "diamond"
     ],
     "count": 3
    }
   ]
  },
  "diamond-pick": {
   "title": "Obtain an obsidian-capable pickaxe",
   "requires": {
    "diamond_pickaxe": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "diamond_pickaxe",
      "netherite_pickaxe"
     ],
     "count": 1
    }
   ]
  },
  "obsidian": {
   "title": "Hold ten obsidian (mining/loot alternative)",
   "requires": {
    "obsidian": 10
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "obsidian"
     ],
     "count": 10
    }
   ]
  },
  "see-portal": {
   "title": "Observe an active Nether portal",
   "requires": {
    "obsidian": 10,
    "flint_and_steel": 1
   },
   "rules": [
    {
     "kind": "block",
     "names": [
      "nether_portal"
     ]
    }
   ]
  },
  "enter-nether": {
   "title": "Enter the Nether",
   "requires": {},
   "rules": [
    {
     "kind": "dimension",
     "name": "the_nether"
    },
    {
     "kind": "advancement",
     "id": "minecraft:story/enter_the_nether"
    }
   ]
  },
  "gold-armor": {
   "title": "Obtain gold armor for piglin safety",
   "requires": {
    "golden_boots": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "golden_boots",
      "golden_helmet",
      "golden_chestplate",
      "golden_leggings"
     ],
     "count": 1
    }
   ]
  },
  "fortress": {
   "title": "Reach a Nether fortress",
   "requires": {},
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:nether/find_fortress"
    }
   ]
  },
  "blaze-seen": {
   "title": "Observe a blaze spawner",
   "requires": {},
   "rules": [
    {
     "kind": "server-event",
     "event": "blaze-seen"
    }
   ]
  },
  "kill-blaze": {
   "title": "Kill a blaze",
   "requires": {
    "iron_sword": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "killed",
     "names": [
      "blaze"
     ],
     "count": 1
    }
   ]
  },
  "rod": {
   "title": "Obtain a blaze rod",
   "requires": {
    "blaze_rod": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "blaze_rod"
     ],
     "count": 1
    },
    {
     "kind": "advancement",
     "id": "minecraft:nether/obtain_blaze_rod"
    }
   ]
  },
  "rods-six": {
   "title": "Hold six blaze rods",
   "requires": {
    "blaze_rod": 6
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "blaze_rod"
     ],
     "count": 6
    }
   ]
  },
  "powder": {
   "title": "Obtain blaze powder",
   "requires": {
    "blaze_powder": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "blaze_powder"
     ],
     "count": 1
    }
   ]
  },
  "craft-powder": {
   "title": "Craft blaze powder",
   "requires": {
    "blaze_rod": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "crafted",
     "names": [
      "blaze_powder"
     ],
     "count": 1
    }
   ]
  },
  "return-overworld": {
   "title": "Return to the Overworld",
   "requires": {},
   "rules": [
    {
     "kind": "dimension",
     "name": "overworld_after_nether"
    }
   ]
  },
  "kill-enderman": {
   "title": "Kill an Enderman (hunting route)",
   "requires": {
    "iron_sword": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "killed",
     "names": [
      "enderman"
     ],
     "count": 1
    }
   ]
  },
  "gold": {
   "title": "Obtain gold ingots (bartering route)",
   "requires": {
    "gold_ingot": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "gold_ingot"
     ],
     "count": 1
    }
   ]
  },
  "barter": {
   "title": "Confirm a piglin barter",
   "requires": {
    "gold_ingot": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:nether/distract_piglin"
    }
   ]
  },
  "cleric": {
   "title": "Open a villager trade menu (cleric route)",
   "requires": {},
   "rules": [
    {
     "kind": "window",
     "type": "merchant"
    }
   ]
  },
  "trade": {
   "title": "Complete a villager trade",
   "requires": {
    "emerald": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:adventure/trade"
    }
   ]
  },
  "pearl": {
   "title": "Obtain an Ender pearl",
   "requires": {
    "ender_pearl": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "ender_pearl"
     ],
     "count": 1
    }
   ]
  },
  "pearls-twelve": {
   "title": "Hold twelve Ender pearls",
   "requires": {
    "ender_pearl": 12
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "ender_pearl"
     ],
     "count": 12
    }
   ]
  },
  "eye": {
   "title": "Obtain an Eye of Ender",
   "requires": {
    "ender_eye": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "ender_eye"
     ],
     "count": 1
    }
   ]
  },
  "craft-eye": {
   "title": "Craft an Eye of Ender",
   "requires": {
    "ender_pearl": 1,
    "blaze_powder": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "crafted",
     "names": [
      "ender_eye"
     ],
     "count": 1
    }
   ]
  },
  "eyes-twelve": {
   "title": "Hold twelve Eyes of Ender",
   "requires": {
    "ender_eye": 12
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "ender_eye"
     ],
     "count": 12
    }
   ]
  },
  "throw-eye": {
   "title": "Use an Eye of Ender for navigation",
   "requires": {
    "ender_eye": 1
   },
   "rules": [
    {
     "kind": "statistic",
     "category": "used",
     "names": [
      "ender_eye"
     ],
     "count": 1
    }
   ]
  },
  "stronghold": {
   "title": "Reach a stronghold",
   "requires": {
    "ender_eye": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:story/follow_ender_eye"
    }
   ]
  },
  "portal-room": {
   "title": "Observe End portal frames",
   "requires": {},
   "rules": [
    {
     "kind": "block",
     "names": [
      "end_portal_frame"
     ]
    }
   ]
  },
  "insert-eye": {
   "title": "Observe a filled End portal frame",
   "requires": {
    "ender_eye": 1
   },
   "rules": [
    {
     "kind": "block",
     "names": [
      "end_portal_frame"
     ],
     "properties": {
      "eye": "true"
     }
    }
   ]
  },
  "active-end-portal": {
   "title": "Observe an active End portal",
   "requires": {
    "ender_eye": 12
   },
   "rules": [
    {
     "kind": "block",
     "names": [
      "end_portal"
     ]
    }
   ]
  },
  "enter-end": {
   "title": "Enter the End",
   "requires": {},
   "rules": [
    {
     "kind": "dimension",
     "name": "the_end"
    },
    {
     "kind": "advancement",
     "id": "minecraft:story/enter_the_end"
    }
   ]
  },
  "reach-island": {
   "title": "Reach the main End island",
   "requires": {
    "cobblestone": 16
   },
   "rules": [
    {
     "kind": "block",
     "names": [
      "end_stone"
     ]
    }
   ]
  },
  "bow": {
   "title": "Obtain a bow (ranged route)",
   "requires": {
    "bow": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "bow",
      "crossbow"
     ],
     "count": 1
    }
   ]
  },
  "arrows": {
   "title": "Obtain ammunition",
   "requires": {
    "arrow": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "arrow",
      "spectral_arrow",
      "tipped_arrow"
     ],
     "count": 1
    }
   ]
  },
  "pumpkin": {
   "title": "Obtain carved pumpkin (optional)",
   "requires": {
    "carved_pumpkin": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "carved_pumpkin"
     ],
     "count": 1
    }
   ]
  },
  "crystal": {
   "title": "Observe an End crystal",
   "requires": {},
   "rules": [
    {
     "kind": "server-event",
     "event": "crystal"
    }
   ]
  },
  "destroy-crystals": {
   "title": "Destroy healing End crystals",
   "requires": {
    "bow": 1,
    "arrow": 8
   },
   "rules": [
    {
     "kind": "server-event",
     "event": "destroy-crystals"
    }
   ]
  },
  "fight-dragon": {
   "title": "Damage the Ender Dragon",
   "requires": {
    "iron_sword": 1
   },
   "rules": [
    {
     "kind": "server-event",
     "event": "fight-dragon"
    },
    {
     "kind": "advancement",
     "id": "minecraft:end/kill_dragon"
    },
    {
     "kind": "statistic",
     "category": "killed",
     "names": [
      "ender_dragon"
     ],
     "count": 1
    }
   ]
  },
  "bed-fight": {
   "title": "Prepare beds for explosive combat (alternative)",
   "requires": {
    "white_bed": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "suffix": "_bed",
     "count": 1
    },
    {
     "kind": "statistic",
     "category": "used",
     "names": [
      "white_bed",
      "red_bed",
      "blue_bed",
      "black_bed",
      "yellow_bed",
      "green_bed",
      "pink_bed",
      "orange_bed",
      "purple_bed",
      "cyan_bed",
      "light_blue_bed",
      "light_gray_bed",
      "gray_bed",
      "lime_bed",
      "brown_bed",
      "magenta_bed"
     ],
     "count": 1
    }
   ]
  },
  "kill-dragon": {
   "title": "Receive Ender Dragon kill credit",
   "requires": {
    "iron_sword": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:end/kill_dragon"
    },
    {
     "kind": "statistic",
     "category": "killed",
     "names": [
      "ender_dragon"
     ],
     "count": 1
    }
   ]
  },
  "exit-portal": {
   "title": "Observe the active End exit portal",
   "requires": {},
   "rules": [
    {
     "kind": "block",
     "names": [
      "end_portal"
     ]
    }
   ]
  },
  "credits": {
   "title": "Trigger the End completion/credits event",
   "requires": {},
   "rules": [
    {
     "kind": "credits"
    }
   ]
  },
  "return-end": {
   "title": "Return from the End via the completion route",
   "requires": {},
   "rules": [
    {
     "kind": "end-return"
    }
   ]
  },
  "egg": {
   "title": "Obtain the dragon egg (not required)",
   "requires": {
    "dragon_egg": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "dragon_egg"
     ],
     "count": 1
    }
   ]
  },
  "gateway": {
   "title": "Use an End gateway (not required)",
   "requires": {
    "ender_pearl": 1
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:end/enter_end_gateway"
    }
   ]
  },
  "city": {
   "title": "Reach an End city (not required)",
   "requires": {},
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:end/find_end_city"
    }
   ]
  },
  "elytra": {
   "title": "Obtain elytra (not required)",
   "requires": {
    "elytra": 1
   },
   "rules": [
    {
     "kind": "inventory",
     "items": [
      "elytra"
     ],
     "count": 1
    },
    {
     "kind": "advancement",
     "id": "minecraft:end/elytra"
    }
   ]
  },
  "respawn-dragon": {
   "title": "Respawn the dragon (not required)",
   "requires": {
    "end_crystal": 4
   },
   "rules": [
    {
     "kind": "advancement",
     "id": "minecraft:end/respawn_dragon"
    }
   ]
  }
 }
} as const;
