import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";
import type { AgentState, Observation } from "@mlcraft/core";
import type { SurvivalIntent } from "../../../packages/core/src/simulation.js";
import { networkIds } from "../../../packages/core/src/phase3.js";
import type { ArbitrationModel } from "../../../packages/core/src/arbitration.js";
import { config, root } from "./config.js";
import { emptyMemory, observeMemory, coord } from "./spatial-memory.js";
import { features, generatePlans } from "./planner.js";
import { progressionInput } from "./goal-validation.js";

type Prediction = Pick<SurvivalIntent, "forecast" | "goal" | "ranking"> & {
  candidate: number;
};

// The higher-level networks run once per planning interval. The current skill,
// arbitration and emergency overrides still execute on each control tick.
export function randomSurvival(seed: number, world: string) {
  const child = spawn(
    config.PYTHON_PATH,
    [
      "-u",
      join(root, "scripts/learning/random_survival.py"),
      String(seed),
      JSON.stringify(networkIds),
    ],
    { windowsHide: true },
  );
  let stderr = "",
    failure: Error | undefined;
  let pending:
    { accept: (row: unknown) => void; reject: (e: Error) => void } | undefined;
  const fail = (error: Error) => {
    failure = error;
    pending?.reject(error);
    pending = undefined;
  };
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + String(chunk)).slice(-800);
  });
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.on("close", () => fail(Error(stderr || "Survival inference closed")));
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const result = JSON.parse(line);
      pending?.accept(result);
      pending = undefined;
    } catch {
      fail(Error("Invalid survival inference response"));
    }
  });
  function request<T>(input?: object) {
    return new Promise<T>((resolve, reject) => {
      if (failure) return reject(failure);
      if (pending) return reject(Error("Survival decision already pending"));
      pending = { accept: (row) => resolve(row as T), reject };
      if (input) child.stdin.write(JSON.stringify(input) + "\n");
    });
  }
  const ready = request<ArbitrationModel>();
  let memory: ReturnType<typeof emptyMemory> | undefined,
    intent: SurvivalIntent | undefined,
    last = -100;
  return {
    ready,
    close: () => child.kill(),
    async observe(
      raw: Observation,
      agent: AgentState,
      milestones: string[],
    ): Promise<SurvivalIntent> {
      const frame = raw.inputs;
      if (!frame) throw Error("Missing survival observation");
      const m = (memory ??= emptyMemory(
        agent.id,
        agent.runId,
        agent.username,
        world,
        "instrumented",
      ));
      if (
        intent &&
        raw.tick - last < 5 &&
        m.map.dimension ===
          (frame.channels["world.game"]?.data as { dimension?: string })
            ?.dimension
      )
        return intent;
      m.objective = "survival_complete";
      const dimension = m.map.dimension;
      observeMemory(m, frame, agent, 1, milestones);
      if (dimension !== m.map.dimension) m.history = [];
      if (!m.goal || !m.known)
        throw Error("Survival requires live inventory and pose observations");
      const example = progressionInput(frame, agent, m.objective, m.goal, []);
      const plans = generatePlans(m);
      const steps = plans
        .flatMap((p) => (p.steps[0] ? [p.steps[0]] : []))
        .slice(0, 8);
      const choices = steps.length
        ? steps
        : [
            {
              skill: "EXPLORE",
              item: "frontier",
              quantity: 1,
              target: undefined,
            },
          ];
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
      const candidates = choices.map((step) => {
        const vector = features(m, step);
        return {
          item: step.item,
          features: vector,
          map,
          sequence: [...m.history, vector].slice(-8),
          memories: m.history.slice(-8),
        };
      });
      const selector = await ready;
      const prediction = await request<Prediction>({
        example,
        candidates,
        dimension: m.map.dimension ?? "unknown",
        frame,
      });
      const choice = choices[prediction.candidate];
      if (
        !choice ||
        prediction.ranking.length !== networkIds.length ||
        !Number.isFinite(prediction.forecast)
      )
        throw Error("Incomplete survival decision");
      m.history.push(candidates[prediction.candidate].features);
      if (m.history.length > 128) m.history.shift();
      m.recommendation = prediction.goal;
      const landmark = m.map.locations.find(
        (l) =>
          l.id === choice.target &&
          l.dimension === m.map.dimension &&
          !l.depleted,
      );
      // Use the next observed path node for travel. An inventory action must not be
      // redirected to a frontier just because it does not need a physical target.
      const waypoint =
        "waypoints" in choice && p
          ? choice.waypoints?.find(
              (w) => Math.hypot(w.x - p.x, w.y - p.y, w.z - p.z) > 1.5,
            )
          : undefined;
      const point =
        waypoint ??
        landmark ??
        (["EXPLORE", "TRAVEL", "BLOCKED", "MILESTONE"].includes(choice.skill)
          ? m.map.frontiers[0]
          : undefined);
      last = raw.tick;
      intent = {
        goal: prediction.goal,
        skill: choice.skill,
        item: choice.item,
        ranking: prediction.ranking,
        forecast: prediction.forecast,
        selector,
        target: point
          ? { x: point.x + 0.5, y: point.y, z: point.z + 0.5 }
          : undefined,
      };
      return intent;
    },
  };
}
