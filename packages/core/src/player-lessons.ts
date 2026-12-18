import { moduleExercise } from "./skill-sampling.ts";
import type { NetworkId, SkillSession, Operation } from "./phase3.js";
import { travelCode } from "./travel-lessons.ts";

// Module, followed by seven observable objectives in fixture order.
export const courses = {
  "3E": [
    "Hand crafting|Convert a log|Match planks to wood|Make sticks|Build a crafting table|Craft torches|Make buttons|Batch two logs",
    "Workstations|Craft bowls at a table|Approach a distant table|Find a table behind a screen|Turn to a side table|Craft a furnace|Craft a chest|Craft a barrel",
    "Equipment|Wooden pickaxe|Stone pickaxe|Iron pickaxe|Stone axe|Iron shovel|Bucket|Shears",
    "Supplies|Bake bread|Build ladders|Craft a boat|Build a campfire|Make fences|Make a gate|Glass bottles",
    "Resource management|Use the last two planks|Keep spare planks|Use charcoal for torches|Find ingredients among clutter|Make eight sticks|Make two furnaces|Craft a requested chest from eight planks",
    "Production chains|Logs to pickaxe|Craft and place a table then make bowls|Replace a worn axe|Logs to storage|Wheat to hay and back to bread|Logs to boat and torches|Make a bucket and a tool",
  ],
  "3F": [
    "Placement|Ground block|Raised planks|Glass beside stone|Close placement|Approach a site|Turn to place|Move around a screen",
    "Precision|Attach to a side|Place overhead|Fill a corner|Extend an edge|Under a low ceiling|Align adjacent blocks|Reach behind a pillar",
    "Functional blocks|Crafting table|Furnace|Chest|Torch|Wall ladder|Fence|Gate between posts",
    "Structures|Straight row|Pillar|Two-storey wall|Corner wall|Platform|Ascending steps|Enclosure with entrance",
    "Crossings|Bridge a trench|Cross water|Raised walkway|Hillside steps|Narrow crossing|Extend an unfinished bridge|Span uneven banks",
    "Adaptive builds|Repair a wall|Finish a platform|Build around a column|Build a shelter with roof|Use an exact allowance|Alternate materials|Build a work area",
  ],
  "3G": [
    "Equipment|Select a hotbar tool|Equip from storage slots|Replace a worn tool|Select food|Find a lone tool|Ignore similar tools|Switch tools in sequence",
    "Retrieval|Withdraw from a chest|Withdraw from a barrel|Split a stack|Take a full stack|Search mixed stock|Reach distant storage|Retrieve from two boxes",
    "Storage|Deposit supplies|Split a deposit|Keep a reserve|Sort two items|Fill the last free slot|Transfer between containers|Store and recover",
    "Smelting|Iron|Copper|Gold|Cook beef|Make glass|Make stone|Produce charcoal",
    "Furnace operation|Fuel with charcoal|Fuel before loading|Smelt a batch|Wait for food|Refuel with planks|Collect in portions|Operate two furnaces",
    "Processing chains|Retrieve and smelt|Store an ingot|Prepare stored food|Process two materials|Use limited fuel|Resume after retrieving fuel|Complete a glass order",
  ],
  "3H": [
    "Consumption|Eat an apple|Eat two portions|Select bread|Switch after a bite|Leave a partial stack|Eat at near-full hunger|Recover deep hunger",
    "Block interaction|Open a door|Open a gate|Raise a trapdoor|Power a lever|Press a button|Open a crafting table|Open storage",
    "Context|Choose the right gate|Reach a screened control|Open then close|Power switches in order|Reach a distant button|Approach from the side|Operate a gate and switch",
    "Water sources|Scoop nearby water|Reach a distant pool|Shallow basin|Elevated source|Pour a decoy flow then scoop the separate source|Confined pool|Equip the empty bucket",
    "Water placement|Ground water|Fill a trench|Raised basin|Channel a flow|Extinguish fire|Cover magma|Descend via water",
    "Water sequences|Relocate a source|Recover poured water|Refill at another pool|Drain two pools|Cross a channel and collect|Extinguish and recover|Collect, relocate and recover",
  ],
  "3I": [
    "Water escape|Wade ashore|Deep crossing|Surface under a shelf|Raised bank|Restricted outlet|Swim a covered channel|Reach dry high ground",
    "Terrain escape|Step from a pit|Find the opening|Descend a ledge|Narrow exit|Uneven ground|Blocked exit|Climb out after a drop",
    "Hazards|Avoid magma|Avoid fire|Skirt lava|Avoid cactus|Cross a gap|Avoid two hazards|Reach roofed cover",
    "Hunger|Small deficit|Choose filling food|Locate food on hotbar|Retrieve food from inventory|Eat twice|Use limited food|Keep spare portions",
    "Health recovery|Recover minor damage|Recover severe damage|Eat before healing|Eat after leaving a pit|Wait in safety|Regain several hearts|Heal and retain food",
    "Emergencies|Escape then eat|Leave water and heal|Eat beyond magma|Find obstructed shelter|Move between meals|Cross successive dangers|Escape, eat and stabilise",
  ],
  "3J": [
    "Pickup|Collect nearby|Pursue a distant drop|Search sideways|Turn around|Random heading|Close in on a drop|Collect a stack",
    "Visual search|Sweep the horizon|Partial view|Search a corner|Search behind cover|Raised item|Lower item|Scan a cluttered room",
    "Detours|Wall|Doorway|Narrow passage|Offset opening|Platform|Shallow pit|Staggered walls",
    "Selection|Requested resource|Similar drops|Ignore clutter|Mixed stacks|Exact quota|Two scattered drops|Competing objectives",
    "Terrain|Wade for an item|Step uphill|Edge recovery|Confined pickup|Search foliage|Avoid hot ground|Recover a displaced stack",
    "Reacquisition|Turn away after sighting|Return to a sighting|Follow drifting loot|Search opposite areas|Reacquire past a wall|Collect in sequence|Complete a supply list",
  ],
  "3K": [
    "Acquisition|Face a cow|Turn to a sheep|Track a roaming animal|Approach from distance|Raised animal|Look around a screen|Reacquire after turning",
    "Milking|Equip a bucket|Approach and milk|Follow a cow|Choose among cows|Milk inside a pen|Ignore other species|Fill two buckets",
    "Shearing|Equip shears|Approach a sheep|Collect any wool colour|Follow a sheep|Recover wool|Switch after shearing|Shear two sheep",
    "Feeding|Select wheat|Feed a cow|Feed a sheep|Feed a pig|Feed a chicken|Choose among species|Feed two animals",
    "Animal handling|Approach a pen|Attract a cow|Lead a sheep|Open a pen|Select a pig|Lead a cow away from sheep|Regain proximity",
    "Mixed interactions|Locate and equip|Shear and gather|Milk then feed|Switch equipment|Work inside a pen|Milk then shear|Feed, milk and gather wool",
  ],
  "3L": [
    "Launch|Oak boat|Launch from shore|Shallow launch|Deep launch|Narrow slip|Turn toward water|Reposition to launch",
    "Boarding|Board nearby|Approach a boat|Board from water|Board from land|Offset boarding|Obstructed approach|Dismount and reboard",
    "Steering|Move off|Stop at a marker|Straight crossing|Turn left|Reverse|Correct heading|Reach two markers",
    "Navigation|Narrow channel|Bend|Round an island|Avoid a pier|Squeeze through a gap|Slalom|Opposite bank",
    "Landing|Beach a boat|Dock between posts|Step onto land|Climb a raised bank|Reboard at destination|Correct an approach|Return to the start",
    "Journeys|Launch and cross|Out and back|Route around obstacles|Two stops|Dock in a cove|Interrupt and resume|Complete a round trip",
  ],
} as const;
export type PlayerStage = keyof typeof courses;
export function playerStage(id: NetworkId) {
  const key = id.slice(0, 2) as PlayerStage;
  return key in courses ? key : undefined;
}
type Track = Pick<SkillSession, "network" | "generalist">;
export const playerLength = 48;
export function playerModules(id: NetworkId) {
  return courses[playerStage(id)!].map((row) => row.split("|")[0]);
}
export function playerNames(s: Track) {
  const rows = courses[playerStage(s.network)!];
  return Array.from({ length: playerLength }, (_, i) => {
    const k = i,
      [title, ...names] = rows[Math.floor(k / 8)].split("|");
    return (
      travelCode(k) +
      " " +
      (k % 8 === 7
        ? (i === playerLength - 1 ? "Comprehensive" : title) + " examination"
        : names[k % 8])
    );
  });
}
export function playerExercise(
  s: Track & Pick<SkillSession, "step" | "mixed">,
  ordinal: number,
  seed: number,
) {
  return moduleExercise(s.step, ordinal, seed, 8, playerLength / 8, s.mixed);
}
export const playerOperations: Record<PlayerStage, Operation[]> = {
  "3E": ["craft", "equip", "place"],
  "3F": ["equip", "place"],
  "3G": ["equip", "retrieve", "store", "load", "fuel", "collect"],
  "3H": ["equip", "consume", "activate", "fill", "pour"],
  "3I": ["equip", "consume"],
  "3J": [],
  "3K": ["equip", "interact", "activate"],
  "3L": ["launch", "mount", "dismount"],
};
export function playerTicks(id: NetworkId) {
  return id.startsWith("3G")
    ? 600
    : id.startsWith("3I") || id.startsWith("3L")
      ? 500
      : 300;
}
