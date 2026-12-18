import type {
  AgentMemory,
  PlanStep,
  Experience,
  Point,
} from "../../../packages/core/src/planning.js";
import type { PreviewRequest } from "../../../packages/core/src/preview.js";
import type { SkillResult } from "../../../packages/core/src/interaction.js";
import {
  classifySkill,
  encodeSkillState,
  type SelectorModel,
} from "../../../packages/core/src/skill-selector.js";
import type { NetworkId } from "../../../packages/core/src/phase3.js";
import { distance, nearbyRisk } from "./spatial-memory.js";
import { goalLabel, milestones } from "./planner.js";

export function recentOutcomes(m: AgentMemory, history: Experience[]) {
  const grouped = new Map<
    string,
    { goal: string; failures: number; succeeded: boolean; at: number }
  >();
  for (const e of [...history].sort((a, b) => a.at - b.at)) {
    if (
      !e.verified ||
      e.source !== m.runId ||
      e.episode !== m.episode ||
      e.objective !== m.objective ||
      m.at - e.at > 30000 ||
      e.at > m.at
    )
      continue;
    const goal = e.goalLabel ?? goalLabel(e);
    if (!goal) continue;
    const succeeded = e.result.status === "SUCCESS";
    grouped.set(goal, {
      goal,
      succeeded,
      at: e.at,
      failures: succeeded ? 0 : 1 + (grouped.get(goal)?.failures ?? 0),
    });
  }
  return [...grouped.values()];
}
export function requestFor(
  m: AgentMemory,
  s: PlanStep,
  now: number,
): PreviewRequest | undefined {
  const { position, dimension } = m.map;
  if (
    !m.known ||
    !position ||
    !dimension ||
    now - m.at > 1500 ||
    s.blocked ||
    s.prediction.risk > 0.75 ||
    !Number.isFinite(s.prediction.risk)
  )
    return;
  if (m.previewMode !== "skills" && s.skill !== "MINE") return;
  if (
    ![
      "MINE",
      "CRAFT",
      "PLACE",
      "TRAVEL",
      "EXPLORE",
      "OPEN",
      "RETRIEVE",
      "STORE",
      "SMELT",
      "INSPECT",
    ].includes(s.skill)
  )
    return;
  const place = m.map.locations.find((l) => l.id === s.target);
  if (s.target && !place) return;
  const waypoint =
    s.skill === "TRAVEL"
      ? s.waypoints?.find((p) => distance(position, p) > 1.25)
      : undefined;
  const destination =
    s.skill === "EXPLORE"
      ? m.map.frontiers.find((p) => nearbyRisk(m, p) <= 0.75)
      : (waypoint ?? place);
  const moving = s.skill === "TRAVEL" || s.skill === "EXPLORE";
  if (
    (!destination &&
      s.skill !== "PLACE" &&
      !(s.skill === "CRAFT" && !s.station)) ||
    (place &&
      (place.depleted ||
        dimension !== place.dimension ||
        (!moving && now - place.at > 1500))) ||
    (destination &&
      (nearbyRisk(m, destination) > 0.75 ||
        (!moving && distance(position, destination) > 4.4))) ||
    (s.skill === "MINE" && !place?.block) ||
    Object.entries(s.needs).some(([k, n]) => (m.inventory[k] ?? 0) < n)
  )
    return;
  const point = destination && {
    x: destination.x,
    y: destination.y,
    z: destination.z,
  };
  return {
    skill: s.skill as PreviewRequest["skill"],
    dimension,
    until: m.at + 1500,
    needs: s.needs,
    station: s.station,
    target: {
      position: point,
      item: s.item,
      block: moving ? undefined : place?.block,
      recipe: s.skill === "CRAFT" ? s.item : undefined,
    },
    parameters: { quantity: s.quantity },
  };
}
export function verifyStep(
  m: AgentMemory,
  s: PlanStep,
  before: Record<string, number>,
  origin: Point,
  request: PreviewRequest,
  result: SkillResult,
) {
  const delta = (m.inventory[s.item] ?? 0) - (before[s.item] ?? 0);
  switch (s.skill) {
    case "TRAVEL":
    case "EXPLORE": {
      const to = request.target.position;
      return (
        !!to &&
        !!m.map.position &&
        distance(m.map.position, to) + 0.1 < distance(origin, to)
      );
    }
    case "PLACE":
      return delta <= -1 && !!result.state_delta.targetPlaced;
    case "STORE":
      return delta <= -s.quantity;
    case "RETRIEVE":
      return delta >= s.quantity;
    case "OPEN":
    case "INSPECT":
      return m.map.locations.some(
        (l) => l.id === s.target && !l.depleted && l.at > request.until! - 1500,
      );
    case "SMELT":
      return delta >= Math.min(8, s.quantity);
    case "MINE":
    case "CRAFT":
      return delta > 0;
    default:
      return false;
  }
}
export function objectiveProgress(
  m: AgentMemory,
  s: PlanStep,
  before: Record<string, number>,
  success: boolean,
) {
  if (!success) return 0;
  if (m.objective === "return_waypoint")
    return m.map.position &&
      m.map.locations.some(
        (l) =>
          l.label &&
          l.dimension === m.map.dimension &&
          distance(m.map.position!, l) <= 1,
      )
      ? 1
      : 0;
  const required = milestones[m.objective]?.requires ?? {
    [m.objective.replace(/^item:/, "")]: m.amount,
  };
  if (m.operation === "STORE" || m.operation === "RETRIEVE")
    return s.skill === m.operation ? Math.min(1, s.quantity / m.amount) : 0;
  const cover = (inv: Record<string, number>) =>
    Object.entries(required).reduce(
      (sum, [k, n]) => sum + Math.min(1, (inv[k] ?? 0) / n),
      0,
    ) / Math.max(1, Object.keys(required).length);
  const gain = Math.max(0, cover(m.inventory) - cover(before));
  return gain || Math.min(0.5, 1 / Math.max(1, m.plans[0]?.steps.length ?? 1));
}

