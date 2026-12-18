import {
  rotationPhases,
  secondaryPhase,
  type RotationPhase,
  type RotationCommand,
  type RotationSettings,
  type RotationStatus,
  type RotationTurn,
} from "../../../packages/core/src/training-rotation.js";
import type { Store } from "./store.js";
import { updateBudget, type Paces, type Progress } from "./rotation-budget.js";

export type SlotTarget = RotationPhase | "hold" | "release";
export type SlotReport = {
  status: "ready" | "saving" | "preparing" | "training" | "released";
  saved: RotationStatus["saved"];
  progress?: Progress;
  error?: string;
};
type State = RotationStatus & {
  paired: boolean;
  visits?: number[];
  paces?: Paces;
};

// Each server advances only after its own verified handoff. Commands which
// change ownership still wait for both servers.
export function createRotation(
  store: Pick<Store, "rotation" | "saveRotation">,
  paired: () => boolean,
  sync: (secondary: boolean, target: SlotTarget) => Promise<SlotReport>,
  now = Date.now,
) {
  const state: State = store.rotation<State>("schedule") ?? {
    state: "stopped",
    paired: paired(),
    settings: { minutes: 120, parallel: paired() ? 2 : 1 },
    round: 1,
    current: [],
    next: [],
    saved: {},
  };
  const last = new Map<RotationPhase, number>();
  let pending: Promise<void> | undefined;
  // Import the previous lockstep cursor without restarting an active budget.
  const first = state.current[0];
  const visits = (state.visits ??= rotationPhases.map(
    (_, i) =>
      state.round -
      1 +
      Number(!!first && i < rotationPhases.indexOf(first.phase)),
  ));
  const paces = (state.paces ??= {});
  const suspended = (state.suspended ??= {});
  function upcoming() {
    // Count in-flight visits for the preview. On parallelism changes, the
    // least visited phases catch up first, even if one server is a loop ahead.
    const counts = visits.slice();
    for (const item of state.current)
      counts[rotationPhases.indexOf(item.phase)]++;
    const ordered = rotationPhases
      .map((phase, i) => ({ phase, count: counts[i] }))
      .filter((p) => !suspended[p.phase])
      .sort((a, b) => a.count - b.count);
    if (state.settings.parallel === 1)
      return ordered.slice(0, 1).map((p) => p.phase);
    return [true, false].flatMap((remote) =>
      ordered
        .filter((p) => secondaryPhase(p.phase) === remote)
        .slice(0, 1)
        .map((p) => p.phase),
    );
  }
  function save() {
    state.next = upcoming();
    store.saveRotation("schedule", state);
  }
  function turn(phase: RotationPhase): RotationTurn {
    const baseMinutes = state.settings.minutes;
    return {
      phase,
      baseMinutes,
      remainingMs: baseMinutes * 60000,
      status: "waiting",
    };
  }
  function advance(finished: RotationTurn[]) {
    const next = upcoming();
    for (const item of finished) {
      visits[rotationPhases.indexOf(item.phase)]++;
      last.delete(item.phase);
    }
    if (!next.length && finished.length === state.current.length) {
      state.state = "paused";
      state.current = [];
      return;
    }
    if (next.length)
      state.round =
        Math.min(...visits.filter((_, i) => !suspended[rotationPhases[i]])) + 1;
    if (finished.length === state.current.length)
      state.current = next.map(turn);
    else {
      state.current = state.current.flatMap((item) => {
        if (!finished.includes(item)) return [item];
        const phase = next.find(
          (p) => secondaryPhase(p) === secondaryPhase(item.phase),
        );
        return phase ? [turn(phase)] : [];
      });
    }
  }
  function trackRetries(
    item: RotationTurn,
    progress: Progress,
    error?: string,
  ) {
    const step = progress.step ?? 0;
    if (
      item.retry &&
      (item.retry.step !== step ||
        (item.review !== undefined &&
          progress.review !== undefined &&
          item.review !== progress.review))
    ) {
      item.retry = undefined;
    }
    // A retry timestamp represents one controller decision, however often it is polled.
    const at = progress.retryAt;
    if (!error || at === undefined || item.retry?.at === at) return;
    const reason = error.replace(/ Retrying in 30 seconds\.$/, "");
    const count = item.retry?.reason === reason ? item.retry.count + 1 : 1;
    item.retry = { at, reason, step, count };
    if (count >= 2) {
      suspended[item.phase] = { at: now(), reason };
      item.remainingMs = 0;
    }
  }
  async function update() {
    if (state.state === "stopped" || state.state === "paused") return;
    const running = state.state === "running";
    const errors: string[] = [];
    const finished: RotationTurn[] = [];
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
          if (train && item && report.progress)
            trackRetries(item, report.progress, report.error);
          if (report.error && !(train && item && suspended[item.phase]))
            errors.push(report.error);
          if (item) {
            item.status = report.status;
            const time = now();
            const prior = last.get(item.phase);
            const training = train && report.status === "training";
            const elapsed =
              training && prior !== undefined
                ? Math.max(0, Math.min(5000, time - prior))
                : 0;
            if (train && report.progress && !suspended[item.phase]) {
              updateBudget(item, paces, report.progress, elapsed);
            }
            if (training) {
              item.remainingMs = Math.max(0, item.remainingMs - elapsed);
              last.set(item.phase, time);
            } else last.delete(item.phase);
            if (!train && report.status === "ready" && !report.error)
              finished.push(item);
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
          advance(state.current);
        }
        if (state.current.length) state.state = "running";
      }
      last.clear();
    } else if (
      running &&
      state.current.length === 2 &&
      state.settings.parallel === 2 &&
      finished.length
    ) {
      advance(finished);
    }
    save();
  }
  function tick() {
    return (pending ??= update().finally(() => {
      pending = undefined;
    }));
  }
  async function command(
    action: RotationCommand,
    settings?: RotationSettings,
    phase?: RotationPhase,
  ) {
    await pending;
    if (action === "retry") {
      if (!phase || !suspended[phase]) throw Error("Choose a suspended phase");
      if (state.current.some((t) => t.phase === phase))
        throw Error("Wait for the checkpoint handoff");
      delete suspended[phase];
      const i = rotationPhases.indexOf(phase);
      visits[i] = Math.max(visits[i], state.round - 1);
      if (
        state.state !== "stopped" &&
        state.current.length < state.settings.parallel &&
        !state.current.some(
          (t) => secondaryPhase(t.phase) === secondaryPhase(phase),
        )
      ) {
        state.current.push(turn(phase));
      }
      save();
      return state;
    }
    if (action === "start" || action === "configure") {
      if (!settings) throw Error("Choose a duration and parallel phase count");
      if (action === "start" && state.state !== "stopped")
        throw Error("Rotation is already active");
      if (state.state === "stopped") state.paired = paired();
      if (!state.paired && settings.parallel === 2)
        throw Error("Two independent training servers are required");
      state.settings = settings;
      if (action === "start") {
        if (!upcoming().length) throw Error("Retry a suspended phase first");
        state.round = 1;
        visits.fill(0);
        state.current = [];
        state.current = upcoming().map(turn);
        state.state = "starting";
      }
    } else if (
      action === "resume" &&
      state.state === "paused" &&
      state.current.length
    )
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
