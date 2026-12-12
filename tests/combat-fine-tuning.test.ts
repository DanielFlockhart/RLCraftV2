import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run, RunSpec } from "@mlcraft/core";
import { combatRecords } from "../packages/core/src/combat-lineage.js";
import { combatTracks, type NetworkId } from "../packages/core/src/phase3.js";
import {
  combatAncestry,
  checkCombatParent,
} from "../apps/control/src/combat-fine-tuning.js";
import { combatTrainingState } from "../apps/dashboard/lib/combat-training-state.js";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";

const settings = { agents: 4, seed: 43, tickMs: 100, ticksPerEpisode: 240 };
const spec: RunSpec = {
  ...settings,
  stage: "pvp",
  combat: "C8",
  mode: "minecraft",
  component: "pipeline",
  backend: "mineflayer",
  combatPopulation: 8,
  episodes: 12,
};
const base = { id: randomUUID(), status: "failed", spec, episode: 7 } as Run;
const request = {
  ...settings,
  network: "3D.1" as NetworkId,
  step: 0,
  population: 8,
  evaluate: false,
};
const ancestry = {
  foundationRunId: base.id,
  foundationGeneration: 1,
  stepStartGeneration: 1,
};
const branch: Run = {
  ...base,
  id: randomUUID(),
  status: "completed",
  episode: 12,
  spec: {
    ...spec,
    combat: "C0",
    combatResume: base.id,
    combatTransfer: true,
    skill: {
      ...ancestry,
      network: "3D.1",
      step: 0,
      population: 8,
      resume: base.id,
      transfer: true,
    },
  },
};

test("all combat fine-tunes copy a trained population and leave the source file unchanged", () => {
  const root = mkdtempSync(join(tmpdir(), "pvp-fine-tuning-"));
  try {
    const parent = new CombatNeat(spec);
    for (let episode = 0; episode < 7; episode++) {
      for (let i = 0; i < 4; i++) {
        parent.assign(i);
        parent.observe(i, i + episode);
      }
      parent.endEpisode();
    }
    const checkpoint = { ...parent.checkpoint(), seed: 43 };
    assert.equal(checkpoint.generation, 1);
    assert.ok(checkpoint.resumeState.hasChampion);
    mkdirSync(join(root, base.id));
    const path = join(root, base.id, "checkpoint.json");
    const content = JSON.stringify(checkpoint);
    writeFileSync(path, content);
    for (const network of Object.keys(combatTracks) as NetworkId[]) {
      checkCombatParent(base, { ...request, network });
      const origin = combatAncestry(base, 0, checkpoint);
      assert.deepEqual(origin, ancestry);
      const child = new CombatNeat(
        {
          ...spec,
          combat: combatTracks[network]![0],
          skill: {
            network,
            step: 0,
            population: 8,
            ...origin,
            resume: base.id,
            transfer: true,
          },
          combatResume: base.id,
          combatTransfer: true,
        },
        root,
      ).checkpoint();
      assert.equal(child.episode, 6);
      assert.equal(child.resumeState.hasChampion, false);
      assert.equal(child.trialEvaluations, 0);
      assert.deepEqual(
        child.population.map((g) => [g.nodes, g.connections]),
        checkpoint.population.map((g) => [g.nodes, g.connections]),
      );
      assert.ok(child.population.every((g) => g.fitness === 0 && g.wins === 0));
    }
    assert.equal(readFileSync(path, "utf8"), content);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("combat requires a general parent or same-branch descendant and preserves ancestry", () => {
  for (const invalid of [
    undefined,
    { ...base, status: "running" as const },
    { ...base, episode: 1 },
    { ...base, spec: { ...spec, component: "evaluation" as const } },
    { ...base, spec: { ...spec, stage: "motor" as const } },
  ])
    assert.throws(() => checkCombatParent(invalid, request));
  assert.throws(() => checkCombatParent(base, { ...request, evaluate: true }));
  assert.throws(() => checkCombatParent(base, { ...request, population: 16 }));
  assert.throws(() =>
    checkCombatParent(branch, { ...request, network: "3D.2" }),
  );
  assert.throws(() =>
    combatAncestry(base, 0, {
      generation: 1,
      resumeState: { hasChampion: false },
    }),
  );
  checkCombatParent(branch, { ...request, evaluate: true });
  checkCombatParent(branch, { ...request, step: 1 });
  const saved = { generation: 2, resumeState: { hasChampion: true } };
  assert.deepEqual(combatAncestry(branch, 0, saved), ancestry);
  assert.deepEqual(combatAncestry(branch, 1, saved), {
    ...ancestry,
    stepStartGeneration: 2,
  });
});

test("architecture separates saved PvP, partial work, completed fine-tuning and evaluation", () => {
  const evaluation = {
    ...branch,
    id: randomUUID(),
    spec: { ...branch.spec, component: "evaluation" as const },
  };
  const history = {
    records: combatRecords([evaluation, base]),
    saved: new Set([base.id]),
    supported: true,
  };
  assert.equal(combatTrainingState(history).saved?.id, base.id);
  assert.equal(
    combatTrainingState({ ...history, retrying: "C8" }).label,
    "Retrying C8",
  );
  assert.equal(combatTrainingState(history, "3D.4").label, "Untrained");
  assert.equal(combatTrainingState(history, "3D.1").trainedSteps, 0);
  for (const [episode, label] of [
    [6, "Untrained"],
    [7, "Partial"],
    [12, "Trained"],
  ] as const) {
    const records = combatRecords([evaluation, { ...branch, episode }, base]);
    assert.equal(
      combatTrainingState({ ...history, records }, "3D.1", 0).label,
      label,
    );
    assert.equal(
      combatTrainingState({ ...history, records }, "3D.1", 1).label,
      "Untrained",
    );
    assert.equal(
      combatTrainingState({ ...history, records }).record?.id,
      base.id,
    );
  }
});
