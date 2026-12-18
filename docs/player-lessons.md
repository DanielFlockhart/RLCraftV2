# Player skills 3E through 3L

Each stage has one generalist, six modules and 48 lessons. Each row below lists exercises 01 through 07 in order. Exercise 08 reviews the module. The last examination covers all 42 practical lessons.

## Running and reviewing

Use Full Run to qualify from any lesson. The default lesson gate is 80%. Examinations require 85% overall and final confirmation requires 75% per module. Each frozen exam panel covers seven or 42 exercises. Each promotion compares a rotating earlier champion on identical starts. Examination reviews also replay earlier module exams. A drop above ten percentage points blocks generalist promotion by default.

The existing skill endpoints accept a zero-based step. New sessions use `skillVersion: 2`. The controller sets this automatically. Generalists use the first network in the stage with `generalist: true`. Unversioned saved generalist runs and plans keep their historical four or eight lessons. Earlier qualifications remain separate.

The optional `lessonGenerations` list has one entry per step in the selected track. Training stays on each lesson until you choose **Next lesson**. Choose **Start mixed practice** at the last lesson to begin continuous practice. Both scored and held-out practice cycle through all 42 exercises. Frozen evaluations support up to 42 trials. The two-animal exercises limit 3K to 64 simultaneous agents.

## Scenario catalogue

### 3E Crafting

Each recipe requires a fresh output increase. Table recipes require alignment with the workstation. Intermediate products supply subsequent recipes.

| Module | Exercises in order |
| --- | --- |
| A. Hand crafting | Convert a log, Match planks to wood, Make sticks, Build a crafting table, Craft torches, Make buttons, Batch two logs |
| B. Workstations | Craft bowls at a table, Approach a distant table, Find a table behind a screen, Turn to a side table, Craft a furnace, Craft a chest, Craft a barrel |
| C. Equipment | Wooden pickaxe, Stone pickaxe, Iron pickaxe, Stone axe, Iron shovel, Bucket, Shears |
| D. Supplies | Bake bread, Build ladders, Craft a boat, Build a campfire, Make fences, Make a gate, Glass bottles |
| E. Resource management | Use the last two planks, Keep spare planks, Use charcoal for torches, Find ingredients among clutter, Make eight sticks, Make two furnaces, Craft a requested chest from eight planks |
| F. Production chains | Logs to pickaxe, Craft and place a table then make bowls, Replace a worn axe, Logs to storage, Wheat to hay and back to bread, Logs to boat and torches, Make a bucket and a tool |

### 3F Placement and construction

Every requested position must change to the specified block and consume the item. Side and overhead targets use the specified support face. Crossings require a return to the near bank and a safe traverse over the deck. The shelter needs a complete roof and an accessible interior.

| Module | Exercises in order |
| --- | --- |
| A. Placement | Ground block, Raised planks, Glass beside stone, Close placement, Approach a site, Turn to place, Move around a screen |
| B. Precision | Attach to a side, Place overhead, Fill a corner, Extend an edge, Under a low ceiling, Align adjacent blocks, Reach behind a pillar |
| C. Functional blocks | Crafting table, Furnace, Chest, Torch, Wall ladder, Fence, Gate between posts |
| D. Structures | Straight row, Pillar, Two-storey wall, Corner wall, Platform, Ascending steps, Enclosure with entrance |
| E. Crossings | Bridge a trench, Cross water, Raised walkway, Hillside steps, Narrow crossing, Extend an unfinished bridge, Span uneven banks |
| F. Adaptive builds | Repair a wall, Finish a platform, Build around a column, Build a shelter with roof, Use an exact allowance, Alternate materials, Build a work area |

### 3G Inventory, containers and smelting

Equipment lessons require the policy to select the requested hotbar slot. Check the held tool, both sides of each transfer, and output retrieved from the furnace. Allow time for each batch to finish.

| Module | Exercises in order |
| --- | --- |
| A. Equipment | Select a hotbar tool, Equip from storage slots, Replace a worn tool, Select food, Find a lone tool, Ignore similar tools, Switch tools in sequence |
| B. Retrieval | Withdraw from a chest, Withdraw from a barrel, Split a stack, Take a full stack, Search mixed stock, Reach distant storage, Retrieve from two boxes |
| C. Storage | Deposit supplies, Split a deposit, Keep a reserve, Sort two items, Fill the last free slot, Transfer between containers, Store and recover |
| D. Smelting | Iron, Copper, Gold, Cook beef, Make glass, Make stone, Produce charcoal |
| E. Furnace operation | Fuel with charcoal, Fuel before loading, Smelt a batch, Wait for food, Refuel with planks, Collect in portions, Operate two furnaces |
| F. Processing chains | Retrieve and smelt, Store an ingot, Prepare stored food, Process two materials, Use limited fuel, Resume after retrieving fuel, Complete a glass order |

### 3H Item, block and fluid use

Check real window or block state, changed hunger and consumed items, or a bucket exchange and the specified water state. Flow tasks check the destination too.

| Module | Exercises in order |
| --- | --- |
| A. Consumption | Eat an apple, Eat two portions, Select bread, Switch after a bite, Leave a partial stack, Eat at near-full hunger, Recover deep hunger |
| B. Block interaction | Open a door, Open a gate, Raise a trapdoor, Power a lever, Press a button, Open a crafting table, Open storage |
| C. Context | Choose the right gate, Reach a screened control, Open then close, Power switches in order, Reach a distant button, Approach from the side, Operate a gate and switch |
| D. Water sources | Scoop nearby water, Reach a distant pool, Shallow basin, Elevated source, Pour a decoy flow then scoop the separate source, Confined pool, Equip the empty bucket |
| E. Water placement | Ground water, Fill a trench, Raised basin, Channel a flow, Extinguish fire, Cover magma, Descend via water |
| F. Water sequences | Relocate a source, Recover poured water, Refill at another pool, Drain two pools, Cross a channel and collect, Extinguish and recover, Collect, relocate and recover |

