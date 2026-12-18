import type {SelectorJob} from "../../../packages/core/src/skill-selector";
import {diagnose,type Finding} from "../../../packages/core/src/diagnostics";
import {trainingHistory} from "../lib/training-servers";
import {secondaryPhase} from "../../../packages/core/src/training-rotation";
import {networkPhase} from "../../../packages/core/src/phase3";
import {skillCourse} from "../../../packages/core/src/skill-course";
import type {SkillPlan} from "../../../packages/core/src/skill-plan";
import {speedrunGate, type SpeedrunReport} from "../../../packages/core/src/speedrun";
import {isArbitration,arbitrationLessons,isCurriculum,lessons,skillScenarios,type CurriculumRun} from "../../../packages/core/src/curriculum";
import {observationProgress,type ObservationHistory} from "../lib/observation-progress";
import { isGoal, isPerception,isWorkspaceStage } from "../lib/training-progress";
import { memoryFlow } from "../lib/memory-flow";
import { useEffect, useState } from "react";
import type { GoalModelSnapshot, Metric, Run } from "@mlcraft/core";
import {
  active,
  goalProgress,
  lessonProgress,
  runStage,
  skillProgress,
  type ComponentId,
  type Progress,
  fullRunSkills,
  type Plan,
  type Skill,
  type SegmentationJob,
} from "../lib/training-progress";

export type CollectionStatus = {
  collections?:import("../../../packages/runtime/src/collection").CollectionJob[];
  queue?:import("../../../packages/core/src/perception-programme").Programme;
};
type History = ObservationHistory & {
  collectionStatus?: CollectionStatus;
  selectors?: SelectorJob[]|null;
  physicalScenarios?: boolean;
  findings?:Finding[];
  partialDiagnostics?:boolean;
  generalists?:SkillPlan[]|null;
  miningUnavailable?: boolean;
  primaryUnavailable?: boolean;
  speedruns?: SpeedrunReport | null;
  curriculum?: CurriculumRun[]|null;
  goals?: GoalModelSnapshot["jobs"] | null;
  planning?: {jobs:SegmentationJob[];sessions:{id:string;watch:boolean}[]}|null;
  perception?: SegmentationJob[] | null;
  segmentation?: SegmentationJob[] | null;
  evaluation?: { id: string; iou: number | null };
  plans: Partial<Record<Skill, Plan[] | null>>;
};

