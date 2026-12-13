"use client";

import {isArbitration,arbitrationStages,isCurriculum,curriculum} from "../../../packages/core/src/curriculum";
import { isGoal, isPerception,isMemory } from "../lib/training-progress";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import type {
  GoalModelJob,
  Metric,
  ModelSnapshot,
  ModelInspection,
  Run,
} from "@mlcraft/core";
import { trainingStages, type TrainingStageId } from "../lib/training-stages";
import {
  active,
  isTrainer,
  runStage,
  sessionName,
  stepScore,
  type Plan,
  type Progress,
} from "../lib/training-progress";
import { EncoderDiagram } from "./decision-review";
import { PerceptionRecords } from "./perception-training";
import { lessons } from "../../../packages/core/src/generalist";
import { networkIds, networkPhase, phase3Networks } from "../../../packages/core/src/phase3";
import { CombatArchitectures } from "./combat-architecture";
import { CombatLineage } from "./combat-lineage";
import { useCombatLineage } from "./use-combat-lineage";
import type { CombatHistory } from "../lib/combat-training-state";
import { ArchitectureMap } from "./architecture-map";
import { useTrainingProgress } from "./use-training-history";
import { Status, metricText } from "./training-indicators";
import { ArrowUpRight, X } from "lucide-react";
import styles from "./architecture-map.module.css";

const networkPath: Record<string, string[]> = {
  phase1a: ["Inventory + context", "MLP", "Goals + blocked"],
  phase1b: [
    "Slots + state + optional 2D/2G features",
    "Item embeddings · 16",
    "Inventory · 32",
    "State encoder",
    "Goals + blocked",
  ],
  phase1c: ["1B state design", "Goal graph · 32", "Dot product", "Goal scores"],
  phase1d: [
    "Partial observations",
    "Known flags + slot embeddings",
    "State encoder",
    "Goals + blocked",
  ],
  phase1f: [
    "State query · 32",
    "Goal × state + amount · 33",
    "Shared scorer · 16",
    "Score per goal",
  ],
  phase2a: ["RGB · 64 × 48", "Residual CNN", "32 features", "RGB · 4 × 3"],
  phase2b: ["RGB · 64 × 48", "Residual CNN", "Pixel logits", "5 classes"],
  phase2c: ["Known + occupied · 7³", "3D CNN · 8", "32 features", "343 cells"],
  phase2d: [
    "2A + 2C + 2E + 2F",
    "Audio + vitals",
    "198 values incl. masks",
    "32 features",
    "431 targets",
  ],
  phase2e: [
    "16 × 6 entities",
    "4 attention heads",
    "32 features",
    "Density + distance",
  ],
  phase2f: ["46 slot tokens", "16 item features", "32 features", "Slot counts"],
  phase2g: ["1–3 fused frames", "GRU · 32", "431 next-frame targets"],
};

type GoalConfig = {
  perception_model?: string;
  dependencies?: Record<string, unknown>;
  modules?: string;
  network?: string;
  trainable?: number;
  verified_attempts?: number;
  architecture?: { width: number; layers: number; dropout: number };
  goals?: string[];
  features?: { objective?: string };
};

const pct = (value: number | null | undefined) =>
  value == null ? "No sample" : `${(value * 100).toFixed(1)}%`;
const num = (value: number | undefined, digits = 1) =>
  value == null ? "No sample" : value.toFixed(digits);

type ExplorerProps = {
  runs: Run[];
  metrics: Metric[];
  online: boolean;
};

export function ArchitectureExplorer({ runs, metrics, online }: ExplorerProps) {
  const { history, progressFor } = useTrainingProgress(online, runs, metrics);
  const lineage = useCombatLineage(runs, online);
  const retry = history.plans.phase3d?.find(p => p.status === "running" && (p.retryRequested || p.retryAt));
  const combatHistory = {...lineage, retrying: retry?.stages[retry.stageIndex]?.session};
  const [stageId, setStageId] = useState<TrainingStageId>();
  return (
    <>
      <ArchitectureMap
        combatHistory={combatHistory}
        progressFor={progressFor}
        onInspect={setStageId}
        previewLive={
          online && runs.some((run) => run.spec.preview && active(run.status))
        }
      />
      {stageId && (
        <ComponentDetails
          key={stageId}
          stageId={stageId}
          runs={runs}
          metrics={metrics}
          online={online}
          combatHistory={combatHistory}
          history={history}
          progress={stageId === "phase3d" && combatHistory.retrying ? undefined : isTrainer(stageId) ? progressFor(stageId) : undefined}
          onClose={() => setStageId(undefined)}
        />
      )}
    </>
  );
}

