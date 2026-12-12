import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

test("goal review API only serves registered models, checks challenge bounds and requires live agents", async () => {
  const root = await mkdtemp(join(tmpdir(), "goal-review-"));
  const id = randomUUID();
  const base = "/goal-models/" + id;
  process.env.DATA_DIR = root;
  process.env.ARTIFACT_DIR = join(root, "artifacts");
  process.env.SERVER_DIR = join(root, "server");
  process.env.MC_AUTOSTART = "false";
  process.env.ARCHIVE_PROVIDER = "local";
  const dir = join(root, "artifacts", "goal-models", id);
  await mkdir(join(dir, "output", "review"), { recursive: true });
  await writeFile(
    join(dir, "job.json"),
    JSON.stringify({
      id,
      modelVersion: "progression-1.3.0",
      status: "completed",
      artifacts: ["checkpoint.pt"],
    }),
  );
  await writeFile(join(dir, "output", "checkpoint.pt"), "test");
  await writeFile(
    join(dir, "output", "review", "decisions.json"),
    '{"test":{"errors":[]}}',
  );
  await writeFile(
    join(dir, "output", "review", "challenges.jsonl"),
    '{"objective":"wood"}\n',
  );
  const { createApp } = await import("../apps/control/src/app.js");
  const { Store } = await import("../apps/control/src/store.js");
  const { token } = await import("../apps/control/src/config.js");
  const { app } = createApp(new Store(":memory:"));
  const headers = { authorization: "Bearer " + token };
  try {
    await app.ready();
    assert.equal((await app.inject({ url: base + "/review" })).statusCode, 401);
    const get = (path: string) => app.inject({ url: base + path, headers });
    assert.deepEqual((await get("/review")).json(), { test: { errors: [] } });
    assert.equal((await get("/challenge/1")).json().objective, "wood");
    assert.equal((await get("/challenge/0")).statusCode, 400);
    assert.equal((await get("/challenge/2")).statusCode, 400);
    assert.deepEqual((await get("/validation")).json(), []);
    assert.equal(
      (
        await app.inject({
          url: "/goal-models/" + randomUUID() + "/review",
          headers,
        })
      ).statusCode,
      400,
    );
    assert.equal(
      (
        await app.inject({
          url: base + "/validate",
          method: "POST",
          headers,
          payload: {
            runId: randomUUID(),
            username: "agent",
            objective: "wood",
          },
        })
      ).statusCode,
      400,
    );
  } finally {
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
