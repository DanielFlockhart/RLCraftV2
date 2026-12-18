import { knowledge } from "../../../packages/core/src/planning-catalog.js";
import type {
  AgentMemory,
  Experience,
  Plan,
  PlanStep,
  OutcomePrediction,
  Landmark,
} from "../../../packages/core/src/planning.js";
import {
  chooseMiningTool,
  requiredPickaxeTier,
} from "../../../packages/core/src/interaction.js";
import { distance, nearbyRisk, route } from "./spatial-memory.js";
export const recipes: Record<
  string,
  readonly [number, Readonly<Record<string, number>>, boolean]
> = { ...knowledge.recipes, chest: [1, { oak_planks: 8 }, true] };
export const milestones: Record<
  string,
  {
    title: string;
    requires: Readonly<Record<string, number>>;
    rules: readonly { kind: string }[];
  }
> = knowledge.milestones;
export const substitutes: Record<string, string[]> = {
  oak_log: Object.keys(recipes)
    .filter((k) => k.endsWith("_planks"))
    .map((k) => Object.keys(recipes[k][1])[0]),
  oak_planks: Object.keys(recipes).filter((k) => k.endsWith("_planks")),
  cobblestone: ["cobblestone", "cobbled_deepslate"],
  coal: ["coal", "charcoal"],
};
const variants = (k: string) =>
  Object.hasOwn(substitutes, k) ? substitutes[k] : [k];
const clamp = (n: number) => Math.min(1, Math.max(0, n));
export const failureKey = (s: Pick<PlanStep, "skill" | "item" | "target">) =>
  [s.skill, s.item, s.target].join("|");
export const predictionKey = (
  s: Pick<PlanStep, "skill" | "item" | "target" | "needs" | "quantity">,
) => [failureKey(s), s.quantity, JSON.stringify(s.needs)].join("|");
export const pathKey = (steps: PlanStep[], i: number) =>
  steps
    .slice(0, i + 1)
    .map(predictionKey)
    .join(";");
