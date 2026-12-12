import type { Run } from "@mlcraft/core";
import {
  combatRecord,
  combatSourceAllowed,
} from "../../../packages/core/src/combat-lineage.js";
import type { NetworkId } from "../../../packages/core/src/phase3.js";

type Request = {
  network: NetworkId;
  step: number;
  population: number;
  seed: number;
  agents: number;
  tickMs: number;
  ticksPerEpisode: number;
  evaluate: boolean;
};

export function checkCombatParent(prior: Run | undefined, input: Request) {
  const record = prior && combatRecord(prior);
  if (
    !record ||
    !combatSourceAllowed(record, input.network, input.step, input.evaluate)
  )
    throw new Error(
      input.evaluate
        ? "Select a trained checkpoint from this fine-tune for evaluation"
        : "Choose a trained general PvP checkpoint or a checkpoint from this fine-tune",
    );
  if (
    record.population !== input.population ||
    record.seed !== input.seed ||
    record.agents !== input.agents ||
    (!input.evaluate &&
      record.skill?.step === input.step &&
      (record.tickMs !== input.tickMs ||
        record.ticksPerEpisode !== input.ticksPerEpisode))
  )
    throw new Error(
      "Keep the parent population, seed and batch size. Continuing a step also requires matching timing.",
    );
}

export function combatAncestry(
  prior: Run,
  step: number,
  saved: {
    generation: number;
    resumeState?: { hasChampion?: boolean };
  },
) {
  const parent = prior.spec.skill;
  if (
    !Number.isSafeInteger(saved.generation) ||
    saved.generation < 1 ||
    (parent &&
      (!parent.foundationRunId ||
        !parent.foundationGeneration ||
        parent.stepStartGeneration === undefined ||
        saved.generation < parent.stepStartGeneration)) ||
    (parent?.step !== step && !saved.resumeState?.hasChampion)
  )
    throw new Error("A trained PvP population is required for fine-tuning");
  return {
    foundationRunId: parent?.foundationRunId ?? prior.id,
    foundationGeneration: parent?.foundationGeneration ?? saved.generation,
    stepStartGeneration:
      parent?.step === step ? parent.stepStartGeneration : saved.generation,
  };
}
