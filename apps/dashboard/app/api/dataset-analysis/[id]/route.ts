import { datasetAnalysis } from "../../../../lib/dataset-analysis";
import { allowedControlOrigin } from "../../../../lib/request-origin";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function handle(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (req.method === "POST") {
    const sameOrigin = allowedControlOrigin(
      req.headers.get("origin"),
      req.headers.get("host"),
      process.env.DASHBOARD_PUBLIC_ORIGIN,
    );
    if (!sameOrigin)
      return Response.json(
        { error: "Cross-origin analysis requests are blocked" },
        { status: 403 },
      );
  }
  try {
    const { id } = await context.params;
    return Response.json(await datasetAnalysis(id, req.method === "POST"), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return Response.json({ error: (error as Error).message }, { status: 400 });
  }
}
export const GET = handle;
export const POST = handle;
