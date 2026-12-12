import type { Policy, Trainer, StageId, RunSpec } from "@mlcraft/core";
import { PlaceholderPolicy, PlaceholderTrainer } from "./policy.js";
import { MotorNeat, MotorPolicy, MotorTrainer } from "./motor-neat.js";
import { CombatNeat, CombatPolicy, CombatTrainer, ScriptedCombatPolicy } from "./combat-neat.js";
import { InteractionPolicy, InteractionTrainer } from "./interaction-neat.js";
export interface TrainingPlugin {
  createPolicy(agentId: string, spec: RunSpec): Policy;
  createTrainer(spec: RunSpec): Trainer;
}
const placeholder: TrainingPlugin = {
  createPolicy: () => new PlaceholderPolicy(),
  createTrainer: () => new PlaceholderTrainer(),
};
let interactionPopulation: MotorNeat | undefined;
const interaction: TrainingPlugin = {
  createTrainer: (spec) => {
    interactionPopulation = new MotorNeat(spec);
    return new InteractionTrainer(interactionPopulation);
  },
  createPolicy: (agentId, spec) => {
    if (!interactionPopulation) throw new Error("Interaction trainer must initialize before policies");
    return new InteractionPolicy(interactionPopulation, Number(agentId.slice(agentId.lastIndexOf("_") + 1)), spec);
  },
};
let motorPopulation: MotorNeat | undefined;
const motor: TrainingPlugin = {
  createTrainer: (spec) => {
    motorPopulation = new MotorNeat(spec);
    return new MotorTrainer(motorPopulation);
  },
  createPolicy: (agentId) => {
    if (!motorPopulation) throw new Error("Motor trainer must initialize before policies");
    return new MotorPolicy(motorPopulation, Number(agentId.slice(agentId.lastIndexOf("_") + 1)));
  },
};
const specialists = new WeakMap<RunSpec, MotorNeat>();
let combatPopulation: CombatNeat | undefined;
const combat: TrainingPlugin = {
  createTrainer: (spec) => {
    combatPopulation = new CombatNeat(spec);
    return new CombatTrainer(combatPopulation);
  },
  createPolicy: (agentId, spec) => {
    if (spec.combatBaseline) return new ScriptedCombatPolicy();
    if (!combatPopulation) throw new Error("Combat trainer must initialize before policies");
    return new CombatPolicy(combatPopulation, Number(agentId.slice(agentId.lastIndexOf("_") + 1)));
  },
};
/** Replace individual entries with your stage-specific AI factories.
 * The control service, dashboard and run lifecycle need no changes.
 */
export const trainingPlugins: Record<StageId, TrainingPlugin> = {
  skill: {
    createTrainer(spec) {
      const population = new MotorNeat({
        ...spec,
        motorResume: spec.skill?.resume,
        motorTransfer: spec.skill?.transfer,
        motorSource: spec.skill?.source,
      });
      specialists.set(spec, population);
      return new MotorTrainer(population);
    },
    createPolicy(agentId, spec) {
      const population = specialists.get(spec);
      if (!population) throw new Error("Skill trainer must initialize before policies");
      return new MotorPolicy(population, Number(agentId.slice(agentId.lastIndexOf("_") + 1)));
    },
  },
  movement: placeholder,
  motor,
  interaction,
  wood_collection: placeholder,
  block_collection: placeholder,
  survival: placeholder,
  pvp: combat,
};
