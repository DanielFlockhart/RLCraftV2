import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Run } from "@mlcraft/core";
import {
  qualification,
  curriculum,
  curriculumVersion,
  evaluate,
  gates,
  lessons,
  modes,
  operations,
  type Assignment,
  type CurriculumRun,
  type AgentComposition,
  type Episode,
  type QualificationReport,
} from "../../../packages/core/src/curriculum.js";
import { MotorNeat } from "../../../packages/agents/src/motor-neat.js";
import type { Store } from "./store.js";
import type { Scheduler } from "./scheduler.js";

const uuid = z.uuid();
const choice = z.object({
  name: z.string().trim().min(1).max(64),
  sources: z.record(z.string().regex(/^3[A-L]\.\d$/), uuid),
});
const start = z.object({
  composition: uuid,
  compare: uuid.optional(),
  lesson: z.string(),
  mode: z.enum(modes),
  difficulty: z.int().min(1).max(4),
  trials: z.int().min(1).max(200),
  ticks: z.int().min(20).max(2000),
  seed: z.int().min(0).max(2147483647),
  agents: z.int().min(1).max(8),
  threshold: z.int().min(1).max(100).default(85),
  survival: z.int().min(1).max(100).default(90),
  regression: z.int().min(0).max(100).default(5),
});
const active = (s: string) =>
  ["running", "queued", "paused", "pausing"].includes(s);
