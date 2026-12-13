import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  copyFile,
  cp,
  writeFile,
  readFile,
  rm,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import { createServer } from "node:net";
import { config, root, token } from "../apps/control/src/config.js";
import { Store } from "../apps/control/src/store.js";
import { createApp } from "../apps/control/src/app.js";
import { locomotionSessions } from "../packages/core/src/locomotion.js";
import type { Run } from "@mlcraft/core";

// Dedicated Paper process, fresh world, random loopback port and separate data.
const listener = createServer();
await new Promise<void>((ok) => listener.listen(0, "127.0.0.1", ok));
const address = listener.address();
if (!address || typeof address === "string") throw new Error("No test port");
const port = address.port;
await new Promise<void>((ok) => listener.close(() => ok()));
const original = config.serverDir;
const runtime = resolve(root, "runtime");
const testDir = await mkdtemp(join(runtime, "locomotion-verification-"));
config.serverDir = testDir;
config.dataDir = join(testDir, "data");
config.artifactDir = join(testDir, "artifacts");
config.MC_PORT = port;
config.MC_MIN_MEMORY = "512M";
config.MC_MAX_MEMORY = "1G";
for (const [key, value] of Object.entries({
  SERVER_DIR: testDir,
  DATA_DIR: config.dataDir,
  ARTIFACT_DIR: config.artifactDir,
  MC_PORT: String(port),
}))
  process.env[key] = value;