export function goalLabel(s: Pick<PlanStep, "skill" | "item">) {
  if (s.skill === "EXPLORE") return "EXPLORE";
  const op = (
    {
      MINE: "acquire",
      RETRIEVE: "retrieve",
      CRAFT: "prepare",
      SMELT: "prepare",
    } as Record<string, string>
  )[s.skill];
  return op ? op + ":" + s.item : undefined;
}
export function projectedInputs(m: AgentMemory, steps: PlanStep[]) {
  const state = { ...m, inventory: { ...m.inventory } };
  const placed = new Set<string>();
  return steps.slice(0, 5).map((s, i) => {
    const context = actionContext(state, s);
    if (s.station && placed.has(s.station)) context.stationReady = true;
    if (s.skill === "PLACE") placed.add(s.item);
    const x = features(state, s);
    // Project successful effects into the next candidate's decision inputs.
    const projected = simulate(
      [
        {
          ...s,
          blocked: undefined,
          prediction: {
            ...s.prediction,
            uncertainty: 0,
            risk: 0,
            inventory: {},
          },
        },
      ],
      state,
    );
    for (const [item, n] of Object.entries(projected.inventoryDelta))
      state.inventory[item] = (state.inventory[item] ?? 0) + n;
    state.health = projected.health;
    state.food = projected.food;
    return { s, context, x, key: pathKey(steps, i) };
  });
}
export function actionContext(m: AgentMemory, s: PlanStep) {
  const target = m.map.locations.find((l) => l.id === s.target);
  const station = s.station;
  const tool = target?.block
    ? chooseMiningTool(target.block, m.inventory)
    : undefined;
  return {
    item: s.item,
    objective: m.objective,
    quantity: s.quantity,
    skill: s.skill,
    tool: tool ?? undefined,
    needs: { ...s.needs },
    inventory: { ...m.inventory },
    workstation: station,
    stationReady:
      !station ||
      m.map.locations.some(
        (l) =>
          l.dimension === m.map.dimension &&
          !l.depleted &&
          l.item === station &&
          m.at - l.at <= 1500 &&
          !!m.map.position &&
          distance(m.map.position, l) <= 4,
      ),
  };
}
export function features(
  m: AgentMemory,
  s: Pick<PlanStep, "skill" | "item" | "quantity" | "target">,
) {
  const target = m.map.locations.find((l) => l.id === s.target);
  const dist = target && m.map.position ? distance(m.map.position, target) : 0;
  return [
    (m.health ?? 20) / 20,
    (m.food ?? 20) / 20,
    Math.min(1, dist / 64),
    target ? nearbyRisk(m, target) : 0,
    Math.min(1, s.quantity / 64),
    Math.min(1, (m.failures[failureKey(s)] ?? 0) / 3),
    target?.confidence ?? 0,
    Math.min(1, Object.keys(m.inventory).length / 32),
    ...[
      "MINE",
      "AIM",
      "CRAFT",
      "RETRIEVE",
      "TRAVEL",
      "EXPLORE",
      "SMELT",
      "USE",
    ].map((k) => Number(k === s.skill)),
  ];
}
export function forecast(
  m: AgentMemory,
  step: Pick<PlanStep, "skill" | "item" | "quantity" | "target">,
  history: Experience[],
): OutcomePrediction {
  const match = history.filter(
    (e) => e.verified && e.skill === step.skill && e.item === step.item,
  );
  const samples = match.length,
    f = features(m, step),
    failures: Record<string, number> = {},
    inventory: Record<string, number> = {};
  for (const e of match) {
    const reason = e.result.reason ?? e.result.status;
    failures[reason] = (failures[reason] ?? 0) + 1 / samples;
    for (const item of new Set([
      ...Object.keys(e.before),
      ...Object.keys(e.after),
    ])) {
      const change = (e.after[item] ?? 0) - (e.before[item] ?? 0);
      if (change) inventory[item] = (inventory[item] ?? 0) + change / samples;
    }
  }
  const measuredRisk = match.filter((e) => e.healthDelta !== undefined);
  const mean = (fn: (e: Experience) => number) =>
    match.reduce((t, e) => t + fn(e), 0) / samples;
  return {
    samples,
    success:
      (1 + match.filter((e) => e.result.status === "SUCCESS").length) /
      (samples + 2),
    seconds: samples ? mean((e) => e.result.duration_ms / 1000) : 5 + f[2] * 30,
    risk: Math.max(
      f[3],
      measuredRisk.length
        ? measuredRisk.filter((e) => e.healthDelta! < 0).length /
            measuredRisk.length
        : 0.25,
    ),
    progress: samples ? mean((e) => e.progress) : 0.5,
    uncertainty: 1 / Math.sqrt(2 + samples),
    inventory,
    failures,
    health:
      samples && match.every((e) => e.healthDelta !== undefined)
        ? mean((e) => e.healthDelta!)
        : undefined,
    food:
      samples && match.every((e) => e.foodDelta !== undefined)
        ? mean((e) => e.foodDelta!)
        : undefined,
  };
}
export function simulate(
  steps: PlanStep[],
  initial?: Pick<AgentMemory, "inventory" | "health" | "food">,
) {
  const stock = { ...initial?.inventory };
  let health = initial?.health,
    food = initial?.food;
  const r = {
    inventoryDelta: {} as Record<string, number>,
    duration: 0,
    success: 1,
    risk: 0,
    uncertainty: 0,
    steps: 0,
    stop: "Plan end",
  };
  for (const step of steps) {
    const p = step.prediction;
    if (r.steps === 5) {
      r.stop = "Horizon";
      break;
    }
    if (step.blocked) {
      r.stop = step.blocked;
      break;
    }
    if (p.risk > 0.75) {
      r.stop = "Risk limit";
      break;
    }
    if (r.uncertainty + p.uncertainty > 0.95) {
      r.stop = "Insufficient evidence";
      break;
    }
    if (
      initial &&
      Object.entries(step.needs).some(([k, n]) => (stock[k] ?? 0) < n)
    ) {
      r.stop = "Missing simulated prerequisite";
      break;
    }
    if (1 - (1 - r.risk) * (1 - p.risk) > 0.75) {
      r.stop = "Risk limit";
      break;
    }
    if (health !== undefined && health + (p.health ?? 0) <= 0) {
      r.stop = "Predicted health loss";
      break;
    }
    if (health !== undefined)
      health = Math.min(20, Math.max(0, health + (p.health ?? 0)));
    if (food !== undefined)
      food = Math.min(20, Math.max(0, food + (p.food ?? 0)));
    const delta: Record<string, number> = {};
    for (const [k, n] of Object.entries(step.needs))
      if (k !== "shears") delta[k] = -n;
    if (["MINE", "RETRIEVE", "SMELT", "CRAFT"].includes(step.skill))
      delta[step.item] = step.quantity;
    for (const [k, v] of Object.entries(p.inventory)) delta[k] = Math.round(v);
    for (const [k, n] of Object.entries(delta)) {
      const applied = initial ? Math.max(-(stock[k] ?? 0), n) : n;
      stock[k] = (stock[k] ?? 0) + applied;
      r.inventoryDelta[k] = (r.inventoryDelta[k] ?? 0) + applied;
    }
    r.duration += p.seconds;
    r.success *= p.success;
    r.risk = 1 - (1 - r.risk) * (1 - p.risk);
    r.uncertainty += p.uncertainty;
    r.steps++;
  }
  return { ...r, health, food };
}

