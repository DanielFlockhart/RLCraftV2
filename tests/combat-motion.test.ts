import { test } from "node:test";
import assert from "node:assert/strict";
import type { PolicyObservation, RunSpec } from "@mlcraft/core";
import {
  CombatMotion,
  combatMotionInputs,
  combatTrackingInputs,
} from "../packages/agents/src/combat-motion.js";
import {
  combatFeatures,
  CombatNeat,
} from "../packages/agents/src/combat-neat.js";

function sample(
  tick: number,
  yaw: number,
  pitch = 0,
  camera = 0,
  id = 1,
  visible = true,
) {
  return {
    tick: 1,
    inputs: {
      channels: {
        "self.pose": {
          data: {
            yaw: camera,
            pitch: camera / 2,
            velocity: { x: 0.1, y: 0.2, z: 0.3 },
          },
        },
      },
    },
    combat: {
      targets: 1,
      targetId: id,
      physicsTick: tick,
      targetType: "player",
      targetDx: -5 * Math.sin(yaw),
      targetDy: 0,
      targetDz: -5 * Math.cos(yaw),
      targetVx: 0.3,
      targetVy: 0.1,
      targetVz: -0.1,
      targetSight: {
        visible,
        inView: visible,
        yawError: yaw - camera,
        pitchError: pitch - camera / 2,
      },
    },
  } as unknown as PolicyObservation;
}
const near = (value: number, expected: number) =>
  assert.ok(Math.abs(value - expected) < 1e-8, `${value} != ${expected}`);

test("visible relative movement is projected onto the observer's forward, right and up axes", () => {
  const m = new CombatMotion();
  const v = m.sample(sample(10, 0));
  near(v[0], 0.4);
  near(v[1], 0.2);
  near(v[2], -0.1);
  const next = sample(12, 0, 0, Math.PI / 2);
  Object.assign(next.combat!, {
    targetDx: -0.4,
    targetDy: 0.3,
    targetDz: -4.4,
  });
  const w = m.sample(next);
  near(w[0], 0.2);
  near(w[1], -0.3);
  near(w[2], 0.15);
  const coMoving = sample(14, 0);
  Object.assign(coMoving.combat!, {
    targetDx: -0.4,
    targetDy: 0.3,
    targetDz: -4.4,
  });
  const stopped = m.sample(coMoving);
  near(stopped[0], 0);
  near(stopped[1], 0);
  near(stopped[2], 0);
});

test("bearing derivatives ignore camera rotation and handle wrapped yaw and irregular physics ticks", () => {
  const m = new CombatMotion();
  m.sample(sample(1, Math.PI - 0.04, 0, Math.PI));
  const b = m.sample(sample(3, -Math.PI + 0.04, 0.04, -Math.PI));
  near(b[3], 0.2);
  near(b[4], 0.1);
  near(b[5], 0);
  near(b[6], 0);
  const c = m.sample(sample(7, -Math.PI + 0.36, -0.04, -Math.PI + 0.3));
  near(c[3], 0.4);
  near(c[4], -0.1);
  near(c[5], 0.04 / 3 / 0.1);
  near(c[6], -0.04 / 3 / 0.1);
  const stationary = new CombatMotion();
  stationary.sample(sample(1, 0.1, 0.2));
  const rotated = stationary.sample(sample(2, 0.1, 0.2, 0.5));
  for (const v of rotated) near(v, 0);
});

test("missing targets, identity changes, duplicate timestamps and gaps cannot cause angular spikes", () => {
  const m = new CombatMotion();
  m.sample(sample(1, 0));
  const response = m.sample(sample(2, 0.2));
  assert.deepEqual(m.sample(sample(2, 0.3)), response);
  assert.ok(m.sample(sample(3, 1, 0, 0, 1, false)).every((x) => x === 0));
  for (const obs of [
    sample(4, 2),
    sample(5, 0, 0, 0, 2),
    sample(18, 2, 0, 0, 2),
    sample(1, 0, 0, 0, 2),
  ]) {
    assert.ok(
      m
        .sample(obs)
        .slice(3)
        .every((x) => x === 0),
    );
  }
  const missing = sample(2, 0);
  missing.combat!.targets = 0;
  assert.ok(m.sample(missing).every((x) => x === 0));
});

