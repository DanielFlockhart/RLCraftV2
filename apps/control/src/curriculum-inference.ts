import {
  landmarks,
  type SelectorContext,
} from "../../../packages/core/src/skill-selector.js";
import { arenaCellOrigin } from "../../../packages/core/src/arenas.js";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { config, root } from "./config.js";
import type { AgentInputFrame, AgentState, Observation } from "@mlcraft/core";
import { emptyMemory, observeMemory, coord } from "./spatial-memory.js";
import { actionContext, features, generatePlans } from "./planner.js";
import { progressionInput } from "./goal-validation.js";
import type { Assignment, Op } from "../../../packages/core/src/curriculum.js";
import type { SkillFixture } from "../../../packages/core/src/phase3.js";

// One window per episode and agent. Retain observations between infrequent
// routing decisions, without carrying a stale frame into the next sequence.
export function observationWindow(size = 3) {
  if (![1, 3, 8, 16, 32].includes(size))
    throw Error("Unsupported observation window");
  let frames: AgentInputFrame[] = [];
  return (frame: AgentInputFrame) => {
    const last = frames.at(-1);
    if (last && frame.tick === last.tick && frame.at === last.at) return frames;
    if (
      last &&
      (frame.tick <= last.tick ||
        frame.at <= last.at ||
        frame.at - last.at > 1000)
    )
      frames = [];
    frames = [...frames, frame].slice(-size);
    return frames;
  };
}

