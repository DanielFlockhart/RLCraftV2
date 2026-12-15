import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempDisposable, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Snapshot } from "@mlcraft/core";
import type { SkillPlan } from "../packages/core/src/skill-plan.js";
import {
  combinedSnapshot,
  trainingHistory,
} from "../apps/dashboard/lib/training-servers.js";
import {
  GET,
  POST,
} from "../apps/dashboard/app/api/control/[...path]/route.js";

test("the secondary copy replaces the paused 3C history without merging server state", () => {
  const saved = {
    id: "p",
    settings: { network: "3C.1" },
    status: "paused",
  } as SkillPlan;
  const live = { ...saved, status: "running" as const };
  const other = {
    ...saved,
    id: "other",
    settings: { network: "3A.1" },
  } as SkillPlan;
  assert.deepEqual(trainingHistory([saved, other], [live]), [live, other]);
  assert.deepEqual(trainingHistory([saved], null), []);
  assert.deepEqual(trainingHistory([saved], undefined), [saved]);
  const snapshot = (id: string) =>
    ({
      server: { pid: id === "d" ? 1 : 2 },
      runs: [
        { id, updatedAt: "2" },
        { id: "copy", updatedAt: "1" },
      ],
      agents: [{ runId: id }],
      metrics: [{ runId: "copy", at: 1 }],
      capacity: { activeAgents: 32, activeRuns: 1, maxRuns: 1, maxAgents: 32 },
    }) as Snapshot;
  const primary = snapshot("d"),
    mining = snapshot("c");
  const both = combinedSnapshot(primary, mining)!;
  assert.equal(both.server.pid, 1);
  assert.equal(both.capacity.activeAgents, 64);
  assert.equal(both.capacity.activeRuns, 2);
  assert.equal(both.agents.length, 2);
  assert.equal(both.metrics.length, 1);
  assert.equal(both.runs.length, 3);
  assert.equal(
    both.runs.find((r) => r.id === "copy"),
    mining.runs[1],
  );
  assert.equal(combinedSnapshot(primary), primary);
  assert.equal(combinedSnapshot(undefined, mining), mining);
});

test("dashboard routes scoped controls and run artifacts with isolated credentials", async (t) => {
  await using tmp = await mkdtempDisposable(
    join(tmpdir(), "dashboard-servers-"),
  );
  const saved = { ...process.env };
  t.after(() => {
    process.env = saved;
  });
  process.env.DATA_DIR = tmp.path;
  process.env.CONTROL_URL = "http://127.0.0.1:4100";
  process.env.CONTROL_TOKEN = "a".repeat(48);
  const dir = join(tmp.path, "parallel-3c");
  const id = "00000000-0000-4000-8000-000000000001";
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const server = new URL(url);
    assert.equal(
      new Headers(init.headers).get("authorization"),
      "Bearer " + (server.port === "4101" ? "b" : "a").repeat(48),
    );
    requests.push(server.port + server.pathname);
    return Response.json({});
  });
  function send(path: string, post = false, origin = "http://127.0.0.1:3000") {
    const url = origin + "/api/control/" + path;
    const request = Object.assign(
      new Request(url, {
        method: post ? "POST" : "GET",
        headers: { origin, host: "127.0.0.1:3000" },
      }),
      { nextUrl: new URL(url) },
    );
    return (post ? POST : GET)(request as Parameters<typeof GET>[0], {
      params: Promise.resolve({ path: path.split("/") }),
    });
  }
  assert.equal((await send("mining/snapshot")).status, 204);
  assert.equal((await send("mining/server/start", true)).status, 503);
  await mkdir(join(dir, "runs", id), { recursive: true });
  await writeFile(join(dir, "control.sqlite"), "");
  await writeFile(join(dir, "control-token"), "b".repeat(48));
  await writeFile(join(dir, "runs", id, "config.json"), "{}");
  assert.equal((await send("mining/phase3d/full-runs")).status, 404);
  assert.equal(
    (await send("mining/server/start", true, "http://localhost:3001")).status,
    403,
  );
  const paths = [
    "mining/phase3/skills/full-runs/" + id + "/pause",
    "phase3d/full-runs/" + id + "/resume",
    "mining/server/command",
    "server/command",
    "runs/" + id + "/artifacts/checkpoint.json",
    "runs/" + id + "/resume",
    "mining/worlds",
  ];
  for (const [index, path] of paths.entries())
    assert.equal((await send(path, index !== 4 && index !== 6)).status, 200);
  assert.deepEqual(
    requests,
    paths.map(
      (path, i) =>
        ([1, 3].includes(i) ? "4100/" : "4101/") +
        path.replace(/^mining\//, ""),
    ),
  );
});