export function useTrainingHistory(online: boolean) {
  const [history, setHistory] = useState<History>({ plans: {} });
  useEffect(() => {
    if (!online) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    async function read<T>(path: string): Promise<T | null> {
      try {
        const response = await fetch("/api/control/" + path, {
          signal,
          cache: "no-store",
        });
        if (response.ok) return await response.json();
      } catch {}
      return null;
    }
    async function miningPlans() {
      try {
        const res = await fetch("/api/control/mining/phase3/skills/full-runs", {signal, cache: "no-store"});
        if (res.status === 204) return undefined;
        if (res.ok) return await res.json() as SkillPlan[];
      } catch {}
      return null;
    }
    async function poll() {
      const [goals, segmentation, perception, planning,curriculum,selectors,catalog,speedruns,generalists,mining,recordings,datasets,...plans] = await Promise.all([
        read<GoalModelSnapshot>("goal-models"),
        read<{ jobs: SegmentationJob[] }>("segmentation"),
        read<{ jobs: SegmentationJob[] } & CollectionStatus>("perception"),
        read<NonNullable<History["planning"]>>("planning"),
        read<CurriculumRun[]>("curriculum/runs"),
        read<SelectorJob[]>("arbitration/models"),
        read<{skillScenarios?: boolean;diagnostics?:boolean}>("arbitration/catalog"),
        read<SpeedrunReport>("speedruns"),
        read<SkillPlan[]>("phase3/skills/full-runs"),
        miningPlans(),
        read<{world:string}[]>("perception/recordings"),
        read<{jobs:NonNullable<ObservationHistory["datasets"]>}>("datasets"),
        ...fullRunSkills.map((id) => read<Plan[]>(id + "/full-runs")),
      ] as const);
      const skills=trainingHistory(generalists,mining);
      const reports=catalog?.diagnostics?await read<Finding[]>("curriculum/diagnostics"):null;
      if (signal.aborted) return;
      const findings=[...(reports??diagnose(curriculum??[])),...diagnose([],skills??[])];
      const seen=new Set<string>();
      for(const j of [...(perception?.jobs??[])].sort((a,b)=>b.createdAt-a.createdAt)){
        if(j.kind!=="model"||j.status!=="completed"||!j.stage||!/^2[a-g]$/.test(j.stage)||seen.has(j.stage))continue;
        seen.add(j.stage);
        if(j.qualification?.passed===false)findings.push({source:j.id,title:"Perception qualification",
          target:"phase"+j.stage,evidence:"The latest completed model missed its qualification gate.",
          action:"Review held-out metrics and add examples for weak classes before repeating qualification.",count:1});
      }
      for(const p of plans[3]??[]){
        const step=p.stages[p.stageIndex];
        if(!step||step.champion||step.continuous||!["paused","running"].includes(p.status)||(step.failedReviews??0)<2)continue;
        findings.push({source:p.id,target:"phase3d",title:"Combat · "+step.session,
          evidence:step.failedReviews+" failed reviews without a champion.",
          action:"Review losses for this loadout and repeat the combat stage before advancing.",count:step.failedReviews!});
      }
      setHistory((prev) => ({
        ...prev,findings:findings.sort((a,b)=>b.count-a.count),
        partialDiagnostics:!reports||!generalists||mining===null||!perception||!plans[3],recordings,datasets:datasets?.jobs??null,
        goals:
          goals?.jobs
            .filter((job) => !job.stageId || isGoal(job.stageId))
            .sort((a, b) => b.createdAt - a.createdAt) ?? null,
        physicalScenarios:catalog?.skillScenarios===true,
        selectors:selectors?.filter(m=>m.kind==="skill-selector")??null,planning,curriculum,speedruns,generalists:skills,
        miningUnavailable: mining === null || (mining === undefined && generalists === null),
        primaryUnavailable: generalists === null,
        collectionStatus: perception ? {collections:perception.collections,queue:perception.queue} : undefined,
        perception: perception?.jobs ?? null,
        segmentation:
          segmentation?.jobs.sort((a, b) => b.createdAt - a.createdAt) ?? null,
        plans: Object.fromEntries(
          fullRunSkills.map((id, index) => [
            id,
            plans[index]?.sort((a, b) =>
              b.updatedAt.localeCompare(a.updatedAt),
            ) ?? null,
          ]),
        ),
      }));
      timer = setTimeout(poll, 10000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online]);

  const job =
    history.segmentation?.find((job) => active(job.status)) ??
    history.segmentation?.find((job) => job.kind === "model") ??
    history.segmentation?.[0];
  const modelId =
    job?.kind === "model" && job.status === "completed" ? job.id : undefined;
  useEffect(() => {
    if (!online || !modelId) return;
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(
          `/api/control/segmentation/${modelId}/artifacts/evaluation.json`,
          { signal: controller.signal },
        );
        if (!response.ok) return;
        const report = await response.json();
        if (!controller.signal.aborted && modelId)
          setHistory((prev) => ({
            ...prev,
            evaluation: { id: modelId, iou: report.test.foreground_mean_iou },
          }));
      } catch {}
    }
    void load();
    return () => controller.abort();
  }, [modelId, online]);
  return {
    ...history,
    job,
    iou:
      history.evaluation?.id === modelId ? history.evaluation?.iou : undefined,
  };
}

