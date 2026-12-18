import { NextRequest } from "next/server";
import { dashboardControlConnection, miningDirectory, localPerceptionJobs, localCollections, localProgramme, localPairs, localRecordings, localEvaluations, localFrameStores } from "../../../../lib/control";
import { allowedControlOrigin } from "../../../../lib/request-origin";
import {
  dashboardDeletedDatasets,
  dashboardDeletedGoalModels,
} from "../../../../lib/deleted-datasets";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
async function proxy(
  req: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const mining = path[0] === "mining";
  const route = (mining ? path.slice(1) : path).join("/");
  if (mining && !/^(?:snapshot$|phase3\/skills(?:\/|$)|server\/|worlds(?:\/|$)|runs\/)/.test(route))
    return Response.json({ error: "Unknown mining route" }, { status: 404 });
  const decisionRoute = req.method === "GET" ? /^goal-models\/[a-f0-9-]+\/(review|challenge\/\d+|validation)$/.test(route) : /^goal-models\/[a-f0-9-]+\/validate$/.test(route);
  const goalRoute =
    req.method === "GET"
      ? /^goal-models(?:\/[a-f0-9-]+\/artifacts\/((?:checkpoint|training-state)\.pt|config\.json|evaluation\.json|history\.jsonl|teacher\.py|dataset\.json))?$/.test(
          route,
        )
      : /^goal-models(?:\/[a-f0-9-]+\/(cancel|rerun|predict|reload))?$/.test(
          route,
        );
  const analytics = req.method === "GET" ? route === "analytics/status" :
    req.method === "POST" && /^analytics\/(query|export|refresh)$/.test(route);
  const modelRoute=req.method==="GET"?["arbitration/models","arbitration/readiness"].includes(route):req.method==="POST"&&/^arbitration\/models(?:\/[a-f0-9-]+\/(?:promote|cancel))?$/.test(route)
  const curriculumRoute=req.method==="GET"
    ? route==="curriculum/diagnostics" || /^(?:arbitration|curriculum)\/(?:catalog|components|compositions|runs(?:\/[a-f0-9-]+(?:\/(?:episodes|decisions|report))?)?)$/.test(route)
    : req.method==="POST" && /^(?:arbitration|curriculum)\/(?:world|compositions(?:\/validate)?|compare|runs(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|retry))?)$/.test(route);
  const simulationRoute = req.method === "GET"
    ? /^simulations(?:\/catalog|\/[a-f0-9-]+(?:\/(?:trials|export))?)?$/.test(route)
    : req.method === "POST" && /^simulations(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|retry))?$/.test(route);
  const valid = (route==="phase3/rotation" && ["GET","POST"].includes(req.method)) || simulationRoute || modelRoute || curriculumRoute || (req.method==="GET"
    ? /^planning(?:\/[a-f0-9-]+(?:\/artifacts\/(?:checkpoint\.pt|history\.jsonl|dataset\.json|config\.json|evaluation\.json))?)?$/.test(route)
    : /^planning\/(?:watch|datasets|models|[a-f0-9-]+\/(?:action|cancel))$/.test(route)) || analytics || (req.method === "POST" && ["phase3/skills","phase3/skills/clear"].includes(route)) ||
    (req.method==="GET" && /^phase3\/skills\/history\/3[A-L]\.\d$/.test(route)) ||
    (req.method==="POST" && (route==="perception/inventory" || /^perception\/queue(?:\/(?:pause|resume))?$/.test(route) || /^perception\/collection(?:\/[a-f0-9-]+\/(?:pause|resume))?$/.test(route))) ||
    (req.method==="GET" && /^perception\/[a-f0-9-]+\/artifacts\/(inventory\.sqlite|frames\.sqlite|registry\.json)$/.test(route)) ||
    (["GET","POST"].includes(req.method) && route==="phase3/skills/full-runs") ||
    (req.method==="POST" && /^phase3\/skills\/full-runs\/[a-f0-9-]+\/(pause|resume|cancel|next-lesson|previous-lesson|resize-batches)$/.test(route)) || (req.method === "POST" && /^perception\/[a-f0-9-]+\/predict$/.test(route)) || (["GET","POST"].includes(req.method) && route === "perception/recordings") ||
    (req.method === "GET"
      ? /^(?:segmentation|perception)(?:\/[a-f0-9-]+\/artifacts\/(?:checkpoint\.pt|config\.json|dataset\.json|evaluation\.json|history\.jsonl))?$/.test(route)
      : /^(?:segmentation|perception)\/(?:datasets|models|[a-f0-9-]+\/cancel)$/.test(route)) ||
    (req.method === "GET" ? route === "runtime" : route === "runtime/recover") ||
    goalRoute || decisionRoute ||
    (req.method === "GET" && /^runs\/[a-f0-9-]+\/agents\/rl_[a-f0-9]{6}_\d{1,3}\/terrain\/(surface|underground)$/.test(route)) ||
    (req.method === "GET"
      ? /^phase3b\/(?:world|sessions|saved-models|full-runs)$/.test(route)
      : /^phase3b\/(?:world|sessions|resume|full-runs(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|next-stage|previous-stage))?)$/.test(
          route,
        )) ||
    (req.method === "GET"
      ? /^(datasets(?:\/[a-f0-9-]+\/(?:examples|artifacts\/(?:(?:train|validation|test|ood_test)\.(?:csv|jsonl)|metadata\.json)))?|snapshot|progress|speedruns|backends|clients|worlds|phase3a\/(?:world|full-runs|terrain-runs)|phase3c\/(?:world|sessions|saved-models|full-runs)|phase3d\/(?:world|sessions|saved-models|full-runs(?:\/[a-f0-9-]+\/fitness)?)|inputs(?:\/catalog\.json)?|agent-presets|arena-presets|models|models\/stage\/(skill|interaction|movement|wood_collection|block_collection|survival|pvp)|models\/run\/[a-f0-9-]+|runs\/[a-f0-9-]+(?:\/agents\/rl_[a-f0-9]{6}_\d{1,3}\/(inputs|feed)|\/artifacts\/(config\.json|metrics\.jsonl|episodes\.jsonl|evolution\.jsonl|motor-trials\.jsonl|locomotion-trials\.jsonl|combat-trials\.jsonl|interaction-trials\.jsonl|skill-results\.jsonl|checkpoint\.json|controls\.jsonl|models\.json|inputs\.jsonl))?)$/.test(
          route,
        )
      : /^(phase0\/preview|phase3a\/(?:world|sessions|resume|full-runs(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|next-stage|previous-stage))?|terrain-runs(?:\/[a-f0-9-]+\/(?:stop|resume))?)|phase3c\/(?:world|sessions|resume|affordances|saved-models\/clear|full-runs(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|next-stage|previous-stage))?)|phase3d\/(?:world|sessions|evaluate|resume|saved-models\/clear|full-runs(?:\/[a-f0-9-]+\/(?:pause|resume|cancel|extend|extend-current|next-stage|previous-stage|add-duels|resize-batches))?)|datasets|datasets\/[a-f0-9-]+\/(rerun|cancel)|archive\/sync|clients\/prepare|inputs\/prepare|runs|runs\/[a-f0-9-]+\/(pause|resume|cancel|rerun|playback|watch|agents\/rl_[a-f0-9]{6}_\d{1,3}\/capture)|(?:agent|arena)-presets|(?:agent|arena)-presets\/[a-f0-9-]+(?:\/delete)?|worlds|worlds\/[a-f0-9-]+\/(activate|reset)|server\/(start|stop|command|prepare))$/.test(
          route,
        ));
  if (!valid)
    return Response.json({ error: "Unknown control route" }, { status: 404 });
  if (req.method === "POST") {
    const origin = req.headers.get("origin");
    const sameOrigin = allowedControlOrigin(origin, req.headers.get("host"), process.env.DASHBOARD_PUBLIC_ORIGIN);
    if (!sameOrigin)
      return Response.json(
        { error: "Cross-origin control requests are blocked" },
        { status: 403 },
      );
  }
  try {
    if (mining && !miningDirectory() && req.method === "GET")
      return new Response(null, { status: 204, headers: { "cache-control": "no-store" } });
    const { origin, token } = dashboardControlConnection(route, mining);
    const deletedDatasets = await dashboardDeletedDatasets(origin);
    const deletedModels = await dashboardDeletedGoalModels(origin);
    const modelId = /^goal-models\/([a-f0-9-]+)\//.exec(route)?.[1];
    if (modelId && deletedModels.has(modelId))
      return Response.json(
        { error: "This goal model has been deleted" },
        { status: 410 },
      );
    const datasetId = /^datasets\/([a-f0-9-]+)\//.exec(route)?.[1];
    if (datasetId && deletedDatasets.has(datasetId))
      return Response.json(
        { error: "This dataset has been deleted" },
        { status: 410 },
      );
    const exampleQuery = new URLSearchParams();
    if (/^datasets\/[a-f0-9-]+\/examples$/.test(route)) {
      for (const key of ["split", "offset", "limit"]) {
        const value = req.nextUrl.searchParams.get(key);
        if (value !== null) exampleQuery.set(key, value);
      }
    }
    if (simulationRoute) for(const k of ["offset","limit","agent","failed"]){
      const v=req.nextUrl.searchParams.get(k);if(v!==null)exampleQuery.set(k,v);
    }
    if (curriculumRoute) for(const k of ["limit","offset","practice"]){
      const v=req.nextUrl.searchParams.get(k);if(v!==null)exampleQuery.set(k,v);
    }
    const query = exampleQuery.size
      ? `?${exampleQuery}`
      : route === "progress" && req.nextUrl.searchParams.has("runId")
        ? `?${new URLSearchParams({ runId: req.nextUrl.searchParams.get("runId")! })}`
        : route.startsWith("models/stage/") &&
            req.nextUrl.searchParams.get("fresh") === "1"
          ? "?fresh=1"
          : "";
    const res = await fetch(`${origin}/${route}${query}`, {
      method: req.method,
      headers: {
        authorization: `Bearer ${token}`,
        "content-type": "application/json",
      },
      body: req.method === "POST" ? await req.text() : undefined,
      cache: "no-store",
      redirect: "error",
      signal: route.endsWith("/export") && simulationRoute ? undefined : AbortSignal.timeout(route === "snapshot" ? 5000 : analytics || simulationRoute ? 60000 : 15000),
    });
    if(route==="perception/recordings" && req.method==="GET" && res.ok) {
      const rows=await res.json();
      const extra=localRecordings(origin,new Set(rows.map((j:{id:string})=>j.id)));
      return Response.json([...extra,...rows],{headers:{"cache-control":"no-store"}});
    }
    if(route==="perception" && req.method==="GET" && res.ok) {
      const snapshot=await res.json();
      const extra=localPerceptionJobs(origin,new Set(snapshot.jobs.map((j:{id:string})=>j.id)));
      snapshot.jobs.push(...extra);
      localFrameStores(origin,snapshot.jobs);
      if(!snapshot.evaluations || snapshot.gameplay?.some((g:{rows:{candidateSuccess?:number;candidateFailures?:Record<string,number>}[]})=>g.rows.some(row=>row.candidateSuccess==null||!row.candidateFailures))) Object.assign(snapshot,localEvaluations(origin,snapshot.jobs,snapshot.gameplay));
      snapshot.paired??=localPairs(origin,snapshot.jobs);
      if(!snapshot.collections || snapshot.collections.some((c:{startedAt?:number})=>!c.startedAt)){
        const local=localCollections(origin);
        if(local.length||!snapshot.collections)snapshot.collections=local;
      }
      if(!snapshot.queueEnabled)snapshot.queue=localProgramme(origin);
      snapshot.jobs.sort((a:{createdAt:number},b:{createdAt:number})=>b.createdAt-a.createdAt);
      return Response.json(snapshot,{headers:{"cache-control":"no-store"}});
    }
    if (
      (route === "datasets" || route === "goal-models") &&
      req.method === "GET" &&
      res.ok
    ) {
      const snapshot = await res.json();
      const deleted = route === "datasets" ? deletedDatasets : deletedModels;
      snapshot.jobs = snapshot.jobs.filter(
        (job: { id: string }) => !deleted.has(job.id),
      );
      return Response.json(snapshot, {
        headers: { "cache-control": "no-store" },
      });
    }
    const headers = new Headers({
      "content-type": res.headers.get("content-type") ?? "application/json",
      "cache-control": "no-store",
    });
    const disposition = res.headers.get("content-disposition");
    if (disposition) headers.set("content-disposition", disposition);
    return new Response(res.body, { status: res.status, headers });
  } catch {
    return Response.json(
      {
        error:
          "Control service unavailable. Check its status, CONTROL_URL and control credentials.",
      },
      { status: 503 },
    );
  }
}
export const GET = proxy;
export const POST = proxy;
