import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readCollections } from "../../../packages/runtime/src/collection.js";

const plan = z
  .object({
    worlds: z.number().int().min(3).max(500).default(100),
    scenes: z.number().int().min(1).max(200).default(50),
    frames: z.number().int().min(4).max(500).default(50),
    seed: z.number().int().min(0).max(2000000000).default(42),
    width: z
      .union([z.literal(64), z.literal(128), z.literal(256)])
      .default(128),
  })
  .strict();

export class CollectionManager {
  private active?: { id: string; worker: ChildProcess };
  constructor(
    private root: string,
    private artifacts: string,
  ) {}
  snapshot() {
    return readCollections(this.artifacts);
  }
  pause(value: string) {
    const id = z.uuid().parse(value);
    const job = this.snapshot().find((j) => j.id === id);
    if (!job || !["starting", "collecting", "pausing"].includes(job.status))
      throw Error("Collection is not running");
    writeFileSync(join(this.artifacts, "collection", id, "pause"), "");
    return { id, status: "pausing" };
  }
  start(input: unknown, existing?: string) {
    const id = existing ? z.uuid().parse(existing) : randomUUID();
    const jobs = this.snapshot();
    if (
      this.active ||
      jobs.some((j) => ["starting", "collecting", "pausing"].includes(j.status))
    )
      throw Error("Another collection is already running");
    const dir = join(this.artifacts, "collection", id);
    let spec;
    if (existing) {
      if (
        !jobs.some(
          (j) =>
            j.id === id &&
            ["failed", "paused", "interrupted"].includes(j.status),
        )
      )
        throw Error("Choose a paused or interrupted collection");
      const saved = JSON.parse(readFileSync(join(dir, "plan.json"), "utf8"));
      delete saved.id;
      spec = { id, ...plan.parse(saved) };
      if (existsSync(join(dir, "pause"))) unlinkSync(join(dir, "pause"));
    } else {
      spec = { id, ...plan.parse(input) };
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "plan.json"), JSON.stringify(spec), {
        flag: "wx",
      });
    }
    const worker = spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        join(this.root, "scripts", "collect-phase-one.ts"),
        JSON.stringify(spec),
      ],
      {
        cwd: this.root,
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
        env: { ...process.env, ARTIFACT_DIR: this.artifacts },
      },
    );
    this.active = { id, worker };
    let detail = "";
    worker.stderr?.on("data", (chunk) => {
      detail = (detail + String(chunk)).slice(-1024);
    });
    worker.on("error", (e) => {
      detail = e.message;
    });
    worker.on("close", (code) => {
      this.active = undefined;
      const progress = join(dir, "progress.json");
      if (code !== 0 && !existsSync(progress)) {
        writeFileSync(
          progress,
          JSON.stringify({
            id,
            status: "failed",
            message: detail || "Worker failed to start",
            updatedAt: Date.now(),
            sources: [],
            frames: 0,
            masks: 0,
            worlds: spec.worlds,
            families: {},
            target: spec.worlds * spec.frames * spec.scenes,
          }),
        );
      }
    });
    return { id, status: "starting" };
  }
}
