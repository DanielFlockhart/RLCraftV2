import test from "node:test";
import assert from "node:assert/strict";
import { createSocket } from "node:dgram";
import { CombatTiming, parseCombatArenaSnapshot } from "../apps/control/src/combat-timing.ts";
import { CombatTickStream } from "../apps/control/src/combat-tick-stream.ts";

test("combat score messages support the server tick and older untimed replies", () => {
  assert.deepEqual(parseCombatArenaSnapshot("tick=214 1,0,3.5;0,1,20"), {
    serverTick: 214, cells: [{ alive: 1, kills: 0, damage: 3.5 }, { alive: 0, kills: 1, damage: 20 }],
  });
  assert.deepEqual(parseCombatArenaSnapshot("1,0"), {
    serverTick: undefined, cells: [{ alive: 1, kills: 0, damage: 0 }],
  });
  assert.throws(() => parseCombatArenaSnapshot("tick=x 1,0"));
  assert.throws(() => parseCombatArenaSnapshot("tick=5 1,0,NaN"));
});

test("late combat steps consume simulation budget and a pause does not", () => {
  const timing = new CombatTiming(100);
  assert.equal(timing.targetTick(2, 4), 102);
  timing.score(102, 102, 2);
  assert.equal(timing.targetTick(2, 4), 104);
  timing.score(105, 104, 2);
  timing.reanchor(150);
  assert.equal(timing.targetTick(2, 4), 152);
  timing.score(152, 152, 2);
  assert.equal(timing.targetTick(2, 4), 153);
  timing.score(153, 153, 2);
  assert.equal(timing.exhausted(4), true);
  assert.throws(() => timing.score(153, 155, 2));
  assert.deepEqual(timing.summary(), {
    mode: "server-tick",
    decisions: 4,
    simulationTicks: 8,
    lateSteps: 1,
    stepTicks: { count: 4, p50: 2, p95: 3, max: 3 },
    cadenceTicks: { count: 4, p50: 2, p95: 2, max: 2 },
  });
});

test("combat tick stream waits for a matching trial token and reaches the target tick", async () => {
  const stream = new CombatTickStream();
  const sender = createSocket("udp4");
  try {
    await stream.bind();
    const { port, token } = stream.newTrial();
    const waiting = stream.waitFor(20, performance.now(), 2000);
    for (const packet of [`invalid tick=35 0,1,20`, `${token} tick=19 1,0,1`, `${token} tick=20 1,0,2`]) {
      await new Promise<void>((resolve, reject) =>
        sender.send(packet, port, "127.0.0.1", (error) => error ? reject(error) : resolve()),
      );
    }
    assert.deepEqual(await waiting, { serverTick: 20, cells: [{ alive: 1, kills: 0, damage: 2 }] });
  } finally {
    sender.close();
    stream.close();
  }
});
