import type { FastifyInstance } from "fastify";
import { Worker } from "node:worker_threads";
import { z } from "zod";
import {
  aggregates,
  charts,
  dimensions,
  sources,
  type IndexStatus,
} from "../../../packages/core/src/analytics.ts";

const field = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,80}$/);
const value = z.string().max(256);
const query = z
  .object({
    source: z.enum(sources),
    filters: z.partialRecord(z.enum(dimensions), value),
    from: z.number().int().nonnegative().optional(),
    to: z.number().int().positive().optional(),
    x: field,
    y: field,
    group: z.union([z.enum(dimensions), z.literal("")]),
    chart: z.enum(charts),
    aggregate: z.enum(aggregates),
    offset: z.number().int().nonnegative().optional(),
    bucket: value.optional(),
    series: value.optional(),
    baseline: value.optional(),
    candidate: value.optional(),
  })
  .strict();

export function registerAnalytics(
  app: FastifyInstance,
  paths: { dataDir: string; artifactDir: string },
) {
  let worker: Worker | undefined,
    seq = 0;
  let status: IndexStatus = {
    at: 0,
    done: 0,
    total: 0,
    skipped: 0,
    missing: 0,
  };
  const pending = new Map<number, (result: unknown) => void>();
  function refresh() {
    if (!worker) {
      const thread = new Worker(
        new URL("./analytics-worker.ts", import.meta.url),
        {
          workerData: {
            dataDir: paths.dataDir,
            artifactDir: paths.artifactDir,
          },
          execArgv: [],
        },
      );
      worker = thread;
      thread.on("message", (m) => {
        if (m.status) status = m.status;
        else if (m.id) {
          pending.get(m.id)?.(m.result);
          pending.delete(m.id);
        } else if (m.error) status = { ...status, error: m.error };
      });
      thread.on("error", (err) => app.log.error(err));
      thread.on("exit", () => {
        worker = undefined;
        status = {
          ...status,
          at: 0,
          error: "Analysis worker stopped. Refresh to retry.",
        };
        pending.forEach((resolve) => resolve(null));
        pending.clear();
      });
    }
    status = { at: 0, done: 0, total: 0, skipped: 0, missing: 0 };
    worker.postMessage({});
  }
  app.addHook("onClose", async () => {
    await worker?.terminate();
  });
  app.get("/analytics/status", async () => {
    if (!worker && !status.error) refresh();
    return status;
  });
  app.post("/analytics/refresh", async () => {
    if (!worker || status.at || status.error) refresh();
    return status;
  });
  for (const route of ["query", "export"]) {
    app.post("/analytics/" + route, async (req, reply) => {
      const q = query.parse(req.body);
      if (!worker || !status.at || pending.size >= 4)
        return reply
          .code(503)
          .send({ error: "Index busy. Try again shortly." });
      const id = ++seq;
      const result = await new Promise((resolve) => {
        pending.set(id, resolve);
        worker!.postMessage({ id, q, download: route === "export" });
      });
      return (
        result ??
        reply.code(500).send({ error: "Analysis failed. Refresh to retry." })
      );
    });
  }
}
