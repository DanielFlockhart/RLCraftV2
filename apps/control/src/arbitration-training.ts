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
type Job = {
  id: string;
  status: string;
  created: number;
  runs: string[];
  error?: string;
  loss?: number[];
  samples?: number;
  hash?: string;
  promoted?: string;
};
export function training(
  app: FastifyInstance,
  store: Store,
  artifacts: string,
  runs: () => CurriculumRun[],
) {
  const list = () => store.curriculumRecords<Job>("selector");
  const save = (j: Job) => store.saveCurriculum("selector", j);
  let closing = false;
  let currentProcess: ChildProcess | undefined;
  for (const j of list())
    if (j.status === "running") save({ ...j, status: "interrupted" });
  app.get("/arbitration/models", async () => list());
  app.post("/arbitration/models", async (req) => {
    const ids = z
      .object({ runs: z.array(z.uuid()).min(1).max(30) })
      .parse(req.body).runs;
    const selected = [...new Set(ids)].map((id) => {
      const r = runs().find((t) => t.id === id);
      if (
        !r ||
        r.version !== curriculumVersion ||
        r.status !== "completed" ||
        r.mode !== "Practice" ||
        !r.queue.every((l) => /^(4|9G)/.test(l))
      )
        throw Error("Select completed Phase 4 or 9G practice runs");
      return r;
    });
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
          children: selected.flatMap((r) => r.children),
        }),
      );
      if (closing) throw Error("Control service stopping");
      const task = spawn(
        config.PYTHON_PATH,
        [join(root, "scripts/learning/arbitration.py"), dir],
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
          if (closing) return;
          const { samples, loss } = JSON.parse(bytes.toString());
          save({
            ...job,
            status: "completed",
            samples,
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
  });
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
    close: () => {
      closing = true;
      currentProcess?.kill();
    },
  };
}
