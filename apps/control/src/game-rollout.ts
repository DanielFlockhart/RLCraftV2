import type {
  AgentState,
  Observation,
  PolicyObservation,
  Run,
} from "@mlcraft/core";
import type { SimulationTrial } from "../../../packages/core/src/simulation.js";
import {
  fullGameLesson,
  speedGameLesson,
  type Episode,
  type Op,
} from "../../../packages/core/src/curriculum.js";
import { readSelector } from "./arbitration-runner.js";
import { frozenInference } from "./curriculum-inference.js";
import { routeSkill, exploration } from "./skill-router.js";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { gameRewards } from "./game-rewards.js";

// Reconsider the high-level action every 20 control steps and on interruptions.
// The low-level actor sees the same observations as a survival simulation.
export async function gameRollout(
  run: Run,
  agent: AgentState,
  root: string,
  dir: string,
) {
  const tag = run.spec.simulation!;
  const { composition, speedrun } = tag.fullGame!;
  const lesson = speedrun ? speedGameLesson : fullGameLesson;
  const selector = await readSelector(composition, root);
  if (selector?.version !== 2) throw Error("A neural selector is required");
  const inference = frozenInference({
    parent: tag.batch,
    composition,
    lesson,
    heldOut: false,
    offset: 0,
    difficulty: 4,
  });
  const inspect = inference.episode(agent, 1, 0);
  const rewards = gameRewards();
  const sample = exploration(run.spec.seed, 0);
  const meta = {
    episode: 1,
    child: run.id,
    composition: composition.id,
    lesson,
    agent: agent.username,
    seed: run.spec.seed,
    heldOut: false,
  };
  let next = 0,
    previous = "",
    steps = 0;
  let action:
    Pick<PolicyObservation, "fullGameSkill" | "decisionState"> | undefined;
  return {
    close: inference.close,
    rewards,
    async act(
      raw: Observation,
      air: number,
      burning: boolean,
      deaths: number,
      milestones: string[],
    ) {
      rewards.inventory(raw);
      const threat = !!raw.combat?.targets.some((t) => t.sight?.visible);
      const signature = [
        deaths,
        threat,
        burning,
        air < 10,
        raw.food < 12,
        milestones.length,
        rewards.events.length,
      ].join("/");
      if (action && raw.tick < next && previous === signature) {
        inspect.rememberFrame(raw);
        return action;
      }
      const has = (pattern: RegExp) =>
        Object.entries(raw.inventory).some(
          ([item, n]) => n > 0 && pattern.test(item),
        );
      const op: Op =
        burning || air < 10
          ? "escape"
          : raw.food < 12
            ? "eat"
            : !has(/_log$|_planks$|pickaxe$/)
              ? "log"
              : !has(/_planks$|pickaxe$/)
                ? "planks"
                : !has(/pickaxe$/)
                  ? "woodPick"
                  : !has(/iron_pickaxe|diamond_pickaxe/)
                    ? "iron"
                    : has(/ender_eye/)
                      ? "walk"
                      : "eyes";
      const context = await inspect(raw, op);
      const { decisionState, ...routing } = routeSkill(
        selector,
        composition.sources,
        op,
        raw,
        context,
        { air, burning, threat, progress: Math.min(1, milestones.length / 75) },
        undefined,
        sample(),
      );
      const network = routing.selection!.selected;
      await appendFile(
        join(dir, "decisions.jsonl"),
        JSON.stringify({
          ...meta,
          ...routing,
          network,
          tick: raw.tick,
          skill: op,
          health: raw.health,
          food: raw.food,
          deaths,
          milestones: milestones.length,
          status: "Sampled",
        }) + "\n",
      );
      rewards.select(raw.tick);
      steps++;
      previous = signature;
      next = raw.tick + 20;
      action = { fullGameSkill: network, decisionState };
      return action;
    },
    async finish(trial: SimulationTrial) {
      if (!steps) throw Error("No decisions in survival attempt");
      trial.progress = rewards.events.slice();
      const outcome: Episode = {
        ...meta,
        replaySeed: run.spec.seed,
        success: trial.success,
        survived: trial.deaths === 0,
        ms: trial.ms,
        steps,
        score: trial.success ? 100 : 0,
        reason: trial.failure,
        failure: trial.failure,
      };
      await writeFile(
        join(dir, "curriculum.jsonl"),
        JSON.stringify(outcome) + "\n",
      );
    },
  };
}
