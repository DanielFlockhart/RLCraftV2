import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Run, RunSpec } from "@mlcraft/core";
import type { Store } from "./store.js";
import { reconcileCombat } from "./combat-commit.js";

/** Resume only complete episode-boundary learner state, never partial world state. */
export function recoverySpec(
  run: Run,
  checkpoint: Record<string, any>,
): RunSpec {
  if (
    run.spec.component !== "pipeline" ||
    run.spec.preview ||
    !["motor", "pvp", "interaction", "skill"].includes(run.spec.stage)
  )
    throw new Error(
      "This stage has no automatic checkpoint continuation; rerun it manually.",
    );
  if (
    checkpoint.kind !== "neat-rl" ||
    checkpoint.resumeState?.version !== 1 ||
    !Number.isSafeInteger(checkpoint.episode) ||
    checkpoint.episode < 1 ||
    checkpoint.episode >= run.spec.episodes
  )
    throw new Error(
      "No complete, unfinished population checkpoint is available.",
    );
  const spec = { ...run.spec, startPaused: run.recovery?.wasPaused ?? false };
  // Learner validation compares the original run settings. Runtime playback is
  // restored after admission instead of silently changing the checkpoint contract.
  if (spec.skill) spec.skill={...spec.skill,source:undefined,resume:run.id,transfer:false};
  if (spec.stage === "skill") return spec;
  if (spec.stage === "interaction") {
    spec.interactionResume = run.id;
    spec.interactionTransfer = false;
  } else if (spec.stage === "pvp") {
    spec.combatSource = undefined;
    spec.combatResume = run.id;
    spec.combatTransfer = false;
    spec.combatRebatch = false;
  } else {
    spec.motorSource = undefined;
    spec.motorResume = run.id;
    spec.motorTransfer = false;
  }
  return spec;
}

export function linkRecoveredRun(
  store: Store,
  source: Run,
  replacement: Run,
  validateOnly = false,
) {
  const links = [
    [
      source.spec.motorFullRunId,
      source.spec.motorFullRunStage,
      store.motorFullRun.bind(store),
      store.saveMotorFullRun.bind(store),
    ],
    [
      source.spec.combatFullRunId,
      source.spec.combatFullRunStage,
      store.combatFullRun.bind(store),
      store.saveCombatFullRun.bind(store),
    ],
    [
      source.spec.interactionFullRunId,
      source.spec.interactionFullRunStage,
      store.interactionFullRun.bind(store),
      store.saveInteractionFullRun.bind(store),
    ],
    [
      source.spec.locomotionFullRunId,
      source.spec.locomotionFullRunStage,
      store.locomotionFullRun.bind(store),
      store.saveLocomotionFullRun.bind(store),
    ],
  ] as const;
  for (const [id, index, get, save] of links) {
    if (!id || index === undefined) continue;
    const plan = get(id);
    const stage = plan?.stages[index];
    if (stage?.runIds.at(-1) === replacement.id) continue;
    if (
      !plan ||
      !stage ||
      !["running", "paused"].includes(plan.status) ||
      plan.stageIndex !== index ||
      plan.pendingStageIndex !== undefined ||
      stage.runIds.at(-1) !== source.id
    )
      throw new Error("Training plan changed; resume the plan manually.");
    if (validateOnly) continue;
    stage.runIds.push(replacement.id);
    plan.updatedAt = new Date().toISOString();
    // All four plan variants retain their own persisted schema.
    (save as (value: NonNullable<typeof plan>) => void)(plan);
  }
  if (source.spec.motorTerrain) {
    const plan = store.motorTerrainRun(source.spec.motorTerrain.planId);
    if (plan?.runIds.at(-1) === replacement.id) return;
    if (!plan || plan.status !== "running" || plan.runIds.at(-1) !== source.id)
      throw new Error("Terrain plan changed; resume it manually.");
    if (validateOnly) return;
    plan.runIds.push(replacement.id);
    plan.updatedAt = new Date().toISOString();
    store.saveMotorTerrainRun(plan);
  }
}

export async function recoverRuns(deps: {
  store: Store;
  artifactDir: string;
  enqueue: (
    spec: RunSpec,
    generation?: string,
    revision?: string,
  ) => Promise<Run>;
  stopped: () => boolean;
}) {
  const { store } = deps;
  for (const source of store.recoveryRuns()) {
    if (deps.stopped()) break;
    if (source.recovery?.status !== "pending") continue;
    let admitted: Run | undefined;
    try {
      // Detect a replacement persisted before a crash between admission and intent acknowledgement.
      let replacement = store.continuationOf(source.id);
      if (!replacement) {
        await reconcileCombat(deps.artifactDir,source,store);
        const checkpoint = JSON.parse(
          await readFile(
            resolve(deps.artifactDir, source.id, "checkpoint.json"),
            "utf8",
          ),
        );
        const spec = recoverySpec(source, checkpoint);
        linkRecoveredRun(
          store,
          source,
          { ...source, id: "validation-only" },
          true,
        );
        if (deps.stopped()) break;
        replacement = await deps.enqueue(
          spec,
          source.world?.generationId,
          source.backend?.revision,
        );
        admitted = replacement;
      }
      if (source.playback && replacement.status === "queued") {
        replacement.playback = { ...source.playback, manual: undefined };
        store.saveRun(replacement);
      }
      // Linking is idempotent when the acknowledgement was interrupted.
      const alreadyLinked =
        source.recovery?.replacementRunId === replacement.id;
      if (!alreadyLinked) linkRecoveredRun(store, source, replacement);
      source.recovery = {
        ...source.recovery!,
        status: "resumed",
        replacementRunId: replacement.id,
        reason: undefined,
      };
      store.log({
        at: Date.now(),
        level: "info",
        source: "recovery",
        runId: source.id,
        message: `Continued from the last saved episode in run ${replacement.id}.`,
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (admitted && store.getRun(admitted.id)?.status === "queued")
        store.saveRun({
          ...admitted,
          status: "cancelled",
          error: `Recovery admission rolled back: ${reason}`,
        });
      source.recovery = { ...source.recovery!, status: "blocked", reason };
      store.log({
        at: Date.now(),
        level: "warn",
        source: "recovery",
        runId: source.id,
        message: `Automatic recovery needs attention: ${reason}`,
      });
    }
    source.updatedAt = new Date().toISOString();
    store.saveRun(source);
  }
}

export async function waitForMinecraft(
  server: { state: { status: string; error?: string } },
  signal: AbortSignal,
  timeoutMs = 185000,
) {
  const deadline = Date.now() + timeoutMs;
  while (server.state.status === "starting") {
    signal.throwIfAborted();
    if (Date.now() >= deadline)
      throw new Error("Minecraft readiness timed out.");
    await new Promise((done) => setTimeout(done, 100));
  }
  signal.throwIfAborted();
  if (server.state.status !== "running")
    throw new Error(server.state.error ?? "Minecraft is not running.");
}
