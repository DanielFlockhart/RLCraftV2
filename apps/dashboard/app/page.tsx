"use client";
import {secondaryPhase} from "../../../packages/core/src/training-rotation";
import {isCurriculum} from "../../../packages/core/src/curriculum";
import { Suspense, useEffect, useState, useRef, useCallback } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useSearchParams } from "next/navigation";
import {
  ArrowUpRight,
  ChevronRight,
  CircleHelp,
  Download,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Plus,
  Square,
  X,
  Map,
} from "lucide-react";
import { Badge, Chart } from "../components/telemetry";
import { ServerDashboard } from "../components/server-dashboard";
import { AgentSetupEditor } from "../components/agent-setup";
import { TrainingServers, useControllerSnapshot } from "../components/training-servers";
import { combinedSnapshot } from "../lib/training-servers";
import { Overview } from "../components/overview";
import { ArenaEditor } from "../components/arenas";
import { PlaybackSetup, PlaybackControls } from "../components/playback";
import { TrainingRulesEditor } from "../components/training-rules";
import { ArchitectureExplorer } from "../components/architecture-explorer";

import { PlayerTraining } from "../components/skill-training";
import { Progress } from "../components/progress";
import { Datasets } from "../components/datasets";
import { GoalModels } from "../components/goal-models";
import {
  TrainingStages,
  PlannedTrainingStage,
} from "../components/training-stages";
import { TrainingRoles } from "../components/training-roles";
import { sections as trainingSections, trainingDestination, trainingStages, type TrainingStageId } from "../lib/training-stages";
import { InputEditor, isConnectedAgent } from "../components/inputs";
import { AgentFleet } from "../components/agent-fleet";
import { BackendSelector } from "../components/backends";
import { FabricSettings } from "../components/fabric";
import { defaultInputs } from "@mlcraft/core";
import { MinecraftIcon } from "../components/minecraft-icon";
import { AgentDetails } from "../components/agent-details";
import { AgentMinimap } from "../components/agent-minimap";
import { StickingPoints } from "../components/sticking-points";
import { SpeedrunWorkspace } from "../components/speedrun-workspace";
import {SelectorPretraining} from "../components/selector-pretraining";
import {SelectorReinforcement} from "../components/selector-reinforcement";
import {CurriculumWorkspace} from "../components/curriculum-workspace";
import {PlanningWorkspace, WorkspaceNav} from "../components/planning-workspace";
import {isGoal,isPerception,isWorkspaceStage} from "../lib/training-progress";
import {PerceptionTraining} from "../components/perception-training";
import { SegmentationTraining } from "../components/segmentation-training";

import { originalPhase, trainingGroups, workspaceSection } from "../lib/training-stages";
import type { Snapshot, RunSpec, Run, StageId } from "@mlcraft/core";
const Simulate = dynamic(() => import("../components/simulate"), {loading: () => <p>Loading simulations…</p>});
const DataScience = dynamic(() => import("../components/data-science"), { loading: () => <p>Loading Data Science…</p> });
const sections = [
  { id: "overview", label: "Overview", icon: "compass" },
  {
    id: "training",
    label: "Training stages",
    icon: "experience_bottle",
  },
  { id: "agents", label: "Agent fleet", icon: "crafting_table" },
  { id: "architecture", label: "Architecture", icon: "diamond" },
  { id: "progress", label: "Progress", icon: "experience_bottle" },
  { id: "datasets", label: "Datasets", icon: "book" },
  { id: "server", label: "Server & logs", icon: "furnace" },
  { id: "data-science", label: "Data Science", icon: "emerald" },
] as const;
type View = (typeof sections)[number]["id"] | "simulate";
const active = ["running", "paused", "pausing", "queued"];
function DashboardRoute({ sync }: { sync: (params: URLSearchParams) => void }) {
  const params = useSearchParams();
  useEffect(() => sync(params), [params, sync]);
  return null;
}

