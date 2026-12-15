import {
  evaluationResults,
  withGameplay,
} from "../../../packages/runtime/src/phase-evaluations.js";
import type { CurriculumRun } from "../../../packages/core/src/curriculum.js";
import { gameplayReports } from "../../../packages/core/src/perception-gameplay.js";
import type { FastifyInstance } from "fastify";
import { createReadStream } from "node:fs";
import { resolve } from "node:path";
import {
  phaseWorker,
  pairedResults,
} from "../../../packages/runtime/src/phase-worker.js";
import { CollectionManager } from "./collection-manager.js";
import { PerceptionProgramme } from "./perception-programme.js";
import { SegmentationManager } from "./segmentation.js";

export function registerPhaseTraining(
  app: FastifyInstance,
  root: string,
  artifacts: string,
  python: string,
  world: ConstructorParameters<typeof PerceptionProgramme>[2],
  progression?: ConstructorParameters<typeof PerceptionProgramme>[3],
  standalone = false,
  runs?: () => CurriculumRun[],
) {
  const collector = new CollectionManager(root, artifacts);
  let owner:
    | { perception: SegmentationManager; programme: PerceptionProgramme }
    | undefined;
  function local() {
    if (owner) return owner;
    if (!standalone && phaseWorker(artifacts))
      throw Error("The local phase 1 worker owns this training queue");
    const perception = new SegmentationManager(
      resolve(artifacts, "perception"),
      root,
      python,
    );
    const programme = new PerceptionProgramme(
      artifacts,
      perception,
      world,
      progression,
    );
    return (owner = { perception, programme });
  }
  const tick = () => {
    if (!standalone && !owner && phaseWorker(artifacts)) return;
    local().programme.tick();
  };
  const timer = setInterval(tick, 2500);
  timer.unref();
  app.addHook("onClose", async () => {
    clearInterval(timer);
    await owner?.perception.close();
  });
  app.post("/perception/collection", async (req) => collector.start(req.body));
  app.post("/perception/collection/:id/pause", async (req) =>
    collector.pause((req.params as { id: string }).id),
  );
  app.post("/perception/collection/:id/resume", async (req) =>
    collector.start({}, (req.params as { id: string }).id),
  );
  app.get("/perception", async () => {
    const { perception, programme } = local();
    const data = perception.snapshot();
    const { evaluations, gameplay } = evaluationResults(
      artifacts,
      data.jobs,
      gameplayReports(runs?.() ?? []),
    );
    return {
      ...data,
      jobs: withGameplay(data.jobs, gameplay),
      evaluations,
      gameplay,
      paired: pairedResults(artifacts, data.jobs),
      capture: true,
      inventory: true,
      queueEnabled: true,
      queue: programme.snapshot(),
      collections: collector.snapshot(),
      collectionEnabled: true,
    };
  });
  app.post("/perception/inventory", async (req) =>
    local().perception.startInventory(req.body),
  );
  for (const kind of ["dataset", "model"] as const)
    app.post(`/perception/${kind}s`, async (req) =>
      local().perception.startPerception(kind, req.body, world),
    );
  app.post("/perception/:id/cancel", async (req) =>
    local().perception.cancel((req.params as { id: string }).id),
  );
  app.get("/perception/:id/artifacts/:file", async (req, reply) => {
    const { id, file } = req.params as { id: string; file: string };
    const path = local().perception.artifact(id, file);
    reply.header("content-disposition", `attachment; filename="${id}-${file}"`);
    return reply.send(createReadStream(path));
  });
  app.post("/perception/queue", async (req) =>
    local().programme.start(req.body),
  );
  app.post("/perception/queue/pause", async () => local().programme.pause());
  app.post("/perception/queue/resume", async () => local().programme.resume());
  return local;
}
