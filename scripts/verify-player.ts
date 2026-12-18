import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, cp, copyFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import mineflayer from "mineflayer";
import { Vec3 } from "vec3";
import { config, root } from "../apps/control/src/config.js";
import { MinecraftServer } from "../apps/control/src/server.js";
import { Store } from "../apps/control/src/store.js";
import { skillFixture } from "../packages/core/src/skill-arenas.js";
import type { NetworkId, Operation } from "../packages/core/src/phase3.js";
import { createSkillTrial } from "../packages/agents/src/backends/skill-trial.js";

// Scripted actions exercise the production trial adapter, independently of training.
const net = createServer().listen(0, "127.0.0.1");
await once(net, "listening");
const address = net.address();
assert(address && typeof address !== "string");
const port = address.port;
net.close();
const dir = await mkdtemp(join(root, "runtime", "player-verification-"));
const log = new Store(":memory:");
const server = new MinecraftServer(log, () => {}, undefined, dir);
const run = randomUUID(),
  username = "rl_" + run.slice(0, 6) + "_0";
let bot: mineflayer.Bot | undefined;
try {
  for (const file of [
    "server.jar",
    "eula.txt",
    "libraries",
    "cache",
    "versions",
  ])
    await cp(join(config.serverDir, file), join(dir, file), {
      recursive: true,
    });
  await mkdir(join(dir, "plugins"));
  await copyFile(
    join(root, "runtime/viewer-plugin-build/RLCraftViewerGuard.jar"),
    join(dir, "plugins/RLCraftViewerGuard.jar"),
  );
  await writeFile(
    join(dir, "server.properties"),
    "server-ip=127.0.0.1\nserver-port=" +
      port +
      "\nonline-mode=false\nview-distance=3\nsimulation-distance=3\nspawn-protection=0\nspawn-monsters=false\nspawn-animals=false\n",
  );
  server.start();
  for (let i = 0; i < 1900 && server.state.status === "starting"; i++)
    await sleep(100);
  assert.equal(server.state.status, "running", server.state.error);
  const b = (bot = mineflayer.createBot({
    host: "127.0.0.1",
    port,
    version: "1.18.1",
    username,
    auth: "offline",
  }));
  await once(b, "spawn", { signal: AbortSignal.timeout(45000) });
  const cases: [NetworkId, number][] = [
    ["3E.1", 40],
    ["3E.1", 42],
    ["3F.1", 8],
    ["3G.1", 0],
    ["3G.1", 1],
    ["3G.1", 10],
    ["3G.1", 24],
    ["3G.1", 45],
    ["3H.1", 9],
    ["3H.1", 8],
    ["3H.1", 24],
    ["3H.1", 28],
    ["3H.1", 33],
    ["3H.1", 41],
    ["3I.1", 24],
    ["3J.1", 0],
    ["3K.1", 25],
    ["3K.1", 8],
    ["3K.1", 16],
    ["3L.1", 13],
    ["3L.1", 16],
    ["3L.1", 18],
    ["3L.1", 32],
  ];
  const failed: string[] = [];
  for (const [network, step] of cases) {
    const key = network + "/" + step;
    if (process.argv.length > 2 && !process.argv.slice(2).includes(key))
      continue;
    const pier = network === "3L.1" && step === 13;
    const f = skillFixture(
      { network, generalist: true, skillVersion: 2, step, population: 8 },
      pier ? 6096 : 42,
      pier ? 6 : 1,
      1,
      pier,
    );
    await server.prepareArena(randomUUID(), run, f.arena, 1);
    await server.setupAgent(randomUUID(), username, f.setup);
    await server.spawnArenaAgent(randomUUID(), run, username, 0);
    await b.waitForTicks(10);
    const trial = await createSkillTrial(b, f, 0, async (a) => {
      b.clearControlStates();
      if (a.look) await b.look(a.look.yaw, a.look.pitch, true);
      for (const [k, v] of Object.entries(a.controls ?? {}))
        b.setControlState(k as mineflayer.ControlState, !!v);
    });
    try {
      for (let i = 0; i < 160; i++) {
        const s = trial.inspect();
        if (s.done || s.player?.failure) break;
        const g = f.player!.objectives[s.player!.objective];
        const target = new Vec3(s.target.x, s.target.y, s.target.z);
        // Walk around the pier before launching from the clear lane.
        const aroundPier =
          pier &&
          g.kind === "launch" &&
          Math.abs(target.x - b.entity.position.x) > 0.4;
        if (aroundPier) target.z = b.entity.position.z;
        const d = target.minus(b.entity.position.offset(0, 1.62, 0));
        const distance = Math.hypot(d.x, d.z);
        const look = {
          yaw: Math.atan2(-d.x, -d.z),
          pitch: Math.atan2(d.y, distance),
        };
        let operation: Operation | undefined;
        switch (g.kind) {
          case "prime":
            operation = "load";
            break;
          case "smelt":
            operation = s.ready
              ? "collect"
              : !s.loaded && !s.fuelled
                ? "load"
                : "fuel";
            break;
          case "milk":
          case "feed":
          case "shear":
            operation = "interact";
            break;
          case "walk":
          case "pickup":
          case "heal":
          case "focus":
          case "sail":
          case "lead":
            break;
          default:
            operation = g.kind;
        }
        if (
          [
            "place",
            "fill",
            "pour",
            "consume",
            "feed",
            "milk",
            "shear",
          ].includes(g.kind) &&
          !s.held
        )
          operation = "equip";
        await trial.apply({
          look,
          operation: aroundPier ? undefined : operation,
          hotbarSlot:
            g.kind === "equip"
              ? b.inventory.slots
                  .slice(36, 45)
                  .findIndex((t) => t?.name === g.item)
              : undefined,
          controls: {
            jump: g.kind === "walk" && s.submerged,
            forward:
              aroundPier ||
              g.kind === "walk" ||
              g.kind === "pickup" ||
              (g.kind === "mount" && distance > 2.8) ||
              (g.kind === "shear" && distance > 1) ||
              g.kind === "sail" ||
              (!s.inRange && distance > 3.6 && g.kind !== "craft"),
          },
        });
        await sleep(120);
        if (i === 10 || i === 105)
          console.log(
            key,
            i,
            trial.inspect().player?.kind,
            s.aligned,
            s.held,
            s.error,
            b.entity.position.toString(),
            target.toString(),
            b.heldItem?.name,
            s.loaded,
            s.ready,
            s.fuelled,
            b.currentWindow?.items().map((t) => t.name),
            b.blockAt(target.floored())?.name,
            b.blockAt(target.floored().offset(0, 1, 0))?.name,
            s.mounted,
          );
      }
      const end = trial.inspect();
      console.log(key, end.done, end.player?.evidence, end.error);
      if (!end.done) failed.push(key);
    } finally {
      await trial.close();
    }
  }
  assert.deepEqual(failed, []);
} catch (error) {
  console.log(
    log
      .logs(undefined, 30)
      .map((l) => l.message)
      .join("\n"),
  );
  throw error;
} finally {
  bot?.quit();
  await server.stop();
  if (
    !server.hasProcess &&
    dir.startsWith(join(root, "runtime", "player-verification-"))
  )
    await rm(dir, { recursive: true, force: true });
}
