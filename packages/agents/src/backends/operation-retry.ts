import type { ArenaPoint } from "@mlcraft/core";

// No wall clock or extra random draws. A moved agent or changed block can retry
// immediately. Staying put is never a permanent lockout.
export class OperationRetry {
  private last?: string;
  private streak = 0;
  private until = 0;
  readonly stats: Record<string, string | number> = {
    attempts: 0,
    suppressed: 0,
    errors: 0,
  };
  allow(tick: number, op: string, position: ArenaPoint, context: string) {
    const key = [
      op,
      context,
      ...[position.x, position.y, position.z].map((x) => Math.floor(4 * x)),
    ].join("/");
    if (key !== this.last) {
      this.last = key;
      this.streak = this.until = 0;
    }
    if (tick < this.until) {
      this.stats.suppressed = Number(this.stats.suppressed) + 1;
      return false;
    }
    this.stats.attempts = Number(this.stats.attempts) + 1;
    return true;
  }
  failed(tick: number, error: string) {
    this.stats.errors = Number(this.stats.errors) + 1;
    this.stats.lastFailure = /timed?\s*out/i.test(error)
      ? "timeout"
      : /place|block/i.test(error)
        ? "placement"
        : "other";
    this.stats.lastErrorTick = tick;
    if (++this.streak >= 2)
      this.until = tick + Math.min(16, 2 ** Math.min(4, this.streak));
  }
  accepted() {
    this.last = undefined;
    this.stats.acknowledged = Number(this.stats.acknowledged ?? 0) + 1;
  }
}
