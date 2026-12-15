import assert from "node:assert/strict";
import { test } from "node:test";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { upgradeNeatSchema } from "../packages/agents/src/neat-learning.js";
import { skillSignals, stageSchema } from "../packages/agents/src/skill-policy.js";
import { neatActions, actionIndex } from "../packages/core/src/neat-actions.js";
import { skillGeneralistIds } from "../packages/core/src/phase3.js";
import { summarizeCombatArchitectures } from "../apps/dashboard/lib/combat-architectures.js";
import type { PolicyObservation } from "@mlcraft/core";

const spec = {
  component: "pipeline", mode: "minecraft", agents: 4, episodes: 12,
  ticksPerEpisode: 10, tickMs: 100, seed: 42,
} as const;

test("all twelve player networks retain the same ordered actions through evolution", () => {
  const expected = [
    "forward", "back", "left", "right", "jump", "sprint", "yaw_delta",
    "pitch_delta", "sneak", "attack", "block", "use", "hotbar_next",
    "hotbar_previous", "consume_main", "consume_offhand", "dig", "equip",
    "craft", "place", "retrieve", "store", "fuel", "load", "collect",
    "consume", "activate", "fill", "pour", "interact", "launch", "mount",
    "dismount", "slot_0", "slot_1", "slot_2", "slot_3", "slot_4", "slot_5",
    "slot_6", "slot_7", "slot_8", "cancel_dig",
  ];
  assert.deepEqual(neatActions, expected);
  assert.equal(new Set(neatActions).size, 43);
  assert.ok(Object.isFrozen(neatActions));
  const networks = [
    new CombatNeat({ ...spec, stage: "pvp", combat: "C0", combatPopulation: 8 }),
    ...skillGeneralistIds.map(network => {
      assert.deepEqual(stageSchema(network).outputs, expected);
      return new MotorNeat({
        ...spec, stage: "skill",
        skill: { network, step: 0, generalist: true, population: 8,
          ...(network === "3A.1" ? { motorVersion: 2 } :
              network === "3B.1" ? { travelVersion: 2 } :
              network === "3C.1" ? {} : { skillVersion: 2 }) },
      });
    }),
  ];
  assert.equal(networks.length, 12);
  for (const net of networks) {
    for (let i = 0; i < spec.episodes; i++) {
      for (let j = 0; j < spec.agents; j++) {
        net.assign(j);
        net.observe(j, j);
      }
      net.endEpisode();
    }
    const cp = net.checkpoint();
    assert.ok(cp.generation > 0);
    assert.deepEqual(cp.outputs, expected);
    for (const genome of cp.population) {
      assert.deepEqual(genome.nodes.filter(n => n.depth === 1).map(n => n.id),
        expected.map((_, i) => cp.inputs.length + 1 + i));
    }
  }
});

test("migration maps legacy action names and recurrent history without changing saved evidence", () => {
  const genome = {
    nodes: [0, 0, 1, 1, 0.5].map((depth, id) => ({ depth, id })),
    connections: [
      { innovation: 1, from: 0, to: 4, weight: 2, enabled: true },
      { innovation: 2, from: 4, to: 2, weight: 0.5, enabled: true },
      { innovation: 3, from: 2, to: 3, weight: -1, enabled: true, recurrent: true as const },
    ],
    fitness: 3, wins: 1,
  };
  const legacy = {
    kind: "neat-rl", session: "3G general/v2/12", inputs: ["held"], outputs: ["slot_5", "equip"],
    generation: 3, episode: 20, population: [genome], champion: genome,
    speciesLineages: [{ id: 2, representative: genome }],
    resumeState: {
      hasChampion: true, nextNode: 5, splitNodes: [[0, 4]],
      innovations: [["0:4", 1], ["4:2", 2], ["2:3", 3]],
      evaluated: [[0, [0]]], randomState: 1234, diversity: { archive: [{ genome }] },
    },
  };
  const original = structuredClone(legacy);
  const cp = upgradeNeatSchema(legacy, legacy.inputs, neatActions);
  const hidden = 2 + neatActions.length;
  const slot = 2 + actionIndex.slot_5, equip = 2 + actionIndex.equip;
  assert.equal(cp.resumeState.nextNode, hidden + 1);
  assert.deepEqual(cp.resumeState.splitNodes, [[0, hidden]]);
  assert.deepEqual(cp.resumeState.innovations, [
    ["0:" + hidden, 1], [hidden + ":" + slot, 2], [slot + ":" + equip, 3],
  ]);
  assert.deepEqual(cp.resumeState.evaluated, original.resumeState.evaluated);
  assert.equal(cp.resumeState.randomState, 1234);
  const ids = [0, 1, slot, equip, hidden];
  for (const g of [cp.champion, cp.population[0], cp.speciesLineages[0].representative,
    cp.resumeState.diversity.archive[0].genome]) {
    assert.deepEqual(g.connections, genome.connections.map(e => ({ ...e, from: ids[e.from], to: ids[e.to] })));
    assert.equal(g.nodes.length, hidden + 1);
  }
  assert.equal(upgradeNeatSchema(cp, cp.inputs, neatActions), cp);
  const view = summarizeCombatArchitectures({ ...legacy, resumeState: { hasChampion: true } });
  assert.ok(view);
  for (const model of view.architectures) {
    assert.deepEqual(model.nodes.filter(n => n.kind === "output").map(n => n.label), neatActions);
    assert.deepEqual(model.connections, cp.champion.connections);
  }
  assert.deepEqual(legacy, original);
});

test("irrelevant high outputs cannot override mining or trigger a combat action", () => {
  const observation = {
    skill: { miningInputs: [1] },
    inputs: { channels: { "self.pose": { data: { yaw: 0, pitch: 0 } } } },
  } as unknown as PolicyObservation;
  const values = neatActions.map(name => ["attack", "store", "craft", "slot_8"].includes(name) ? 1 : name === "dig" ? 0.6 : 0);
  const action = skillSignals("3C.1", observation, neatActions, values);
  assert.equal(action.operation, "dig");
  assert.equal(action.miningSlot, 8);
  assert.equal(action.attack, undefined);
});
