import type { Policy, Trainer, StageId, RunSpec } from "@mlcraft/core";
import { PlaceholderPolicy, PlaceholderTrainer } from "./policy.js";
import { MotorNeat, MotorPolicy, MotorTrainer } from "./motor-neat.js";
import {
  CombatNeat,
  CombatPolicy,
  CombatTrainer,
  ScriptedCombatPolicy,
} from "./combat-neat.js";
import { InteractionPolicy, InteractionTrainer } from "./interaction-neat.js";
export interface TrainingPlugin {
  createPolicy(agentId: string, spec: RunSpec): Policy;
  createTrainer(spec: RunSpec): Trainer;
}
const placeholder: TrainingPlugin = {
  createPolicy: () => new PlaceholderPolicy(),
  createTrainer: () => new PlaceholderTrainer(),
};
// A worker may load multiple frozen policies. Bind every policy to the trainer
// for its own run, even if another trainer was created more recently.
function neatPlugin<P>(
  name: string,
  create: (spec: RunSpec) => P,
  TrainerClass: new (population: P) => Trainer,
  PolicyClass: new (population: P, index: number, spec: RunSpec) => Policy,
  baseline?: (spec: RunSpec) => Policy | undefined,
): TrainingPlugin {
  const populations = new WeakMap<RunSpec, P>();
  return {
    createTrainer(spec) {
      const population = create(spec);
      populations.set(spec, population);
      return new TrainerClass(population);
    },
    createPolicy(agentId, spec) {
      const scripted = baseline?.(spec);
      if (scripted) return scripted;
      const population = populations.get(spec);
      if (!population)
        throw Error(name + " trainer must initialize before policies");
      return new PolicyClass(
        population,
        Number(agentId.slice(agentId.lastIndexOf("_") + 1)),
        spec,
      );
    },
  };
}

const interaction = neatPlugin(
  "Interaction",
  (spec) => new MotorNeat(spec),
  InteractionTrainer,
  InteractionPolicy,
);
const motor = neatPlugin(
  "Motor",
  (spec) => new MotorNeat(spec),
  MotorTrainer,
  MotorPolicy,
);
const combat = neatPlugin(
  "Combat",
  (spec) => new CombatNeat(spec),
  CombatTrainer,
  CombatPolicy,
  (spec) => (spec.combatBaseline ? new ScriptedCombatPolicy() : undefined),
);

export const trainingPlugins: Record<StageId, TrainingPlugin> = {
  skill: neatPlugin(
    "Skill",
    (spec) =>
      new MotorNeat({
        ...spec,
        motorResume: spec.skill?.resume,
        motorTransfer: spec.skill?.transfer,
        motorSource: spec.skill?.source,
      }),
    MotorTrainer,
    MotorPolicy,
  ),
  movement: placeholder,
  motor,
  interaction,
  wood_collection: placeholder,
  block_collection: placeholder,
  survival: placeholder,
  pvp: combat,
};
