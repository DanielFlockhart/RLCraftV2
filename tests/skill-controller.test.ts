import { playerExercise } from "../packages/core/src/player-lessons.js";
import { motorStep } from "../packages/core/src/motor-lessons.js";
import { travelStep } from "../packages/core/src/travel-lessons.js";
import { miningExercise } from "../packages/core/src/skill-sampling.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempDisposable, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Run } from "@mlcraft/core";
import { MotorNeat } from "../packages/agents/src/motor-neat.js";

test("controller launches, transfers, verifies and promotes real generalist checkpoints using simulated game outcomes", async () => {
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
      const engine = new MotorNeat(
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
    for (const network of ["3A.1", "3B.1", "3C.1", "3G.1"]) {
      worlds.catalog = async () =>
        ({
          active: { profileId: "p", generationId: generation.id },
          profiles: [
            {
              id: "p",
              name: "MLCraft Interaction Superflat",
              generations: [generation],
            },
          ],
        }) as any;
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
          step: network === "3A.1" ? 94 : 46,
          lessonGenerations: Array(network === "3A.1" ? 96 : 48).fill(1),
          agents: 2,
          seed: 42,
          population: 8,
          generations: 1,
          ticksPerEpisode: 100,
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
        await advanceSkills();
        const child = store.queued()[0];
        const combat = store.combatFullRun(parked)!;
        const post = (path: string) =>
          app.inject({ method: "POST", url: path, headers });
        const skill = url + "/" + res.json().id;
        const resumeCombat = "/phase3d/full-runs/" + parked + "/resume";
        assert.equal((await post(skill + "/pause")).statusCode, 200);
        assert.equal((await post(resumeCombat)).statusCode, 400);
        scheduler.action(child.id, "cancel");
        assert.equal((await post(resumeCombat)).statusCode, 200);
        assert.equal(store.skillPlans()[0].status, "paused");
        // The empty combat fixture finishes immediately. Simulate an ongoing stage.
        store.saveCombatFullRun({ ...combat, status: "running", retryAt: Date.now() + 60000 });
        assert.equal((await post(skill + "/resume")).statusCode, 400);
        store.saveCombatFullRun(combat);
        assert.equal((await post(skill + "/resume")).statusCode, 200);
      }
      let interruptedScreen: Run | undefined;
      let retriedScreen = false;
      for (let i = 0; i < 100; i++) {
        await new Promise((done) => setTimeout(done, 5));
        await advanceSkills();
        const plan = store.skillPlans()[0];
        if (interruptedScreen && plan.retryAt) {
          assert.equal(plan.status, "running");
          assert.match(plan.error!, /Retrying/);
          assert.equal(store.queued().length, 0);
          store.saveSkillPlan({ ...plan, retryAt: Date.now() - 1 });
          continue;
        }
        assert.ok(!plan.error, plan.error);
        if (plan.mixed) break;
        if (plan.champions.at(-1)?.step === plan.step && !plan.nextRequested) {
          const change = await app.inject({
            method: "POST", url: url + "/" + plan.id + "/next-lesson", headers,
          });
          assert.equal(change.statusCode, 200, change.body);
          continue;
        }
        const run = store.queued()[0];
        if (!run) continue;
        const { spec } = run;
        if (spec.component === "pipeline") await train(run);
        else {
          if (network === "3C.1" && !interruptedScreen) {
            interruptedScreen = run;
            store.saveRun({ ...run, status: "failed", error: "Minecraft connection ended" });
            continue;
          }
          if (interruptedScreen && !retriedScreen) {
            assert.notEqual(run.id, interruptedScreen.id);
            assert.equal(spec.seed, interruptedScreen.spec.seed);
            assert.equal(spec.skill!.source, interruptedScreen.spec.skill!.source);
            assert.equal(spec.skill!.candidate, interruptedScreen.spec.skill!.candidate);
            retriedScreen = true;
          }
          const lines =
            Array.from({ length: spec.episodes }, (_, i) =>
              JSON.stringify({
                episode: i + 1,
                heldOut: true,
                ...(network === "3C.1" ? { mining: {variant: miningExercise(spec.skill!.step, i, spec.seed)} } : {}),
                ...(network === "3A.1"
                  ? {
                      motorSkills: {
                        lesson: motorStep(spec.skill!.step, i, spec.seed),
                      },
                    }
                  : {}),
                ...(network === "3B.1"
                  ? {
                      travel: {
                        lesson: travelStep(spec.skill!.step, i, spec.seed),
                      },
                    }
                  : {}),
                ...(network === "3G.1"
                  ? {
                      player: {
                        lesson: playerExercise(spec.skill!, i, spec.seed),
                        partition: "frozen",
                      },
                    }
                  : {}),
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
            join(root, run.id, "interaction-trials.jsonl"),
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
      assert.equal(retriedScreen, network === "3C.1");
      const trained = store.getRun(plan.source)!;
      const old = {
        ...trained,
        id: randomUUID(),
        spec: {
          ...trained.spec,
          skill: { ...trained.spec.skill!, generalist: false },
        },
      };
      store.saveRun(old);
      assert.throws(() => scheduler.enqueue(old.spec), /retired/);
      for (const action of ["rerun", "resume"]) {
        const result = await app.inject({
          url: "/runs/" + old.id + "/" + action,
          method: "POST",
          headers,
        });
        assert.equal(result.statusCode, 410);
      }
      const rows = (
        await app.inject({ url: "/phase3/skills/history/" + network, headers })
      ).json();
      assert.ok(rows.some((r: Run) => r.id === plan.source));
      assert.ok(!rows.some((r: Run) => r.id === old.id));
      assert.equal(plan.status, "running", plan.error);
      assert.equal(plan.mixed, true);
      const stop = await app.inject({
        method: "POST", url: url + "/" + plan.id + "/cancel", headers,
      });
      assert.equal(stop.statusCode, 200, stop.body);
      assert.equal(plan.champions.length, 2);
      assert.equal(plan.champions[1].regressionDelta, 0);
      if (network === "3C.1") {
        const saved = store.combatFullRun(parked)!;
        assert.equal(saved.status, "paused");
        store.saveCombatFullRun({ ...saved, status: "completed" });
      }
      {
        const branch = {
          network:
            network === "3A.1"
              ? "3A.2"
              : network === "3B.1"
                ? "3B.2"
                : network === "3G.1"
                  ? "3G.2"
                  : "3C.3",
          step: network === "3G.1" ? 22 : 0,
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
        for (const evaluate of [true, false]) {
          const refused = await post({
            ...branch,
            network,
            sourceRunId: old.id,
            evaluate,
          });
          assert.equal(refused.statusCode, 400);
        }
        if (network === "3A.1") {
          assert.equal(plan.settings.motorVersion, 2);
          const panels = plan.history[1].scores.filter(
            (s: { panel: string }) =>
              s.panel === "confirmA" || s.panel === "confirmB",
          );
          assert.equal(panels.length, 2);
          assert.ok(panels.every((s: { trials: number }) => s.trials === 176));
          for (const target of ["3B.1", "3B.2"])
            assert.equal(
              (
                await post({
                  ...branch,
                  network: target,
                  generalist: target === "3B.1",
                  sourceRunId: plan.source,
                })
              ).statusCode,
              400,
            );
        }
        const result = await post({ ...branch, sourceRunId: plan.source });
        assert.equal(result.statusCode, 400);
        assert.equal(plan.settings.generalist, true);
        const follow = await post({
          ...branch,
          network,
          sourceRunId: plan.source,
        });
        assert.equal(follow.statusCode, 201, follow.body);
        const child = follow.json();
        assert.equal(child.spec.skill.generalist, true);
        assert.equal(child.spec.skill.transfer, true);
        if (network === "3G.1") {
          assert.equal(child.spec.skill.skillVersion, 2);
          const review = plan.history[1].scores.find(
            (s: { panel: string }) => s.panel === "confirmA",
          );
          assert.equal(review.trials, 84);
          assert.equal(Object.keys(review.exercises).length, 42);
        }
        assert.ok(child.spec.skill.planId);
        if (network === "3C.1") {
          const path = url + "/" + child.spec.skill.planId + "/";
          const action = (name: string, agents?: number) => app.inject({
            method: "POST", url: path + name, headers,
            ...(agents === undefined ? {} : { payload: { agents } }),
          });
          assert.equal((await action("previous-lesson")).statusCode, 400);
          assert.equal((await action("resize-batches", 5)).statusCode, 400);
          const queued = await action("resize-batches", 4);
          assert.equal(queued.statusCode, 200, queued.body);
          assert.equal(queued.json().settings.agents, 2);
          assert.equal(queued.json().pendingAgents, 4);
          assert.equal(store.getRun(child.id)?.spec.agents, 2);
          assert.equal((await action("next-lesson")).statusCode, 200);
          await advanceSkills();
          assert.equal((await action("next-lesson")).statusCode, 400);
          const completeAndSwitch = async (run: Run, step: number) => {
            await train(run);
            for (let i = 0; i < 5 && !store.queued().length; i++) await advanceSkills();
            const next = store.queued()[0];
            assert.ok(next, store.skillPlans()[0].error);
            assert.equal(next.spec.skill?.step, step);
            assert.equal(next.spec.skill?.resume, run.id);
            assert.equal(next.spec.skill?.transfer, true);
            assert.equal(next.spec.agents, 4);
            return next;
          };
          const resized = await completeAndSwitch(child, 1);
          assert.equal(resized.spec.skill?.rebatch, true);
          assert.equal(resized.spec.skill?.diagnostics, true);
          assert.equal((await action("previous-lesson")).statusCode, 200);
          await advanceSkills();
          const original = await completeAndSwitch(resized, 0);
          assert.equal(original.spec.skill?.rebatch, undefined);
          await train(original);
        } else await train(child);
        const cancel = await app.inject({ method: "POST", url: url + "/" + child.spec.skill.planId + "/cancel", headers });
        assert.equal(cancel.statusCode, 200, cancel.body);
      }
    }
  } finally {
    server.state = { status: "stopped" };
    await app.close();
  }
});
