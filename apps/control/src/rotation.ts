import {
  rotationPhases,
  secondaryPhase,
  type RotationPhase,
  type RotationCommand,
  type RotationSettings,
  type RotationStatus,
} from "../../../packages/core/src/training-rotation.js";
import type { Store } from "./store.js";

export type SlotTarget = RotationPhase | "hold" | "release";
export type SlotReport = {
  status: "ready" | "saving" | "preparing" | "training" | "released";
  saved: RotationStatus["saved"];
  error?: string;
};
type State = RotationStatus & { paired: boolean };

export function batch(index: number, width: number) {
  return rotationPhases.slice(index, index + width);
}

// A single durable cursor controls both servers. Repeating a command after a
// lost HTTP response must observe the same slot, never start another plan.
export function createRotation(
  store: Pick<Store, "rotation" | "saveRotation">,
  paired: () => boolean,
  sync: (secondary: boolean, target: SlotTarget) => Promise<SlotReport>,
  now = Date.now,
) {
  const state: State = store.rotation<State>("schedule") ?? {
    state: "stopped",
    paired: paired(),
    settings: { minutes: 60, parallel: paired() ? 2 : 1 },
    round: 1,
    current: [],
    next: [],
    saved: {},
  };
  const last = new Map<RotationPhase, number>();
  let pending: Promise<void> | undefined;
  const nextIndex = () => {
    const tail = state.current.at(-1);
    return tail
      ? (rotationPhases.indexOf(tail.phase) + 1) % rotationPhases.length
      : 0;
  };
  function save() {
    state.next = batch(nextIndex(), state.settings.parallel);
    store.saveRotation("schedule", state);
  }
  function select(index: number) {
    state.current = batch(index, state.settings.parallel).map((phase) => ({
      phase,
      remainingMs: state.settings.minutes * 60000,
      status: "waiting",
    }));
    last.clear();
  }
  async function update() {
    if (state.state === "stopped" || state.state === "paused") return;
    const running = state.state === "running";
    const errors: string[] = [];
    const results = await Promise.all(
      (state.paired ? [false, true] : [false]).map(async (secondary) => {
        const item = state.current.find(
          (i) => !state.paired || secondaryPhase(i.phase) === secondary,
        );
        const train = running && item && item.remainingMs > 0;
        const target = train
          ? item.phase
          : state.state === "stopping"
            ? "release"
            : "hold";
        try {
          const report = await sync(secondary, target);
          Object.assign(state.saved, report.saved);
          if (report.error) errors.push(report.error);
          if (item) {
            item.status = report.status;
            const time = now();
            const prior = last.get(item.phase);
            if (train && report.status === "training") {
              if (prior !== undefined)
                item.remainingMs = Math.max(
                  0,
                  item.remainingMs - Math.max(0, Math.min(5000, time - prior)),
                );
              last.set(item.phase, time);
            } else last.delete(item.phase);
          }
          return report.status === "ready" || report.status === "released";
        } catch (error) {
          if (item) {
            item.status = "blocked";
            last.delete(item.phase);
          }
          errors.push(
            (secondary ? "Secondary" : "Primary") +
              " server · " +
              (error as Error).message,
          );
          return false;
        }
      }),
    );
    state.error = errors.join(" · ") || undefined;
    if (results.every(Boolean) && !state.error) {
      if (state.state === "stopping") {
        state.state = "stopped";
        state.current = [];
      } else if (state.state === "pausing") state.state = "paused";
      else {
        if (state.state === "switching" || running) {
          const index = nextIndex();
          if (index === 0) state.round++;
          select(index);
        }
        state.state = "running";
      }
      last.clear();
    }
    save();
  }
  function tick() {
    return (pending ??= update().finally(() => {
      pending = undefined;
    }));
  }
  async function command(action: RotationCommand, settings?: RotationSettings) {
    await pending;
    if (action === "start" || action === "configure") {
      if (!settings) throw Error("Choose a duration and parallel phase count");
      if (action === "start" && state.state !== "stopped")
        throw Error("Rotation is already active");
      if (state.state === "stopped") state.paired = paired();
      if (!state.paired && settings.parallel === 2)
        throw Error("Two independent training servers are required");
      state.settings = settings;
      if (action === "start") {
        state.round = 1;
        select(0);
        state.state = "starting";
      }
    } else if (action === "resume" && state.state === "paused")
      state.state = "starting";
    else if (
      action === "pause" &&
      ["running", "starting", "switching"].includes(state.state)
    )
      state.state = "pausing";
    else if (action === "next" && state.state === "running")
      state.state = "switching";
    else if (action === "stop" && state.state !== "stopped")
      state.state = "stopping";
    else throw Error("Cannot " + action + " this rotation");
    if (action !== "configure") {
      last.clear();
      state.error = undefined;
    }
    save();
    return state;
  }
  return { command, tick, status: () => state, drain: () => pending };
}
