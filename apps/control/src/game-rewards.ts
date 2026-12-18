import type { Observation, ProgressEvidence } from "@mlcraft/core";
import type {
  GameReward,
  SimulationTrial,
} from "../../../packages/core/src/simulation.js";
import schedule from "../../../packages/core/src/game-rewards.json" with { type: "json" };

const ids = Object.keys(schedule) as GameReward["id"][];

// One ledger per solo, fresh world. The current decision remains responsible
// for delayed server events until the next selector sample is committed.
export function gameRewards() {
  const events: GameReward[] = [];
  const claimed = new Set<GameReward["id"]>();
  let tick: number | undefined;
  function claim(
    id: GameReward["id"],
    source: GameReward["source"],
    evidence: string,
  ) {
    if (claimed.has(id)) return;
    claimed.add(id);
    if (tick !== undefined) events.push({ id, tick, source, evidence });
  }
  function inventory(raw: Observation) {
    const sample = raw.inputs?.channels["world.game"];
    const mode = (sample?.data as { gameMode?: string } | undefined)?.gameMode;
    for (const id of ids) {
      const rule = schedule[id];
      if (!("items" in rule) || claimed.has(id)) continue;
      const item = rule.items.find((name) => (raw.inventory[name] ?? 0) > 0);
      if (!item) continue;
      // The first observation is a baseline. Preloaded equipment and
      // equipment seen outside live survival cannot be reclaimed by dropping it.
      if (
        tick === undefined ||
        sample?.status !== "ready" ||
        mode !== "survival"
      )
        claimed.add(id);
      else claim(id, "inventory", item);
    }
  }
  function progress(e: ProgressEvidence, elapsed: number) {
    if (
      e.origin !== "live" ||
      e.gameMode !== "survival" ||
      !Number.isFinite(elapsed) ||
      elapsed < 0
    )
      return;
    const id = ids.find((k) => schedule[k].milestone === e.milestoneId);
    if (!id) return;
    const rule = schedule[id];
    if (
      "dimension" in rule &&
      e.source === "dimension" &&
      e.detail === "Observed dimension " + rule.dimension
    )
      claim(id, "dimension", rule.dimension);
    if (
      "advancement" in rule &&
      e.source === "advancement" &&
      e.detail === "Completed " + rule.advancement
    )
      claim(id, "advancement", rule.advancement);
  }
  return {
    events,
    inventory,
    progress,
    select(decisionTick: number) {
      tick = decisionTick;
    },
  };
}

export function verifyRewards(trial: SimulationTrial) {
  const events = trial.progress;
  if (!Array.isArray(events)) throw Error("Missing progression ledger");
  const seen = new Set<string>();
  let previous = 0;
  for (const { id, tick, source, evidence } of events) {
    if (
      !Object.hasOwn(schedule, id) ||
      seen.has(id) ||
      !Number.isInteger(tick) ||
      tick < previous ||
      tick >= trial.steps
    )
      throw Error("Invalid or repeated progression reward");
    const rule = schedule[id];
    const ms = trial.milestones?.[rule.milestone];
    const valid =
      source === "inventory"
        ? "items" in rule && rule.items.includes(evidence)
        : ms !== undefined &&
          Number.isFinite(ms) &&
          ms >= 0 &&
          ((source === "dimension" &&
            "dimension" in rule &&
            rule.dimension === evidence &&
            ms === (id === "nether" ? trial.netherMs : trial.endMs)) ||
            (source === "advancement" &&
              "advancement" in rule &&
              rule.advancement === evidence));
    if (!valid) throw Error("Unverified progression reward");
    seen.add(id);
    previous = tick;
  }
  return events;
}
