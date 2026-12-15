import { dashboardControlConnection } from "../../../../lib/control";
import { summarizeCombatArchitectures } from "../../../../lib/combat-architectures";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ runId: string }> }) {
  const { runId } = await params;
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(runId)) {
    return Response.json({ error: "Run not found." }, { status: 404 });
  }
  try {
    const { origin, token } = dashboardControlConnection(`runs/${runId}`);
    const response = await fetch(`${origin}/runs/${runId}/artifacts/checkpoint.json`, {
      headers: { authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    });
    if (response.status === 404)
      return Response.json({ error: "This run has no saved checkpoint yet." }, { status: 404 });
    if (!response.ok) throw new Error("Checkpoint could not be read");
    const result = summarizeCombatArchitectures(await response.json());
    if (!result) return Response.json({ error: "This checkpoint is unavailable for NEAT inspection." }, { status: 404 });
    return Response.json(result, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "Could not load the saved NEAT architectures." }, { status: 503 });
  }
}
