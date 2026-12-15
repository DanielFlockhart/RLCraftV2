import type { SkillTrialTiming } from "@mlcraft/core";
import { distribution } from "./combat-timing.js";

// Observe the existing asynchronous policy loops. Never add a barrier between
// agents or use timing data for fitness, control or early termination.
export class SkillTiming {
  private readonly samples = {
    observationMs: [] as number[],
    inferenceMs: [] as number[],
    actionApplyMs: [] as number[],
    stepMs: [] as number[],
  };
  private readonly dispatch = new Map<
    number,
    { min: number; max: number; count: number }
  >();
  private decisions = 0;
  private lateSteps = 0;
  constructor(
    readonly setupMs: number,
    readonly tickMs: number,
    private readonly stride = 1,
  ) {}

  record(
    tick: number,
    observationMs: number,
    start: number,
    sent: number,
    applied: number,
    end: number,
  ) {
    this.decisions++;
    // A full Minecraft tick beyond the requested sleep, excluding action time.
    if (end - applied - this.tickMs >= 50) this.lateSteps++;
    if ((this.decisions - 1) % this.stride === 0) {
      this.samples.observationMs.push(observationMs);
      this.samples.inferenceMs.push(sent - start);
      this.samples.actionApplyMs.push(applied - sent);
      this.samples.stepMs.push(end - start);
    }
    const range = this.dispatch.get(tick) ?? { min: sent, max: sent, count: 0 };
    range.min = Math.min(range.min, sent);
    range.max = Math.max(range.max, sent);
    range.count++;
    this.dispatch.set(tick, range);
  }

  summary(
    elapsedMs: number,
    firstTick?: number,
    lastTick?: number,
  ): SkillTrialTiming {
    const dispatchSpreadMs = Array.from(this.dispatch.values())
      .filter((r) => r.count > 1)
      .map((r) => r.max - r.min);
    return {
      mode: "wall-clock",
      elapsedMs,
      setupMs: this.setupMs,
      decisions: this.decisions,
      lateSteps: this.lateSteps,
      simulationTicks:
        firstTick !== undefined &&
        lastTick !== undefined &&
        lastTick >= firstTick
          ? lastTick - firstTick
          : undefined,
      ...Object.fromEntries(
        Object.entries({ ...this.samples, dispatchSpreadMs })
          .filter(([, values]) => values.length)
          .map(([name, values]) => [name, distribution(values)]),
      ),
    };
  }
}

// Old plugins may not return ticks. Keep recording the local timings either way.
export function sampleServerTick(read: () => Promise<{ serverTick?: number }>) {
  return Promise.race([
    read()
      .then((s) => s.serverTick)
      .catch(() => undefined),
    new Promise<undefined>((resolve) => setTimeout(resolve, 150)),
  ]);
}
