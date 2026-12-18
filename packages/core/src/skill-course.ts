import { motorModules, motorNames, motorCode } from "./motor-lessons.ts";
import { travelModules, travelCode, travelNames } from "./travel-lessons.ts";
import {
  playerStage,
  playerModules,
  playerNames,
  playerTicks,
} from "./player-lessons.ts";
import {
  networkIds,
  phaseGeneralist,
  skillGeneralistIds,
  phase3Networks,
  type NetworkId,
  type SkillSession,
} from "./phase3.ts";

export const family = (id: NetworkId) =>
  networkIds.filter((n) => n.slice(0, 2) === id.slice(0, 2));
export const anchor = phaseGeneralist;
export const miningNames = [
  "Stationary target",
  "Random heading",
  "Elevation and pitch",
  "Turn and reacquire",
  "Variable distance",
  "Aim while moving",
  "Distractor blocks",
  "Similar materials",
  "Partial obstruction",
  "Around corners",
  "Ceiling and floor",
  "Approach from distance",
  "Local resource search",
  "Lost sight",
  "Choose a reachable target",
  "Targeting examination",
  "Hand gather logs",
  "Wooden pickaxe",
  "Coal",
  "Choose a tool for iron",
  "Wood and axes",
  "Loose terrain",
  "Clay and snow",
  "Stone variants",
  "Copper, iron and lapis",
  "Gold, redstone and emerald",
  "Diamond and deep ores",
  "Obsidian and ancient debris",
  "Nether and End",
  "Leaves, wool, webs and hay",
  "Tool loss and replacement",
  "Mining examination",
  "Two logs",
  "Cobblestone",
  "Coal drops",
  "Raw iron",
  "Horizontal veins",
  "Vertical veins",
  "Irregular veins",
  "Fell a tree",
  "Cliff deposits",
  "Buried resources",
  "Confined tunnel",
  "Underwater deposits",
  "Falling material",
  "Lava and ledges",
  "Scattered drops",
  "Comprehensive mining examination",
] as const;
export const miningCode = (step: number) =>
  "TME"[Math.floor(step / 16)] + String((step % 16) + 1).padStart(2, "0");
export function lessons(id: NetworkId, version = 2): string[] {
  if (version === 2 && playerStage(id))
    return playerNames({ network: id, generalist: true });
  switch (id.slice(0, 2)) {
    case "3A":
      return motorNames.map((name, i) => motorCode(i) + " " + name);
    case "3B":
      return travelNames.map((name, i) => travelCode(i) + " " + name);
    case "3C":
      return miningNames.map((s, i) => miningCode(i) + " " + s);
    default:
      return family(id).flatMap((n) =>
        phase3Networks[n].slice(1).map((s) => phase3Networks[n][0] + " / " + s),
      );
  }
}

type Track = Pick<
  SkillSession,
  "network" | "generalist" | "motorVersion" | "travelVersion" | "skillVersion"
>;

// Only new launches opt into the latest course. Unversioned history keeps its original numbering.
export function currentVersions(
  network: NetworkId,
): Pick<Track, "motorVersion" | "travelVersion" | "skillVersion"> {
  if (network.startsWith("3A")) return { motorVersion: 2 };
  if (network.startsWith("3B")) return { travelVersion: 2 };
  return playerStage(network) ? { skillVersion: 2 } : {};
}
export function currentCourse(track: Track) {
  const { motorVersion, travelVersion, skillVersion } = currentVersions(
    track.network,
  );
  return (
    (!motorVersion || track.motorVersion === motorVersion) &&
    (!travelVersion || track.travelVersion === travelVersion) &&
    (!skillVersion || track.skillVersion === skillVersion)
  );
}
export const defaultGate = 0.8;
export const defaultExamGate = 0.85;
export { defaultTolerance } from "./neat-review.ts";
export const skillAgentLimit = (id: NetworkId) =>
  id.startsWith("3K") ? 64 : 128;
