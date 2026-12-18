import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { CombatFullRun, Run } from "@mlcraft/core";
import {
  combatSessions,
  combatTrialPlan,
  COMBAT_CATALOG_MIN_WIN_RATE,
} from "../../../packages/core/src/combat.js";
import {
  currentCourse,
  skillTicks,
  defaultGate,
  defaultExamGate,
  defaultTolerance,
} from "../../../packages/core/src/skill-course.js";
import { skillGeneralistIds } from "../../../packages/core/src/phase3.js";
import type { SkillPlan } from "../../../packages/core/src/skill-plan.js";
import type {
  RotationPhase,
  RotationStatus,
} from "../../../packages/core/src/training-rotation.js";
import { createSkillPlan } from "./skill-plan.js";
import { rotationProgress } from "./rotation-budget.js";
import { MotorNeat } from "../../../packages/agents/src/motor-neat.js";
import { CombatNeat } from "../../../packages/agents/src/combat-neat.js";
import { reconcileCombat } from "./combat-commit.js";
import { activeRun } from "./full-run.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import type { SlotTarget, SlotReport } from "./rotation.js";

type Plan = SkillPlan | CombatFullRun;
type Save = { id: string; at: number; runId?: string; hash?: string };
type Slot = {
  mode: "free" | "saving" | "ready" | "active";
  id?: string;
  phase?: RotationPhase;
  saves: Partial<Record<RotationPhase, Save>>;
};
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
const phaseOf = (p: Plan): RotationPhase =>
  "settings" in p ? (p.settings.network.slice(0, 2) as RotationPhase) : "3D";
function fresh(phase: RotationPhase, agents: number): Plan {
  const id = randomUUID();
  const common = { population: 256, agents, seed: 42, tickMs: 100 };
  if (phase === "3D") {
    const now = new Date().toISOString();
    const length = combatTrialPlan(
      1,
      agents,
      common.population,
    ).episodesPerEvolution;
    const stages = combatSessions.map(({ id: session }) => ({
      ...common,
      session,
      episodes: 20 * length,
      ticksPerEpisode: 120,
      minWinRate: COMBAT_CATALOG_MIN_WIN_RATE,
      runIds: [],
    }));
    return {
      id,
      status: "paused",
      stageIndex: 0,
      curriculum: "catalog",
      createdAt: now,
      updatedAt: now,
      stages: [
        ...stages,
        {
          ...stages.at(-1)!,
          minWinRate: undefined,
          continuous: true,
          ticksPerEpisode: 240,
          runIds: [],
        },
      ],
    };
  }
  const network = skillGeneralistIds.find((key) => key.slice(0, 2) === phase)!;
  return createSkillPlan(
    id,
    {
      ...common,
      network,
      step: 0,
      generations: 12,
      ticksPerEpisode: skillTicks(network),
      examThreshold: defaultExamGate,
      regressionTolerance: defaultTolerance,
    },
    defaultGate,
  );
}

