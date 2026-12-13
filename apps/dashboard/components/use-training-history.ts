import {networkPhase} from "../../../packages/core/src/phase3";
import {skillCourse} from "../../../packages/core/src/skill-course";
import type {SkillPlan} from "../../../packages/core/src/skill-plan";
import {speedrunGate, type SpeedrunReport} from "../../../packages/core/src/speedrun";
import {isArbitration,arbitrationLessons,isCurriculum,lessons,type CurriculumRun} from "../../../packages/core/src/curriculum";
import { isGoal, isPerception,isMemory } from "../lib/training-progress";
import { useEffect, useState } from "react";
import type { GoalModelSnapshot, Metric, Run } from "@mlcraft/core";
import {
  active,
  goalProgress,
  runStage,
  segmentationProgress,
  skillProgress,
  type ComponentId,
  type Progress,
  fullRunSkills,
  type Plan,
  type Skill,
  type SegmentationJob,
} from "../lib/training-progress";

type History = {
  generalists?:SkillPlan[]|null;
  speedruns?: SpeedrunReport | null;
  curriculum?: CurriculumRun[]|null;
  goals?: GoalModelSnapshot["jobs"] | null;
  planning?: {jobs:SegmentationJob[];sessions:{id:string;watch:boolean}[]}|null;
  perception?: SegmentationJob[] | null;
  segmentation?: SegmentationJob[] | null;
  evaluation?: { id: string; iou: number | null };
  plans: Partial<Record<Skill, Plan[] | null>>;
};

function useTrainingHistory(online: boolean) {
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
    async function poll() {
      const [goals, segmentation, perception, planning,curriculum,speedruns,generalists,...plans] = await Promise.all([
        read<GoalModelSnapshot>("goal-models"),
        read<{ jobs: SegmentationJob[] }>("segmentation"),
        read<{ jobs: SegmentationJob[] }>("perception"),
        read<NonNullable<History["planning"]>>("planning"),
        read<CurriculumRun[]>("curriculum/runs"),
        read<SpeedrunReport>("speedruns"),
        read<SkillPlan[]>("phase3/skills/full-runs"),
        ...fullRunSkills.map((id) => read<Plan[]>(id + "/full-runs")),
      ] as const);
      if (signal.aborted) return;
      setHistory((prev) => ({
        ...prev,
        goals:
          goals?.jobs
            .filter((job) => !job.stageId || isGoal(job.stageId))
            .sort((a, b) => b.createdAt - a.createdAt) ?? null,
        planning,curriculum,speedruns,generalists,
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
    if (id === "phase12") {
      const status = history.speedruns;
      if (!status) return status === null
        ? { status: "unavailable", detail: "History unavailable" }
        : { status: "loading", detail: "Checking full runs" };
      const run = runs.find(r => r.spec.speedrun && active(r.status));
      return {
        status: run?.status ?? (status.ready && status.trainerAvailable ? "ready" : "unavailable"),
        detail: run ? "Timed attempt" : !status.ready ? "Awaiting consistent wins" : status.trainerAvailable ? "Qualified" : "Awaiting full-game trainer",
        metric: {label:"Verified wins", rate:status.wins/speedrunGate.window, value:status.wins+" / "+speedrunGate.window}
      };
    }
    if(isCurriculum(id)||isArbitration(id)){
      const items=(isArbitration(id)?arbitrationLessons:lessons).filter(l=>id==="phase9"||l.stage===id);
      const current=history.curriculum?.find(r=>r.queue.some(key=>items.some(l=>l.id===key)));
      const completed=new Set(current?.results.filter(v=>v.passed&&items.some(l=>l.id===v.lesson)).map(v=>v.lesson));
      const available=items.filter(l=>!l.blocked).length;
      if(!current)return {status:available?"ready":"unavailable",detail:available?available+" of "+items.length+" supported":"Missing controllers"};
      return {status:current.status==="blocked"?"unavailable":current.status,detail:current.mode,metric:{label:"Passed in run",value:completed.size+" / "+items.length,rate:completed.size/items.length}};
    }
    if(isMemory(id)){
      const info=history.planning;
      if(!info)return info===null?{status:"unavailable",detail:"Update the control service"}:{status:"loading",detail:"Loading memory"};
      const model=info.jobs.find(j=>j.kind==="model");
      const learned=["phase5f","phase6a","phase6d","phase6f","phase8f"].includes(id)||id.startsWith("phase7");
      if(learned && model)return {status:model.status,detail:"Shared predictive model"};
      const count=info.sessions.filter(s=>s.watch).length;
      return {status:"ready",detail:learned?"No trained model yet":count?count+" active observers":"Deterministic"};
    }
    if (isPerception(id)) {
      const job = history.perception?.find((j) => j.stage === id.slice(5));
      if (
        job &&
        (id !== "phase2b" || job.createdAt >= (history.job?.createdAt ?? 0))
      )
        return { status: job.status, detail: "Recorded observations" };
      if (id !== "phase2b")
        return !history.perception
          ? history.perception === null
            ? { status: "unavailable", detail: "History unavailable" }
            : { status: "loading", detail: "Checking history" }
          : { status: "ready", detail: "No model yet" };
      return segmentationProgress(history.job, history.iou);
    }
    const source = isGoal(id) ? history.goals : history.plans[id];
    if (!isGoal(id)) {
      const matching=runs.filter(run=>runStage(run)===id && !run.spec.simulation && !run.spec.curriculum);
      const run=matching.find(r=>active(r.status))??matching.find(r=>r.spec.component==="pipeline");
      const general=history.generalists?.find(p=>p.settings.generalist && networkPhase(p.settings.network)===id &&
        (p.status==="running" || p.status==="paused" || run?.spec.skill?.planId===p.id || !run));
      if(general && (!run || !active(run.status) || run.spec.skill?.planId===general.id)) {
        const course=skillCourse(general.settings);
        const total=course.steps.length-general.settings.step;
        return {
          status:general.status==="unqualified"?"ready":general.status,
          detail:[general.mixed?"Mixed practice":course.steps[general.step],general.status==="unqualified"?"Unqualified":general.phase].filter(Boolean).join(" / "),
          metric:{label:"Lessons qualified",rate:general.champions.length/total,value:general.champions.length+" / "+total}
        };
      }
      const plans = history.plans[id];
      const plan = plans?.find((plan) => active(plan.status)) ?? plans?.[0];
      if (run || plan || !fullRunSkills.some(key=>key===id)) return skillProgress(run, plan, metrics);
    }
    if (source === undefined)
      return { status: "loading", detail: "Checking history" };
    if (source === null)
      return { status: "unavailable", detail: "History unavailable" };
    if (isGoal(id)) {
      const matches = history.goals?.filter(
        (j) => (j.stageId ?? "phase1a") === id,
      );
      return goalProgress(
        matches?.find((j) => active(j.status)) ?? matches?.[0],
      );
    }

    return skillProgress(undefined, undefined, metrics);
  }
  return { history, progressFor };
}