export function useTrainingProgress(
  online: boolean,
  runs: Run[],
  metrics: Metric[],
) {
  const history = useTrainingHistory(online);

  function progressFor(id: ComponentId): Progress {
    if (!online) return { status: "offline", detail: "No connection" };
    if(id==="phase11"){
      const items=history.findings;
      return !items?{status:"loading",detail:"Checking reviews"}:{status:"ready",detail:items.length+" findings"+(history.partialDiagnostics?" · partial history":"")};
    }
    if (id === "phase12") {
      const status = history.speedruns;
      if (!status) return status === null
        ? { status: "unavailable", detail: "History unavailable" }
        : { status: "loading", detail: "Checking full runs" };
      const batch = history.curriculum?.find(r=>r.speedrun);
      if(batch?.status==="completed")return {status:"completed",detail:"Speed selector checkpoint saved"};
      if(batch?.status==="running" || batch?.status==="paused")return {status:batch.status,detail:"Timed survival and selector update"};
      return {
        status: (status.ready && status.trainerAvailable ? "ready" : "unavailable"),
        detail: !status.ready ? "Awaiting consistent wins" : status.trainerAvailable ? "Qualified" : "Awaiting full-game trainer",
        metric: {label:"Verified wins", rate:status.wins/speedrunGate.window, value:status.wins+" / "+speedrunGate.window}
      };
    }
    if (id === "phase10" || id === "phase4r") {
      const physical = id === "phase4r";
      const batch = history.curriculum?.find(r => !r.speedrun && r.fineTuneSelector && (r.mode==="Skill scenarios")===physical);
      const model = history.selectors?.find(m => m.method === "reinforce" && m.runs?.includes(batch?.id??""));
      if(batch?.status==="completed" && model?.status==="completed")return {status:"completed",detail:"Selector updated · mean reward "+model.meanReward?.toFixed(2),
        metric:{label:"Training success rate",rate:model.successRate??0}};
      if (batch?.status === "running" || model?.status==="running") return {status:"running",detail:batch && batch.cursor >= batch.queue.length?"Updating selector":physical && batch ? "Scenario "+(batch.cursor+1)+" / "+batch.queue.length : "Collecting episode rewards"};
      if (batch) return {status:batch.status==="paused"?"paused":"unavailable",detail:"Selector training · "+(model?.status??batch.status)};
      if(physical && history.physicalScenarios === false) return {status:"unavailable",detail:skillScenarios.length+" scenarios · restart controller"};
      if(physical) return history.selectors?.some(m=>m.status==="completed"&&m.method!=="reinforce")
        ? {status:"ready",detail:skillScenarios.length+" Minecraft scenarios"}
        : {status:"unavailable",detail:"Train a selector in 7A"};
      return {status:"ready",detail:"Saves a new selector checkpoint"};
    }
    if(id==="phase4b"){
      const list=history.selectors;
      if(!list)return {status:list===null?"unavailable":"loading",detail:"Checking classifier history"};
      const model=list.find(m=>m.method!=="reinforce");
      if(!model)return {status:"ready",detail:"No trained classifier"};
      if(model.status!=="completed")return {status:model.status==="running"?"running":"unavailable",detail:"Classifier "+model.status};
      return {status:"completed",detail:model.samples?.toLocaleString()+" decisions · "+(model.practiceRows??0)+" from practice",
        metric:{label:"Synthetic validation",rate:model.accuracy??0}};
    }
    if(isCurriculum(id)||isArbitration(id)){
      const items=(isArbitration(id)?arbitrationLessons:lessons).filter(l=>id==="phase9"||l.stage===id);
      const current=history.curriculum?.find(r=>!r.fineTuneSelector&&r.queue.some(key=>items.some(l=>l.id===key)));
      const completed=new Set(current?.results.filter(v=>v.passed&&items.some(l=>l.id===v.lesson)).map(v=>v.lesson));
      const available=items.filter(l=>!l.blocked).length;
      if(!current)return {status:available?"ready":"unavailable",detail:available?available+" of "+items.length+" supported":"Missing controllers"};
      return {status:current.status==="blocked"?"unavailable":current.status,detail:current.mode,metric:{label:"Passed in run",value:completed.size+" / "+items.length,rate:completed.size/items.length}};
    }
    if (isWorkspaceStage(id)) {
      const info = history.planning;
      if (!info) return info === null
        ? { status: "unavailable", detail: "Update the control service" }
        : { status: "loading", detail: "Loading shared model and sessions" };
      const flow = memoryFlow(id);
      if (flow?.mode === "Automatic")
        return { status: "ready", detail: "No training required" };
      if (flow || id === "phase8f" || id.startsWith("phase7")) {
        const model = info.jobs.find(job => job.kind === "model");
        const optional = flow?.mode === "Optional model";
        return {
          status: model?.status ?? "ready",
          detail: optional
            ? "Optional shared model"
            : model ? "Shared predictive model" : "Shared model untrained",
        };
      }
      const count = info.sessions.filter(s => s.watch).length;
      return { status: "ready", detail: count ? count + " active observers" : "Deterministic" };
    }
    if(isPerception(id)||id==="phase1b")return observationProgress(id,history,runs);
    if (!isGoal(id)) {
      const unavailable = secondaryPhase(id.slice(5).toUpperCase())
        ? history.miningUnavailable
        : history.primaryUnavailable;
      const lessons = lessonProgress(
        id,
        unavailable ? null : history.generalists,
        history.plans.phase3d,
      );
      const matching=runs.filter(run=>runStage(run)===id && !run.spec.simulation && !run.spec.curriculum);
      const run=matching.find(r=>active(r.status))??matching.find(r=>r.spec.component==="pipeline");
      const general=history.generalists?.find(p=>p.settings.generalist && networkPhase(p.settings.network)===id &&
        (p.status==="running" || p.status==="paused" || run?.spec.skill?.planId===p.id || !run));
      if(general && (!run || !active(run.status) || run.spec.skill?.planId===general.id)) {
        const course=skillCourse(general.settings);
        const total=course.steps.length;
        return {
          lessons,
          status:general.status==="unqualified"?"ready":general.status,
          detail:[general.mixed?"Mixed practice":course.steps[general.step],general.status==="unqualified"?"Unqualified":general.phase].filter(Boolean).join(" / "),
          metric:{label:"Lessons qualified",rate:general.champions.length/total,value:general.champions.length+" / "+total}
        };
      }
      const plans = history.plans[id];
      const plan = plans?.find((plan) => active(plan.status)) ?? plans?.[0];
      if (!run && !lessons && fullRunSkills.some(key=>key===id) && !plans)
        return plans === null
          ? { status: "unavailable", detail: "History unavailable" }
          : { status: "loading", detail: "Checking history" };
      return { ...skillProgress(run, plan, metrics), lessons };
    }
    const source = history.goals;
    if (source === undefined)
      return { status: "loading", detail: "Checking history" };
    if (source === null)
      return { status: "unavailable", detail: "History unavailable" };
    const matches = source.filter((j) => (j.stageId ?? "phase1a") === id);
    return goalProgress(matches.find((j) => active(j.status)) ?? matches[0]);
  }
  return { history, progressFor };
}