function PlanSteps({ plan }: { plan: Plan }) {
  return (
    <details className={styles.steps}>
      <summary>
        Full run · {plan.stageIndex} / {plan.stages.length} steps ·{" "}
        {plan.status}
      </summary>
      <ol>
        {plan.stages.map((step, i) => {
          const score = stepScore(step);
          return (
            <li
              key={i}
              aria-current={i === plan.stageIndex ? "step" : undefined}
            >
              <span>
                {i + 1}. {step.session}
                {step.duel ? " duel" : ""}
              </span>
              <span>{score ? `${metricText(score)} ${score.label}` : "—"}</span>
              <span>
                {i < plan.stageIndex
                  ? "Complete"
                  : i === plan.stageIndex
                    ? plan.status
                    : "Upcoming"}
              </span>
            </li>
          );
        })}
      </ol>
    </details>
  );
}

function ComponentDetails({
  combatHistory,
  stageId,
  runs,
  metrics,
  online,
  history,
  progress,
  onClose,
}: ExplorerProps & {
  combatHistory: CombatHistory;
  stageId: TrainingStageId;
  history: ReturnType<typeof useTrainingProgress>["history"];
  progress?: Progress;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  const [inspectPopulation, setInspectPopulation] = useState(false);
  const [modelId, setModelId] = useState("");
  const [runId, setRunId] = useState("");
  const [config, setConfig] = useState<GoalConfig>();
  const [inspection, setInspection] = useState<ModelSnapshot>();
  const [historyMetrics, setHistoryMetrics] = useState<Metric[]>();
  const [variantIndex, setVariantIndex] = useState(0);
  const [variantDetail, setVariantDetail] = useState<{
    fingerprint: string;
    inspection: ModelInspection;
  }>();

  const stage = trainingStages.find((item) => item.id === stageId)!;
  const jobs = (history.goals ?? []).filter(
    (j) => (j.stageId ?? "phase1a") === stageId,
  );
  const segments =
    stageId === "phase2b"
      ? (history.segmentation?.filter((job) => job.kind === "model") ?? [])
      : [];
  const plans =
    isTrainer(stageId) && stageId !== "phase12" && !isGoal(stageId) && !isPerception(stageId) && !isMemory(stageId) && !isCurriculum(stageId)&&!isArbitration(stageId)
      ? history.plans[stageId]
      : undefined;
  const plan = plans?.find((plan) => active(plan.status)) ?? plans?.[0];
  const selectedJob =
    jobs.find((job) => job.id === modelId) ??
    jobs.find((job) => active(job.status)) ??
    jobs[0];
  const [archived, setArchived] = useState<Run>();
  const [archiveError, setArchiveError] = useState("");
  const recentRun = runs.some((r) => r.id === runId);
  useEffect(() => {
    if (!runId || recentRun || stageId !== "phase3d" || archived?.id === runId) return;
    const controller = new AbortController();
    void fetch("/api/control/runs/"+runId, {signal:controller.signal, cache:"no-store"})
      .then(async response => {
        if (!response.ok) throw new Error("Run unavailable");
        const {run} = await response.json();
        if (!controller.signal.aborted) setArchived(run);
      }).catch(() => {if (!controller.signal.aborted) setArchiveError("Could not load this run.");});
    return () => controller.abort();
  }, [runId, recentRun, stageId, archived?.id]);
  const motorRuns =
    stageId === "phase0" ? [] : runs.filter((run) => runStage(run) === stageId);
  if (archived && !motorRuns.some(r => r.id === archived.id)) motorRuns.push(archived);
  const selectedRun =
    motorRuns.find((run) => run.id === runId) ??
    motorRuns.find((run) => active(run.status)) ??
    (stageId === "phase3d" ? motorRuns.find((run) => !run.spec.skill && run.spec.component === "pipeline") : undefined) ??
    motorRuns[0];
  const runMetrics = selectedRun
    ? (historyMetrics ??
      metrics.filter((metric) => metric.runId === selectedRun.id))
    : [];
  const latestRunMetric = runMetrics.filter((metric) => !metric.kind).at(-1) ?? runMetrics.at(-1);
  const sample = runMetrics.findLast(
    (metric) => metric.motor || metric.interaction,
  );
  const latestTrial = sample?.motor ?? sample?.interaction;
  const latestCombatTrial = runMetrics
    .filter((metric) => metric.kind === "combat-trial")
    .at(-1)?.combat;
  const latestHeldOut = runMetrics
    .filter(
      (metric) => metric.kind === "combat-trial" && metric.combat?.heldOut,
    )
    .at(-1)?.combat;
  const selectedVariant =
    inspection?.variants[variantIndex] ?? inspection?.variants[0];
  const variant =
    selectedVariant &&
    variantDetail?.fingerprint === selectedVariant.fingerprint
      ? { ...selectedVariant, inspection: variantDetail.inspection }
      : selectedVariant;

  useEffect(() => {
    setVariantDetail(undefined);
    if (
      !selectedRun ||
      !selectedVariant?.inspection.hyperparameters.detailAvailable
    )
      return;
    const controller = new AbortController();
    void fetch(
      `/api/control/models/run/${selectedRun.id}/variant/${selectedVariant.fingerprint}`,
      { signal: controller.signal, cache: "no-store" },
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .then((inspection: ModelInspection | undefined) => {
        if (!controller.signal.aborted && inspection)
          setVariantDetail({
            fingerprint: selectedVariant.fingerprint,
            inspection,
          });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [
    selectedRun?.id,
    selectedVariant?.fingerprint,
    selectedVariant?.inspection.hyperparameters.detailAvailable,
  ]);

  useEffect(() => {
    setConfig(undefined);
    if (!selectedJob?.artifacts.includes("config.json")) return;
    const controller = new AbortController();
    void fetch(
      `/api/control/goal-models/${selectedJob.id}/artifacts/config.json`,
      { signal: controller.signal },
    )
      .then((response) => (response.ok ? response.json() : undefined))
      .then((value) => {
        if (!controller.signal.aborted) setConfig(value);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [selectedJob?.id, selectedJob?.artifacts.includes("config.json")]);

  useEffect(() => {
    setInspection(undefined);
    setHistoryMetrics(undefined);
    setVariantIndex(0);
    if (!selectedRun || !online) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(
          `/api/control/models/run/${selectedRun!.id}`,
          { signal: controller.signal, cache: "no-store" },
        );
        if (response.ok) setInspection(await response.json());
        const detail = await fetch(`/api/control/runs/${selectedRun!.id}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        if (detail.ok) setHistoryMetrics((await detail.json()).metrics);
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 5000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [online, selectedRun?.id]);

  const perception =
    history.perception?.filter((j) => j.stage === stageId.slice(5)) ?? [];
  const recordCount =
    (isMemory(stageId)?history.planning?.jobs.length??0:0)+perception.length + jobs.length + motorRuns.length + segments.length;
  return (
    <dialog
      ref={dialog}
      className={styles.dialog}
      aria-labelledby="architecture-detail-title"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="arch-page">
        <header className={styles.dialogHeader}>
          <div>
            <span className="arch-kicker">PHASE {stage.code}</span>
            <h2 id="architecture-detail-title">
              {stage.id === "phase0" ? "Agent preview" : stage.name}
            </h2>
          </div>
          <Link className="primary" href={`/?view=training&stage=${stage.id}`}>
            {stage.id === "phase0"
              ? "Open preview"
              : progress
                ? "Open training"
                : "View plan"}{" "}
            <ArrowUpRight size={15} />
          </Link>
          <button aria-label="Close component details" onClick={onClose}>
            <X size={20} />
          </button>
        </header>
        <div className="arch-component">
          <section className="panel arch-component-head">
            {progress && (
              <div className={styles.summary}>
                <Status progress={progress} />
                <span>{progress.detail}</span>
                {progress.metric && (
                  <strong>
                    {progress.metric.label} · {metricText(progress.metric)}
                  </strong>
                )}
              </div>
            )}
            <p>{stage.description}</p>
            <div className="arch-contracts">
              <div>
                <small>Inputs</small>
                <p>{stage.inputs}</p>
              </div>
              <div>
                <small>Outputs</small>
                <p>{stage.outputs}</p>
              </div>
              <div>
                <small>Evaluation</small>
                <p>{stage.evaluation}</p>
              </div>
            </div>
            {stageId === "phase3d" && (
              <>
                <h4>General PvP and specialist training</h4>
                <CombatLineage history={combatHistory} inspect={id => {setArchiveError(""); setRunId(id);}} />
                {archiveError && <p role="status">{archiveError}</p>}
              </>
            )}
            {stage.phase === 3 && stageId !== "phase3d" && (
              <>
                <h4>Generalist training</h4>
                <p>One NEAT population progresses through the stage. Two scenarios drive evolution and a third measures held-out performance.</p>
                {networkIds.filter(id=>networkPhase(id)===stageId).slice(0,1).map(id=>(
                  <details key={id} className={styles.steps}>
                    <summary>{lessons(id).length} generalist lessons</summary>
                    <ol>{lessons(id).map((lesson,index)=>{
                      const last=motorRuns.find(r=>r.spec.component==="pipeline"&&r.spec.skill?.generalist&&r.spec.skill.step===index&&!r.spec.skill.mixed);
                      return <li key={lesson}>{lesson} {last&&<button onClick={()=>setRunId(last.id)}>{last.status}</button>}</li>;
                    })}</ol>
                  </details>
                ))}
                <h4>Specialist curricula</h4>
                <p>Each branch starts from a trained generalist and saves its own checkpoints.</p>
                {networkIds
                  .filter((id) => networkPhase(id) === stageId)
                  .map((id) => {
                    const [name, ...steps] = phase3Networks[id];
                    return (
                      <details className={styles.steps} key={id}>
                        <summary>
                          {id} &middot; {name} &middot; {steps.length} steps
                        </summary>
                        <ol>
                          {steps.map((label, index) => {
                            const last = motorRuns.find(
                              (r) =>
                                !r.spec.skill?.generalist && r.spec.skill?.network === id &&
                                r.spec.skill.step === index,
                            );
                            return (
                              <li key={label}>
                                <span>Step {index + 1}</span>
                                <span>{label}</span>
                                <span>
                                  {last ? (
                                    <button onClick={() => setRunId(last.id)}>
                                      {last.status} &middot;{" "}
                                      {last.id.slice(0, 8)}
                                    </button>
                                  ) : (
                                    "No run"
                                  )}
                                </span>
                              </li>
                            );
                          })}
                        </ol>
                      </details>
                    );
                  })}
              </>
            )}
            {(isCurriculum(stageId)||isArbitration(stageId))&&[...arbitrationStages,...curriculum].filter(s=>stageId==="phase9"||stageId===s.id).map(s=><section key={s.id}><h4>{s.code} · {s.name}</h4>{s.lessons.map(l=><p key={l.id}>{l.id} · {l.objective} · {l.blocked??l.networks.join(" → ")}</p>)}</section>)}
            {isMemory(stageId)&&<>
              <h4>Memory and planning flow</h4>
              <div className="arch-network">{["5 · Local voxels → 64","6 · GRU + 8 retrieved memories → 128","7 · 2 × 256 prediction backbone","8 · Search + 2 × 128 ranking"].map((label,i)=><div key={label} style={{fontWeight:i+5===stage.phase?750:400}}>{label}</div>)}</div>
              <p>Deterministic planning works without a checkpoint. Select a model in the workspace to compare predictions. Live control is opt-in for preview agents.</p>
            </>}
            {stageId === "phase1e" && <EncoderDiagram />}
            {networkPath[stageId] && (
              <>
                <h4>
                  {isPerception(stageId)
                    ? "Recorded observation network"
                    : "Progression network"}
                </h4>
                <div className="arch-network" aria-label="Network flow">
                  {networkPath[stageId].map((part, i) => (
                    <div key={part}>
                      {i > 0 ? "→ " : ""}
                      {part}
                    </div>
                  ))}
                </div>
                <p>
                  {isPerception(stageId)
                    ? "Prepare world-separated recordings from the training page. The stored profile controls available inputs."
                    : "Use the same progression dataset to compare goal models. The teacher applies legality after scoring."}
                </p>
              </>
            )}
            {online && plan && <PlanSteps plan={plan} />}
          </section>
          {progress && (
            <section className="panel arch-models">
              <div className="arch-section-heading">
                <h3>Models and runs</h3>
                <strong>
                  {recordCount} {recordCount === 1 ? "record" : "records"}
                </strong>
              </div>
              {!online ? (
                <p>Connect the control service to load current records.</p>
              ) : progress.status === "unavailable" ? (
                <p role="status">Model history unavailable.</p>
              ) : progress.status === "loading" ? (
                <p>Loading records…</p>
              ) : !recordCount ? (
                <p>
                  {plan
                    ? "Full run history is available above. No matching runs in the latest snapshot."
                    : "No matching models or recent runs."}
                </p>
              ) : null}
              {isMemory(stageId) && history.planning?.jobs.map(j=><p key={j.id}>{j.kind} · {j.id.slice(0,8)} · {j.status}</p>)}
              {isPerception(stageId) && <PerceptionRecords jobs={perception} />}
              {segments.map((job) => (
                <p key={job.id}>
                  Segmentation model {job.id.slice(0, 8)} · {job.status} ·{" "}
                  {new Date(job.createdAt).toLocaleString()}
                </p>
              ))}
              {!!jobs.length && (
                <div className="arch-record-layout">
                  <div
                    className="arch-record-list"
                    role="group"
                    aria-label="Saved models"
                  >
                    {jobs.map((job) => (
                      <button
                        key={job.id}
                        aria-pressed={selectedJob?.id === job.id}
                        onClick={() => setModelId(job.id)}
                      >
                        <strong>
                          {job.id.slice(0, 8)} · {job.status}
                        </strong>
                        <small>
                          {new Date(job.createdAt).toLocaleString()}
                        </small>
                      </button>
                    ))}
                  </div>
                  {selectedJob && (
                    <GoalModelDetail job={selectedJob} config={config} />
                  )}
                </div>
              )}
              {!!motorRuns.length && (
                <div className="arch-record-layout">
                  <div
                    className="arch-record-list"
                    role="group"
                    aria-label="Training runs"
                  >
                    {motorRuns.map((run) => (
                      <button
                        key={run.id}
                        aria-pressed={selectedRun?.id === run.id}
                        onClick={() => setRunId(run.id)}
                      >
                        <strong>
                          {sessionName(run)} · {run.id.slice(0, 8)}
                        </strong>
                        <small>
                          {run.status} ·{" "}
                          {new Date(run.createdAt).toLocaleString()}
                        </small>
                      </button>
                    ))}
                  </div>
                  {selectedRun && (
                    <div className="arch-record-detail">
                      <h4>
                        {sessionName(selectedRun)} · {selectedRun.status}
                      </h4>
                      <p>
                        Trial episode {selectedRun.episode} ·{" "}
                        {selectedRun.spec.agents} agents
                      </p>
                      {!inspection ? (
                        <p>No model inspection snapshot is available yet.</p>
                      ) : !inspection.variants.length ? (
                        <p>No model was active in this run.</p>
                      ) : (
                        <>
                          <div className="arch-variant-picker">
                            {inspection.variants.map((item, index) => (
                              <button
                                key={`${item.role}-${item.fingerprint}`}
                                aria-pressed={selectedVariant === item}
                                onClick={() => setVariantIndex(index)}
                              >
                                {item.role} ·{" "}
                                {item.agents.length === 1
                                  ? item.agents[0]
                                  : item.agents.length > 1
                                    ? `${item.agents.length} clients`
                                    : item.inspection.implementation}
                              </button>
                            ))}
                          </div>
                          {variant && (
                            <>
                              <p>
                                {variant.inspection.framework} ·{" "}
                                {variant.inspection.status} ·{" "}
                                {variant.inspection.parameters?.toLocaleString() ??
                                  "Unknown"}{" "}
                                parameters
                              </p>
                              {variant.inspection.status === "ready" ? (
                                <>
                                  {variant.inspection.hyperparameters
                                    .genomeIndex !== undefined && (
                                    <p>
                                      Active genome #
                                      {String(
                                        variant.inspection.hyperparameters
                                          .genomeIndex,
                                      )}{" "}
                                      · partial fitness{" "}
                                      {num(
                                        variant.inspection.hyperparameters
                                          .partialFitness as number,
                                        2,
                                      )}
                                    </p>
                                  )}
                                  {variant.inspection.hyperparameters
                                    .trainingWins !== undefined && (
                                    <p>
                                      Verified training wins:{" "}
                                      {String(
                                        variant.inspection.hyperparameters
                                          .trainingWins,
                                      )}
                                      . Selection ranks wins before reward.
                                    </p>
                                  )}
                                  {variant.inspection.hyperparameters
                                    .assignment && (
                                    <p>
                                      {String(
                                        variant.inspection.hyperparameters
                                          .assignment,
                                      )}
                                    </p>
                                  )}
                                  <div className="arch-module-list">
                                    {variant.inspection.nodes.map((node) => (
                                      <div key={node.id}>
                                        <strong>{node.label}</strong>
                                        <span>{node.kind}</span>
                                      </div>
                                    ))}
                                  </div>
                                  <details className="arch-connections">
                                    <summary>
                                      Connections (
                                      {variant.inspection.edges.length})
                                    </summary>
                                    <div className="arch-edge-list">
                                      {variant.inspection.edges.map(
                                        (edge, index) => (
                                          <div
                                            key={`${edge.from}-${edge.to}-${index}`}
                                          >
                                            {variant.inspection.nodes.find(
                                              (node) => node.id === edge.from,
                                            )?.label ?? edge.from}
                                            {" → "}
                                            {variant.inspection.nodes.find(
                                              (node) => node.id === edge.to,
                                            )?.label ?? edge.to}
                                            {" · "}
                                            {edge.label}
                                          </div>
                                        ),
                                      )}
                                    </div>
                                  </details>
                                </>
                              ) : (
                                <p>
                                  {variant.inspection.reason ??
                                    "This run does not expose a trained model."}
                                </p>
                              )}
                            </>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {online &&
            stage.phase === 3 &&
            selectedRun?.spec.component === "pipeline" &&
            selectedRun.episode > 0 && (
              <details
                className={styles.steps}
                onToggle={(event) =>
                  setInspectPopulation(event.currentTarget.open)
                }
              >
                <summary>
                  Inspect population, champion and diversity archive
                </summary>
                {inspectPopulation && (
                  <CombatArchitectures
                    runs={[selectedRun]}
                    online={online}
                    key={selectedRun.id}
                  />
                )}
              </details>
            )}
          {online && (selectedJob || selectedRun) && (
            <section className="panel arch-performance">
              <h3>Performance</h3>
              {selectedJob ? (
                <GoalPerformance job={selectedJob} />
              ) : selectedRun ? (
                <>
                  <div className="arch-metrics">
                    <MetricCard
                      label="Mean reward"
                      value={num(latestRunMetric?.reward, 2)}
                      detail="Latest sampled episode"
                    />
                    <MetricCard
                      label="Agent throughput"
                      value={num(latestRunMetric?.stepsPerSecond)}
                      detail="Steps per second"
                    />
                    <MetricCard
                      label="Worker memory"
                      value={num(latestRunMetric?.workerMemoryMb)}
                      detail="MB, latest sample"
                    />
                    <MetricCard
                      label="Run progress"
                      value={`${(selectedRun.progress * 100).toFixed(0)}%`}
                      detail={`${selectedRun.episode} episodes reached`}
                    />
                    <MetricCard
                      label={
                        selectedRun.spec.stage === "pvp"
                          ? "Last trial wins"
                          : "Last trial success"
                      }
                      value={
                        selectedRun.spec.stage === "pvp"
                          ? latestCombatTrial
                            ? `${latestCombatTrial.wins}/${latestCombatTrial.trials}`
                            : "No sample"
                          : latestTrial
                            ? `${latestTrial.successes}/${latestTrial.trials}`
                            : "No sample"
                      }
                      detail={
                        selectedRun.spec.stage === "pvp"
                          ? "Server verified kills and wins"
                          : "Agents completing the task"
                      }
                    />
                    {selectedRun.spec.stage === "pvp" && (
                      <MetricCard
                        label={
                          selectedRun.spec.component === "evaluation"
                            ? "Frozen evaluation win rate"
                            : "Held-out population win rate"
                        }
                        value={
                          latestHeldOut
                            ? pct(latestHeldOut.winRate)
                            : "No sample"
                        }
                        detail={
                          selectedRun.spec.component === "evaluation"
                            ? selectedRun.spec.combatBaseline
                              ? "Scripted baseline, latest scenario"
                              : `Champion ${selectedRun.spec.combatSource?.slice(0, 8) ?? ""}, latest scenario`
                            : "Latest validation scenario, excluded from fitness"
                        }
                      />
                    )}
                  </div>
                  {!latestRunMetric && (
                    <p className="arch-empty">
                      This run has no performance samples yet.
                    </p>
                  )}
                </>
              ) : null}
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}

function MetricCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="arch-metric">
      <small>{label}</small>
      <strong>{value}</strong>
      <span>{detail}</span>
    </div>
  );
}

function GoalModelDetail({
  job,
  config,
}: {
  job: GoalModelJob;
  config?: GoalConfig;
}) {
  return (
    <div className="arch-record-detail">
      {config?.modules && (
        <details>
          <summary>
            {config.network} · {config.trainable?.toLocaleString()} trainable ·
            0 frozen
          </summary>
          <pre style={{ whiteSpace: "pre-wrap" }}>{config.modules}</pre>
        </details>
      )}
      {config?.dependencies && Object.keys(config.dependencies).length > 0 && (
        <details>
          <summary>Recipe and milestone prerequisites</summary>
          <pre style={{ maxHeight: 280, overflow: "auto" }}>
            {JSON.stringify(config.dependencies, null, 2)}
          </pre>
        </details>
      )}
      {config?.perception_model && (
        <p>Frozen perception encoder · {config.perception_model}</p>
      )}
      <h4>Goal predictor · {job.status}</h4>
      <p>
        Model {job.id} · version {job.modelVersion}
        {job.parentId ? ` · derived from ${job.parentId.slice(0, 8)}` : ""}
      </p>
      {job.error && <p role="status">{job.error}</p>}
      {config?.architecture ? (
        <>
          <div className="arch-network" aria-label="Saved model architecture">
            <div>
              {job.stageId === "phase1e"
                ? "Inventory · Storage · World · Vitals · History · Outcomes · Objective"
                : config.network === "candidate" ||
                    config.network === "embedding"
                  ? "State + prerequisite graph + item embeddings"
                  : "Structured state"}
            </div>
            <span>→</span>
            <div>
              {config.architecture.layers} hidden layers
              <br />
              <small>
                {config.architecture.width} units · dropout{" "}
                {config.architecture.dropout}
              </small>
            </div>
            <span>→</span>
            <div>
              Goal scores
              <br />
              <small>{config.goals?.length ?? "?"} goals</small>
            </div>
            <div>Blocked score</div>
            {job.stageId === "phase1e" && (
              <div>
                Feasibility + expected progress
                <br />
                <small>
                  {config.verified_attempts
                    ? config.verified_attempts +
                      " verified attempts plus proxies"
                    : "Teacher-based estimates"}
                </small>
              </div>
            )}
          </div>
          <p>
            {job.evaluation?.parameter_count?.toLocaleString() ?? "Unknown"}{" "}
            parameters · {config.features?.objective ?? "Goal selection"}
          </p>
        </>
      ) : (
        <p>
          {job.status === "running"
            ? "Architecture will appear after this training job saves its configuration."
            : "No saved architecture is available for this model."}
        </p>
      )}
    </div>
  );
}

function GoalPerformance({ job }: { job: GoalModelJob }) {
  const evaluation = job.evaluation;
  const test = evaluation?.splits.test;
  const ood = evaluation?.splits.ood_test;
  const latest = job.metrics.at(-1);
  return (
    <>
      <div className="arch-metrics">
        <MetricCard
          label="Validation top 1"
          value={pct(latest?.validation_top1)}
          detail="Latest training epoch"
        />
        <MetricCard
          label="Masked test top 1"
          value={pct(test?.top1)}
          detail={
            "Raw " +
            pct(test?.raw_top1) +
            " · Fallback " +
            pct(test?.policy_top1)
          }
        />
        <MetricCard
          label="Out of distribution"
          value={pct(ood?.top1)}
          detail="OOD top 1"
        />
        <MetricCard
          label="Inference latency"
          value={
            evaluation
              ? `${num(evaluation.latency.median_ms, 2)} ms`
              : "No sample"
          }
          detail="Median, warm process"
        />
      </div>
      {evaluation && (
        <div className="arch-evaluation">
          <div>
            <strong>Top 3 test accuracy</strong>
            <span>{pct(test?.top3)}</span>
          </div>
          <div>
            <strong>Invalid goal selection</strong>
            <span>{pct(test?.masked_invalid_rate)}</span>
          </div>
          <div>
            <strong>Blocked state accuracy</strong>
            <span>{pct(test?.blocked_accuracy)}</span>
          </div>
          <div>
            <strong>Best epoch</strong>
            <span>
              {evaluation.best_epoch} / {evaluation.epochs_completed}
            </span>
          </div>
        </div>
      )}
      {!evaluation && (
        <p className="arch-empty">
          Evaluation will appear after this model completes training.
        </p>
      )}
    </>
  );
}
