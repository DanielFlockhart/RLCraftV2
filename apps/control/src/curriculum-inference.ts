import { arenaCellOrigin } from "../../../packages/core/src/arenas.js";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import { config, root } from "./config.js";
import type { AgentState, Observation } from "@mlcraft/core";
import { emptyMemory, observeMemory, coord } from "./spatial-memory.js";
import { features, generatePlans } from "./planner.js";
import { progressionInput } from "./goal-validation.js";
import type { Assignment, Op } from "../../../packages/core/src/curriculum.js";
import type { SkillFixture } from "../../../packages/core/src/phase3.js";

export function frozenInference(job: Assignment) {
  const sources = job.composition.sources;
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
      return async (raw: Observation, op: Op, f: SkillFixture) => {
        const frame = raw.inputs;
        if (!frame) throw Error("Missing curriculum observation");
        observeMemory(m, frame, agent, episode, []);
        // Return targets must have been seen before leaving the starting area.
        // Each agent has a private map, even when several share the same seed.
        firstMap ??= structuredClone(m.map);
        const recall =
          op === "back" ||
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
        let recalled: typeof f.targets | undefined;
        if (recall && landmark && firstMap.dimension === m.map.dimension) {
          const origin = arenaCellOrigin(f.arena, index);
          const point = {
            x: Math.floor(landmark.x) - origin.x - 1,
            y: Math.floor(landmark.y) - origin.y - 1,
            z: Math.floor(landmark.z) - origin.z - 1,
          };
          if (
            f.targets.some(
              (t) => t.x === point.x && t.y === point.y && t.z === point.z,
            )
          )
            recalled = f.targets.map((_, i) => ({ ...point, y: point.y + i }));
        }
        const item = f.output || f.item || "waypoint";
        const skill =
          (
            {
              "3C.3": "MINE",
              "3E.1": "CRAFT",
              "3G.2": "SMELT",
              "3I.2": "USE",
              "3G.1": "RETRIEVE",
              "3C.1": "AIM",
            } as Record<string, string>
          )[f.session.network] ?? "TRAVEL";
        const objective =
          (
            {
              log: "wood",
              iron: "iron",
              stonePick: "stone-pick",
              table: "table",
            } as Partial<Record<Op, string>>
          )[op] ?? "survival_complete";
        m.objective = op === "back" ? "return_waypoint" : "item:" + item;
        const plan = generatePlans(m)[0];
        const source = m.map.locations.find(
          (l) => l.item === item && !l.depleted,
        );
        const vector = features(m, {
          item,
          skill,
          quantity: f.quantity,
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
            frame: sources.perception ? frame : undefined,
            candidate: {
              features: vector,
              item,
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
        m.history.push(vector);
        return {
          ...prediction,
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
    },
  };
}
