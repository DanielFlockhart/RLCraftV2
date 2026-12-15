/** Local worker for running the Phase 1 queue alongside an older busy controller. */
import Fastify from "fastify";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { config, root, token } from "../apps/control/src/config.js";
import { observationCollection } from "../apps/control/src/observation-collection.js";
import { registerPhaseTraining } from "../apps/control/src/phase-training.js";
import { phaseWorker } from "../packages/runtime/src/phase-worker.js";

const path = join(config.artifactDir, "phase-one");
mkdirSync(path, { recursive: true });
const app = Fastify({ bodyLimit: 256 * 1024 });
const key = randomBytes(32).toString("hex");
app.addHook("onRequest", async (req, reply) => {
  const actual = Buffer.from(req.headers.authorization ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected))
    return reply.code(401).send({ error: "Unauthorized" });
});
app.setErrorHandler((error, _req, reply) =>
  reply
    .code(400)
    .send({
      error: error instanceof Error ? error.message : "Invalid request",
    }),
);
const main = async (route: string) => {
  const response = await fetch("http://127.0.0.1:4100/" + route, {
    headers: { authorization: "Bearer " + token },
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error("Local control unavailable");
  return response.json();
};
const existing = await main("perception");
if (
  existing.queueEnabled ||
  existing.jobs.some((j: { status: string }) => j.status === "running") ||
  phaseWorker(config.artifactDir)
)
  throw Error(
    "Use the running controller or wait for the current perception job",
  );
const recordings = observationCollection(config.artifactDir);
const known = new Map<string, string | { world: string; capture: true }>();
async function refresh() {
  const entries = await main("perception/recordings");
  known.clear();
  for (const r of entries)
    known.set(r.id, r.source ? { world: r.world, capture: true } : r.world);
}
await refresh();
const local = registerPhaseTraining(
  app,
  root,
  config.artifactDir,
  config.PYTHON_PATH,
  (id) => {
    const entry = recordings.find(id);
    return entry ? { world: entry.world, capture: true } : known.get(id);
  },
  undefined,
  true,
);
app.addHook("preHandler", async (req) => {
  if (req.method === "POST" && req.url === "/perception/datasets")
    await refresh();
});
const address = await app.listen({ host: "127.0.0.1", port: 0 });
if (phaseWorker(config.artifactDir)) {
  await app.close();
  throw Error("Already running");
}
writeFileSync(
  join(path, "worker.json.tmp"),
  JSON.stringify({
    key,
    pid: process.pid,
    port: Number(new URL(address).port),
  }),
  { mode: 0o600 },
);
renameSync(join(path, "worker.json.tmp"), join(path, "worker.json"));
console.log("Phase 1 worker started", local().programme.snapshot()?.status);
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.once(signal, () => void app.close());
