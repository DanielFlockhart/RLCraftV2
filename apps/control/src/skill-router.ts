import type { Observation } from "@mlcraft/core";
import type { Op } from "../../../packages/core/src/curriculum.js";
import {
  generalistIds,
  phaseGeneralist,
  type NetworkId,
} from "../../../packages/core/src/phase3.js";
import {
  classifySkill,
  encodeSkillState,
  objectiveFor,
  selectorSchema,
  type SelectorContext,
  type SkillState,
  type SelectorModel,
} from "../../../packages/core/src/skill-selector.js";

// Independent deterministic stream per episode and arena cell.
export function exploration(seed: number, index: number) {
  let state = (seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function routeSkill(
  model: SelectorModel | undefined,
  sources: Record<string, string>,
  op: Op,
  raw: Observation,
  context: SelectorContext,
  state: { air: number; burning: boolean; threat: boolean; progress: number },
  target: NetworkId | undefined,
  draw?: number,
) {
  const sample = raw.inputs?.channels["entities.visible"];
  const data = sample?.status === "ready" ? sample.data : undefined;
  const entities =
    data && typeof data === "object" && !Array.isArray(data)
      ? data.entities
      : undefined;
  const names = Array.isArray(entities)
    ? entities.flatMap((e) =>
        e && typeof e === "object" && !Array.isArray(e) ? [e.name] : [],
      )
    : [];
  const seen: NonNullable<SelectorContext["seen"]> = {};
  if (Array.isArray(entities))
    for (const entity of entities) {
      if (!entity || typeof entity !== "object" || Array.isArray(entity))
        continue;
      const p = entity.position;
      if (
        !p ||
        typeof p !== "object" ||
        Array.isArray(p) ||
        typeof p.x !== "number" ||
        typeof p.y !== "number" ||
        typeof p.z !== "number"
      )
        continue;
      const name = String(entity.name);
      const kind =
        name === "item"
          ? "drop"
          : ["cow", "sheep", "pig", "chicken", "mooshroom"].includes(name)
            ? "livestock"
            : name.endsWith("boat")
              ? "boat"
              : entity.type === "hostile" || entity.kind === "Hostile mobs"
                ? "hostile"
                : name === "villager"
                  ? "villager"
                  : name.endsWith("minecart")
                    ? "minecart"
                    : ["arrow", "fireball", "trident"].includes(name)
                      ? "projectile"
                      : "other";
      const d = Math.hypot(
        p.x - raw.position.x,
        p.y - raw.position.y,
        p.z - raw.position.z,
      );
      seen[kind] = Math.min(seen[kind] ?? Infinity, d);
    }
  const schema = model?.schema ?? selectorSchema;
  // Whitelist observed information. Inspection metadata and teaching labels
  // must never enter a player policy, even when attached to the same trace.
  const decisionState: SkillState = {
    seen,
    goals: context.goals,
    perception: context.perception,
    memory: context.memory,
    localMap: context.localMap,
    proposed: context.proposed,
    remembered: context.remembered,
    recentPlans: context.recentPlans,
    locations: context.locations,
    distance: context.distance,
    recall: context.recall,
    recalled: !!context.recalled,
    forecast:
      context.forecast ??
      (schema === selectorSchema ? context.planForecast : undefined),
    ...state,
    objective: context.selectorObjective ?? objectiveFor(op),
    health: raw.health,
    food: raw.food,
    inventory: raw.inventory,
    visibleDrop: names.includes("item"),
    visibleAnimal: names.includes("cow") || names.includes("sheep"),
    visibleBoat: names.includes("boat"),
  };
  const selectorInput = encodeSkillState(decisionState, schema);
  const available = generalistIds.filter((id) => !!sources[id]);
  return {
    decisionState,
    selectorSchema: schema,
    selectorInput,
    selectorTarget: target && phaseGeneralist(target),
    selection: model
      ? classifySkill(model, selectorInput, available, draw)
      : undefined,
  };
}
