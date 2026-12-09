import test from "node:test";
import assert from "node:assert/strict";
import type { RunSpec } from "@mlcraft/core";
import { arenaSpecSchema, validateArenaRun } from "../apps/control/src/arenas.js";
import { motorContinuousScenario } from "../packages/core/src/motor.js";
import { combatContinuousScenario } from "../packages/core/src/combat.js";
import { interactionContinuousScenario, interactionRequest, isSuitableMiningTool } from "../packages/core/src/interaction.js";

test("continuous NEAT scenarios vary and stay within 64-agent arena limits", () => {
  const combatKinds = new Set<string>();
  const miningBlocks = new Set<string>();
  const movementKinds = new Set<string>();
  for (let episode = 1; episode <= 60; episode++) {
    const motor = motorContinuousScenario(episode, 64, 42);
    movementKinds.add(motor.session);
    validateArenaRun({ stage: "motor", motor: "M7", mode: "minecraft", component: "pipeline",
      agents: 64, episodes: 1, ticksPerEpisode: 1, tickMs: 100, seed: 42,
      arena: arenaSpecSchema.parse(motor.arena) } as RunSpec);
    const combat = combatContinuousScenario(episode, 64, 42);
    combatKinds.add(combat.session);
    validateArenaRun({ stage: "pvp", combat: "C34", mode: "minecraft", component: "pipeline",
      agents: 64, episodes: 1, ticksPerEpisode: 1, tickMs: 100, seed: 42,
      arena: arenaSpecSchema.parse(combat.arena), setup: combat.setup } as RunSpec);
    const mining = interactionContinuousScenario(episode, 64, 42);
    miningBlocks.add(mining.block);
    validateArenaRun({ stage: "interaction", interaction: "M5", mode: "minecraft", component: "pipeline",
      agents: 64, episodes: 1, ticksPerEpisode: 1, tickMs: 100, seed: 42,
      arena: arenaSpecSchema.parse(mining.arena), setup: mining.setup } as RunSpec);
    const request = interactionRequest("M5", mining.arena, 0, episode, 42, true);
    assert.equal(request.target.block, mining.block);
    assert.ok(mining.tools.some((tool) => isSuitableMiningTool(mining.block, tool)));
  }
  assert.ok(movementKinds.size >= 4);
  assert.ok(combatKinds.size >= 8);
  assert.ok(miningBlocks.size >= 4);
});