export function skillTicks(id: NetworkId) {
  if (playerStage(id)) return playerTicks(id);
  return id.startsWith("3D") ? 240 : id.startsWith("3C") ? 400 : 300;
}
// Cache only the finite set of curriculum descriptors. No run history or weights are cached.
const courses = new Map<string, ReturnType<typeof describeCourse>>();
export function skillCourse(track: Track) {
  const key = [
    track.network,
    track.motorVersion ?? 1,
    track.travelVersion ?? 1,
    track.skillVersion ?? 1,
  ].join("/");
  let course = courses.get(key);
  if (!course) {
    course = describeCourse(track);
    courses.set(key, course);
  }
  return course;
}
function describeCourse(track: Track) {
  const { network } = track;
  const motor = track.motorVersion === 2;
  const travel = track.travelVersion === 2;
  const player = track.skillVersion === 2;
  const mining = network === "3C.1";
  const legacy = !currentCourse(track);
  const steps = player
    ? playerNames(track)
    : legacy && network === "3A.1"
      ? Array.from({ length: 9 }, (_, i) => "Archived M" + i)
      : legacy && network === "3B.1"
        ? Array.from({ length: 11 }, (_, i) => "Legacy L" + i)
        : legacy
          ? lessons(network, 1).map((label) => "Legacy " + label)
          : lessons(network);
  const size = motor ? 12 : mining ? 16 : 8;
  const modules = motor
    ? motorModules
    : travel
      ? travelModules
      : mining
        ? ["Target acquisition", "Mining", "Resource extraction"]
        : player
          ? playerModules(network)
          : [];
  const final = steps.length - 1;
  const cumulative = !!(motor || travel || player || mining);
  const exam = (step: number) =>
    legacy ? step === final : modules.length > 0 && (step + 1) % size === 0;
  const moduleGate = motor ? 0.8 : cumulative ? 0.75 : undefined;
  const evaluationLimit =
    track.motorVersion === 2
      ? 88
      : track.travelVersion === 2 || player
        ? 42
        : mining
          ? 45
          : 40;
  const gate = (
    step: number,
    threshold = defaultGate,
    examThreshold = defaultExamGate,
  ) => (motor && step === final ? 0.9 : exam(step) ? examThreshold : threshold);
  const examTrials = (step: number) =>
    cumulative && exam(step)
      ? (size - 1) * (step === final ? modules.length : 1)
      : undefined;
  // Discrete actions need a complete sweep even on the first screen.
  const panelTrials = (step: number) =>
    player && network === "3G.1" && step === 0 ? 9 : examTrials(step);
  return {
    steps,
    modules,
    size,
    final,
    exam,
    gate,
    moduleGate,
    examTrials,
    panelTrials,
    evaluationLimit,
    cumulative,
  };
}
export function newCourse(network: NetworkId) {
  if (!skillGeneralistIds.includes(network))
    throw Error(
      "Choose the generalist for this phase. Use PvP training for 3D.",
    );
  return skillCourse({
    network,
    generalist: true,
    ...currentVersions(network),
  });
}

export function validLesson(s: Track & Pick<SkillSession, "step" | "mixed">) {
  if (!Number.isInteger(s.step) || s.step < 0) return false;
  const versions = currentVersions(s.network);
  if (
    (s.motorVersion && !versions.motorVersion) ||
    (s.travelVersion && !versions.travelVersion) ||
    (s.skillVersion && !versions.skillVersion)
  )
    return false;
  if (!s.generalist || !skillGeneralistIds.includes(s.network)) return false;
  const course = skillCourse({
    ...s,
    skillVersion: s.skillVersion ?? versions.skillVersion,
    motorVersion: s.motorVersion ?? versions.motorVersion,
    travelVersion: s.travelVersion ?? versions.travelVersion,
  });
  return s.step <= course.final && (!s.mixed || s.step === course.final);
}
export function examination(id: NetworkId, step: number) {
  return newCourse(anchor(id)).exam(step);
}
export function savedSession<T extends Track>(s: T): T & Track {
  const version = currentVersions(s.network);
  if (version.motorVersion && !s.motorVersion) return { ...s, motorVersion: 1 };
  if (version.travelVersion && !s.travelVersion)
    return { ...s, travelVersion: 1 };
  if (version.skillVersion && !s.skillVersion) return { ...s, skillVersion: 1 };
  return s;
}
