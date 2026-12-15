import { generalistIds } from "../../../packages/core/src/phase3.js";
import {
  baseState,
  contextWidth,
  inputRanges,
  legacyWidth,
  legacySchema,
  encodeSkillState,
  selectorLessons,
  selectorSchema,
  plannerSnapshot,
  terrain,
  type SkillState,
} from "../../../packages/core/src/skill-selector.js";

const goals: Record<string, string> = {
  wood: "acquire:oak_log",
  stone: "acquire:cobblestone",
  coal: "acquire:coal",
  planks: "prepare:oak_planks",
  sticks: "prepare:stick",
  iron: "acquire:raw_iron",
  tool: "prepare:stone_pickaxe",
  food: "EAT",
  supplies: "retrieve:oak_log",
  destination: "EXPLORE",
  safety: "SEEK_SAFETY",
  ore: "acquire:diamond",
  alignment: "world:inspect_end_arena",
  inspect: "acquire:coal",
  return: "world:reach_end_exit_portal",
  eyes: "prepare:ender_eye",
  workstation: "prepare:crafting_table",
  storage: "COMPLETE",
  equipment: "world:equip_gold_armor",
  ingot: "prepare:iron_ingot",
  passage: "world:reach_fortress",
  water: "prepare:water_bucket",
  wool: "acquire:white_wool",
  barrier: "world:build_nether_portal",
  crossing: "EXPLORE",
  boarding: "EXPLORE",
  cargo: "COMPLETE",
  milk: "acquire:bucket",
};

const choices = [
  "MINE",
  "AIM",
  "CRAFT",
  "RETRIEVE",
  "TRAVEL",
  "EXPLORE",
  "SMELT",
  "USE",
];
const candidates = [...new Set(Object.values(goals))];