const { app, store, scheduler } = createApp(new Store(":memory:"));
const headers = { authorization: `Bearer ${token}` };
async function post(url: string, payload: Record<string, unknown> = {}) {
  const response = await app.inject({ method: "POST", url, headers, payload });
  assert.ok(response.statusCode < 300, `${url}: ${response.body}`);
  return response.json();
}
async function until(check: () => boolean, label: string, timeout = 180000) {
  const deadline = Date.now() + timeout;
  while (!check()) {
    if (Date.now() >= deadline) throw new Error(`Timed out: ${label}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}
async function finish(id: string): Promise<Run> {
  await until(() => {
    const run = store.getRun(id)!;
    if (run.status === "failed") throw new Error(run.error);
    return run.status === "completed";
  }, `run ${id}`);
  await until(() => !scheduler.hasMinecraftWorkers(), "worker shutdown");
  return store.getRun(id)!;
}
try {
  await copyFile(join(original, "server.jar"), join(testDir, "server.jar"));
  await copyFile(join(original, "eula.txt"), join(testDir, "eula.txt"));
  for (const name of ["libraries", "cache", "versions"])
    if (existsSync(join(original, name)))
      await cp(join(original, name), join(testDir, name), { recursive: true });
  await mkdir(join(testDir, "plugins"));
  await copyFile(
    join(original, "plugins/RLCraftViewerGuard.jar"),
    join(testDir, "plugins/RLCraftViewerGuard.jar"),
  );
  await writeFile(
    join(testDir, "server.properties"),
    `server-ip=127.0.0.1\nserver-port=${port}\nonline-mode=false\nview-distance=2\nsimulation-distance=2\nspawn-protection=0\nspawn-monsters=false\nspawn-animals=false\n`,
  );
  await app.ready();
  if (process.argv.includes("--benchmark")) {
    // Use identical population sizes, training budgets and frozen test layouts.
    const common = {
      network: "3B.1",
      generalist: true,
      step: 0,
      agents: 8,
      population: 8,
      generations: 2,
      ticksPerEpisode: 60,
      tickMs: 100,
      seed: 42,
    };
    for (const travelVersion of [1, 2]) {
      const run = await post("/phase3/skills", { ...common, travelVersion });
      await finish(run.id);
      const exam = await post("/phase3/skills", {
        ...common,
        travelVersion: 2,
        sourceRunId: run.id,
        evaluate: true,
        seed: 2039,
        generations: 8,
      });
      await finish(exam.id);
      const rows = (
        await readFile(
          join(config.artifactDir, exam.id, "interaction-trials.jsonl"),
          "utf8",
        )
      )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(rows.length, 8);
      assert.ok(rows.every((r) => r.heldOut && r.travel.lesson === 0));
      console.log(
        "Coordinate benchmark",
        JSON.stringify({
          travelVersion,
          successes: rows.reduce((n, r) => n + r.successes, 0),
          trials: rows.reduce((n, r) => n + r.trials, 0),
          layouts: rows.length,
        }),
      );
    }
  } else if (process.argv.includes("--generalist")) {
    let sourceRunId: string | undefined;
    for (let step = 0; step < 48; step++) {
      const run = await post("/phase3/skills", {
        network: "3B.1",
        generalist: true,
        step,
        agents: 8,
        population: 8,
        generations: 1,
        ticksPerEpisode: 3,
        tickMs: 100,
        seed: 42,
        sourceRunId,
      });
      await finish(run.id);
      const rows = (
        await readFile(
          join(config.artifactDir, run.id, "interaction-trials.jsonl"),
          "utf8",
        )
      )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(rows.length, 3);
      assert.ok(rows.every((r) => Number.isInteger(r.travel.lesson)));
      assert.equal(rows.filter((r) => r.heldOut).length, 1);
      sourceRunId = run.id;
      console.log("PASS Phase 3B lesson", step + 1);
    }
    const exam = await post("/phase3/skills", {
      network: "3B.1",
      generalist: true,
      step: 47,
      agents: 8,
      population: 8,
      generations: 42,
      ticksPerEpisode: 3,
      tickMs: 100,
      seed: 42,
      sourceRunId,
      evaluate: true,
    });
    await finish(exam.id);
    const results = (
      await readFile(
        join(config.artifactDir, exam.id, "interaction-trials.jsonl"),
        "utf8",
      )
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(new Set(results.map((r) => r.travel.lesson)).size, 42);
    assert.ok(results.every((r) => r.heldOut));
    console.log("PASS frozen Phase 3B examination");
  } else {
    await post("/phase3b/world");
    let previous: string | undefined;
    for (const stage of locomotionSessions.filter((s) => s.id !== "L10")) {
      const run = await post("/phase3b/sessions", {
        session: stage.id,
        agents: 8,
        generations: 1,
        ticksPerEpisode: 3,
        tickMs: 100,
        seed: 42,
        ...(previous ? { sourceRunId: previous } : {}),
      });
      await finish(run.id);
      const trials = (
        await readFile(
          join(config.artifactDir, run.id, "locomotion-trials.jsonl"),
          "utf8",
        )
      )
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(trials.length, 3);
      assert.equal(trials[0].outcomes.length, 8);
      assert.ok(
        trials.every(
          (t) =>
            Number.isFinite(t.meanPathLength) &&
            Number.isFinite(t.collisionTicks),
        ),
      );
      assert.equal(trials.at(-1).heldOut, true);
      const checkpoint = JSON.parse(
        await readFile(
          join(config.artifactDir, run.id, "checkpoint.json"),
          "utf8",
        ),
      );
      assert.equal(checkpoint.session, stage.id);
      if (stage.id !== "L9") previous = run.id;
      else
        assert.equal(
          checkpoint.generation,
          0,
          "Frozen champion must not evolve during evaluation",
        );
      console.log(
        `PASS ${stage.id}: Minecraft courses, movement, outcomes and checkpoint`,
      );
    }
    const plan = await post("/phase3b/sessions", {
      session: "L10",
      agents: 8,
      generations: 1,
      ticksPerEpisode: 3,
      sourceRunId: previous,
    });
    await until(() => {
      const p = store.locomotionFullRun(plan.id)!;
      if (p.status === "paused") throw new Error(p.error);
      return p.stages[10].runIds.length >= 2;
    }, "continuous rollover");
    await post(`/phase3b/full-runs/${plan.id}/cancel`);
    await until(
      () => !scheduler.hasMinecraftWorkers(),
      "continuous worker cancellation",
    );
    console.log("PASS L10: population rollover and cancellation");
  }
} catch (error) {
  console.error(
    store
      .logs(undefined, 60)
      .map((l) => l.message)
      .join("\n")
      .slice(-6000),
  );
  throw error;
} finally {
  await app.close();
  const absolute = resolve(testDir);
  if (!absolute.startsWith(runtime + sep))
    throw new Error("Test directory is outside runtime");
  await rm(absolute, { recursive: true, force: true });
}
