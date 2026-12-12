import test from "node:test";
import assert from "node:assert/strict";
import {
  inputCatalog,
  type AgentInputFrame,
  type PolicyObservation,
  type RunSpec,
} from "@mlcraft/core";
import {
  channelGroups,
  formatField,
  inspectChannels,
} from "../apps/dashboard/lib/input-inspection.js";
import { motorInputConfig } from "../apps/control/src/motor-inputs.js";
import { trainingPlugins } from "../packages/agents/src/registry.js";

const frame: AgentInputFrame = {
  schemaVersion: 1,
  tick: 9,
  at: 100,
  sequence: 3,
  diagnostics: { droppedBytes: 0, droppedEvents: 0, eventBytes: 0 },
  channels: {
    "self.pose": {
      status: "ready",
      source: "test",
      sampledAt: 100,
      data: { yaw: Math.PI / 2, onGround: false },
    },
    "vision.geometry": {
      status: "unavailable",
      source: "test",
      sampledAt: 100,
      reason: "No terrain",
    },
  },
};

test("input catalog stays complete without a player or with a limited run profile", () => {
  const catalog = inspectChannels();
  assert.equal(catalog.length, inputCatalog.channels.length);
  assert.ok(
    catalog.every(
      (c) => c.status === "catalog" && channelGroups.includes(c.group),
    ),
  );
  const channels = inspectChannels(frame, motorInputConfig());
  const find = (id: string) => channels.find((c) => c.id === id)!;
  assert.equal(find("self.pose").status, "ready");
  assert.equal(find("self.vitals").status, "disabled");
  assert.equal(find("vision.geometry").status, "unavailable");
  assert.equal(find("self.physics").status, "missing");
  assert.match(find("self.vitals").search, /saturation/);
  assert.equal(
    inspectChannels(undefined, motorInputConfig()).find(
      (c) => c.id === "self.pose",
    )?.status,
    "waiting",
  );
});

test("inventory and field summaries preserve Fabric and Mineflayer samples, false and zero", () => {
  assert.equal(
    formatField("slots", [
      null,
      { slot: 3, item: null },
      { slot: 4, name: "stone", count: 2 },
      { slot: 5, item: { name: "minecraft:oak_log", count: 1 } },
    ]),
    "stone ×2, oak log",
  );
  assert.equal(formatField("food", 0), "0");
  assert.equal(formatField("onGround", false), "No");
  assert.equal(formatField("velocity", { x: 0, y: -0.5, z: 1 }), "0, -0.5, 1");
});

test("network inspection returns the last decision per agent and clears it on reset", async () => {
  for (const stage of [
    { stage: "motor", motor: "M0" },
    { stage: "motor", locomotion: "L0" },
    { stage: "interaction", interaction: "A0" },
    { stage: "pvp", combat: "C0" },
  ] as const) {
    const spec: RunSpec = {
      ...stage,
      mode: "minecraft",
      component: "pipeline",
      agents: 2,
      episodes: 3,
      ticksPerEpisode: 3,
      tickMs: 100,
      seed: 42,
    };
    const plugin = trainingPlugins[spec.stage];
    plugin.createTrainer(spec);
    const policy = plugin.createPolicy("agent_0", spec);
    const other = plugin.createPolicy("agent_1", spec);
    await policy.reset(42);
    await other.reset(42);
    assert.equal(policy.inspectInputs!(), undefined);
    const observation: PolicyObservation = {
      inputs: frame,
      tick: 9,
      motor: { targetDx: 12, targetDy: 0, targetDz: 0 },
      ...(spec.stage === "interaction"
        ? {
            interaction: {
              targetTier: 2,
              weakToolTier: 1,
              strongToolTier: 3,
              tools: [],
            },
          }
        : {}),
    };
    await policy.act(observation);
    const vector = policy.inspectInputs!()!;
    assert.equal(vector.tick, 9);
    assert.equal(vector.names.length, vector.values.length);
    assert.equal(vector.values[vector.names.indexOf("target_dx")], 0.5);
    assert.equal(vector.values[vector.names.indexOf("yaw_sin")], 1);
    if (spec.stage === "interaction")
      assert.equal(
        vector.values[vector.names.indexOf("interaction_target_tier")],
        0.5,
      );
    if (spec.stage === "pvp")
      assert.ok(vector.names.includes("opponent_in_view"));
    assert.equal(other.inspectInputs!(), undefined);
    vector.values[0] = 999;
    assert.equal(policy.inspectInputs!()!.values[0], 0.5);
    await policy.reset(43);
    assert.equal(policy.inspectInputs!(), undefined);
  }
});
