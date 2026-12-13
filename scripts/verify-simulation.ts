// Optional local integration test. Use the already prepared runtime, never the
// active world's files or the live control database.
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  readFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import { once } from "node:events";
import mineflayer from "mineflayer";
const source = resolve("runtime/server");
let misrouted = 0;
const trainingPort = createServer((socket) => {
  misrouted++;
  socket.destroy();
});
await new Promise<void>((done, reject) =>
  trainingPort.on("error", reject).listen(0, "127.0.0.1", done),
);
const primary = (trainingPort.address() as { port: number }).port;
const probe = createServer();
await new Promise<void>((done, reject) =>
  probe.on("error", reject).listen(0, "127.0.0.1", done),
);
const port = (probe.address() as { port: number }).port;
await new Promise<void>((done) => probe.close(() => done()));
const work = mkdtempSync(join(tmpdir(), "mlcraft-survival-"));
try {
  const serverDir = join(work, "server");
  mkdirSync(join(serverDir, "plugins"), { recursive: true });
  for (const file of [
    "server.jar",
    "eula.txt",
    "cache",
    "libraries",
    "versions",
    "plugins/RLCraftViewerGuard.jar",
  ]) {
    cpSync(join(source, file), join(serverDir, file), { recursive: true });
  }
  writeFileSync(
    join(serverDir, "server.properties"),
    [
      "server-ip=127.0.0.1",
      "server-port=" + primary,
      "online-mode=false",
      "level-name=smoke",
      "view-distance=3",
      "simulation-distance=3",
      "spawn-protection=0",
      "max-players=100",
      "enable-query=false",
      "enable-rcon=false",
      "allow-nether=true",
      "",
    ].join("\n"),
  );
  Object.assign(process.env, {
    SERVER_DIR: serverDir,
    DATA_DIR: join(work, "data"),
    ARTIFACT_DIR: join(work, "runs"),
    MC_HOST: "127.0.0.1",
    MC_PORT: String(primary),
    SIMULATION_MC_PORT: String(port),
    MAX_CONCURRENT_RUNS: "1",
    MAX_AGENTS: "4",
    MC_MIN_MEMORY: "512M",
    MC_MAX_MEMORY: "2G",
    MC_AUTOSTART: "false",
    ARCHIVE_PROVIDER: "local",
    MC_AUTH: "offline",
  });
  const { createApp } = await import("../apps/control/src/app.js");
  const { token, config } = await import("../apps/control/src/config.js");
  assert.equal(config.serverDir, serverDir);
  const { app, store, scheduler, server, simulation } = createApp();
  const before = readFileSync(join(serverDir, "server.properties"), "utf8");
  try {
    await app.ready();
    const training = await app.inject({
      method: "POST",
      url: "/runs",
      headers: { authorization: "Bearer " + token },
      payload: {
        stage: "movement",
        mode: "simulator",
        agents: 4,
        ticksPerEpisode: 100000,
        tickMs: 100,
        episodes: 1,
      },
    });
    assert.equal(training.statusCode, 201, training.body);
    const trainingId = training.json().id;
    let lastTick = 0;
    const res = await app.inject({
      method: "POST",
      url: "/simulations",
      headers: { authorization: "Bearer " + token },
      payload: { selection: "random", repeats: 2 },
    });
    assert.equal(res.statusCode, 200, res.body);
    const id = res.json().id;
    const shortened = new Set<string>();
    const deadline = Date.now() + 420000;
    while (Date.now() < deadline) {
      const batch = store.simulations.get(id);
      if (batch.status === "failed") throw Error(batch.reason);
      if (batch.status === "completed") break;
      if (batch.child && !shortened.has(batch.child)) {
        const r = store.getRun(batch.child)!;
        if (r.status === "running" && r.timing?.tick && r.timing.tick >= 5) {
          const agent = store.agents(r.id)[0];
          assert.ok(agent?.position);
          const viewer = mineflayer.createBot({
            username: "ChilledVibe",
            host: "127.0.0.1",
            port,
            auth: "offline",
            version: "1.18.1",
          });
          try {
            const signal = AbortSignal.timeout(20000);
            await Promise.race([
              once(viewer, "spawn", { signal }),
              once(viewer, "kicked", { signal }).then(([reason]) => {
                throw Error("Viewer kicked: " + JSON.stringify(reason));
              }),
            ]);
            while (viewer.game.gameMode !== "spectator") {
              signal.throwIfAborted();
              await new Promise((done) => setTimeout(done, 100));
            }
            const camera = once(viewer._client, "camera", { signal });
            const watch = await app.inject({
              method: "POST",
              url: "/runs/" + r.id + "/watch",
              headers: { authorization: "Bearer " + token },
              payload: { username: agent.username },
            });
            assert.equal(watch.statusCode, 200, watch.body);
            const [packet] = await camera;
            assert.notEqual(packet.cameraId, viewer.entity.id);
            console.log("ChilledVibe spectating", agent.username);
          } finally {
            viewer.quit();
          }
          for (const layer of ["surface", "underground"]) {
            const terrain = await app.inject({
              url:
                "/runs/" +
                r.id +
                "/agents/" +
                agent.username +
                "/terrain/" +
                layer,
              headers: { authorization: "Bearer " + token },
            });
            const frame = terrain.json().frame;
            assert.ok(frame?.blocks.some(Boolean), terrain.body.slice(0, 150));
            assert.ok(
              Number.isFinite(frame.position.x) &&
                Number.isFinite(frame.position.z),
            );
            console.log(
              layer,
              frame.dimension,
              frame.blocks.filter(Boolean).length,
              "terrain samples",
            );
          }
          const cap = scheduler.capacity();
          assert.equal(cap.activeRuns, cap.maxRuns);
          assert.equal(cap.activeAgents, cap.maxAgents);
          assert.equal(simulation.scheduler.capacity().activeAgents, 1);
          assert.equal(server.hasProcess, false);
          assert.equal(simulation.server.state.status, "running");
          assert.equal(store.getRun(trainingId)?.status, "running");
          const trainingTick = store.getRun(trainingId)?.timing?.tick ?? 0;
          assert.ok(trainingTick > lastTick);
          lastTick = trainingTick;
          console.log("Concurrent training advanced to step", trainingTick);
          await simulation.scheduler.playback(r.id, {
            action: "length",
            unit: "steps",
            value: 25,
          });
          shortened.add(r.id);
          console.log(
            "Live survival worker",
            r.world?.generationId,
            r.timing.tick,
          );
        }
      }
      await new Promise((done) => setTimeout(done, 500));
    }
    while (simulation.server.hasProcess && Date.now() < deadline)
      await new Promise((done) => setTimeout(done, 200));
    assert.equal(simulation.server.hasProcess, false);
    assert.equal(misrouted, 0);
    assert.equal(
      readFileSync(join(serverDir, "server.properties"), "utf8"),
      before,
    );
    assert.equal(store.getRun(trainingId)?.status, "running");
    const trials = store.simulations.page(id, 0, 5);
    assert.equal(trials.length, 2);
    assert.notEqual(trials[0].generation, trials[1].generation);
    assert.notEqual(trials[0].seed, trials[1].seed);
    assert.ok(trials.every((t) => t.steps >= 5 && t.ms > 0 && !t.success));
    assert.equal(store.speedrunHistory().recent.length, 0);
    console.log(
      "Two Minecraft survival attempts recorded",
      trials.map((t) => t.steps),
    );
  } catch (error) {
    console.error(
      simulation.server.state.status,
      store.logs(undefined, 12).map((l) => l.message.slice(-180)),
    );
    try {
      console.error(
        readFileSync(
          join(simulation.directory, "logs/latest.log"),
          "utf8",
        ).slice(-750),
      );
    } catch {}
    throw error;
  } finally {
    await app.close();
  }
} finally {
  trainingPort.close();
  rmSync(work, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 250,
  });
}