test("tracking adds two-tick forecasts, fine error, durations and previous measured corrections", () => {
  const m = new CombatMotion();
  const read = (obs: PolicyObservation) => combatFeatures(obs, m).slice(-8);
  const first = read(sample(10, 0, 0.06));
  near(first[0], 0.4 / 20);
  near(first[1], -0.2 / 8);
  near(first[3], 0.5);
  near(first[4], 1 / 60);
  assert.deepEqual(first.slice(5), [0, 0, 0]);
  const next = read(sample(12, 0, 0.06, 0.1));
  near(next[0], (5 * Math.sin(0.1)) / 20);
  near(next[2], -0.4);
  near(next[3], 0.01 / 0.12);
  near(next[4], 3 / 60);
  near(next[6], 0.4);
  near(next[7], 0.05 / 0.12);
  assert.deepEqual(read(sample(12, 1)), next);
  assert.deepEqual(read(sample(13, 2, 0, 0, 1, false)), [
    0,
    0,
    0,
    0,
    0,
    1 / 60,
    0,
    0,
  ]);
  assert.deepEqual(read(sample(16, -2, 0, 0, 1, false)), [
    0,
    0,
    0,
    0,
    0,
    4 / 60,
    0,
    0,
  ]);
  assert.deepEqual(read(sample(17, 1)).slice(4), [1 / 60, 0, 0, 0]);
  assert.deepEqual(read(sample(18, 2, 0, 1, 2)).slice(4), [1 / 60, 0, 0, 0]);
  assert.deepEqual(read(sample(44, 2, 0, 1, 2)).slice(4), [1 / 60, 0, 0, 0]);
  assert.deepEqual(read(sample(2, 2, 0, 0, 1, false)), Array(8).fill(0));
});
test("horizontal corrections wrap at pi and invalid readings stay finite", () => {
  const m = new CombatMotion();
  m.sample(sample(1, Math.PI, 0, Math.PI - 0.02));
  m.sample(sample(2, Math.PI, 0, -Math.PI + 0.02));
  near(m.tracking[6], 0.04 / 0.25);
  const bad = sample(3, 1);
  bad.combat!.targetDx = NaN;
  m.sample(bad);
  assert.ok(m.tracking.every(Number.isFinite));
});

test("motion inputs reach the policy independently per agent and reset on reassignment", () => {
  const spec: RunSpec = {
    stage: "pvp",
    combat: "C5",
    component: "pipeline",
    agents: 8,
    mode: "minecraft",
    episodes: 3,
    ticksPerEpisode: 240,
    tickMs: 100,
    seed: 43,
  };
  const n = new CombatNeat(spec);
  const c = n.checkpoint();
  assert.equal(c.inputs.length, 236);
  assert.deepEqual(c.inputs.slice(-15, -8), combatMotionInputs);
  assert.deepEqual(c.inputs.slice(-8), combatTrackingInputs);
  assert.equal(combatFeatures(sample(0, 0)).length, c.inputs.length);
  for (const g of c.population.slice(0, 2)) {
    g.connections = [
      {
        from: c.inputs.indexOf("opponent_yaw_velocity"),
        to: c.inputs.length + 1 + c.outputs.indexOf("yaw_delta"),
        innovation: 1,
        enabled: true,
        weight: 1,
      },
    ];
  }
  n.assign(0);
  n.assign(1);
  near(n.act(0, sample(1, 0)).look!.yaw, 0);
  near(n.act(1, sample(2, 0.2)).look!.yaw, 0);
  assert.ok(n.act(0, sample(3, 0.2)).look!.yaw > 0);
  assert.ok(n.act(1, sample(3, 0)).look!.yaw < 0);
  n.assign(0);
  near(n.act(0, sample(4, 0)).look!.yaw, 0);
});
