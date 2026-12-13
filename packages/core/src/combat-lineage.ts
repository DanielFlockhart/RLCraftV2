import type { Run } from "./index.js";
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
    spec.skill ||
    !spec.combat ||
    spec.backend !== "mineflayer"
  )
    return;
  const { agents, seed, tickMs, ticksPerEpisode } = spec;
  const { population, episodesPerEvolution } = combatTrialPlan(
    1,
    agents,
    spec.combatPopulation,
  );
  return {
    id,
    status,
    episode,
    session: spec.combat,
    population,
    agents,
    seed,
    tickMs,
    ticksPerEpisode,
    generation: Math.floor(episode / episodesPerEvolution),
  };
}
export type CombatRecord = NonNullable<ReturnType<typeof combatRecord>>;
export function combatRecords(runs: Run[]) {
  return runs
    .map(combatRecord)
    .filter((record): record is CombatRecord => !!record);
}