export function generatePlans(
  m: AgentMemory,
  history: Experience[] = [],
  learned = false,
): Plan[] {
  const map = m.map,
    inventory = m.inventory;
  const locations = map.locations.filter(
    (l) => l.dimension === map.dimension && !l.depleted && l.confidence > 0.05,
  );
  const dist = (l: Landmark) =>
    map.position ? distance(l, map.position) : Infinity;
  const sites = locations
    .filter((l) => l.kind === "resource")
    .sort((a, b) => dist(a) - dist(b));
  const completed = new Set(m.goal?.milestones);
  const queue = [{ choices: [] as number[], cost: 0 }],
    plans = new Map<string, Plan>(),
    seen = new Set<string>();
  let expanded = 0;
  while (queue.length && expanded < 2000 && plans.size < 8) {
    queue.sort((a, b) => b.cost - a.cost);
    const { choices } = queue.pop()!;
    if (seen.has(choices.join())) continue;
    seen.add(choices.join());
    const stock = { ...inventory },
      steps: PlanStep[] = [],
      used = new Set<string>(),
      stations = new Set<string>();
    let branch = 0;
    function add(
      skill: string,
      item: string,
      quantity: number,
      parent?: string,
      target?: Landmark,
      needs: Record<string, number> = {},
      why = "Required by objective",
      reason?: string,
      station?: string,
    ) {
      const id = String(steps.length + 1);
      const base = {
        id,
        parent,
        skill,
        item,
        quantity,
        target: target?.id,
        needs,
        why,
        station,
      };
      const key = failureKey(base);
      const blocked =
        reason ??
        ((m.failures[key] ?? 0) >= m.retries
          ? "Retry budget exhausted"
          : skill !== "MINE" &&
              skill !== "AIM" &&
              !(
                m.previewMode === "skills" &&
                [
                  "CRAFT",
                  "SMELT",
                  "STORE",
                  "RETRIEVE",
                  "PLACE",
                  "TRAVEL",
                  "EXPLORE",
                  "OPEN",
                  "INSPECT",
                ].includes(skill)
              )
            ? "Requires " + skill + " controller"
            : undefined);
      steps.push({
        ...base,
        blocked,
        prediction: forecast(m, base, history),
        ...(skill === "TRAVEL" && target
          ? { waypoints: route(map, target) }
          : {}),
      });
    }
    function need(
      item: string,
      amount: number,
      path: string[] = [],
      exact = false,
    ) {
      if (++expanded > 2000 || path.length >= 32 || path.includes(item))
        throw Error("Dependency cycle or search limit");
      const parent = path.at(-1),
        next = [...path, item];
      const choicesForItem = exact ? [item] : variants(item);
      const count = () =>
        choicesForItem.reduce((n, k) => n + (stock[k] ?? 0), 0);
      let missing = amount - count();
      if (missing <= 0) return;
      const options: { cost: number; run: () => void }[] = [];
      for (const box of m.operation === "STORE" && path.length === 0
        ? []
        : (m.goal?.storage ?? [])) {
        const selected = choicesForItem.find(
          (k) =>
            !used.has(box.id + "|" + k) &&
            box.slots.some(
              (s) => s.item.replace(/^minecraft:/, "") === k && s.count > 0,
            ),
        );
        if (!selected) continue;
        const total = box.slots.reduce(
          (n, s) =>
            n + (s.item.replace(/^minecraft:/, "") === selected ? s.count : 0),
          0,
        );
        const place = locations.find(
          (l) =>
            l.kind === "container" &&
            box.id === [l.dimension, l.x, l.y, l.z].join("/"),
        );
        if (!box.accessible && !place) continue;
        options.push({
          cost: box.accessible ? 0 : 3,
          run: () => {
            used.add(box.id + "|" + selected);
            const n = Math.min(missing, total);
            if (place && dist(place) > 4)
              add("TRAVEL", selected, 1, item, place, {}, "Reach storage");
            if (!box.accessible && m.previewMode !== "skills")
              add(
                "OPEN",
                item,
                1,
                item,
                place,
                {},
                "Recheck remembered container",
              );
            add(
              "RETRIEVE",
              selected,
              n,
              parent,
              place,
              {},
              "Use stored supplies",
              place ? undefined : "Container position unknown",
            );
            stock[selected] = (stock[selected] ?? 0) + n;
          },
        });
      }
      for (const l of sites
        .filter(
          (l) =>
            choicesForItem.includes(l.item) &&
            !used.has(l.id) &&
            (m.failures["MINE|" + l.item + "|" + l.id] ?? 0) < m.retries,
        )
        .slice(0, 8)) {
        options.push({
          cost: dist(l) + nearbyRisk(m, l) * 10,
          run: () => {
            used.add(l.id);
            const tier = requiredPickaxeTier(l.block ?? "");
            if (tier && !chooseMiningTool(l.block!, stock))
              need(
                tier === 4
                  ? "diamond_pickaxe"
                  : tier >= 3
                    ? "iron_pickaxe"
                    : tier === 2
                      ? "stone_pickaxe"
                      : "wooden_pickaxe",
                1,
                next,
              );
            if (dist(l) > 4)
              add(
                "TRAVEL",
                l.item,
                1,
                item,
                l,
                {},
                "Approach remembered source",
              );
            if (m.at - l.at > 1500)
              add(
                "INSPECT",
                l.item,
                1,
                item,
                l,
                {},
                "Revalidate stale observation",
              );
            add("MINE", l.item, 1, parent, l, {}, "Collect one observed block");
            stock[l.item] = (stock[l.item] ?? 0) + 1;
          },
        });
      }
      const product =
        (!exact && item === "oak_planks"
          ? (choicesForItem.find(
              (k) => (stock[Object.keys(recipes[k][1])[0]] ?? 0) > 0,
            ) ??
            choicesForItem.find((k) =>
              sites.some(
                (l) =>
                  !used.has(l.id) && l.item === Object.keys(recipes[k][1])[0],
              ),
            ))
          : undefined) ?? item;
      const recipe = Object.hasOwn(recipes, product)
        ? recipes[product]
        : undefined;
      if (recipe)
        options.push({
          cost: 4,
          run: () => {
            const [output, inputs, table] = recipe,
              batches = Math.ceil(missing / output),
              needs: Record<string, number> = {};
            const station = table
              ? "crafting_table"
              : item === "iron_ingot"
                ? "furnace"
                : undefined;
            const place = station
              ? locations
                  .filter((l) => l.kind === "workstation" && l.item === station)
                  .sort((a, b) => dist(a) - dist(b))[0]
              : undefined;
            if (station && !stations.has(station)) {
              if (!place) {
                need(station, 1, next);
                stock[station]--;
                add(
                  "PLACE",
                  station,
                  1,
                  item,
                  undefined,
                  { [station]: 1 },
                  "Set up workstation",
                );
              } else if (dist(place) > 4 || m.at - place.at > 1500)
                add(
                  dist(place) > 4 ? "TRAVEL" : "INSPECT",
                  station,
                  1,
                  item,
                  place,
                  {},
                  "Confirm workstation access",
                );
              stations.add(station);
            }
            for (const [ingredient, units] of Object.entries(inputs)) {
              if (ingredient === station) continue;
              const reusable = ingredient === "shears";
              let left =
                units *
                (reusable
                  ? 1
                  : product === "iron_ingot" && ingredient === "coal"
                    ? Math.ceil(batches / 8)
                    : batches);
              const specific = product.endsWith("_planks");
              need(ingredient, left, next, specific);
              for (const k of specific ? [ingredient] : variants(ingredient)) {
                const n = Math.min(left, stock[k] ?? 0);
                if (!n) continue;
                needs[k] = n;
                if (!reusable) stock[k] -= n;
                left -= n;
              }
            }
            const skill =
              item === "iron_ingot"
                ? "SMELT"
                : item.endsWith("_bucket") || item === "carved_pumpkin"
                  ? "USE"
                  : "CRAFT";
            add(
              skill,
              product,
              batches * output,
              parent,
              place,
              needs,
              bDescription(batches, output),
              undefined,
              station,
            );
            stock[product] = (stock[product] ?? 0) + batches * output;
          },
        });
      if (
        !recipe &&
        ["cobblestone", "raw_iron", "diamond", "coal", "obsidian"].includes(
          item,
        ) &&
        !sites.some(
          (l) => choicesForItem.includes(l.item) && !used.has(l.id),
        ) &&
        !options.length
      ) {
        const block =
          (
            {
              raw_iron: "iron_ore",
              diamond: "diamond_ore",
              coal: "coal_ore",
            } as Record<string, string>
          )[item] ?? item;
        const tier = requiredPickaxeTier(block);
        if (tier && !chooseMiningTool(block, stock))
          need(
            [
              "",
              "wooden_pickaxe",
              "stone_pickaxe",
              "iron_pickaxe",
              "diamond_pickaxe",
            ][tier],
            1,
            next,
          );
      }
      const hasSource = options.length > 0;
      if (!recipe || !options.length)
        options.push({
          cost: 30,
          run: () => {
            add(
              "EXPLORE",
              item,
              missing,
              parent,
              undefined,
              {},
              "Find an unconfirmed source",
              m.previewMode === "skills" && map.frontiers.length && !hasSource
                ? undefined
                : "Source unknown",
            );
            stock[item] = (stock[item] ?? 0) + missing;
          },
        });
      options.sort((a, b) => a.cost - b.cost);
      const i = branch++,
        selection = choices[i] ?? 0;
      if (i >= choices.length)
        for (let j = 1; j < options.length && queue.length < 256; j++) {
          const pattern = Array.from({ length: i }, (_, k) => choices[k] ?? 0);
          queue.push({
            choices: [...pattern, j],
            cost: steps.length + options[j].cost,
          });
        }
      (options[selection] ?? options[0]).run();
      if (count() < amount) need(item, amount, path, exact);
    }
    try {
      if (m.objective === "survival_complete" && completed.has("return-end")) {
      } else if (!m.known)
        add(
          "OBSERVE",
          "inventory",
          1,
          undefined,
          undefined,
          {},
          "Inventory unavailable",
          "Enable self.inventory",
        );
      else if (m.objective === "return_waypoint") {
        const point = locations.find((l) => l.label);
        if (!point || dist(point) > 1)
          add(
            "TRAVEL",
            "waypoint",
            1,
            undefined,
            point,
            {},
            "Return to a named location",
            point ? undefined : "No named location",
          );
      } else {
        const routeIds =
          m.objective === "survival_complete" ? knowledge.route : [m.objective];
        for (const id of routeIds) {
          const step = Object.hasOwn(milestones, id)
            ? milestones[id]
            : undefined;
          if (!step) {
            const item = id.replace(/^item:/, "");
            if (m.operation) {
              const remaining = m.amount - (m.transferred ?? 0);
              if (remaining <= 0) continue;
              if (m.operation === "STORE" || m.operation === "RETRIEVE") {
                const store = m.operation === "STORE";
                const box = locations
                  .filter(
                    (l) =>
                      l.kind === "container" &&
                      (m.failures[[m.operation, item, l.id].join("|")] ?? 0) <
                        m.retries,
                  )
                  .sort((a, b) => dist(a) - dist(b))[0];
                if (store) need(item, remaining, [], true);
                if (box && dist(box) > 4)
                  add("TRAVEL", item, 1, item, box, {}, "Reach storage");
                add(
                  m.operation,
                  item,
                  remaining,
                  undefined,
                  box,
                  store ? { [item]: remaining } : {},
                  "Verify transfer from the inventory change",
                  box ? undefined : "No known container",
                );
                continue;
              }
              const removal = ["STORE", "PLACE", "EAT", "EQUIP"].includes(
                m.operation,
              );
              if (removal) need(item, m.amount, [], true);
              add(
                m.operation,
                item,
                m.amount,
                undefined,
                undefined,
                removal ? { [item]: m.amount } : {},
                "Verify the requested operation and inventory change",
              );
            } else need(item, m.amount, [], true);
            continue;
          }
          if (completed.has(id)) continue;
          for (const [k, n] of Object.entries(step.requires))
            need(k, n, ["milestone:" + id]);
          if (
            !step.rules.some((r) => r.kind === "inventory") ||
            !Object.keys(step.requires).length
          )
            add(
              "MILESTONE",
              id,
              1,
              undefined,
              undefined,
              { ...step.requires },
              step.title,
            );
        }
      }
    } catch {
      add(
        "BLOCKED",
        m.objective,
        1,
        undefined,
        undefined,
        {},
        "Search stopped",
        "Dependency cycle or search limit",
      );
    }
    const signature = steps.map(predictionKey).join(";");
    if (plans.has(signature)) continue;
    if (learned && m.learned) {
      steps.slice(0, 5).forEach((s, i) => {
        s.prediction = m.learned?.[pathKey(steps, i)] ?? s.prediction;
      });
    }
    const simulation = simulate(steps, m),
      first = steps[0];
    const status = !first
      ? "completed"
      : first.blocked
        ? "blocked"
        : steps.some((s) => s.blocked)
          ? "partial"
          : "ready";
    const p = first?.prediction;
    const factors = p
      ? [
          p.progress,
          Math.min(p.success, simulation.success),
          1 - Math.max(p.risk, simulation.risk),
          1 / (1 + steps.reduce((n, s) => n + s.prediction.seconds, 0) / 30),
          1 /
            (1 +
              steps.reduce(
                (n, s) => n + Object.values(s.needs).reduce((a, b) => a + b, 0),
                0,
              )),
          Number(first.skill === "EXPLORE"),
        ]
      : [1, 1, 1, 1, 1, 1];
    let score =
      factors.reduce((t, n, i) => t + m.weights[i] * clamp(n), 0) /
      m.weights.reduce((a, b) => a + b, 0);
    if (learned && p?.utility !== undefined) score = 0.5 * (score + p.utility);
    const preferred =
      !!first && !!m.recommendation && goalLabel(first) === m.recommendation;
    if (preferred)
      score = clamp(
        score +
          0.02 +
          (m.goalEstimate?.feasibility ?? 0.5) * 0.06 +
          (m.goalEstimate?.progress ?? 0.5) * 0.06 -
          0.06,
      );
    if (first)
      score = clamp(
        score -
          0.08 * simulation.uncertainty -
          (0.15 * steps.filter((s) => s.blocked).length) / steps.length -
          (simulation.stop === "Risk limit" ||
          simulation.stop === "Predicted health loss"
            ? 0.3
            : 0),
      );
    plans.set(signature, {
      id: String(plans.size + 1),
      objective: m.objective,
      steps,
      status,
      score,
      expanded,
      simulation,
      explanation: first
        ? [
            first.blocked ?? "Supported first step",
            first.why,
            status +
              " · " +
              simulation.steps +
              " projected · " +
              Math.round(simulation.risk * 100) +
              "% cumulative risk",
            steps.find((s) => s.blocked)?.blocked ?? "",
            preferred ? "Goal model agrees" : "",
            p.samples + " comparable attempts",
            Math.round(p.uncertainty * 100) + "% uncertainty",
          ]
            .filter(Boolean)
            .join(" · ")
        : "Objective already satisfied",
    });
  }
  const priority = { completed: 0, ready: 1, partial: 2, blocked: 3 };
  return [...plans.values()].sort(
    (a, b) => priority[a.status] - priority[b.status] || b.score - a.score,
  );
}
function bDescription(batches: number, output: number) {
  return batches + " batch(es) × " + output;
}