### 3I Survival and recovery

Require contact with water on escape courses, a grounded arrival and no damage on marked safe routes. Recovery tracks hunger and health gains.

| Module | Exercises in order |
| --- | --- |
| A. Water escape | Wade ashore, Deep crossing, Surface under a shelf, Raised bank, Restricted outlet, Swim a covered channel, Reach dry high ground |
| B. Terrain escape | Step from a pit, Find the opening, Descend a ledge, Narrow exit, Uneven ground, Blocked exit, Climb out after a drop |
| C. Hazards | Avoid magma, Avoid fire, Skirt lava, Avoid cactus, Cross a gap, Avoid two hazards, Reach roofed cover |
| D. Hunger | Small deficit, Choose filling food, Locate food on hotbar, Retrieve food from inventory, Eat twice, Use limited food, Keep spare portions |
| E. Health recovery | Recover minor damage, Recover severe damage, Eat before healing, Eat after leaving a pit, Wait in safety, Regain several hearts, Heal and retain food |
| F. Emergencies | Escape then eat, Leave water and heal, Eat beyond magma, Find obstructed shelter, Move between meals, Cross successive dangers, Escape, eat and stabilise |

### 3J Local search and pickup

Search receives current sightings and the most recent visible position. Only gains above the starting inventory contribute to each item quota. D05 rejects surplus items. F06 requires new gains in order, while F07 accepts the full list in any order.

| Module | Exercises in order |
| --- | --- |
| A. Pickup | Collect nearby, Pursue a distant drop, Search sideways, Turn around, Random heading, Close in on a drop, Collect a stack |
| B. Visual search | Sweep the horizon, Partial view, Search a corner, Search behind cover, Raised item, Lower item, Scan a cluttered room |
| C. Detours | Wall, Doorway, Narrow passage, Offset opening, Platform, Shallow pit, Staggered walls |
| D. Selection | Requested resource, Similar drops, Ignore clutter, Mixed stacks, Exact quota, Two scattered drops, Competing objectives |
| E. Terrain | Wade for an item, Step uphill, Edge recovery, Confined pickup, Search foliage, Avoid hot ground, Recover a displaced stack |
| F. Reacquisition | Turn away after sighting, Return to a sighting, Follow drifting loot, Search opposite areas, Reacquire past a wall, Collect in sequence, Complete a supply list |

### 3K Entity interaction

Check sustained focus, consumed food, newly obtained milk or wool, or animal arrival near the lure destination. Shearing also requires tool wear. Leading requires at least three blocks of animal movement after the lure is held.

| Module | Exercises in order |
| --- | --- |
| A. Acquisition | Face a cow, Turn to a sheep, Track a roaming animal, Approach from distance, Raised animal, Look around a screen, Reacquire after turning |
| B. Milking | Equip a bucket, Approach and milk, Follow a cow, Choose among cows, Milk inside a pen, Ignore other species, Fill two buckets |
| C. Shearing | Equip shears, Approach a sheep, Collect any wool colour, Follow a sheep, Recover wool, Switch after shearing, Shear two sheep |
| D. Feeding | Select wheat, Feed a cow, Feed a sheep, Feed a pig, Feed a chicken, Choose among species, Feed two animals |
| E. Animal handling | Approach a pen, Attract a cow, Lead a sheep, Open a pen, Select a pig, Lead a cow away from sheep, Regain proximity |
| F. Mixed interactions | Locate and equip, Shear and gather, Milk then feed, Switch equipment, Work inside a pen, Milk then shear, Feed, milk and gather wool |

### 3L Boat traversal

Check the launched boat identity and mounted status. Route objectives require server-reported boat positions. Stopping requires two small consecutive displacements near the marker and reversing requires a block of confirmed backward progress. Landing tasks also require dismount and arrival on foot.

| Module | Exercises in order |
| --- | --- |
| A. Launch | Oak boat, Launch from shore, Shallow launch, Deep launch, Narrow slip, Turn toward water, Reposition to launch |
| B. Boarding | Board nearby, Approach a boat, Board from water, Board from land, Offset boarding, Obstructed approach, Dismount and reboard |
| C. Steering | Move off, Stop at a marker, Straight crossing, Turn left, Reverse, Correct heading, Reach two markers |
| D. Navigation | Narrow channel, Bend, Round an island, Avoid a pier, Squeeze through a gap, Slalom, Opposite bank |
| E. Landing | Beach a boat, Dock between posts, Step onto land, Climb a raised bank, Reboard at destination, Correct an approach, Return to the start |
| F. Journeys | Launch and cross, Out and back, Route around obstacles, Two stops, Dock in a cove, Interrupt and resume, Complete a round trip |

## Verification and deployment

Run `npm run viewer:build -- --no-install` and `npm run player:verify` for representative scripted actions on temporary Paper 1.18.1. This requires a prepared server, accepted EULA and Java 17. The verifier copies the server into a temporary directory, listens on loopback and uses the newly built plugin. It does not train a population. Use `npm run viewer:build` and restart the managed server during a maintenance window before training. The plugin adds initial drops, resets interactive blocks and reports mounted movement.

`interaction-trials.jsonl` records exercise, scenario seed, task ID and partition. `skill-results.jsonl` adds ordered goals, completed actions, progress, inventory changes and failure information. Performance separates practice and evaluation results. Seeds reproduce initial conditions. Animal movement and server timing can differ during play.

The trainer supplies recipe and transfer requests. Mineflayer performs inventory operations and the policy chooses when to interact, where to look and how to move. These bounded arenas do not measure unrestricted survival or recipe discovery.
