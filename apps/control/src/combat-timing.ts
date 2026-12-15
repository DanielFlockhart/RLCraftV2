import type { CombatArenaSnapshot, CombatTimingDistribution, CombatTrialTiming } from "@mlcraft/core";

export function parseCombatArenaSnapshot(payload: string): CombatArenaSnapshot {
  const prefix = /^tick=(\d+) (.+)$/.exec(payload);
  const serverTick = prefix ? Number(prefix[1]) : undefined;
  const rows = (prefix?.[2] ?? payload).split(";").map((row) => row.split(",").map(Number));
  if ((serverTick !== undefined && !Number.isSafeInteger(serverTick)) ||
    !rows.every((row) => (row.length === 2 || row.length === 3) &&
      row.slice(0, 2).every(Number.isSafeInteger) && (row[2] === undefined || Number.isFinite(row[2])))) {
    throw new Error("Invalid arena status response");
  }
  return { serverTick, cells: rows.map(([alive, kills, damage = 0]) => ({ alive, kills, damage })) };
}

type TimingSample = Exclude<keyof CombatTrialTiming, "mode" | "protocol" | "decisions" | "simulationTicks" | "lateSteps">;

export function distribution(values: number[]): CombatTimingDistribution {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50: sorted[Math.ceil(sorted.length * 0.5) - 1],
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1)!,
  };
}

export class CombatTiming {
  private samples = new Map<TimingSample, number[]>();
  private decisions = 0;
  private simulationTicks = 0;
  private lateSteps = 0;
  private elapsedSlots = 0;
  constructor(private lastTick: number) {}

  record(name: TimingSample, value: number | undefined) {
    if (value === undefined || !Number.isFinite(value) || value < 0) return;
    const samples = this.samples.get(name);
    if (samples) samples.push(value);
    else this.samples.set(name, [value]);
  }

  reanchor(tick: number) {
    this.lastTick = tick;
  }

  targetTick(cadenceTicks: number, decisionBudget: number) {
    const remaining = Math.max(1, Math.ceil((decisionBudget - this.elapsedSlots) * cadenceTicks - 1e-9));
    return this.lastTick + Math.min(cadenceTicks, remaining);
  }

  score(tick: number, target: number, cadenceTicks: number) {
    if (tick < target || tick <= this.lastTick) throw new Error("Combat scoring returned a stale server tick");
    const elapsed = tick - this.lastTick;
    this.decisions++;
    this.simulationTicks += elapsed;
    this.elapsedSlots += elapsed / cadenceTicks;
    this.record("stepTicks", elapsed);
    this.record("cadenceTicks", cadenceTicks);
    if (tick > target) this.lateSteps++;
    this.lastTick = tick;
  }

  exhausted(decisionBudget: number) {
    return this.elapsedSlots >= decisionBudget - 1e-9;
  }

  summary(): CombatTrialTiming {
    return {
      mode: "server-tick", decisions: this.decisions, simulationTicks: this.simulationTicks, lateSteps: this.lateSteps,
      ...Object.fromEntries([...this.samples].map(([name, values]) => [name, distribution(values)])),
    };
  }
}
