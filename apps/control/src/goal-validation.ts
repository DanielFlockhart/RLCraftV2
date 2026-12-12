import { z } from "zod";
import {
  liveGoalInput,
  progressionWorldContext,
  type AgentInputFrame,
  type AgentState,
  type GoalMemory,
  type GoalValidation,
  type GoalPrediction,
} from "@mlcraft/core";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";
import type { GoalModelManager } from "./goal-models.js";

const object = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" ? (x as Record<string, unknown>) : {};
const name = (x: unknown) =>
  typeof x === "string" ? x.replace(/^minecraft:/, "") : "";
const position = z.object({ x: z.number(), y: z.number(), z: z.number() });
const request = z
  .object({
    runId: z.uuid(),
    username: z.string().min(1).max(32),
    objective: z.string().min(1).max(128),
  })
  .strict();

export function remember(
  frame: AgentInputFrame,
  episode: number,
  milestones: string[],
  previous?: GoalMemory,
): GoalMemory {
  const at = frame.at;
  const prior = previous?.episode === episode ? previous : undefined;
  const storage = (prior?.storage ?? []).map((s) => ({
    ...s,
    accessible: false,
  }));
  const win = frame.channels["ui.window"];
  const data = object(win?.status === "ready" ? win.data : null);
  const size = Number(data.inventoryStart);
  // A protocol window number is reused. Keep only one unlocated snapshot.
  if (
    /^(generic_9x[1-6]|shulker_box|hopper|chest)$/.test(name(data.type)) &&
    Number.isInteger(size) &&
    size > 0 &&
    size <= 54 &&
    Array.isArray(data.slots) &&
    data.slots.length >= size
  ) {
    const pos = position.safeParse(data.position);
    const dimension = name(
      object(frame.channels["world.game"]?.data).dimension,
    );
    const id =
      pos.success && dimension
        ? [dimension, pos.data.x, pos.data.y, pos.data.z].join("/")
        : "last-open-storage";
    const slots = data.slots.slice(0, size).flatMap((s, slot) => {
      const item = object(s),
        key = name(item.name),
        count = Number(item.count);
      return key &&
        key !== "air" &&
        Number.isInteger(count) &&
        count > 0 &&
        count <= 64
        ? [{ slot, item: "minecraft:" + key, count }]
        : [];
    });
    const old = storage.findIndex((s) => s.id === id);
    if (old >= 0) storage.splice(old, 1);
    storage.unshift({ id, size, slots, accessible: true, seenAt: at });
  }
  const sources = new Map((prior?.sources ?? []).map((s) => [s.item, s]));
  const sample = frame.channels["world.blocks"];
  const blocks = object(sample?.status === "ready" ? sample.data : null).blocks;
  if (Array.isArray(blocks))
    for (const block of blocks) {
      const row = object(block),
        key = name(row.name);
      if (!key || row.loaded === false) continue;
      const item = key.endsWith("_log")
        ? key
        : ["stone", "cobblestone"].includes(key)
          ? "cobblestone"
          : ["iron_ore", "deepslate_iron_ore"].includes(key)
            ? "raw_iron"
            : key === "deepslate"
              ? "cobbled_deepslate"
              : ["coal_ore", "deepslate_coal_ore"].includes(key)
                ? "coal"
                : "";
      if (item)
        sources.set(item, {
          item,
          seenAt: at,
          position: position.safeParse(row.position).data,
        });
    }
  return {
    at,
    episode,
    milestones,
    storage: storage.slice(0, 32),
    sources: [...sources.values()]
      .sort((a, b) => b.seenAt - a.seenAt)
      .slice(0, 64),
  };
}

export function progressionInput(
  frame: AgentInputFrame,
  agent: AgentState,
  objective: string,
  memory: GoalMemory,
  outcomes: GoalValidation["outcomes"],
) {
  const live = liveGoalInput(frame, agent);
  if (!live) throw new Error("Enable self.inventory to validate an agent");
  const context: Record<string, number | boolean> = {
    ...progressionWorldContext(frame),
    health: live.input.context.health,
    hunger: live.input.context.hunger,
    exploration_allowed: true,
  };
  if (frame.channels["world.blocks"]?.status === "ready") {
    context.table_accessible = live.input.context.crafting_table_accessible;
    if (live.input.context.furnace_accessible)
      context.furnace_accessible = true;
  }
  for (const id of memory.milestones) context["completed:" + id] = true;
  for (const s of memory.sources)
    if (s.seenAt === frame.at) context["source:" + s.item] = true;
  return {
    objective,
    inventory: live.display,
    storage_inventories: memory.storage,
    context,
    outcomes,
  };
}