export function curriculumPlan(
  m: ReturnType<typeof emptyMemory>,
  op: Op,
  f: Pick<SkillFixture, "item" | "output" | "quantity">,
  sharedPlanks = false,
) {
  const item = sharedPlanks ? "oak_planks" : f.output || f.item || "waypoint";
  const operation = (
    {
      deposit: "STORE",
      storeIron: "STORE",
      withdraw: "RETRIEVE",
      table: "PLACE",
      furnace: "PLACE",
      eat: "EAT",
      equip: "EQUIP",
      equipIron: "EQUIP",
    } as Partial<Record<Op, string>>
  )[op];
  m.objective = op === "back" ? "return_waypoint" : "item:" + item;
  m.operation = sharedPlanks ? undefined : operation;
  // Gain objectives require new output even if the inventory already has some.
  m.amount =
    (sharedPlanks ? 4 : f.quantity) +
    (m.operation ? 0 : (m.inventory[item] ?? 0));
  return generatePlans(m)[0];
}
export function frozenInference(job: Assignment) {
  const sources = job.composition.sources;
  const perceptionConfig = sources.perception
    ? JSON.parse(
        readFileSync(
          join(
            config.artifactDir,
            "perception",
            sources.perception,
            "output",
            "config.json",
          ),
          "utf8",
        ),
      )
    : undefined;
  const historySize =
    perceptionConfig?.stage === "2g" ? (perceptionConfig.window ?? 3) : 1;
  const child = ["goal", "perception", "memory"].some((k) => sources[k])
    ? spawn(
        config.PYTHON_PATH,
        [
          "-u",
          join(root, "scripts/learning/curriculum.py"),
          config.artifactDir,
          JSON.stringify(sources),
        ],
        { windowsHide: true },
      )
    : undefined;
  type Prediction = {
    goals?: Record<string, number>;
    memory?: number[];
    perception?: number[];
    recommendation?: string;
    forecast?: { success: number; risk?: number; seconds: number };
    channels?: string[];
  };
  const queue: {
    accept: (data: Prediction) => void;
    reject: (e: Error) => void;
  }[] = [];
  let error = "",
    closed = false;
  const fail = () => {
    closed = true;
    for (const q of queue.splice(0))
      q.reject(Error(error || "Inference process stopped"));
  };
  if (child) {
    child.stderr.on(
      "data",
      (d) => (error = (error + d.toString()).slice(-500)),
    );
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.on("close", fail);
    createInterface({ input: child.stdout }).on("line", (line) => {
      const q = queue.shift();
      try {
        q?.accept(JSON.parse(line));
      } catch {
        q?.reject(Error("Invalid inference response"));
      }
    });
  }
  return {
    close: () => child?.kill(),
    episode(agent: AgentState, episode: number, index: number) {
      let firstMap: ReturnType<typeof emptyMemory>["map"] | undefined;
      const m = emptyMemory(
        agent.id,
        agent.runId,
        agent.username,
        "curriculum",
        "instrumented",
      );
      const window = observationWindow(historySize);
      const rememberFrame = (raw: Observation) =>
        sources.perception && raw.inputs ? window(raw.inputs) : undefined;
      const inspect = async (raw: Observation, op: Op, f?: SkillFixture) => {
        const frame = raw.inputs;
        if (!frame) throw Error("Missing curriculum observation");
        observeMemory(m, frame, agent, episode, []);
        // Return targets must have been seen before leaving the starting area.
        // Each agent has a private map, even when several share the same seed.
        firstMap ??= structuredClone(m.map);
        const stale=job.lesson==="9H.4" && op==="log";
        const recall =
          stale || op === "back" ||
          (job.lesson === "9H.2" && op === "log") ||
          (job.lesson === "9H.3" && op === "withdraw");
        const landmark =
          op === "back"
            ? firstMap.position
            : firstMap.locations
                .filter(
                  (l) =>
                    l.block === (op === "log" ? "oak_log" : "barrel") &&
                    !l.depleted,
                )
                .sort((a, b) => a.y - b.y)[0];
        let recalled: SkillFixture["targets"] | undefined;
        if (f && recall && landmark && firstMap.dimension === m.map.dimension) {
          const origin = arenaCellOrigin(f.arena, index);
          const point = {
            x: Math.floor(landmark.x) - origin.x - 1,
            y: Math.floor(landmark.y) - origin.y - 1,
            z: Math.floor(landmark.z) - origin.z - 1,
          };
          if(stale){
            const old=m.map.cells[coord(landmark)];
            const replacement=m.map.locations.some(l=>l.block==="oak_log"&&!l.depleted&&
              f.targets.some(t=>t.x===Math.floor(l.x)-origin.x-1 && t.z===Math.floor(l.z)-origin.z-1));
            if(old===0 && replacement)recalled=f.targets;
          } else if (
            f.targets.some(
              (t) => t.x === point.x && t.y === point.y && t.z === point.z,
            )
          )
            recalled = f.targets.map((_, i) => ({ ...point, y: point.y + i }));
        }
        const item = f?.output || f?.item || "waypoint";
        const objective =
          (
            {
              log: "wood",
              iron: "iron",
              stonePick: "stone-pick",
              table: "table",
            } as Partial<Record<Op, string>>
          )[op] ?? "survival_complete";
        if (!f) m.objective = "survival_complete";
        const plan = f
          ? curriculumPlan(m, op, f, ["9A.3", "4R.1"].includes(job.lesson))
          : generatePlans(m)[0];
        const source = m.map.locations.find(
          (l) => l.item === item && !l.depleted,
        );
        const first = plan?.steps[0];
        const vector = features(m, first ?? {
          item,
          skill: "EXPLORE",
          quantity: f?.quantity ?? 1,
          target: source?.id,
        });
        const p = m.map.position;
        const map = Array.from({ length: 125 }, (_, i) =>
          p
            ? (m.map.cells[
                coord({
                  x: p.x + (i % 5) - 2,
                  y: p.y + Math.floor(i / 25) - 2,
                  z: p.z + (Math.floor(i / 5) % 5) - 2,
                })
              ] ?? -1)
            : -1,
        );
        let prediction: Prediction = {};
        if (child) {
          if (closed || !m.goal || !m.known)
            throw Error(error || "Missing inference inputs");
          const example = progressionInput(frame, agent, objective, m.goal, []);
          const payload = JSON.stringify({
            example,
            frames: rememberFrame(raw),
            candidate: {
              features: vector,
              item: first?.item ?? item,
              context: first ? actionContext(m, first) : undefined,
              map,
              sequence: [...m.history, vector].slice(-8),
              memories: m.history.slice(-8),
            },
          });
          prediction = await new Promise<Prediction>((accept, reject) => {
            queue.push({ accept, reject });
            child.stdin.write(payload + "\n");
          });
        }
        const remembered: NonNullable<SelectorContext["remembered"]> = {};
        if (p)
          for (const l of m.map.locations) {
            const kind = landmarks.find((k) => k === l.kind);
            if (!kind || l.depleted || l.dimension !== m.map.dimension)
              continue;
            remembered[kind] = Math.min(
              remembered[kind] ?? Infinity,
              Math.hypot(l.x - p.x, l.y - p.y, l.z - p.z),
            );
          }
        const recentPlans = m.history.slice(-8);
        m.history.push(vector);
        return {
          ...prediction,
          planForecast: plan?.steps[0]?.prediction,
          remembered,
          recentPlans,
          // These two starts share one goal. Inventory determines whether the
          // agent first needs to acquire wood or is ready to craft.
          selectorObjective: ["9A.3", "4R.1"].includes(job.lesson)
            ? "planks"
            : undefined,
          localMap: p ? map : undefined,
          distance:
            p && source
              ? Math.hypot(source.x - p.x, source.y - p.y, source.z - p.z)
              : undefined,
          recall,
          recalled,
          position: p,
          locations: m.map.locations.length,
          landmarks: m.map.locations
            .filter((l) => l.kind !== "path")
            .slice(0, 12)
            .map((l) => ({ item: l.item, x: l.x, z: l.z })),
          proposed: plan?.steps
            .slice(0, 5)
            .map((step) => step.skill + " " + step.item),
          prediction: prediction.forecast?.success,
        };
      };
      return Object.assign(inspect, { rememberFrame });
    },
  };
}
