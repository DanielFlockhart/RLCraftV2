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
config.ARCHIVE_PROVIDER = "local";
config.MC_AUTOSTART = false;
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
  await until(
    () => {
      const run = store.getRun(id)!;
      if (run.status === "failed") throw new Error(run.error);
      return run.status === "completed";
    },
    `run ${id}`,
    process.argv.includes("--motor") ? 600000 : 180000,
  );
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
  } else if (process.argv.includes("--motor")) {
    const common = {
      network: "3A.1",
      generalist: true,
      agents: 8,
      population: 8,
      generations: 1,
      ticksPerEpisode: 12,
      tickMs: 50,
      seed: 42,
    };
    let sourceRunId: string | undefined;
    for (const step of [0, 13, 53, 73, 78, 90]) {
      const run = await post("/phase3/skills", {
        ...common,
        step,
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
      assert.ok(
        rows.every(
          (r) =>
            r.motorSkills.lesson === step &&
            Number.isFinite(r.motorSkills.angularError),
        ),
      );
      console.log("PASS motor exercise", step, rows[0].motorSkills);
      sourceRunId = run.id;
    }
    const review = await post("/phase3/skills", {
      ...common,
      step: 95,
      agents: 1,
      generations: 88,
      ticksPerEpisode: 3,
      sourceRunId,
      evaluate: true,
    });
    await finish(review.id);
    const panel = (
      await readFile(
        join(config.artifactDir, review.id, "interaction-trials.jsonl"),
        "utf8",
      )
    )
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(panel.length, 88);
    assert.equal(new Set(panel.map((row) => row.motorSkills.lesson)).size, 88);
    assert.ok(panel.every((r) => r.heldOut && r.trials === 1));
    console.log("PASS all 88 frozen motor fixtures");
  } else {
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