export function createSlot(deps: {
  store: Store;
  scheduler: Scheduler;
  artifacts: string;
  data: string;
  maxAgents: number;
  drain: () => Promise<void>;
  booting: () => boolean;
  accepts: (phase: RotationPhase) => boolean;
}) {
  const { store, scheduler } = deps;
  const slot: Slot = store.rotation<Slot>("slot") ?? {
    mode: "free",
    saves: {},
  };
  const persist = () => store.saveRotation("slot", slot);
  const owns = (id?: string) =>
    slot.mode === "active" && !!id && id === slot.id;
  const reserved = () => slot.mode !== "free";
  function plans(): Plan[] {
    return [...store.skillPlans(), ...store.combatFullRuns(1000)].filter(
      (p) =>
        deps.accepts(phaseOf(p)) &&
        (p.status === "running" || p.status === "paused"),
    );
  }
  function write(p: Plan) {
    if ("settings" in p) store.saveSkillPlan(p);
    else store.saveCombatFullRun(p);
  }
  function population(p: Plan) {
    if ("settings" in p) {
      const segment = store.skillSegment(p.id, p.segment);
      return segment?.spec.component === "pipeline" ? segment.id : p.source;
    }
    const stage = p.stages[p.stageIndex];
    // A failed combat launch stays in runIds even if it never committed.
    // Match combat recovery's source without skipping a damaged checkpoint.
    for (const id of (
      stage?.runIds.slice(stage.runStartIndex ?? 0) ?? []
    ).reverse()) {
      const run = store.getRun(id);
      if (
        run?.status !== "failed" ||
        existsSync(resolve(deps.artifacts, id, "combat-commit.json")) ||
        existsSync(resolve(deps.artifacts, id, "checkpoint.json")) ||
        store.metrics(id, 1).length
      )
        return id;
    }
    return (
      p.navigationSourceRunId ??
      p.stages[p.stageIndex - 1]?.runIds.at(-1) ??
      p.sourceRunId
    );
  }
  const checkpoint = (id: string) =>
    readFile(resolve(deps.artifacts, id, "checkpoint.json"));
  async function verify(run: Run) {
    const bytes = await checkpoint(run.id);
    const cp = JSON.parse(bytes.toString());
    const size =
      run.spec.skill?.population ??
      combatTrialPlan(1, run.spec.agents, run.spec.combatPopulation).population;
    if (
      cp.runId !== run.id ||
      cp.kind !== "neat-rl" ||
      cp.resumeState?.version !== 1 ||
      cp.episode !== run.episode ||
      !Number.isSafeInteger(cp.episode) ||
      cp.episode < 1 ||
      cp.seed !== run.spec.seed ||
      cp.population?.length !== size ||
      (run.spec.skill
        ? cp.network !== run.spec.skill.network
        : cp.session !== run.spec.combat)
    )
      throw Error(
        "Checkpoint does not match the last committed episode for " + run.id,
      );
    // Exercise the actual learner loader before surrendering a live worker.
    if (run.spec.skill) {
      new MotorNeat(
        {
          ...run.spec,
          motorSource: undefined,
          motorResume: run.id,
          motorTransfer: false,
          skill: { ...run.spec.skill, rebatch: false },
        },
        deps.artifacts,
      );
    } else {
      new CombatNeat(
        {
          ...run.spec,
          combatSource: undefined,
          combatResume: run.id,
          combatTransfer: false,
          combatRebatch: false,
        },
        deps.artifacts,
      );
    }
    return bytes;
  }
  async function save(p: Plan) {
    const phase = phaseOf(p);
    const saved: Save = { id: p.id, at: Date.now() };
    const runId = population(p);
    let bytes: Buffer | undefined;
    if (runId) {
      const run = store.getRun(runId);
      if (!run) throw Error("Missing population run " + runId);
      await reconcileCombat(deps.artifacts, run, store);
      bytes = await verify(run);
      saved.runId = runId;
      saved.hash = digest(bytes);
      if ("settings" in p && run.status === "cancelled") p.current = undefined;
    }
    p.status = "paused";
    const dir = resolve(deps.data, "rotation", phase, String(saved.at));
    await mkdir(dir, { recursive: true });
    if (bytes) {
      const file = resolve(dir, "checkpoint.json");
      await writeFile(file, bytes, { flush: true });
      if (digest(await readFile(file)) !== saved.hash)
        throw Error("Checkpoint copy failed verification");
    }
    await writeFile(
      resolve(dir, "plan.json"),
      JSON.stringify({ saved, plan: p }),
      { flush: true },
    );
    write(p);
    slot.saves[phase] = saved;
    persist();
  }
  // Read history at worker boundaries, never on every two-second poll.
  let sample: { key: string; gain?: number } | undefined;
  function progress(plan: Plan) {
    const skill = "settings" in plan;
    const step = skill ? plan.step : plan.stageIndex;
    const config = skill ? plan.settings : plan.stages[step];
    const key = [
      plan.id,
      step,
      skill ? plan.segment : plan.stages[step]?.runIds.length,
    ].join("/");
    if (sample?.key !== key) {
      sample = {
        key,
        gain: config?.population
          ? store.heldOutGain(
              plan.id,
              step,
              !skill,
              config.agents,
              config.population,
            )
          : undefined,
      };
    }
    return rotationProgress(plan, sample.gain);
  }
  function report(status: SlotReport["status"], plan?: Plan): SlotReport {
    const saved: RotationStatus["saved"] = {};
    for (const [key, entry] of Object.entries(slot.saves))
      saved[key as RotationPhase] = entry.at;
    return {
      status,
      saved,
      error: plan?.error,
      progress: plan && progress(plan),
    };
  }
  function live() {
    return store
      .runs(300)
      .find(
        (r) =>
          !r.spec.simulation && r.spec.mode === "minecraft" && activeRun(r),
      );
  }
  async function park(release: boolean) {
    if (slot.mode === "free" && release) return report("released");
    if (slot.mode !== "ready") {
      slot.mode = "saving";
      persist();
      await deps.drain();
      const all = plans();
      const run = live();
      if (run) {
        const owner = run.spec.skill?.planId ?? run.spec.combatFullRunId;
        if (!all.some((p) => p.id === owner))
          throw Error("Another Minecraft run owns the server");
        // Evaluation panels have no resumable journal. Finish them in place.
        if (run.spec.component === "evaluation") {
          if (run.status === "paused") scheduler.action(run.id, "resume");
        } else if (run.status === "running") scheduler.park(run.id);
        else if (run.status === "paused") {
          await verify(run);
          // Release only the worker. Keep the full run and its segment.
          scheduler.action(run.id, "cancel");
        }
        return report("saving");
      }
      if (scheduler.hasMinecraftWorkers()) return report("saving");
      for (const p of all) {
        const prior = slot.saves[phaseOf(p)];
        if (p.status === "running" || prior?.id !== p.id || slot.id === p.id)
          await save(p);
      }
      sample = undefined;
      slot.mode = "ready";
      slot.id = undefined;
      slot.phase = undefined;
      persist();
    }
    if (release) {
      slot.mode = "free";
      persist();
      return report("released");
    }
    return report("ready");
  }
  async function apply(target: SlotTarget): Promise<SlotReport> {
    if (deps.booting()) throw Error("Waiting for the controller");
    if (target === "hold" || target === "release")
      return park(target === "release");
    if (!deps.accepts(target)) throw Error("Phase belongs to another server");
    if (slot.mode === "active" && slot.phase === target) {
      const plan = plans().find((p) => p.id === slot.id);
      if (!plan || plan.status !== "running")
        throw Error("Training plan is no longer running");
      const run = live();
      return report(run?.status === "running" ? "training" : "preparing", plan);
    }
    if (slot.mode !== "ready")
      throw Error("Waiting for a verified checkpoint handoff");
    const saved = slot.saves[target];
    let plan = plans().find((p) => phaseOf(p) === target);
    if (saved && (!plan || plan.id !== saved.id))
      throw Error("Saved training plan has changed for " + target);
    if (
      saved?.runId &&
      (population(plan!) !== saved.runId ||
        digest(await checkpoint(saved.runId)) !== saved.hash)
    )
      throw Error(
        "Restore the verified " + target + " checkpoint before resuming",
      );
    if (!plan) plan = fresh(target, Math.min(32, deps.maxAgents));
    if ("settings" in plan && !currentCourse(plan.settings))
      throw Error("Cannot switch course versions on resume");
    slot.id = plan.id;
    slot.phase = target;
    slot.mode = "active";
    plan.status = "running";
    plan.error = undefined;
    if (!("settings" in plan)) plan.retryRequested = true;
    write(plan);
    persist();
    return report("preparing", plan);
  }
  let pending: Promise<SlotReport> | undefined;
  function sync(target: SlotTarget) {
    if (pending) throw Error("Server handoff in progress");
    return (pending = apply(target).finally(() => {
      pending = undefined;
    }));
  }
  return {
    sync,
    owns,
    reserved,
    canAdvance: (id: string) => !reserved() || owns(id),
    parked: (id: string) =>
      !owns(id) && Object.values(slot.saves).some((s) => s.id === id),
    drain: () => pending,
  };
}
