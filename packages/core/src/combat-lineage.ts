import type { Run } from "./index.js";
import type { NetworkId } from "./phase3.js";
import { combatTrialPlan } from "./combat.ts";

// A compact index for Architecture and Training, including runs outside the
// normal dashboard history window. No checkpoint reads on the polling path.
export function combatRecord(run: Run) {
  const { spec, id, episode, status } = run;
  if (
    spec.stage !== "pvp" ||
    spec.mode !== "minecraft" ||
    spec.component !== "pipeline" ||
    spec.preview ||
    !spec.combat ||
    spec.backend !== "mineflayer"
  )
    return;
  const { skill, agents, seed, tickMs, ticksPerEpisode } = spec;
  if (
    skill &&
    (!skill.foundationRunId ||
      skill.stepStartGeneration === undefined ||
      !skill.foundationGeneration)
  )
    return;
  const { population, episodesPerEvolution } = combatTrialPlan(
    1,
    agents,
    spec.combatPopulation,
  );
  const start = skill?.stepStartGeneration ?? 0;
  const localEpisodes = Math.max(0, episode - start * episodesPerEvolution);
  return {
    id,
    status,
    episode,
    skill,
    session: spec.combat,
    population,
    agents,
    seed,
    tickMs,
    ticksPerEpisode,
    generation: Math.floor(episode / episodesPerEvolution),
    localEpisodes,
    localGenerations: Math.floor(localEpisodes / episodesPerEvolution),
  };
}
export type CombatRecord = NonNullable<ReturnType<typeof combatRecord>>;
export function combatRecords(runs: Run[]) {
  return runs
    .map(combatRecord)
    .filter((record): record is CombatRecord => !!record);
}
export function combatSourceAllowed(
  record: CombatRecord,
  network: NetworkId,
  step: number,
  evaluate: boolean,
) {
  if (
    !["completed", "failed", "cancelled", "interrupted"].includes(record.status)
  )
    return false;
  if (!record.skill) return !evaluate && record.generation > 0;
  return (
    record.skill.network === network &&
    (record.localGenerations > 0 ||
      (!evaluate && record.skill.step === step && record.localEpisodes > 0))
  );
}
