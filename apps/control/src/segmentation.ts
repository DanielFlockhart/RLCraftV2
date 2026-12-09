import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

type Job = { id: string; kind: "dataset" | "model"; status: "running" | "completed" | "failed" | "cancelled"; createdAt: number; datasetId?: string; logs: string[]; error?: string };
const uuid = z.uuid();
const datasetSchema = z.object({ train: z.number().int().min(1).max(39158).default(200), validation: z.number().int().min(1).max(5120).default(50), test: z.number().int().min(1).max(5583).default(50) }).strict();
const modelSchema = z.object({ datasetId: uuid, epochs: z.number().int().min(1).max(1000).default(5), batchSize: z.number().int().min(1).max(32).default(4), width: z.number().int().min(64).max(1024).default(256), height: z.number().int().min(64).max(1024).default(192), device: z.enum(["cpu", "cuda"]).default("cpu") }).strict();

export class SegmentationManager {
  private jobs = new Map<string, Job>();
  private active?: { child: ChildProcess; job: Job; done: Promise<void> };
  constructor(private directory: string, private root: string, private python: string) {
    mkdirSync(directory, { recursive: true });
    for (const id of readdirSync(directory)) {
      if (!uuid.safeParse(id).success) continue;
      try {
        const job = JSON.parse(readFileSync(join(directory, id, "job.json"), "utf8")) as Job;
        if (job.status === "running") { job.status = "failed"; job.error = "Control service restarted during job"; this.save(job); }
        this.jobs.set(id, job);
      } catch { /* Preserve unrecognised directories. */ }
    }
  }
  private save(job: Job) { writeFileSync(join(this.directory, job.id, "job.json"), JSON.stringify(job, null, 2)); }
  snapshot() { return { jobs: [...this.jobs.values()].sort((a, b) => b.createdAt - a.createdAt) }; }
  start(kind: "dataset" | "model", body: unknown) {
    if (this.active) throw new Error("A segmentation job is already running");
    const id = randomUUID();
    const dir = join(this.directory, id); const output = join(dir, "output");
    let args: string[]; let datasetId: string | undefined;
    if (kind === "dataset") {
      const p = datasetSchema.parse(body);
      args = ["prepare", "--output-dir", output, "--train", String(p.train), "--validation", String(p.validation), "--test", String(p.test)];
    } else {
      const p = modelSchema.parse(body); datasetId = p.datasetId;
      const dataset = this.jobs.get(datasetId);
      if (!dataset || dataset.kind !== "dataset" || dataset.status !== "completed") throw new Error("Select a completed segmentation dataset");
      args = ["train", "--dataset-dir", join(this.directory, datasetId, "output"), "--output-dir", output, "--epochs", String(p.epochs), "--batch-size", String(p.batchSize), "--width", String(p.width), "--height", String(p.height), "--device", p.device];
    }
    mkdirSync(dir, { recursive: false });
    const job: Job = { id, kind, datasetId, status: "running", createdAt: Date.now(), logs: [] };
    this.jobs.set(id, job); this.save(job);
    const child = spawn(this.python, ["-u", join(this.root, "scripts/learning/segmentation.py"), ...args], { cwd: this.root, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: "1" } });
    const append = (chunk: Buffer) => { job.logs = [...job.logs, ...chunk.toString().split(/\r?\n/).filter(Boolean)].slice(-100); this.save(job); };
    child.stdout?.on("data", append); child.stderr?.on("data", append);
    let finish!: () => void;
    const done = new Promise<void>((resolve) => { finish = resolve; });
    this.active = { child, job, done };
    child.on("error", (error) => { job.error = error.message; });
    child.on("close", (code) => {
      if (job.status === "running") { job.status = code === 0 ? "completed" : "failed"; if (code !== 0) job.error ||= `Process exited with code ${code}`; }
      this.save(job); this.active = undefined; finish();
    });
    return job;
  }
  cancel(id: string) {
    uuid.parse(id);
    if (!this.active || this.active.job.id !== id) throw new Error("Job is not running");
    this.active.job.status = "cancelled"; this.save(this.active.job); this.active.child.kill();
    return this.active.job;
  }
  artifact(id: string, file: string) {
    uuid.parse(id);
    if (!this.jobs.has(id) || !["config.json", "dataset.json", "evaluation.json", "history.jsonl", "checkpoint.pt"].includes(file)) throw new Error("Artifact not found");
    const path = join(this.directory, id, "output", file);
    if (!existsSync(path)) throw new Error("Artifact not found");
    return path;
  }
  async close() { if (this.active) { this.active.job.status = "failed"; this.active.job.error = "Control service stopped"; this.active.child.kill(); await this.active.done; } }
}
