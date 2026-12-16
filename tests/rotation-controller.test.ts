import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";

test("a secondary controller waits for evaluations, preserves panel evidence and advances qualified lessons only in rotation", async () => {
  await using tmp = await mkdtempDisposable(
    join(tmpdir(), "rotation-controller-"),
  );
  const root = join(tmp.path, "runs");
  Object.assign(process.env, {
    DATA_DIR: tmp.path,
    SERVER_DIR: join(tmp.path, "server"),
    ARTIFACT_DIR: root,
    CONTROL_PORT: "4101",
    ARCHIVE_PROVIDER: "local",
    MAX_AGENTS: "4",
    MC_AUTOSTART: "false",
    MC_HOST: "127.0.0.1",
  });
  const { createApp } = await import("../apps/control/src/app.js");
  const { token } = await import("../apps/control/src/config.js");
  const { app, store, server, worlds, scheduler, advanceSkills } = createApp();
  scheduler.pump = () => {};
  const headers = { authorization: "Bearer " + token };
  const url = "/phase3/rotation/slot";
  async function sync(target: string) {
    const response = await app.inject({
      method: "POST",
      url,
      headers,
      payload: { target },
    });
    assert.equal(response.statusCode, 200, response.body);
    return response.json();
  }
  try {
    await app.ready();
    server.state = {
      status: "running",
      arenaReady: true,
      setupReady: true,
      rulesReady: true,
    };
    const generation = { id: "gen", settings: { type: "flat" } };
    worlds.context = async () =>
      ({
        profileId: "p",
        generationId: generation.id,
        levelName: "test",
        settings: generation.settings,
      }) as Awaited<ReturnType<typeof worlds.context>>;
    worlds.catalog = async () =>
      ({
        active: { profileId: "p", generationId: "gen" },
        profiles: [
          {
            id: "p",
            name: "MLCraft Interaction Superflat",
            generations: [generation],
          },
        ],
      }) as unknown as Awaited<ReturnType<typeof worlds.catalog>>;
    assert.equal(
      (await app.inject({ method: "POST", url, payload: { target: "hold" } }))
        .statusCode,
      401,
    );
    await sync("hold");
    const started = await sync("3C");
    const plan = store.skillPlans()[0];
    assert.equal(started.progress.planId, plan.id);
    assert.equal(started.progress.total, 48);
    assert.equal(started.progress.completed, 0);
    Object.assign(plan.settings, { population: 8, agents: 2, generations: 1 });
    store.saveSkillPlan(plan);
    assert.equal(
      (
        await app.inject({
          method: "POST",
          url: "/phase3/skills/full-runs/" + plan.id + "/cancel",
          headers,
        })
      ).statusCode,
      409,
    );
    await advanceSkills();
    const child = store.queued()[0];
    const learner = new MotorNeat(child.spec, root);
    for (let i = 0; i < child.spec.episodes; i++) {
      for (let a = 0; a < 2; a++) {
        learner.assign(a);
        learner.observe(a, 1, true);
      }
      learner.endEpisode();
    }
    await mkdir(join(root, child.id), { recursive: true });
    await writeFile(
      join(root, child.id, "checkpoint.json"),
      JSON.stringify({
        ...learner.checkpoint(),
        seed: child.spec.seed,
        runId: child.id,
      }),
    );
    store.saveRun({
      ...child,
      status: "completed",
      episode: child.spec.episodes,
    });
    let waited = false;
    for (let i = 0; i < 30; i++) {
      await advanceSkills();
      const active = store.skillPlans().find((p) => p.id === plan.id)!;
      assert.ok(!active.error, active.error);
      if (active.step === 1) break;
      const panel = store.queued()[0];
      if (!panel) continue;
      assert.equal(panel.spec.component, "evaluation");
      if (!waited) {
        store.saveRun({ ...panel, status: "running" });
        assert.equal((await sync("hold")).status, "saving");
        assert.equal(store.getRun(panel.id)?.status, "running");
      }
      const lines =
        Array.from({ length: panel.spec.episodes }, (_, n) =>
          JSON.stringify({
            episode: n + 1,
            heldOut: true,
            seed: panel.spec.seed,
            trials: 2,
            successes: 2,
          }),
        ).join("\n") + "\n";
      await mkdir(join(root, panel.id), { recursive: true });
      await writeFile(join(root, panel.id, "interaction-trials.jsonl"), lines);
      store.saveRun({
        ...panel,
        status: "completed",
        episode: panel.spec.episodes,
      });
      if (!waited) {
        assert.equal((await sync("hold")).status, "ready");
        assert.equal(store.skillPlans()[0].status, "paused");
        await sync("3C");
        waited = true;
      }
    }
    const continued = store.skillPlans()[0];
    assert.equal(waited, true);
    assert.equal(continued.id, plan.id);
    assert.equal(continued.step, 1);
    assert.equal(continued.champions[0].runId, child.id);
    assert.equal(continued.history.length, 1);
    assert.equal((await sync("3C")).progress.completed, 1);
    assert.equal((await sync("release")).status, "released");
  } finally {
    await app.close();
  }
});
