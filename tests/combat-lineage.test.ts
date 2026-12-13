import { CombatNeat } from "../packages/agents/src/combat-neat.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Run } from "@mlcraft/core";
import { combatRecords } from "../packages/core/src/combat-lineage.js";
import { combatTrainingState } from "../apps/dashboard/lib/combat-training-state.js";

test("PvP progress counts only general training and keeps the saved checkpoint available", () => {
  const run = {
    id: "saved",
    episode: 7,
    status: "completed",
    spec: {
      stage: "pvp",
      combat: "C10",
      mode: "minecraft",
      component: "pipeline",
      backend: "mineflayer",
      combatPopulation: 8,
      agents: 4,
    },
  } as Run;
  assert.throws(
    () =>
      new CombatNeat({
        ...run.spec,
        skill: { network: "3D.1", step: 0, population: 8 },
      }),
    /general PvP/,
  );
  const history = {
    records: combatRecords([
      {
        ...run,
        id: "old",
        spec: {
          ...run.spec,
          skill: { network: "3D.1", step: 0, population: 8 },
        },
      },
      { ...run, id: "review", spec: { ...run.spec, component: "evaluation" } },
      run,
    ]),
    supported: true,
    saved: new Set([run.id]),
  };
  assert.equal(history.records.length, 1);
  assert.equal(combatTrainingState(history).saved?.id, run.id);
  assert.equal(combatTrainingState(history).label, "Trained");
  assert.equal(
    combatTrainingState({ ...history, retrying: "C10" }).label,
    "Retrying C10",
  );
  assert.equal(
    combatTrainingState({
      ...history,
      records: combatRecords([{ ...run, episode: 1 }]),
    }).label,
    "Partial",
  );
});
