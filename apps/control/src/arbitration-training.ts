import { selectorCurriculum } from "./selector-curriculum.js";
import {
  validateSelector,
  type SelectorJob,
} from "../../../packages/core/src/skill-selector.js";
import { randomUUID, createHash } from "node:crypto";
import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config, root } from "./config.js";
import type { Store } from "./store.js";
import {
  curriculumVersion,
  type CurriculumRun,
} from "../../../packages/core/src/curriculum.js";
type Job = SelectorJob & { runs: string[]; hash?: string };
export function training(
  app: FastifyInstance,
  store: Store,
  artifacts: string,
  runs: () => CurriculumRun[],
) {
  const list = () => store.curriculumRecords<Job>("selector");
  function save(j: Job) {
    store.saveCurriculum("selector", j);
    if (j.method !== "reinforce") return;
    const batch = runs().find((r) => r.id === j.runs[0] && r.fineTuneSelector);
    if (!batch) return;
    batch.selectorUpdate = j.id;
    batch.updated = Date.now();
    if (j.status === "completed" && j.hash) batch.status = "completed";
    else if (
      j.status === "running" ||
      j.status === "cancelled" ||
      j.status === "interrupted"
    )
      batch.status = j.status;
    else batch.status = "failed";
    batch.reason = j.error;
    store.saveCurriculum("run", batch);
  }
  let closing = false;
  let currentProcess: ChildProcess | undefined;
  for (const j of list())
    if (j.status === "running") save({ ...j, status: "interrupted" });
  app.get("/arbitration/models", async () => list());
  async function start(body: unknown) {
    const request = z
      .object({
        kind: z.enum(["skill-selector", "selector-rl"]).optional(),
        runs: z.array(z.uuid()).max(30),
      })
      .parse(body);
    const rl = request.kind === "selector-rl";
    const neural = !!request.kind;
    if (rl && request.runs.length !== 1)
      throw Error("Choose one verified selector rollout batch");
    const ids = request.runs;
    if (!neural && !ids.length) throw Error("Select completed practice runs");
    const selected = [...new Set(ids)].map((id) => {
      const r = runs().find((t) => t.id === id);
      if (
        !r ||
        r.version !== curriculumVersion ||
        (rl
          ? !r.fineTuneSelector ||
            !["End-to-end", "Practice", "Skill scenarios"].includes(r.mode) ||
            r.cursor !== r.queue.length ||
            !r.queue.length
          : r.status !== "completed" ||
            r.mode !== "Practice" ||
            r.fineTuneSelector) ||
        (!neural && !r.queue.every((l) => /^(4|9G)/.test(l)))
      )
        throw Error("Select compatible completed practice runs");
      return r;
    });
    const batch = rl ? selected[0] : undefined;
    if (
      batch &&
      runs().some(
        (r) => r.id !== batch.id && ["running", "paused"].includes(r.status),
      )
    )
      throw Error("A curriculum is already active");
    if (
      batch &&
      list().some(
        (j) =>
          j.method === "reinforce" &&
          j.runs.includes(batch.id) &&
          j.status === "completed",
      )
    )
      throw Error("This run already has a checkpoint");
    const children = batch?.rollouts ?? batch?.children.slice(-1);
    if (
      batch &&
      (children?.length !== batch.queue.length ||
        new Set(children).size !== children.length)
    )
      throw Error("Incomplete selector rollouts");
    const agent = batch?.compositions[0];
    const parent =
      agent &&
      list().find(
        (m) =>
          m.id === agent.arbitration?.model &&
          m.kind === "skill-selector" &&
          m.status === "completed" &&
          m.hash &&
          m.hash === agent.hashes.selector,
      );
    if (
      batch &&
      (!parent || !batch.children.length || batch.compositions.length !== 1)
    )
      throw Error("Missing rollout or incompatible parent selector");
    const hashes: Record<string, string> = {};
    for (const r of selected)
      for (const [k, h] of Object.entries(r.compositions[0].hashes)) {
        if (k === "selector") continue;
        if (hashes[k] && hashes[k] !== h)
          throw Error("Practice champions differ");
        hashes[k] = h;
      }
    if (list().some((j) => j.status === "running"))
      throw Error("Selector training already active");
    const job: Job = {
      id: randomUUID(),
      kind: neural ? "skill-selector" : undefined,
      method: rl ? "reinforce" : neural ? "supervised" : undefined,
      stage: batch
        ? batch.speedrun
          ? "12"
          : batch.mode === "Skill scenarios"
            ? "7B"
            : "10"
        : undefined,
      parent: parent?.id,
      parentHash: parent?.hash,
      runs: ids,
      status: "running",
      created: Date.now(),
    };
    save(job);
    const dir = join(artifacts, "arbitration", job.id);
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(
        join(dir, "input.json"),
        JSON.stringify({
          runs: ids,
          hashes,
          ...(batch && parent
            ? {
                parent: parent.id,
                parentHash: parent.hash,
                composition: agent!.id,
                episodes: batch.trials * batch.agents,
                lessons: batch.queue,
                stage: job.stage,
                ...(batch.speedrun
                  ? {
                      speedBaseline: batch.speedBaseline,
                      timingsByChild: Object.fromEntries(
                        children!.map((id, i) => [id, batch.results[i].timing]),
                      ),
                    }
                  : batch.fullGame
                    ? {
                        progressByChild: Object.fromEntries(
                          children!.map((id, i) => [
                            id,
                            batch.results[i].progress,
                          ]),
                        ),
                      }
                    : {}),
              }
            : neural
              ? selectorCurriculum()
              : {}),
          // A retried rollout may have earlier incomplete children.
          children: batch ? children : selected.flatMap((r) => r.children),
        }),
      );
      if (closing) throw Error("Control service stopping");
      const task = spawn(
        config.PYTHON_PATH,
        [
          join(
            root,
            rl
              ? "scripts/learning/selector_reinforce.py"
              : neural
                ? "scripts/learning/skill_selector.py"
                : "scripts/learning/arbitration.py",
          ),
          dir,
        ],
        { windowsHide: true },
      );
      currentProcess = task;
      let message = "";
      task.stderr.on("data", (b) => (message = (message + b).slice(-1000)));
      task.on("error", (e) => (message = e.message));
      task.once("close", async (code) => {
        if (closing || currentProcess !== task) return;
        currentProcess = undefined;
        if (list().find((j) => j.id === job.id)?.status !== "running") return;
        try {
          if (code !== 0) throw Error(message || "Training stopped");
          const bytes = await readFile(join(dir, "model.json"));
          if (
            closing ||
            list().find((j) => j.id === job.id)?.status !== "running"
          )
            return;
          const model = JSON.parse(bytes.toString());
          if (neural) validateSelector(model);
          if (
            rl &&
            (model.stage !== job.stage ||
              model.parent !== parent?.id ||
              model.parentHash !== parent?.hash ||
              !Number.isFinite(model.meanReward) ||
              model.episodes !==
                batch!.trials * batch!.agents * batch!.queue.length)
          )
            throw Error("Invalid reinforcement learning checkpoint");
          const {
            samples,
            loss,
            accuracy,
            practiceRows,
            validation,
            lessons,
            coverage,
          } = model;
          save({
            ...job,
            episodes: model.episodes,
            meanReward: model.meanReward,
            successRate: model.successRate,
            status: "completed",
            inputs: model.inputs,
            contextAccuracy: model.contextAccuracy,
            samples,
            accuracy,
            practiceRows,
            validation,
            lessons,
            coverage,
            loss,
            hash: createHash("sha256").update(bytes).digest("hex"),
          });
        } catch (e) {
          if (!closing) save({ ...job, status: "failed", error: String(e) });
        }
      });
      return job;
    } catch (e) {
      if (!closing) save({ ...job, status: "failed", error: String(e) });
      throw e;
    }
  }
  app.post("/arbitration/models", async (req) => start(req.body));
  app.post("/arbitration/models/:id/:action", async (req) => {
    const { id, action } = z
      .object({ id: z.uuid(), action: z.enum(["cancel", "promote"]) })
      .parse(req.params);
    const job = list().find((j) => j.id === id);
    if (!job) throw Error("Unknown selector");
    if (action === "cancel") {
      if (job.status !== "running" || !currentProcess)
        throw Error("Training inactive");
      job.status = "cancelled";
      currentProcess.kill();
    } else {
      const comparison = z
        .object({ comparison: z.uuid() })
        .parse(req.body).comparison;
      const r = runs().find((r) => r.id === comparison);
      if (
        job.status !== "completed" ||
        !r ||
        r.mode !== "Comparison" ||
        r.status !== "completed" ||
        r.version !== curriculumVersion ||
        r.difficulty !== 4 ||
        r.trials < 40 ||
        !r.queue[0].startsWith("4B")
      )
        throw Error("Requires completed D4 4B comparison with 40+ trials");
      const candidate = r.compositions.find((c) => c.arbitration?.model === id);
      const baseline = r.compositions.find((c) => !c.arbitration?.model);
      const a = r.results.find((t) => t.composition === candidate?.id),
        b = r.results.find((t) => t.composition === baseline?.id);
      if (
        !candidate ||
        !baseline ||
        !a?.arbitration ||
        !b?.arbitration ||
        !a.passed ||
        a.success < 85 ||
        a.survival < 90 ||
        a.success < b.success - 5 ||
        a.survival < b.survival ||
        a.arbitration.precedence < b.arbitration.precedence ||
        !(
          a.success > b.success ||
          a.arbitration.switches < b.arbitration.switches ||
          a.arbitration.inferenceMs < b.arbitration.inferenceMs
        )
      )
        throw Error("No qualifying improvement over rules");
      job.promoted = comparison;
    }
    save(job);
    return job;
  });
  return {
    list,
    fineTune: (id: string) => start({ kind: "selector-rl", runs: [id] }),
    close: () => {
      closing = true;
      currentProcess?.kill();
    },
  };
}
