import type { Run } from "@mlcraft/core";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import { reconcileCombat } from "./combat-commit.js";

type Plan = { id: string; status: string; error?: string; retryAt?: number };
type Options<P extends Plan> = {
  stopped: () => boolean;
  prepare?: () => void;
  list: () => P[];
  get: (id: string) => P | undefined;
  ready?: (plan: P) => boolean;
  advance: (plan: P, publish: () => void) => Promise<void>;
  save: (plan: P) => void;
  failure: (plan: P) => "paused" | "failed" | "retry";
};

// One polling and persistence contract for both existing plan formats.
// A stage can publish an intermediate update before starting asynchronous work.
// Never overwrite that update, or a user action, with an older snapshot.
export function fullRunController<P extends Plan>(options: Options<P>) {
  let pending: Promise<void> | undefined;
  async function cycle() {
    options.prepare?.();
    for (const plan of options.list()) {
      if (options.stopped()) return;
      if (
        plan.status !== "running" ||
        (plan.retryAt ?? 0) > Date.now() ||
        options.ready?.(plan) === false
      )
        continue;
      let before = JSON.stringify(plan);
      function publish() {
        if (
          JSON.stringify(plan) === before ||
          JSON.stringify(options.get(plan.id)) !== before
        )
          return;
        options.save(plan);
        before = JSON.stringify(plan);
      }
      try {
        await options.advance(plan, publish);
        publish();
      } catch (error) {
        const latest = options.get(plan.id);
        if (latest?.status !== "running" || JSON.stringify(latest) !== before)
          continue;
        const message = error instanceof Error ? error.message : String(error);
        const policy = options.failure(latest);
        if (policy === "retry") scheduleRetry(latest, message);
        else {
          latest.status = policy;
          latest.error = message;
        }
        options.save(latest);
      }
    }
  }
  function tick() {
    if (options.stopped()) return Promise.resolve();
    return (pending ??= cycle().finally(() => {
      pending = undefined;
    }));
  }
  return {
    tick,
    busy: () => !!pending,
    drain: () => pending ?? Promise.resolve(),
  };
}

export function scheduleRetry(
  plan: Plan & { retryRequested?: boolean },
  reason: string,
) {
  plan.retryAt = Date.now() + 30000;
  plan.retryRequested = true;
  plan.error = reason + " Retrying in 30 seconds.";
}

export function activeRun(
  run?: Run,
): run is Run & { status: "queued" | "running" | "paused" | "pausing" } {
  return (
    !!run && ["queued", "running", "paused", "pausing"].includes(run.status)
  );
}

export type PlanAction = "pause" | "resume" | "cancel";
export function controlFullRun(
  plan: Plan,
  action: PlanAction,
  children: (Run | undefined)[],
  store: Pick<Store, "saveRun">,
  scheduler: Pick<Scheduler, "action">,
) {
  const runs = children.filter(activeRun);
  if (action === "resume" && runs.some((r) => r.status === "pausing"))
    throw Error("Wait for the current trial to pause");
  if (action === "pause" && ["running", "paused"].includes(plan.status))
    plan.status = "paused";
  else if (action === "resume" && ["paused", "failed"].includes(plan.status)) {
    plan.status = "running";
    plan.error = undefined;
    plan.retryAt = undefined;
  } else if (action === "cancel" && ["running", "paused"].includes(plan.status))
    plan.status = "cancelled";
  else throw Error(`Cannot ${action} a ${plan.status} Full Run`);
  for (const run of runs) {
    if (
      action === "cancel" ||
      (action === "pause" && run.status === "running") ||
      (action === "resume" && run.status === "paused")
    )
      scheduler.action(run.id, action);
    else if (run.status === "queued") {
      run.spec.startPaused = action === "pause";
      store.saveRun(run);
    }
  }
}

// Check for a durable episode before deciding whether to retry an interrupted
// worker. Frozen panels have no journal and must be replayed on the same seed.
export async function segmentState(
  root: string,
  store: Store,
  scheduler: Pick<Scheduler, "hasMinecraftWorkers">,
  run?: Run,
  verifiedRunId?: string,
) {
  if (activeRun(run)) return { kind: "active", run } as const;
  if (scheduler.hasMinecraftWorkers()) return { kind: "waiting" } as const;
  if (!run) return { kind: "new" } as const;
  const committed =
    run.id === verifiedRunId ||
    (run.status === "completed" && run.spec.stage === "pvp")
      ? undefined
      : await reconcileCombat(root, run, store);
  return {
    kind: "settled",
    run,
    committed,
    complete: run.status === "completed" || committed === run.spec.episodes,
  } as const;
}