// Vary the surroundings independently of the teaching target. Both members
// of a decision pair see the same background, including any missing channels.
export function selectorCurriculum() {
  const samples = [];
  let seed = 17927;
  const rand = () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  const int = (n: number) => Math.floor(rand() * n);
  const choose = <T>(items: T[]) => items[int(items.length)];
  const count = (n: number) => Array.from({ length: n });
  let interruption = 0;
  for (const lesson of selectorLessons) {
    const channel = lesson.channel;
    const variants =
      channel === "Goal families"
        ? 360
        : channel === "Interruptions"
          ? 24
          : channel
            ? 160
            : 48;
    // Reserve whole task/disruption combinations. Rotate the held-out
    // disruption between tasks so each event is still seen in training.
    const holdCombination =
      channel === "Interruptions" && interruption++ % 5 === 0;
    for (let variant = 0; variant < variants; variant++) {
      const heldOut =
        channel === "Interruptions"
          ? holdCombination
          : variant >= (variants * 5) / 6;
      const full = variant % 4 === 0;
      const sparse = variant % 4 === 1;
      const use = () => full || (!sparse && rand() < 0.68);
      const map = terrain(false);
      // Vary visibility and walls without changing the supporting floor.
      for (let i = 0; i < 125; i++) {
        if (i === 62 || i === 87) continue;
        if (rand() < 0.12) map[i] = -1;
        else if (i >= 50 && rand() < 0.14) map[i] = 1;
      }
      const inventory: Record<string, number> = { bread: 1, stick: int(5) };
      if (use())
        for (const k of [
          "crafting_table",
          "iron_ingot",
          "boat",
          "bucket",
          "cobblestone",
          "shears",
          "coal",
        ])
          if (rand() < 0.4) inventory[k] = 1 + int(4);
      const history = count(1 + int(8)).map(() =>
        plannerSnapshot(
          choose(choices),
          0,
          rand() * 0.4,
          int(32),
          10 + int(11),
          13 + int(8),
        ),
      );
      const background: SkillState = {
        ...baseState,
        health: 9 + int(12),
        food: 13 + int(8),
        air: 13 + int(8),
        inventory,
        locations: int(40),
        progress: rand(),
        localMap: use() ? map : undefined,
        forecast: use()
          ? {
              success: 0.5 + rand() * 0.5,
              risk: rand() * 0.45,
              seconds: 2 + rand() * 48,
            }
          : undefined,
        recentPlans: use() ? history : undefined,
        remembered: use()
          ? {
              resource: 1 + int(24),
              hazard: 9 + int(24),
              portal: 5 + int(40),
              incident: 6 + int(20),
              threat: 10 + int(20),
            }
          : undefined,
        seen: use()
          ? {
              other: 2 + int(24),
              villager: 3 + int(20),
              minecart: 2 + int(20),
              projectile: 16 + int(12),
            }
          : undefined,
      };
      // Include fresh starts with no prior exploration or supplies.
      if (sparse) {
        background.locations = 0;
        background.inventory = {};
      }
      const includeGoal = use();
      const confidence = 0.55 + rand() * 0.4;
      const alternate = choose(candidates);
      const unexpected = rand();
      const distance = 1 + int(28);
      const scale = 0.65 + rand() * 0.7;
      const vary = (values: Record<string, number>) =>
        Object.fromEntries(
          Object.entries(values).map(([key, d]) => [key, d * scale]),
        );
      for (const [step, expected] of lesson.steps) {
        let target = expected;
        const state: SkillState = {
          ...background,
          ...step,
          inventory: { ...background.inventory, ...step.inventory },
          seen: step.seen
            ? { ...background.seen, ...vary(step.seen) }
            : background.seen,
          remembered: step.remembered
            ? { ...background.remembered, ...vary(step.remembered) }
            : background.remembered,
        };
        const name = goals[step.objective];
        if (!step.goals && includeGoal && name) {
          state.goals =
            alternate === name
              ? { [name]: 1 }
              : { [name]: confidence, [alternate]: 1 - confidence };
        }
        if (step.recentPlans && background.recentPlans)
          state.recentPlans = [...history.slice(-7), ...step.recentPlans];
        if (step.localMap)
          state.localMap = map.map((v, i) => (i < 50 ? step.localMap![i] : v));
        if (step.forecast) {
          const risk =
            step.forecast.risk! > 0.7 ? 0.8 + rand() * 0.2 : rand() * 0.35;
          state.forecast = {
            risk,
            success: 1 - risk,
            seconds: 5 + rand() * 50,
          };
        }
        if (!channel) {
          // Chains are augmented with complete plans, distractors, competing
          // goals and mid-task interruptions. Never infer a proposal from a label.
          if (use()) state.proposed = proposals[step.objective];
          if (use() && !step.recall && !step.distance)
            state.distance = distance;
          if (step.objective === "wool") state.inventory.shears = 1;
          if (unexpected < 0.07) {
            state.threat = true;
            target = "3D.1";
          } else if (unexpected < 0.14) {
            state.burning = true;
            target = "3I.1";
          }
          if (state.food <= 12) target = "3I.1";
          if (step.objective === "wood") background.inventory.oak_log = 2;
          if (step.objective === "planks") background.inventory.oak_planks = 4;
        }
        samples.push({
          ...encodeSkillState(state),
          target,
          heldOut,
          channel: channel ?? "Integration",
          familyVariant: channel === "Goal families" ? variant : undefined,
        });
      }
    }
  }
  return {
    schema: selectorSchema,
    contextWidth,
    legacySchema,
    legacyWidth,
    inputRanges,
    catalogue: generalistIds,
    lessons: selectorLessons.length,
    samples,
  };
}

const proposals: Record<string, string[]> = {
  wood: ["MINE oak_log", "CRAFT oak_planks"],
  stone: ["MINE cobblestone"],
  planks: ["CRAFT oak_planks"],
  sticks: ["CRAFT stick"],
  tool: ["CRAFT stone_pickaxe"],
  destination: ["TRAVEL waypoint"],
  return: ["TRAVEL waypoint"],
  coal: ["MINE coal"],
  ore: ["MINE diamond"],
  iron: ["MINE raw_iron"],
  equipment: ["USE iron_pickaxe"],
  ingot: ["SMELT raw_iron"],
  passage: ["USE gate"],
  water: ["USE bucket"],
  eyes: ["CRAFT ender_eye"],
  supplies: ["RETRIEVE oak_log"],
  inspect: ["AIM coal"],
  alignment: ["AIM waypoint"],
  workstation: ["USE crafting_table"],
  food: ["USE bread"],
};