export default function Dashboard() {
  const primary = useControllerSnapshot("");
  const mining = useControllerSnapshot("mining/");
  const [miningLogs, setMiningLogs] = useState(false);
  const [view, setView] = useState<View>("overview");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(false);
  const [selected, setSelected] = useState<string>("");
  const [workspaceSession, setWorkspaceSession] = useState("");
  const [trainingStage, setTrainingStage] = useState<TrainingStageId>();
  const [destination, setDestination] = useState<ReturnType<typeof trainingDestination>>();
  const useMining = (view === "training" && secondaryPhase(trainingStage?.slice(5).toUpperCase() ?? "") && mining.configured !== false)
    || (view === "server" && miningLogs);
  const fleetView = ["overview", "agents", "architecture"].includes(view)
    || (view === "training" && !trainingStage);
  const data = useMining ? mining.data : fleetView
    ? combinedSnapshot(primary.data, mining.data) : primary.data;
  const online = !!data;
  const serverCount = mining.configured
    ? [primary.data, mining.data].filter(s => s?.server.status === "running").length
    : undefined;
  const [trainingFilters, setTrainingFilters] = useState({
    roadmap: false,
    search: "",
    section: "",
  });
  const [manualStages, setCompletedStages] = useState<TrainingStageId[]>([]);
  const completedStages: TrainingStageId[] = manualStages.filter(id => id !== "phase12" && id !== "phase10" && id !== "phase4r" && id !== "phase4b");
  if (primary.data?.phase7aCheckpoint) completedStages.push("phase4b");
  if (primary.data?.phase7bCheckpoint) completedStages.push("phase4r");
  if (primary.data?.phase12Checkpoint) completedStages.push("phase12");
  if (primary.data?.phase10Checkpoint) completedStages.push("phase10");
  const [minimapOpen, setMinimapOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [previewBackend, setPreviewBackend] = useState<"fabric" | "mineflayer">(
    "fabric",
  );
  const [clientStatus, setClientStatus] = useState<{
    ready: boolean;
    reason: string;
    preparation: { status: string; error?: string };
  }>();
  useEffect(() => {
    setSidebarCollapsed(
      localStorage.getItem("mlcraft-sidebar-collapsed") === "true",
    );
  }, []);
  function toggleSidebar() {
    setSidebarCollapsed((collapsed) => {
      localStorage.setItem("mlcraft-sidebar-collapsed", String(!collapsed));
      return !collapsed;
    });
  }
  useEffect(() => {
    if (view !== "training" || trainingStage !== "phase0") return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch("/api/control/clients", {
          signal: controller.signal,
        });
        if (response.ok) setClientStatus(await response.json());
      } catch {}
      if (!controller.signal.aborted) timer = setTimeout(poll, 3000);
    }
    void poll();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [view, trainingStage]);
  useEffect(() => {
    try {
      const savedStages = localStorage.getItem("mlcraft-training-stages");
      if (savedStages !== null) {
        const saved = JSON.parse(savedStages);
        if (Array.isArray(saved))
          setCompletedStages(
            trainingStages
              .filter((stage) => saved.includes(stage.id))
              .map((stage) => stage.id),
          );
        return;
      }
      const savedPhases = JSON.parse(
        localStorage.getItem("mlcraft-training-phases") ??
          localStorage.getItem("rlcraft-training-phases") ??
          "[]",
      );
      if (Array.isArray(savedPhases))
        setCompletedStages(
          trainingStages
            .filter((stage) => savedPhases.includes(originalPhase(stage)))
            .map((stage) => stage.id),
        );
    } catch {}
  }, []);
  const completedPhases = trainingGroups.filter(({ stages }) =>
    stages.every((stage) => completedStages.includes(stage.id)),
  );
  function saveCompletedStages(next: TrainingStageId[]) {
    localStorage.setItem("mlcraft-training-stages", JSON.stringify(next));
    return next;
  }
  function togglePhase(ids: TrainingStageId[]) {
    setCompletedStages((current) =>
      saveCompletedStages(
        ids.every((id) => current.includes(id))
          ? current.filter((id) => !ids.includes(id))
          : [...new Set([...current, ...ids])],
      ),
    );
  }
  function toggleStage(id: TrainingStageId) {
    setCompletedStages((current) =>
      saveCompletedStages(
        current.includes(id)
          ? current.filter((stage) => stage !== id)
          : [...current, id],
      ),
    );
  }
  const selectedTrainingStage = trainingStages.find(
    (stage) => stage.id === trainingStage,
  );
  const phaseGoalStage = view === "training" && isGoal(trainingStage);
  const [minecraftLogs, setMinecraftLogs] = useState(false);
  const syncRoute = useCallback((params: URLSearchParams) => {
    const requested = params.get("view");
    setMiningLogs(params.get("server") === "3c");
    if (requested === "simulate" || (requested === "training" && params.get("stage")==="simulate")) {
      setView("simulate");
      setSelected("");
      setTrainingStage(undefined);
    } else if (requested === "server" || requested === "logs") {
      setView("server");
      setSelected(params.get("run") ?? "");
      setMinecraftLogs(params.get("source") === "minecraft");
    } else if (requested === "inputs" || requested === "agents") {
      setView("agents");
      setSelected("");
    } else if (requested === "goal-models") {
      setView("training");
      setTrainingStage("phase1a");
    } else if (requested === "training") {
      setView(params.get("run") ? "overview" : "training");
      setSelected(params.get("run") ?? "");
      if (!params.has("stage") && params.get("section") === "skills") {
        setTrainingFilters({roadmap:false, search:"", section:trainingSections.skills.name});
      }
      const next = trainingDestination(params);
      setDestination(next);
      const stage = trainingStages.find((entry) => entry.id === next.id);
      setTrainingStage(stage?.id);
    } else {
      const destination = sections.find((section) => section.id === requested);
      setView(destination?.id ?? "overview");
    }
  }, []);
  const [detailFailed, setDetailFailed] = useState(false);
  const [detail, setDetail] = useState<{
    run: Run;
    metrics: Snapshot["metrics"];
    agents: Snapshot["agents"];
    logs: Snapshot["logs"];
  }>();
  const [spec, setSpec] = useState<RunSpec>({
    stage: "movement",
    mode: "minecraft",
    component: "pipeline",
    agents: 4,
    episodes: 10,
    ticksPerEpisode: 100,
    tickMs: 100,
    seed: 42,
  });
  useEffect(() => {
    if (!selected) {
      setDetail(undefined);
      return;
    }
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    async function poll() {
      try {
        const r = await fetch(
          `/api/control/runs/${encodeURIComponent(selected)}`,
          {
            signal: controller.signal,
          },
        );
        if (!r.ok) throw new Error("Run unavailable");
        const next = await r.json();
        if (!stopped) {
          setDetail(next);
          setDetailFailed(false);
        }
      } catch {
        if (!stopped) setDetailFailed(true);
      }
      if (!stopped) timer = setTimeout(poll, 2000);
    }
    setDetail(undefined);
    setDetailFailed(false);
    void poll();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [selected]);
  async function act(path: string, body: unknown = {}) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/control/${useMining ? "mining/" : ""}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error ?? "Request failed");
      await Promise.all([primary.refresh(), mining.refresh()]);
      return result;
    } catch (err) {
      setError((err as Error).message);
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  const runs = view === "training" || view === "architecture"
    ? (data?.runs ?? []).filter((run) => !run.spec.simulation)
    : data?.runs ?? [];
  const previewRun = runs.find(
    (run) => run.spec.preview && active.includes(run.status),
  );
  const previewAgent = data?.agents.find(
    (agent) => agent.runId === previewRun?.id,
  );
  const serverStatus = online ? data?.server.status : undefined;
  const canStartServer =
    !busy &&
    online &&
    data?.preparation?.status !== "running" &&
    (serverStatus === "stopped" || serverStatus === "failed");
  const agents =
    data?.agents.filter((a) =>
      active.includes(runs.find((r) => r.id === a.runId)?.status ?? ""),
    ) ?? [];
  const liveAgentCount = [primary.data, mining.data].reduce((total, snapshot) =>
    total + (snapshot?.agents.filter(a => isConnectedAgent(a) &&
      snapshot.runs.some(r => r.id === a.runId && active.includes(r.status))).length ?? 0), 0);
  const focus = selected
    ? detail?.run.id === selected
      ? detail.run
      : runs.find((r) => r.id === selected)
    : (runs.find((r) => r.status === "running") ?? runs[0]);
  const metrics = selected
    ? detail?.run.id === selected
      ? detail.metrics
      : []
    : (data?.metrics.filter((m) => m.runId === focus?.id) ?? []);
  const previousDraft = useRef<RunSpec | null>(null);
  function closeRunDialog() {
    setModal(false);
    if (previousDraft.current) {
      setSpec(previousDraft.current);
      previousDraft.current = null;
    }
  }
  function configureRecording() {
    previousDraft.current = spec;
    const rgb = trainingStage==="phase2a" || trainingStage==="phase2b";
    const inputs=structuredClone(defaultInputs);
    inputs.record=true;
    inputs.limits.blockRadius=3;
    for(const [key,c] of Object.entries(inputs.channels))
      c.enabled=["self.pose","self.physics","self.vitals","self.inventory","entities.visible","world.blocks"].includes(key) || (rgb && key==="vision.rgb");
    setSpec({stage:"movement",mode:"minecraft",component:"pipeline",agents:1,episodes:1,ticksPerEpisode:40,tickMs:150,seed:42,backend:rgb?"fabric":"mineflayer",inputs});
    setModal(true);
  }
  function newRun(stage?: StageId) {
    if (!primary.data) {
      setError("Reconnect the primary controller before starting a new experiment.");
      return;
    }
    setSpec((s) => ({ ...s, stage: stage ?? s.stage }));
    setModal(true);
  }
  return (
    <div className="shell">
      <Suspense fallback={null}>
        <DashboardRoute sync={syncRoute} />
      </Suspense>
      <aside
        className={`sidebar${sidebarCollapsed ? " sidebar--collapsed" : ""}`}
      >
        <div className="sidebar-header">
          <a
            className="brand"
            href="/"
            aria-label="MLCraft home"
            title="MLCraft home"
          >
            <div className="brand-icon">
              <MinecraftIcon
                name="grass_block"
                size={42}
                label="Minecraft grass block"
              />
            </div>
            <div className="brand-name">
              MLCraft
              <small>TRAINING INFRASTRUCTURE</small>
            </div>
          </a>
          <button
            type="button"
            className="sidebar-toggle"
            onClick={toggleSidebar}
            aria-label={
              sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"
            }
            aria-expanded={!sidebarCollapsed}
            aria-controls="dashboard-navigation"
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </button>
        </div>
        <div className="workspace-label">
          WORKSPACE <span>LOCAL</span>
        </div>
        <nav id="dashboard-navigation" aria-label="Dashboard sections">
          {sections.map((item) => (
            <button
              key={item.id}
              className={view === item.id || (view==="simulate" && item.id==="training") ? "nav-active" : ""}
              aria-label={item.label}
              aria-current={view === item.id || (view==="simulate" && item.id==="training") ? "page" : undefined}
              title={sidebarCollapsed ? item.label : undefined}
              onClick={() => {
                window.history.replaceState(
                  null,
                  "",
                  item.id === "overview" ? "/" : `/?view=${item.id}`,
                );
                setView(item.id);
                if (item.id === "training" || item.id === "server" || item.id === "data-science") {
                  setTrainingStage(undefined);
                  setSelected("");
                  setMinecraftLogs(false);
                }
              }}
            >
              <MinecraftIcon name={item.icon} size={24} />
              <span className="sidebar-nav-label">{item.label}</span>
              {item.id === "training" && (
                <span className="nav-phase-count">
                  {completedPhases.length}/{trainingGroups.length}
                </span>
              )}
              {item.id === "agents" && (
                <span
                  className="nav-phase-count"
                  aria-label={`${liveAgentCount} live agents`}
                >
                  {liveAgentCount}
                </span>
              )}
              {view === item.id && (
                <ChevronRight className="sidebar-nav-arrow" size={14} />
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="build-label">
            <CircleHelp size={14} /> Infrastructure v0.1 <span>Node 24</span>
          </div>
        </div>
      </aside>
      <main>
        <header className="topbar">
          <div className="breadcrumbs">
            Workspace <ChevronRight size={13} />{" "}
            <b>{view==="simulate"?"Simulate":sections.find((section) => section.id === view)?.label}</b>
          </div>
          <div className="top-status">
            {(serverStatus === "running" || (fleetView && !!serverCount)) && (
              <button
                className="minimap-open"
                onClick={() => setMinimapOpen(true)}
              >
                <Map size={15} /> Show minimap
              </button>
            )}
            <span className={`dot ${online ? "live" : ""}`} />
            {online ? "Live telemetry" : "Disconnected"}
            <span className="avatar">RL</span>
          </div>
        </header>
        <div className="content">
          {mining.configured && (view === "overview" || view === "server" || (view === "training" && !trainingStage)) && (
            <TrainingServers primary={primary.data} mining={mining.data}
              selected={view === "server" ? (useMining ? "3c" : "3d") : undefined} />
          )}
          {view === "progress" && (
            <div className="page-heading">
              <div>
                <h1>Progress</h1>
                <p>
                  Track survival routes, required resources and the first agent
                  to reach each checkpoint.
                </p>
              </div>
              <button
                className="primary"
                disabled={!online || busy}
                onClick={() => newRun()}
              >
                <Plus size={16} /> New training run
              </button>
            </div>
          )}
          {!online && (
            <div className="notice warn">
              {useMining ? "Secondary training controller unavailable." :
                "Control service unavailable. Controls become available when connected."}
            </div>
          )}
          {error && (
            <div className="notice error" role="alert">
              {error}
              <button aria-label="Dismiss error" onClick={() => setError("")}>
                <X size={16} />
              </button>
            </div>
          )}
          {view === "training" && (
            <>
              {trainingStage && (
                <div className="stage-detail-heading">
                  <Link className="secondary" href="/?view=training">
                    ← Training overview
                  </Link>
                  <h1>
                    {trainingStage === "phase0"
                      ? "Agent preview"
                      : selectedTrainingStage?.name}
                  </h1>
                  <label className="phase-check">
                    <input
                      type="checkbox"
                      disabled={trainingStage === "phase12" || trainingStage === "phase10" || selectedTrainingStage?.phase === 7}
                      checked={completedStages.includes(trainingStage)}
                      onChange={() => toggleStage(trainingStage)}
                    />
                    Phase {selectedTrainingStage?.code}{" "}
                    {selectedTrainingStage?.phase === 7 || trainingStage === "phase12" || trainingStage === "phase10"
                      ? "checkpoint saved"
                      : selectedTrainingStage?.phase === 9 ? "reviewed" : "complete"}
                  </label>
                </div>
              )}
              {selectedTrainingStage && <WorkspaceNav phase={selectedTrainingStage.phase} />}
              {selectedTrainingStage && <TrainingRoles stage={selectedTrainingStage} />}
              {!trainingStage && (
                <TrainingStages
                  runs={runs}
                  metrics={data?.metrics ?? []}
                  online={online}
                  filters={trainingFilters}
                  onFilter={setTrainingFilters}
                  completedStages={completedStages}
                  onTogglePhase={togglePhase}
                  onToggleStage={toggleStage}
                />
              )}
              {trainingStage === "phase10" && <SelectorReinforcement physical={false} online={online} />}
              {trainingStage === "phase4b" && <SelectorPretraining online={online} />}
              {trainingStage === "phase11" && <StickingPoints online={online} />}
              {trainingStage === "phase12" && <SpeedrunWorkspace online={online} />}
              {(isCurriculum(trainingStage) || trainingStage === "phase4r") && (
                <CurriculumWorkspace
                  key={[trainingStage, destination?.arena, destination?.configure, destination?.selector].join("/")}
                  stage={trainingStage}
                  arena={destination?.arena}
                  configure={destination?.configure}
                  selector={destination?.selector}
                  online={online}
                  agents={data?.agents ?? []}
                  runs={runs}
                />
              )}
              {isWorkspaceStage(trainingStage) && (
                <PlanningWorkspace
                  key={workspaceSection(trainingStage).name}
                  stage={trainingStage}
                  id={workspaceSession}
                  select={setWorkspaceSession}
                  runs={runs}
                  agents={data?.agents ?? []}
                  online={online}
                />
              )}
              {phaseGoalStage && <GoalModels key={trainingStage} stage={trainingStage} online={online} agents={data?.agents ?? []} runs={runs} />}
              {isPerception(trainingStage) && <PerceptionTraining configureRecording={configureRecording} agents={data?.agents??[]} stage={trainingStage} key={trainingStage} online={online}/> }
              {trainingStage === "phase2b" && (
                <SegmentationTraining online={online} />
              )}
              {trainingStage && selectedTrainingStage?.phase === 8 && (
                <PlayerTraining key={trainingStage + String(useMining)} mining={useMining} stage={trainingStage} name={selectedTrainingStage.name}
                   runs={runs} metrics={data?.metrics??[]} online={online} act={act} maxAgents={data?.capacity.maxAgents??64}
                   agents={data?.agents??[]}/>
              )}
              {trainingStage === "phase0" && (
                <section className="phase-zero-preview">
                  <div className="panel phase-zero-actions">
                    <div>
                      <h3>Live agent preview</h3>
                      <p>
                        Spawn one idle agent to inspect its camera, available
                        inputs, state, and feeds. No training steps are run.
                      </p>
                      <div className="phase-zero-options">
                        <label>
                          Agent type{" "}
                          <select
                            value={previewBackend}
                            onChange={(event) =>
                              setPreviewBackend(
                                event.target.value as "fabric" | "mineflayer",
                              )
                            }
                          >
                            <option value="fabric">
                              Real RGB client (Fabric)
                            </option>
                            <option value="mineflayer">
                              Protocol client (no RGB)
                            </option>
                          </select>
                        </label>
                        {previewRun && (
                          <span>
                            Current preview:{" "}
                            {previewRun.spec.backend === "fabric"
                              ? "real RGB client"
                              : "protocol client"}
                          </span>
                        )}
                        {previewBackend === "fabric" &&
                          !clientStatus?.ready && (
                            <div className="phase-zero-prepare">
                              <button
                                className="secondary"
                                disabled={
                                  busy ||
                                  !online ||
                                  clientStatus?.preparation.status === "running"
                                }
                                onClick={() => act("clients/prepare")}
                              >
                                {clientStatus?.preparation.status === "running"
                                  ? "Preparing RGB client…"
                                  : "Prepare RGB client"}
                              </button>
                              <span role="status">
                                {clientStatus?.preparation.error ??
                                  clientStatus?.reason ??
                                  "Checking RGB client…"}
                              </span>
                            </div>
                          )}
                      </div>
                    </div>
                    {previewRun ? (
                      <button
                        className="secondary"
                        disabled={busy}
                        onClick={() => act(`runs/${previewRun.id}/cancel`)}
                      >
                        <Square size={14} /> Stop preview
                      </button>
                    ) : (
                      <button
                        className="primary"
                        disabled={
                          busy ||
                          !online ||
                          serverStatus !== "running" ||
                          (previewBackend === "fabric" && !clientStatus?.ready)
                        }
                        onClick={() =>
                          act("phase0/preview", { backend: previewBackend })
                        }
                      >
                        <Play size={14} /> {busy ? "Starting…" : "Run preview"}
                      </button>
                    )}
                  </div>
                  {previewRun && !previewAgent && (
                    <p className="notice" role="status">
                      Connecting the preview agent…
                    </p>
                  )}
                  {previewRun && previewAgent && (
                    <AgentDetails
                      key={previewRun.id}
                      runId={previewRun.id}
                      username={previewAgent.username}
                      embedded
                    />
                  )}
                </section>
              )}
              {trainingStage && <PlannedTrainingStage id={trainingStage} />}
            </>
          )}
          {view === "overview" && (
            <Overview
              serverCount={serverCount}
              mining={mining.data}
              data={data}
              selected={selected}
              setSelected={setSelected}
              focus={focus}
              metrics={metrics}
              online={online}
              busy={busy}
              newRun={() => newRun()}
              act={act}
            >
              {selected && focus && (
                <section className="panel detail">
                  <div className="panel-heading">
                    <div>
                      <h3>
                        {focus.spec.stage.replaceAll("_", " ")}{" "}
                        <span className="mono">{focus.id.slice(0, 8)}</span>
                      </h3>
                      <p>
                        {focus.spec.component} · seed {focus.spec.seed} ·{" "}
                        {focus.spec.tickMs}ms cadence ·{" "}
                        <Badge status={focus.status} />
                      </p>
                    </div>
                    <Link
                      className="secondary"
                      href={`/?view=server&run=${focus.id}${mining.configured && secondaryPhase(focus.spec.skill?.network.slice(0,2) ?? "") ? "&server=3c" : ""}`}
                    >
                      View logs <ArrowUpRight size={14} />
                    </Link>
                    <button
                      aria-label="Close run details"
                      onClick={() => setSelected("")}
                    >
                      <X size={18} />
                    </button>
                  </div>
                  {focus.error && (
                    <div className="notice error">{focus.error}</div>
                  )}
                  <PlaybackControls
                    key={focus.id}
                    run={focus}
                    act={async (path, body) => {
                      const result = await act(path, body);
                      if (result?.id === focus.id)
                        setDetail((previous) =>
                          previous ? { ...previous, run: result } : previous,
                        );
                      return result;
                    }}
                    busy={busy}
                    online={online}
                  />
                  {focus.spec.mode === "minecraft" &&
                    active.includes(focus.status) && (
                      <div className="notice">
                        <div>
                          Join Minecraft as ChilledVibe, then select an agent to
                          watch.
                        </div>
                        <div className="agent-watch-list">
                          {(data?.agents ?? [])
                            .filter((agent) => agent.runId === focus.id)
                            .map((agent) => (
                              <button
                                key={agent.id}
                                className="run-link"
                                disabled={
                                  busy ||
                                  !online ||
                                  !["active", "paused"].includes(agent.status)
                                }
                                onClick={() =>
                                  void act(`runs/${focus.id}/watch`, {
                                    username: agent.username,
                                  })
                                }
                              >
                                Watch {agent.username} · {agent.status}
                              </button>
                            ))}
                        </div>
                      </div>
                    )}
                  {focus.world && (
                    <div className="notice">
                      World: <code>{focus.world.levelName}</code> ·{" "}
                      {focus.world.settings.type} · seed{" "}
                      {focus.world.settings.seed || "unrecorded"}
                    </div>
                  )}
                  {focus.spec.rules && (
                    <div className="notice">
                      Rules: inventory on death{" "}
                      {focus.spec.rules.keepInventory ? "kept" : "dropped"} ·
                      hunger loss {focus.spec.rules.noHungerLoss ? "off" : "on"}{" "}
                      · creeper block damage{" "}
                      {focus.spec.rules.creeperBlockDamage ? "world" : "off"} ·
                      difficulty {focus.spec.rules.difficulty}. Full rules are
                      recorded in config.json.
                    </div>
                  )}
                  {focus.spec.setup && (
                    <div className="notice">
                      Starting setup: {focus.spec.setup.items.length} configured
                      slots ·{" "}
                      {focus.spec.setup.applyEachEpisode
                        ? "each episode"
                        : "once per run"}{" "}
                      ·{" "}
                      {focus.spec.setup.items
                        .map(
                          (item) =>
                            `${item.item.replace("minecraft:", "")} ×${item.count}`,
                        )
                        .join(", ") || "empty inventory"}
                    </div>
                  )}
                  {focus.spec.arena && (
                    <p className="world-help">
                      Training arena: {focus.spec.arena.blueprint.width} ×{" "}
                      {focus.spec.arena.blueprint.depth} ×{" "}
                      {focus.spec.arena.blueprint.height} interior ·{" "}
                      {focus.spec.arena.layout === "shared"
                        ? "shared"
                        : "one cell per agent"}{" "}
                      ·{" "}
                      {focus.spec.arena.resetEachEpisode
                        ? "rebuild each episode"
                        : "build once"}{" "}
                      · origin {focus.spec.arena.origin.x},{" "}
                      {focus.spec.arena.origin.y}, {focus.spec.arena.origin.z}.
                      Full blueprint is saved in config.json.
                    </p>
                  )}
                  <div className="chart-grid">
                    <div>
                      <h3>Mean cumulative reward</h3>
                      <Chart
                        data={
                          metrics as unknown as Array<Record<string, number>>
                        }
                        field="reward"
                        label="Reward"
                      />
                    </div>
                    <div>
                      <h3>Worker memory (MB)</h3>
                      <Chart
                        data={
                          metrics as unknown as Array<Record<string, number>>
                        }
                        field="workerMemoryMb"
                        color="#e8b875"
                        label="Worker memory MB"
                      />
                    </div>
                  </div>
                  <div className="artifacts">
                    {[
                      "config.json",
                      "metrics.jsonl",
                      "episodes.jsonl",
                      ...(focus.status === "completed"
                        ? ["checkpoint.json"]
                        : []),
                    ].map((name) => (
                      <a
                        key={name}
                        href={`/api/control/runs/${focus.id}/artifacts/${name}`}
                      >
                        <Download size={14} />
                        {name}
                      </a>
                    ))}
                  </div>
                </section>
              )}
            </Overview>
          )}
          {view === "agents" && (
            <AgentFleet
              serverCount={serverCount}
              agents={agents}
              data={data}
              online={online}
              busy={busy}
              act={act}
              newRun={() => newRun()}
            />
          )}
          {view === "server" && (
            <ServerDashboard
              key={String(useMining)}
              mining={useMining}
              data={data}
              online={online}
              busy={busy}
              canStartServer={canStartServer}
              act={act}
              scope={selected || (minecraftLogs ? "minecraft" : "all")}
              runLogs={
                detailFailed
                  ? null
                  : detail?.run.id === selected
                    ? detail.logs
                    : undefined
              }
            />
          )}
          {view === "architecture" && (
            <ArchitectureExplorer
              runs={data?.runs ?? []}
              metrics={data?.metrics ?? []}
              online={online}
            />
          )}
          {view === "datasets" && <Datasets online={online} />}
          {view === "simulate" && <Simulate online={online} runs={runs} agents={data?.agents ?? []} />}
          {view === "data-science" && <DataScience />}
          {view === "progress" && (
            <Progress runs={data?.runs ?? []} online={online} />
          )}
          <footer>
            <span>
              <MinecraftIcon name="grass_block" size={18} /> MLCraft
            </span>
            <span>Local orchestration. Room to grow.</span>
            <span>Telemetry refreshes every 2 seconds</span>
          </footer>
        </div>
      </main>
      {modal && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) closeRunDialog();
          }}
        >
          <section
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="run-title"
            onKeyDown={(e) => {
              if (e.key === "Escape" && !busy) closeRunDialog();
            }}
          >
            <div className="panel-heading">
              <div>
                <div className="eyebrow">NEW EXPERIMENT</div>
                <h2 id="run-title">Configure a training run</h2>
              </div>
              <button aria-label="Close dialog" onClick={() => closeRunDialog()}>
                <X size={20} />
              </button>
            </div>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const result = await act("runs", spec);
                if (result) {
                  closeRunDialog();
                  setSelected(result.id);
                  setView("overview");
                }
              }}
            >
              <div className="form-grid">
                <label>
                  Training stage
                  <select
                    autoFocus
                    value={spec.stage}
                    onChange={(e) =>
                      setSpec({ ...spec, stage: e.target.value as StageId })
                    }
                  >
                    {(data?.stages ?? []).filter(s=>s.id!=="skill").map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Environment
                  <select
                    value={spec.mode}
                    onChange={(e) =>
                      setSpec({
                        ...spec,
                        mode: e.target.value as RunSpec["mode"],
                        backend: undefined,
                      })
                    }
                  >
                    <option value="simulator">
                      Simulator · no visible Minecraft agents
                    </option>
                    <option value="minecraft">
                      Minecraft · live connection
                    </option>
                  </select>
                </label>
                <label className="full">
                  Component
                  <select
                    value={spec.component}
                    onChange={(e) =>
                      setSpec({
                        ...spec,
                        component: e.target.value as RunSpec["component"],
                      })
                    }
                  >
                    <option value="pipeline">
                      Full pipeline · environment + policy + trainer
                    </option>
                    <option value="environment">
                      Environment connectivity check
                    </option>
                    <option value="evaluation">
                      Evaluation · policy without trainer updates
                    </option>
                  </select>
                </label>
                {(
                  [
                    {
                      key: "agents",
                      label: "Agents",
                      min: 1,
                      max: data?.capacity.maxAgents ?? 64,
                    },
                    {
                      key: "episodes",
                      label: "Generations (episodes)",
                      min: 1,
                      max: 100000,
                    },
                    {
                      key: "tickMs",
                      label: "Base step interval (ms)",
                      min: 20,
                      max: 5000,
                    },
                    {
                      key: "seed",
                      label: "Random seed",
                      min: 0,
                      max: 2147483647,
                    },
                  ] as const
                ).map((f) => (
                  <label key={f.key}>
                    {f.label}
                    <input
                      type="number"
                      required
                      min={f.min}
                      max={f.max}
                      value={spec[f.key]}
                      onChange={(e) =>
                        setSpec({ ...spec, [f.key]: Number(e.target.value) })
                      }
                    />
                  </label>
                ))}
              </div>
              <PlaybackSetup value={spec} onChange={setSpec} />
              <BackendSelector
                mode={spec.mode}
                value={spec.backend}
                inputs={spec.inputs}
                onChange={(backend) => {
                  const inputs = structuredClone(spec.inputs ?? defaultInputs);
                  if (backend === "fabric")
                    inputs.channels["vision.rgb"].enabled = true;
                  setSpec({
                    ...spec,
                    backend,
                    inputs,
                    ...(backend === "fabric" ? { agents: 1 } : {}),
                  });
                }}
              />
              {spec.backend === "fabric" && (
                <FabricSettings
                  value={spec.render}
                  onChange={(render) => setSpec({ ...spec, render })}
                  act={act}
                />
              )}
              <InputEditor
                value={spec.inputs}
                onChange={(inputs) => setSpec({ ...spec, inputs })}
              />
              <TrainingRulesEditor
                value={spec.rules}
                onChange={(rules) => setSpec({ ...spec, rules })}
                minecraft={spec.mode === "minecraft"}
              />
              <section className="setup-run">
                <h3>Starting inventory and agent state</h3>
                <AgentSetupEditor
                  value={spec.setup}
                  onChange={(setup) => setSpec({ ...spec, setup })}
                  act={act}
                  online={online}
                  idPrefix="run-setup"
                />
              </section>
              <div className="notice">
                {spec.mode === "simulator"
                  ? "Simulator checks lifecycle and telemetry. No Minecraft connection or AI learning."
                  : "Spawns real players on the managed Minecraft server. Each generation restores the starting state and position by default; arenas can also restore blocks, containers and mobs. Watch agents as ChilledVibe. Policies remain idle until implemented."}
              </div>
              <section className="setup-run">
                <h3>Training arena and structures</h3>
                <ArenaEditor
                  value={spec.arena}
                  onChange={(arena) =>
                    setSpec({
                      ...spec,
                      arena,
                      ...(arena
                        ? {
                            mode: "minecraft" as const,
                            backend:
                              spec.mode === "minecraft"
                                ? spec.backend
                                : undefined,
                          }
                        : {}),
                    })
                  }
                  act={act}
                  online={online}
                  idPrefix="run-arena"
                  agents={spec.agents}
                />
              </section>
              {spec.arena && (
                <div className="notice">
                  Arena configuration is copied into this run. Preset edits will
                  not change queued experiments. Requires the managed server
                  with arena support ready.
                </div>
              )}
              {error && (
                <p className="error-text" role="alert">
                  {error}
                </p>
              )}
              <div className="modal-footer">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => closeRunDialog()}
                >
                  Cancel
                </button>
                <button className="primary" disabled={busy || !online}>
                  <Play size={15} />
                  {busy ? "Starting…" : "Queue run"}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
      {minimapOpen && (
        <AgentMinimap
          runs={runs}
          agents={
            online && (serverStatus === "running" || (fleetView && !!serverCount))
              ? agents.filter(
                  (agent) =>
                    runs.find((run) => run.id === agent.runId)?.spec.mode ===
                    "minecraft",
                )
              : []
          }
          onClose={() => setMinimapOpen(false)}
        />
      )}
    </div>
  );
}