export function registerCurriculum(
  app: FastifyInstance,
  store: Store,
  scheduler: Scheduler,
  root: string,
  launch: (job: Assignment, r: CurriculumRun) => Promise<Run>,
  world: (prepare: boolean) => Promise<{ ready: boolean; reason: string }>,
) {
  const runs = () => store.curriculumRecords<CurriculumRun>("run");
  const configs = () =>
    store.curriculumRecords<AgentComposition>("composition");
  const save = (r: CurriculumRun) => {
    r.updated = Date.now();
    store.saveCurriculum("run", r);
  };
  const get = (params: unknown) => {
    const id = z.object({ id: uuid }).parse(params).id;
    const r = runs().find((r) => r.id === id);
    if (!r) throw Error("Unknown curriculum run");
    return r;
  };
  const checkpoint = (id: string) => join(root, id, "checkpoint.json");
  async function validate(data: unknown) {
    const c = choice.parse(data),
      hashes: Record<string, string> = {};
    if (!Object.keys(c.sources).length)
      throw Error("Choose at least one frozen champion");
    for (const [network, id] of Object.entries(c.sources)) {
      const r = store.getRun(id);
      if (
        !r ||
        active(r.status) ||
        r.spec.component !== "pipeline" ||
        r.spec.stage !== "skill" ||
        r.spec.skill?.network !== network ||
        !Object.values(operations).some((o) => o[0] === network)
      )
        throw Error("Incompatible specialist " + network);
      const bytes = await readFile(checkpoint(id));
      if (!JSON.parse(bytes.toString()).resumeState?.hasChampion)
        throw Error("No evolved champion for " + network);
      new MotorNeat(
        {
          ...r.spec,
          component: "evaluation",
          motorSource: id,
          motorResume: undefined,
        },
        root,
      );
      hashes[network] = createHash("sha256").update(bytes).digest("hex");
    }
    return { ...c, hashes };
  }
  async function read<T>(child: string, file: string) {
    let raw: string;
    try {
      raw = await readFile(join(root, child, file + ".jsonl"), "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
    return raw
      .split("\n")
      .slice(0, -1)
      .filter(Boolean)
      .map((s) => JSON.parse(s) as T);
  }
  for (const r of runs())
    if (active(r.status)) {
      r.status = "interrupted";
      r.reason = "Service restarted. Repeat the unfinished lesson.";
      delete r.child;
      save(r);
    }
  let closing = false,
    working = false;
  async function tick() {
    if (closing || working) return;
    const r = runs().find((r) => r.status === "running");
    if (!r) return;
    working = true;
    try {
      const i = r.cursor,
        lesson = lessons.find(
          (l) => l.id === r.queue[Math.floor(i / r.compositions.length)],
        )!,
        composition = r.compositions[i % r.compositions.length];
      const heldOut = !["Practice", "Diagnostic"].includes(r.mode);
      if (!r.child) {
        const missing = lesson.networks.filter((n) => !composition.sources[n]);
        if (lesson.blocked || missing.length)
          throw Error(
            lesson.blocked ?? "Missing champions: " + missing.join(", "),
          );
        const checked = await validate(composition);
        if (
          JSON.stringify(checked.hashes) !== JSON.stringify(composition.hashes)
        )
          throw Error("Checkpoint changed. Save a new composition.");
        if (closing) return;
        const job = {
          parent: r.id,
          composition,
          lesson: lesson.id,
          heldOut,
          difficulty: r.difficulty,
          offset: r.attempt * r.trials,
        };
        const child = await launch(job, r);
        r.child = child.id;
        r.children.push(child.id);
        save(r);
        return;
      }
      const child = store.getRun(r.child);
      if (child && active(child.status)) return;
      if (child?.status !== "completed")
        throw Error(
          "Minecraft trial " +
            (child?.status ?? "missing") +
            ". Inspect the worker logs.",
        );
      const rows = await read<Episode>(r.child, "curriculum");
      if (closing) return;
      if (
        rows.length !== r.trials * r.agents ||
        rows.some(
          (e) =>
            e.child !== r.child ||
            e.composition !== composition.id ||
            e.lesson !== lesson.id ||
            e.heldOut !== heldOut,
        )
      )
        throw Error("Incomplete or mismatched trial evidence");
      const previous = qualification(
        runs().filter((p) => p.id !== r.id),
        composition.id,
      ).results.find((t) => t.lesson === lesson.id);
      const result = evaluate(
        rows,
        lesson.stage === "phase9n" && r.threshold === 85 ? 80 : r.threshold,
        r.survival,
        r.regression,
        previous?.success,
      );
      r.results.push(result);
      delete r.child;
      if (!result.passed && r.mode === "Practice" && r.attempt < 3) {
        r.attempt++;
        save(r);
        return;
      }
      if (!result.passed && r.mode === "Full Curriculum") {
        r.status = "failed";
        r.reason = "Qualification gate missed at " + lesson.id;
      } else if (++r.cursor >= r.queue.length * r.compositions.length)
        r.status = "completed";
      save(r);
    } catch (e) {
      if (!closing) {
        r.status = r.child ? "failed" : "blocked";
        r.reason = (e as Error).message;
        save(r);
      }
    } finally {
      working = false;
    }
  }
  const timer = setInterval(() => void tick(), 1200);
  timer.unref();
  app.get("/curriculum/catalog", async () => ({
    version: curriculumVersion,
    stages: curriculum,
    gates,
  }));
  app.get("/curriculum/components", async () => {
    const choices = [];
    for (const r of store.runs(1000))
      if (
        r.spec.skill &&
        r.spec.component === "pipeline" &&
        r.spec.stage === "skill" &&
        !active(r.status) &&
        Object.values(operations).some((o) => o[0] === r.spec.skill!.network)
      ) {
        if (await stat(checkpoint(r.id)).catch(() => null))
          choices.push({
            id: r.id,
            network: r.spec.skill.network,
            step: r.spec.skill.step,
            status: r.status,
          });
      }
    return { choices, world: await world(false) };
  });
  app.post("/curriculum/world", async () => {
    if (runs().some((r) => active(r.status))) throw Error("Curriculum in use");
    return world(true);
  });
  app.post("/curriculum/compositions/validate", (req) => validate(req.body));
  app.post("/curriculum/compositions", async (req) => {
    const c = {
      ...(await validate(req.body)),
      created: Date.now(),
      id: randomUUID(),
    };
    store.saveCurriculum("composition", c);
    return c;
  });
  app.get("/curriculum/compositions", async () => configs());
  app.get("/curriculum/runs", async () => runs());
  function create(body: unknown, compare = false) {
    const p = start.parse(body);
    if ((p.mode === "Comparison") !== compare)
      throw Error("Use comparison mode with two configurations");
    const compositions = (
      compare ? [p.composition, p.compare] : [p.composition]
    ).map((id) => {
      const c = configs().find((c) => c.id === id);
      if (!c) throw Error("Choose a saved agent");
      return c;
    });
    if (compare && p.compare === p.composition)
      throw Error("Choose two different agents");
    if (runs().some((r) => active(r.status)))
      throw Error("A curriculum is already active");
    const passed = qualification(runs(), p.composition).passed;
    const queue =
      p.mode === "Full Curriculum"
        ? lessons.map((l) => l.id)
        : p.mode === "Regression"
          ? passed
          : [p.lesson];
    if (!queue.length || queue.some((id) => !lessons.some((l) => l.id === id)))
      throw Error("No eligible lessons");
    if (
      p.mode === "Full Curriculum" &&
      (p.trials < 40 ||
        p.difficulty !== 4 ||
        p.threshold < 85 ||
        p.survival < 90 ||
        p.regression > 5)
    )
      throw Error(
        "Full curriculum requires D4, 40+ trials and qualification thresholds",
      );
    const r: CurriculumRun = {
      ...p,
      id: randomUUID(),
      created: Date.now(),
      updated: Date.now(),
      status: "running",
      queue,
      compositions,
      cursor: 0,
      children: [],
      results: [],
      attempt: 0,
    };
    save(r);
    return r;
  }
  app.post("/curriculum/runs", async (req) => create(req.body));
  app.post("/curriculum/compare", async (req) => create(req.body, true));
  app.get("/curriculum/runs/:id", async (req) => get(req.params));
  app.get("/curriculum/runs/:id/report", async (req) => {
    const r = get(req.params);
    return {
      version: curriculumVersion,
      run: r,
      qualification: qualification(runs(), r.compositions[0].id),
    };
  });
  for (const kind of ["episodes", "decisions"])
    app.get("/curriculum/runs/:id/" + kind, async (req) => {
      const { offset, limit, practice } = z
        .object({
          offset: z.coerce.number().int().nonnegative().default(0),
          limit: z.coerce.number().int().min(1).max(500).default(100),
          practice: z.enum(["1"]).optional(),
        })
        .parse(req.query);
      const r = get(req.params);
      if (practice && r.mode !== "Practice")
        throw Error("Only practice evidence can be exported for training");
      const rows: unknown[] = [];
      for (const id of [...r.children].reverse()) {
        rows.push(
          ...(
            await read(id, kind === "episodes" ? "curriculum" : "decisions")
          ).reverse(),
        );
        if (rows.length > offset + limit) break;
      }
      return {
        items: rows.slice(offset, offset + limit),
        more: rows.length > offset + limit,
      };
    });
  app.post("/curriculum/runs/:id/:action", async (req) => {
    const r = get(req.params),
      { action } = z
        .object({ action: z.enum(["pause", "resume", "cancel", "retry"]) })
        .parse(req.params);
    if (working && r.status === "running")
      throw Error("Changing lessons. Retry shortly.");
    if (action === "pause" || action === "cancel") {
      if (!active(r.status)) throw Error("Run is inactive");
      if (r.child) {
        const child = store.getRun(r.child);
        if (child && active(child.status)) scheduler.action(r.child, action);
      }
      r.status = action === "pause" ? "paused" : "cancelled";
    } else {
      if (
        !["paused", "failed", "blocked", "interrupted"].includes(r.status) ||
        runs().some((x) => x.id !== r.id && active(x.status))
      )
        throw Error("Run cannot resume");
      if (r.status === "paused" && r.child) scheduler.action(r.child, "resume");
      else delete r.child;
      r.status = "running";
      delete r.reason;
    }
    save(r);
    return r;
  });
  return () => {
    closing = true;
    clearInterval(timer);
  };
}
