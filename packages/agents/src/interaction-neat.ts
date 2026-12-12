import type { Action, ModelInspection, Policy, PolicyObservation, RunSpec } from "@mlcraft/core";
import { interactionSession } from "../../core/src/interaction.js";
import { MotorNeat, MotorTrainer } from "./motor-neat.js";

function interactionInspection(model: ModelInspection, implementation: string): ModelInspection {
  return {
    ...model,
    implementation,
    nodes: model.nodes.map((node) => ({ ...node,
      label: node.kind === "output" && node.label === "sprint" ? "select stronger tool" :
        node.kind === "output" && node.label === "sneak" ? "dig" : node.label })),
    hyperparameters: { ...model.hyperparameters,
      actionMapping: "sprint output selects the stronger tool; sneak output triggers digging" },
  };
}

/** Interaction reuses the same population, speciation, selection and checkpoint
 * implementation as motor training. The policy gives its spare control outputs
 * the interaction meanings needed to learn when to dig and which tool to equip.
 */
export class InteractionPolicy implements Policy {
  constructor(private population: MotorNeat, private index: number, private spec: RunSpec) {}
  async reset(_seed: number) { this.population.assign(this.index); }
  inspectInputs() {
    return this.population.inspectInputs(this.index);
  }
  async act(observation: PolicyObservation): Promise<Action> {
    const action = this.population.act(this.index, observation);
    const session = interactionSession(this.spec.interaction!);
    if (session.skill === "AIM") return action;
    const choices = observation.interaction?.tools ?? session.tools;
    const chooseStrongTool = action.controls?.sprint === true;
    return {
      ...action,
      controls: { ...action.controls, sprint: false, sneak: false },
      dig: action.controls?.sneak === true,
      ...(choices.length ? { equip: choices[chooseStrongTool ? choices.length - 1 : 0] } : {}),
    };
  }
  inspectModel(): ModelInspection {
    return interactionInspection(this.population.inspect("policy", this.index), "InteractionNeatPolicy");
  }
  async close() {}
}

export class InteractionTrainer extends MotorTrainer {
  inspectModel(): ModelInspection {
    return interactionInspection(super.inspectModel(), "InteractionNeatEvolution");
  }
}
