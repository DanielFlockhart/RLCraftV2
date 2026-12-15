import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { dashboardControlConnection } from "../../../lib/control";
import { storagePaths } from "../../../../../packages/runtime/src/settings";
import {
  baseState,
  classifySkill,
  encodeSkillState,
  selectorLessons,
  validateSelector,
  type SelectorJob,
} from "../../../../../packages/core/src/skill-selector";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = params.get("model");
  const lesson = params.get("lesson");
  if (
    lesson !== null &&
    (!/^\d+$/.test(lesson) || !selectorLessons[Number(lesson)])
  )
    return Response.json({ error: "Unknown selector lesson" }, { status: 400 });
  if (!id || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id))
    return Response.json({ error: "Invalid model" }, { status: 400 });
  try {
    const { origin, token } = dashboardControlConnection();
    const response = await fetch(origin + "/arbitration/models", {
      headers: { authorization: "Bearer " + token },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) throw Error();
    const jobs: (SelectorJob & { hash: string })[] = await response.json();
    const job = jobs.find(
      (j) =>
        j.id === id && j.status === "completed" && j.kind === "skill-selector",
    );
    if (!job)
      return Response.json({ error: "Model unavailable" }, { status: 404 });
    const root = resolve(/* turbopackIgnore: true */ process.cwd(), "../..");
    const bytes = await readFile(
      join(
        storagePaths(process.env, root).artifactDir,
        "arbitration",
        id,
        "model.json",
      ),
    );
    if (createHash("sha256").update(bytes).digest("hex") !== job.hash)
      throw Error();
    const model = JSON.parse(bytes.toString());
    validateSelector(model);
    return Response.json(
      (lesson === null
        ? selectorLessons
        : [selectorLessons[Number(lesson)]]
      ).map((l) =>
        l.steps.map(([step]) =>
          classifySkill(
            model,
            encodeSkillState({ ...baseState, ...step }, model.schema),
          ),
        ),
      ),
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return Response.json(
      {
        error: "The verified model file is unavailable on this dashboard host.",
      },
      { status: 503 },
    );
  }
}
