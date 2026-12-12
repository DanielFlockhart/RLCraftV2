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
export function simulate(steps: PlanStep[]) {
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
    for (const [item, amount] of Object.entries(p.inventory))
      r.inventoryDelta[item] = (r.inventoryDelta[item] ?? 0) + amount;
    r.duration += p.seconds;
    r.success *= p.success;
    r.risk = 1 - (1 - r.risk) * (1 - p.risk);
    r.uncertainty += p.uncertainty;
    r.steps++;
  }
  return r;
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
      };
      const key = failureKey(base);
      const blocked =
        reason ??
        ((m.failures[key] ?? 0) >= m.retries
          ? "Retry budget exhausted"
          : skill !== "MINE" && skill !== "AIM"
            ? "Requires " + skill + " controller"
            : undefined);
      steps.push({
        ...base,
        blocked,
        prediction: (learned && m.learned?.[key]) || forecast(m, base, history),
        ...(skill === "TRAVEL" && target
          ? { waypoints: route(map, target) }
          : {}),
      });
    }
    function need(item: string, amount: number, path: string[] = []) {
      if (++expanded > 2000 || path.length >= 32 || path.includes(item))
        throw Error("Dependency cycle or search limit");
      const parent = path.at(-1),
        next = [...path, item];
      const count = () =>
        variants(item).reduce((n, k) => n + (stock[k] ?? 0), 0);
      let missing = amount - count();
      if (missing <= 0) return;
      const options: { cost: number; run: () => void }[] = [];
      for (const box of m.goal?.storage ?? []) {
        const stack = box.slots.find((s) =>
          variants(item).includes(s.item.replace(/^minecraft:/, "")),
        );
        if (!stack || used.has(box.id + item)) continue;
        const place = locations.find(
          (l) =>
            l.kind === "container" &&
            box.id === [l.dimension, l.x, l.y, l.z].join("/"),
        );
        if (!box.accessible && !place) continue;
        options.push({
          cost: box.accessible ? 0 : 3,
          run: () => {
            used.add(box.id + item);
            const n = Math.min(missing, stack.count);
            if (!box.accessible)
              add(
                "OPEN",
                item,
                1,
                item,
                place,
                {},
                "Recheck remembered container",
              );
            add("RETRIEVE", item, n, parent, place, {}, "Use stored supplies");
            stock[item] = (stock[item] ?? 0) + n;
          },
        });
      }
      for (const l of sites
        .filter(
          (l) =>
            variants(item).includes(l.item) &&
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
      const recipe = Object.hasOwn(recipes, item) ? recipes[item] : undefined;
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
            if (station && !stations.has(station)) {
              const place = locations.find((l) => l.item === station);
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
                  "INSPECT",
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
              let left = units * (reusable ? 1 : batches);
              need(ingredient, left, next);
              for (const k of variants(ingredient)) {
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
              item,
              batches * output,
              parent,
              undefined,
              needs,
              bDescription(batches, output),
            );
            stock[item] = (stock[item] ?? 0) + batches * output;
          },
        });
      if (
        !recipe &&
        ["cobblestone", "raw_iron", "diamond", "coal", "obsidian"].includes(
          item,
        ) &&
        !sites.some(
          (l) => variants(item).includes(l.item) && !used.has(l.id),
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
              "Source unknown",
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
      if (count() < amount) need(item, amount, path);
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
            need(id.replace(/^item:/, ""), m.amount);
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
    const signature = steps.map(failureKey).join(";");
    if (plans.has(signature)) continue;
    const simulation = simulate(steps),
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
          p.success,
          1 - p.risk,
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
    const preferred = first && m.recommendation?.endsWith(":" + first.item);
    if (preferred) score = Math.min(1, score + 0.02);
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
            preferred ? "Goal model agrees" : "",
            p.samples + " comparable attempts",
            Math.round(p.uncertainty * 100) + "% uncertainty",
          ]
            .filter(Boolean)
            .join(" · ")
        : "Objective already satisfied",
    });
  }
  return [...plans.values()].sort(
    (a, b) =>
      Number(a.status === "blocked") - Number(b.status === "blocked") ||
      b.score - a.score,
  );
}
function bDescription(batches: number, output: number) {
  return batches + " batch(es) × " + output;
}