const controller: Record<string, NetworkId> = {
  MINE: "3C.1",
  PLACE: "3F.1",
  TRAVEL: "3B.1",
  EXPLORE: "3B.1",
  CRAFT: "3E.1",
  OPEN: "3G.1",
  STORE: "3G.1",
  RETRIEVE: "3G.1",
  SMELT: "3G.1",
  INSPECT: "3C.1",
};
// Arbitration chooses only between feasible first steps of equal readiness.
export function choosePreview(
  m: AgentMemory,
  model: SelectorModel | undefined,
  map: number[],
  now: number,
) {
  const best = m.plans[0];
  if (!best || best.status === "completed" || best.status === "blocked") return;
  const options = m.plans.filter(
    (p) => p.status === best.status && requestFor(m, p.steps[0], now),
  );
  const plan = options[0];
  if (!plan || !model) return plan;
  const step = plan.steps[0];
  const target = m.map.locations.find((l) => l.id === step.target);
  const state = encodeSkillState(
    {
      objective:
        m.operation === "STORE"
          ? "storage"
          : m.operation === "RETRIEVE"
            ? "supplies"
            : m.objective
                .replace(/^item:/, "")
                .replace(/^oak_log$/, "wood")
                .replace(/^oak_planks$/, "planks"),
      health: m.health ?? 20,
      food: m.food ?? 20,
      air: 20,
      burning: false,
      threat: !!m.map.position && nearbyRisk(m, m.map.position) > 0.5,
      progress: step.prediction.progress,
      inventory: m.inventory,
      locations: m.map.locations.length,
      goals: m.goalScores,
      memory: m.embedding,
      localMap: map,
      distance:
        target && m.map.position ? distance(m.map.position, target) : undefined,
      recentPlans: m.history.slice(-8),
      forecast: step.prediction,
      proposed: plan.steps.slice(0, 5).map((s) => s.skill + " " + s.item),
    },
    model.schema,
  );
  const choice = classifySkill(
    model,
    state,
    options.map((p) => controller[p.steps[0].skill]),
  );
  return options.find((p) => controller[p.steps[0].skill] === choice.selected);
}