export function advance(
  v: GoalValidation,
  input: ReturnType<typeof progressionInput>,
  memory: GoalMemory,
) {
  const { at, episode, milestones } = memory;
  if (episode !== v.episode || at - v.at > 10000) {
    delete v.pending;
    v.outcomes = [];
  }
  v.outcomes = v.outcomes.filter((o) => at - o.at < 30000);
  const p = v.pending;
  const count = (goal: string) =>
    input.inventory.slots.reduce(
      (n, s) => n + (name(s.item) === goal.split(":")[1] ? s.count : 0),
      0,
    );
  let event = "observing";
  if (p) {
    const [action, item] = p.goal.split(":");
    const success =
      (["prepare", "retrieve", "acquire"].includes(action) &&
        count(p.goal) > p.count) ||
      (action === "milestone" &&
        milestones.includes(item) &&
        !p.milestones.includes(item)) ||
      (action === "EAT" && Number(input.context.hunger) > p.food);
    if (success || at - p.since >= 15000) {
      const previous = v.outcomes.find((o) => o.goal === p.goal);
      v.outcomes = [
        {
          goal: p.goal,
          failures: success ? 0 : Math.min(2, (previous?.failures ?? 0) + 1),
          succeeded: success,
          at,
        },
        ...v.outcomes.filter((o) => o.goal !== p.goal),
      ].slice(0, 32);
      if (success) {
        v.observed++;
        v.durationMs += at - p.since;
        event = "observed " + p.goal;
      } else {
        v.expired++;
        event = "no evidence for " + p.goal;
      }
      delete v.pending;
    }
  }
  // An observation window never establishes who attempted the action.
  input.outcomes = [];
  return (prediction: GoalPrediction) => {
    const goal = prediction.goal;
    if (goal !== v.pending?.goal) delete v.pending;
    if (
      goal &&
      !v.pending &&
      (/^(acquire|retrieve|prepare|milestone):/.test(goal) || goal === "EAT")
    )
      v.pending = {
        goal,
        since: at,
        count: count(goal),
        food: Number(input.context.hunger),
        milestones,
      };
    if (v.recent[0]?.goal === goal) v.repeats++;
    v.samples++;
    if (prediction.teacher_goal === goal) v.matched++;
    if (prediction.recovery) v.recovered++;
    v.episode = episode;
    v.at = at;
    v.recent = [
      { at, goal, teacher: prediction.teacher_goal ?? null, event },
      ...v.recent,
    ].slice(0, 30);
    return v;
  };
}

export function liveValidator(
  store: Store,
  scheduler: Scheduler,
  models: GoalModelManager,
) {
  const busy = new Set<string>();
  return async (modelId: string, body: unknown) => {
    const { runId, username, objective } = request.parse(body);
    const run = store.getRun(runId);
    const agent = store.agents(runId).find((a) => a.username === username);
    const job = models.get(modelId);
    if (
      !job.modelVersion.startsWith("progression-") ||
      job.status !== "completed"
    )
      throw new Error("Select a completed progression model");
    if (
      run?.spec.mode !== "minecraft" ||
      run.status !== "running" ||
      agent?.status !== "active"
    )
      throw new Error("Choose an active Minecraft agent");
    if (busy.has(agent.id)) throw new Error("Observation in progress");
    busy.add(agent.id);
    try {
      const frame = await scheduler.observeAgent(runId, username);
      const prior = store.goalMemory(agent);
      if (prior && frame.at <= prior.at)
        throw new Error("Awaiting a fresh observation");
      const episode = run.episode;
      const evidence = store
        .goalEvidence(agent)
        .filter(
          (r) => !run.spec.arena?.resetEachEpisode || r.episode === episode,
        );
      const memory = remember(
        frame,
        run.spec.arena?.resetEachEpisode ? episode : 0,
        evidence.map((r) => r.milestoneId),
        prior,
      );
      const v: GoalValidation = store.goalValidation(
        modelId,
        agent,
        objective,
      ) ?? {
        modelId,
        runId,
        username,
        objective,
        started: frame.at,
        at: frame.at,
        episode: memory.episode,
        samples: 0,
        matched: 0,
        observed: 0,
        expired: 0,
        repeats: 0,
        recovered: 0,
        durationMs: 0,
        milestones: [],
        outcomes: [],
        recent: [],
      };
      const example = progressionInput(
        frame,
        agent,
        objective,
        memory,
        v.outcomes,
      );
      const finish = advance(v, example, memory);
      const prediction = await models.predict(modelId, { example });
      finish(prediction);
      v.milestones = [
        ...new Set([
          ...v.milestones,
          ...evidence
            .filter((r) => r.at > v.started && r.at <= frame.at)
            .map((r) => r.milestoneId),
        ]),
      ];
      if ((store.goalMemory(agent)?.at ?? 0) < frame.at)
        store.saveGoalMemory(agent, memory);
      store.saveGoalValidation(agent, v);
      return { validation: v, memory, prediction, example };
    } finally {
      busy.delete(agent.id);
    }
  };
}
