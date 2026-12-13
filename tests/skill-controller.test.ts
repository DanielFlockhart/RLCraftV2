import { travelStep } from "../packages/core/src/travel-lessons.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposable, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run, RunSpec } from "@mlcraft/core";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";
import { CombatNeat } from "../packages/agents/src/combat-neat.js";

test("controller launches, transfers, verifies and promotes real specialist checkpoints using simulated game outcomes", async () => {
  await using tmp = await mkdtempDisposable(
    join(tmpdir(), "skill-controller-"),
  );
  const root = join(tmp.path, "runs");
  Object.assign(process.env, {
    DATA_DIR: tmp.path,
    SERVER_DIR: join(tmp.path, "server"),
    ARTIFACT_DIR: root,
    ARCHIVE_PROVIDER: "local",
    MAX_AGENTS: "4",
    MC_AUTOSTART: "false",
    MC_HOST: "127.0.0.1",
  });
  const { createApp } = await import("../apps/control/src/app.js");
  const { token } = await import("../apps/control/src/config.js");
  const { app, store, server, worlds, scheduler, advanceSkills } = createApp();
  // Prevent the scheduler from ever dispatching a real Minecraft worker.
  scheduler.pump = () => {};
  const headers = { authorization: "Bearer " + token };
  const url = "/phase3/skills/full-runs";
  try {
    await app.ready();
    server.state = {
      status: "running",
      arenaReady: true,
      setupReady: true,
      rulesReady: true,
    };
    const generation = { id: "gen", settings: { type: "flat" } };
    worlds.context = async () => generation as any;
    const train = async (run: Run) => {
      const spec = run.spec,
        s = spec.skill;
      const engine =
        spec.stage === "pvp"
          ? new CombatNeat(spec, root)
          : new MotorNeat(
              { ...spec, motorResume: s?.resume, motorTransfer: s?.transfer },
              root,
            );
      for (let e = engine.checkpoint().episode; e < spec.episodes; e++) {
        for (let i = 0; i < spec.agents; i++) {
          engine.assign(i);
          engine.observe(i, i, true);
        }
        engine.endEpisode();
      }
      await mkdir(join(root, run.id), { recursive: true });
      await writeFile(
        join(root, run.id, "checkpoint.json"),
        JSON.stringify({
          ...engine.checkpoint(),
          runId: run.id,
          seed: spec.seed,
        }),
      );
      store.saveRun({ ...run, status: "completed", episode: spec.episodes });
    };
    for (const network of ["3B.1", "3C.1", "3D.1"]) {
      const combat = network === "3D.1";
      worlds.catalog = async () =>
        ({
          active: { profileId: "p", generationId: generation.id },
          profiles: [
            {
              id: "p",
              name: combat
                ? "MLCraft Combat Superflat"
                : "MLCraft Interaction Superflat",
              generations: [generation],
            },
          ],
        }) as any;
      const parent = randomUUID();
      if (combat) {
        const spec: RunSpec = {
          mode: "minecraft",
          stage: "pvp",
          backend: "mineflayer",
          component: "pipeline",
          combat: "C0",
          combatPopulation: 8,
          agents: 2,
          episodes: 12,
          seed: 42,
          tickMs: 100,
          ticksPerEpisode: 100,
        };
        await train({ id: parent, spec } as Run);
      }
      // A checkpointed Combat plan without a worker can yield to 3C.
      const parked = randomUUID();
      if (network === "3C.1") {
        const now = new Date().toISOString();
        store.saveCombatFullRun({
          id: parked,
          status: "paused",
          stages: [],
          stageIndex: 0,
          createdAt: now,
          updatedAt: now,
        });
      }
      const res = await app.inject({
        method: "POST",
        url,
        headers,
        payload: {
          network,
          generalist: !combat,
          step: combat ? 2 : 46,
          agents: 2,
          seed: 42,
          population: 8,
          generations: 1,
          ticksPerEpisode: 100,
          sourceRunId: combat ? parent : undefined,
        },
      });
      assert.equal(res.statusCode, 201, res.body);
      if (network === "3C.1") {
        const resume = await app.inject({
          method: "POST",
          url: "/phase3d/full-runs/" + parked + "/resume",
          headers,
        });
        assert.equal(resume.statusCode, 400);
        assert.equal(store.combatFullRun(parked)?.status, "paused");
      }
      for (let i = 0; i < 100; i++) {
        await new Promise((done) => setTimeout(done, 5));
        await advanceSkills();
        const plan = store.skillPlans()[0];
        assert.ok(!plan.error, plan.error);
        if (plan.status === "completed") break;
        const run = store.queued()[0];
        if (!run) continue;
        const { spec } = run;
        if (spec.component === "pipeline") await train(run);
        else {
          const lines =
            Array.from({ length: spec.episodes }, (_, i) =>
              JSON.stringify({
                episode: i + 1,
                heldOut: true,
                ...(network==="3B.1"?{travel:{lesson:travelStep(47,i,spec.seed)}}:{}),
                trials: 2,
                successes: 2,
                wins: 2,
                seed: spec.seed,
                scenarioSeed: spec.seed + 37 * (i + 1),
                scenario: spec.combat,
                panel: spec.combatPanel,
              }),
            ).join("\n") + "\n";
          await mkdir(join(root, run.id), { recursive: true });
          await writeFile(
            join(
              root,
              run.id,
              combat ? "combat-trials.jsonl" : "interaction-trials.jsonl",
            ),
            lines,
          );
          store.saveRun({
            ...run,
            status: "completed",
            episode: spec.episodes,
          });
        }
      }
      const plan = (await app.inject({ url, headers })).json()[0];
      assert.equal(plan.status, "completed", plan.error);
      assert.equal(plan.champions.length, 2);
      assert.equal(plan.champions[1].regressionDelta, 0);
      if (network === "3C.1") {
        const saved = store.combatFullRun(parked)!;
        assert.equal(saved.status, "paused");
        store.saveCombatFullRun({ ...saved, status: "completed" });
      }
      if (!combat) {
        const branch = {
          network: network === "3B.1" ? "3B.2" : "3C.3",
          step: 0,
          agents: 2,
          seed: 42,
          population: 8,
          generations: 1,
          ticksPerEpisode: 100,
        };
        const post = (payload: object) =>
          app.inject({
            method: "POST",
            url: "/phase3/skills",
            headers,
            payload,
          });
        assert.equal((await post(branch)).statusCode, 400);
        const result = await post({ ...branch, sourceRunId: plan.source });
        assert.equal(result.statusCode, 201, result.body);
        const child = result.json();
        assert.equal(child.spec.skill.foundationRunId, plan.source);
        assert.equal(child.spec.skill.transfer, true);
        await train(child);
      }
    }
  } finally {
    server.state = { status: "stopped" };
    await app.close();
  }
});
