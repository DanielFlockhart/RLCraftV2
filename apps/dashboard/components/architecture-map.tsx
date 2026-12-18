"use client";

import { isCurriculum } from "../../../packages/core/src/curriculum";

import { Fragment, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  Activity,
  Backpack,
  Blocks,
  Camera,
  Database,
  Layers3,
  ArrowRight,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ChevronDown,
  Target,
  ArrowUp,
  Map as MapIcon,
  Workflow,
  ArrowUpRight,
  CircleDashed,
  Info,
  RefreshCcw,
  ScanEye,
  Search,
  Waypoints,
  X,
} from "lucide-react";
import { memoryFlow } from "../lib/memory-flow";
import {
  matchesPhase,
  previousStageNames,
  sections,
  stageCode,
  trainingGroups,
  trainingStages,
  type TrainingStageId,
} from "../lib/training-stages";
import {
  components,
  isTrainer,
  type ComponentId,
  type Progress,
} from "../lib/training-progress";
import { MinecraftIcon } from "./minecraft-icon";
import { Status, metricText } from "./training-indicators";
import styles from "./architecture-map.module.css";
import { RotationControls, useRotation } from "./rotation-controls";
import type {
  RotationPhase,
  RotationStatus,
} from "../../../packages/core/src/training-rotation";

const loopSteps = new Set<TrainingStageId>([
  "phase9",
  "phase10",
  "phase11",
  "phase12",
]);

const names: Partial<Record<TrainingStageId, string>> = {
  phase1b: "State representations",
  phase1d: "Goal prediction with partial data",
};

const filters = ["All", "Available", "Planned"] as const;
type Filter = (typeof filters)[number];
type Stage = (typeof trainingStages)[number];
const mapStages = trainingStages.filter((stage) => stage.id !== "phase0");
const available = (stage: Stage) => isTrainer(stage.id);
const availableCount = mapStages.filter(available).length;
const counts = {
  All: mapStages.length,
  Available: availableCount,
  Planned: mapStages.length - availableCount,
};

type MapProps = {
  rotation?: RotationStatus;
  progressFor: (id: ComponentId) => Progress;
  onInspect: (id: TrainingStageId) => void;
};

function Branch({ fork }: { fork: boolean }) {
  return (
    <div className={styles.connector} data-fork={fork}>
      <span />
      <small>
        {fork
          ? "Observations & optional learned features"
          : "Goals, plan & observations"}
      </small>
    </div>
  );
}

function StageNode({
  stage,
  rotation,
  progressFor,
  onInspect,
  children,
}: MapProps & { stage: Stage; children?: ReactNode }) {
  const progress = isTrainer(stage.id) ? progressFor(stage.id) : undefined;
  const flow = memoryFlow(stage.id);
  const code = stage.id.slice(5).toUpperCase() as RotationPhase;
  const current = rotation?.current.find((item) => item.phase === code);
  const phaseStatus =
    current?.status === "training" ? undefined : current?.status;
  const saved = rotation?.saved[code];
  const queued = rotation?.state !== "stopped" && rotation?.next.includes(code);
  const lessons = progress?.lessons;
  const metric = lessons
    ? {
        label: lessons.value
          ? `${lessons.value} lessons qualified`
          : lessons.label,
        rate: lessons.rate,
      }
    : progress?.metric;
  const performance =
    lessons && progress.metric?.label !== lessons.label
      ? progress.metric
      : undefined;
  const name = isTrainer(stage.id)
    ? components[stage.id][0]
    : (names[stage.id] ?? stage.name);
  return (
    <div
      className={styles.node}
      data-rotating={current?.status === "training"}
      data-status={progress?.status ?? "planned"}
    >
      <Link
        prefetch={false}
        href={`/?view=training&stage=${stage.id}`}
        title={`${stage.code} · ${stage.name}`}
        className={styles.link}
      >
        <div className={styles.title}>
          <MinecraftIcon name={stage.icon} size={22} />
          <span>{stage.code}</span>
          <strong>{name}</strong>
          {available(stage) ? (
            <ArrowUpRight size={14} />
          ) : (
            <CircleDashed aria-label="Planned" size={13} />
          )}
        </div>
        {progress && (
          <>
            <div className={styles.detail}>
              <Status progress={progress} />
              <span>{progress.detail}</span>
            </div>
            {(saved || queued || phaseStatus) && (
              <div className={styles.rotationNote}>
                {phaseStatus ? <b>{phaseStatus}</b> : queued && <b>Up next</b>}
                {saved && (
                  <time
                    title={new Date(saved).toLocaleString()}
                    dateTime={new Date(saved).toISOString()}
                  >
                    Saved{" "}
                    {new Date(saved).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                )}
              </div>
            )}
            {performance && (
              <div className={styles.detail}>
                <span>{performance.label}</span>
                <span>{metricText(performance)}</span>
              </div>
            )}
            {metric && (
              <>
                <div className={styles.result} data-lessons={!!lessons}>
                  <span>{metric.label}</span>
                  <strong>{metricText(metric)}</strong>
                </div>
                <div className={styles.track} aria-hidden="true">
                  <span
                    style={{
                      width:
                        Math.max(0, Math.min(100, metric.rate * 100)) + "%",
                    }}
                  />
                </div>
              </>
            )}
          </>
        )}
      </Link>
      {flow && (
        <button
          className={styles.flowPreview}
          onClick={() => onInspect(stage.id)}
          aria-haspopup="dialog"
          aria-label={`Trace ${stage.name} results`}
        >
          {flow.uses.length ? flow.uses.map(({ result, targets }) => (
            <span key={result}>
              {result} <ArrowRight size={12} />
              <b>{targets.map(stageCode).join(" · ")}</b>
            </span>
          )) : <span>Frontiers <ArrowRight size={12} /><b>Map &amp; simulation</b></span>}
        </button>
      )}
      <button
        className={styles.inspect}
        onClick={() => onInspect(stage.id)}
        aria-haspopup="dialog"
        aria-label={`Inspect ${name}`}
        title="Inspect component"
      >
        <Info size={15} />
      </button>
      {children}
    </div>
  );
}

function TrainingLoop({
  stages,
  children,
  ...props
}: MapProps & {
  stages: Stage[];
  children: ReactNode;
}) {
  if (!stages.length) return children;
  const groups = stages.filter((s) => s.phase === 9 && s.id !== "phase9");
  const partners = stages.filter(
    (s) => loopSteps.has(s.id) && s.id !== "phase11",
  );
  const detector = stages.find((s) => s.id === "phase11");
  const linked = !!detector && (!!children || partners.length > 0);
  const showLearningPath = partners.some((stage) => stage.id === "phase10");
  const complete =
    stages.filter((s) => loopSteps.has(s.id)).length === loopSteps.size;
  return (
    <section
      id="training-loop"
      className={styles.training}
      aria-label="Training loop"
      data-connected={complete && !!children}
    >
      <header>
        <h2>
          <RefreshCcw size={19} /> Training loop
        </h2>
        {children && partners.length > 0 ? (
          <a href="#training-steps">
            Phases 9–12 <ArrowDown size={13} />
          </a>
        ) : (
          <span>Phases 9–12</span>
        )}
        {complete && children && (
          <ArrowLeft
            className={styles.returnArrow}
            size={18}
            aria-hidden="true"
          />
        )}
      </header>
      <div className={styles.trainingPath} data-feedback={linked}>
        {children}
        {partners.length > 0 && (
          <div id="training-steps" className={styles.cycle}>
            {partners.map((stage, index) => (
              <div
                key={stage.id}
                className={styles.cycleStep}
                data-phase={stage.phase}
              >
                {index > 0 && showLearningPath && (
                  <ArrowDown size={18} aria-hidden="true" />
                )}
                <StageNode {...props} stage={stage}>
                  {stage.id === "phase9" && groups.length > 0 && (
                    <section
                      className={styles.lessonGrid}
                      aria-label="Curriculum stages"
                    >
                      {groups.map((group) => (
                        <StageNode key={group.id} {...props} stage={group} />
                      ))}
                    </section>
                  )}
                </StageNode>
              </div>
            ))}
          </div>
        )}
        {detector && (
          <aside className={styles.detection} aria-label={detector.name}>
            <StageNode {...props} stage={detector} />
          </aside>
        )}
      </div>
      {complete && children && (
        <div className={styles.returnPath}>
          <a href="#training-loop">
            Back to components <ArrowUp size={14} />
          </a>
        </div>
      )}
    </section>
  );
}

const descriptions: Record<number, string> = {
  2: "Identify and compare possible goals",
  3: "Predict the outcome of actions",
  4: "Break goals into steps and revise plans",
  5: "Map the world and find routes",
  6: "Store and recall past experiences",
};

type GroupedSection = typeof sections.goals | typeof sections.memory;

function PhasePanel({
  section,
  groups,
  searching,
  ...props
}: MapProps & {
  section: GroupedSection;
  groups: typeof trainingGroups;
  searching: boolean;
}) {
  const memory = section === sections.memory;
  const Icon = memory ? MapIcon : Target;
  return (
    <section
      id={memory ? "memory-planning" : "goals-planning"}
      aria-label={section.name}
      className={styles.trackPanel}
      data-tone={memory ? "purple" : "yellow"}
    >
      <h2>
        <Icon size={19} />
        {section.name}
        <span>{section.label}</span>
      </h2>
      {!memory && (
        <div className={styles.memoryGuide}>
          <details>
            <summary>How goals become actions</summary>
            <p>Choose one of five goal models. The planner expands the objective, compares predicted outcomes and passes ranked steps to skill arbitration.</p>
            <p>Verified results update Memory and guide replanning. Predictions and learned ranking share a checkpoint with Memory. Select a result arrow to trace it.</p>
          </details>
        </div>
      )}
      {memory && (
        <div className={styles.memoryGuide}>
          <p>Expand a phase and select a result arrow to see where the data goes.</p>
          <details>
            <summary>What needs training?</summary>
            <p>Mapping, storage and consolidation work automatically. One shared model trains spatial encoding (5F) and fusion (6F), and adds learned features to working memory (6A) and retrieval (6D).</p>
            <p>Start with a synthetic dataset on CPU. Recorded and hybrid training need verified examples from at least four world generations. Observation alone does not record attempts.</p>
            <Link href="/?view=training&stage=phase5f">Open shared training <ArrowUpRight size={13} /></Link>
          </details>
        </div>
      )}
      {groups.map(({ phase, name, stages }) => (
        <details
          key={phase + String(searching)}
          className={styles.phaseGroup}
          open={searching}
        >
          <summary>
            <span>Phase {phase}</span>
            <div>
              <strong>{name}</strong>
              <p>{descriptions[phase]}</p>
            </div>
            <small>
              {stages.length} {stages.length === 1 ? "stage" : "stages"}
            </small>
            <ChevronDown size={16} />
          </summary>
          <div className={styles.nodes}>
            {stages.map((stage) => (
              <StageNode key={stage.id} stage={stage} {...props} />
            ))}
          </div>
        </details>
      ))}
    </section>
  );
}

function InputMap({
  stages,
  recordedWorlds,
  recordingRuns,
  collectionStatus,
  ...props
}: MapProps & {
  stages: Stage[];
  recordedWorlds?: number;
  recordingRuns?: number;
  collectionStatus?: import("./use-training-history").CollectionStatus;
}) {
  function node(code: string) {
    const stage = stages.find((s) => s.code === code);
    return stage ? <StageNode stage={stage} {...props} /> : null;
  }
  const lanes = [
    { Icon: Camera, title: "First-person vision", codes: ["1A", "1B"] },
    { Icon: Blocks, title: "Surroundings", codes: ["1C", "1D"] },
    { Icon: Backpack, title: "Player state", codes: ["1E"] },
  ].filter((lane) => stages.some((s) => lane.codes.includes(s.code)));
  const fusion = stages.some((s) => ["1F", "1H"].includes(s.code));
  const goal = node("1G");
  const scene = collectionStatus?.collections?.[0];
  const queue = collectionStatus?.queue;
  return (
    <div className={styles.inputMap}>
      <div className={styles.capture}>
        <div>
          <Database size={16} />
          <strong>Observation collection</strong>
        </div>
        {scene ? (
          <span aria-live="polite">
            {scene.status} · {scene.frames.toLocaleString("en-GB")} /{" "}
            {scene.target.toLocaleString("en-GB")} frames ·{" "}
            {scene.masks.toLocaleString("en-GB")} masks · {scene.sources.length}{" "}
            / {scene.worlds} worlds
          </span>
        ) : (
          <span>
            {recordedWorlds === undefined
              ? "Recording history unknown"
              : recordedWorlds +
                " world generation" +
                (recordedWorlds === 1 ? "" : "s") +
                " · 3 required"}
          </span>
        )}
        {queue && (
          <span>
            Queue {queue.status} ·{" "}
            {queue.steps.filter((s) => s.status === "completed").length} /{" "}
            {queue.steps.length} jobs
          </span>
        )}
        {recordingRuns !== undefined && (!scene || recordingRuns > 0) && (
          <span>
            {recordingRuns
              ? recordingRuns +
                (recordingRuns === 1 ? " run recording" : " runs recording")
              : "Run recording off"}
          </span>
        )}
        <Link href="/?view=datasets#phase-one" prefetch={false}>
          Track datasets <ArrowUpRight size={14} />
        </Link>
        <Link
          href="/?view=training&stage=phase2d#observations"
          prefetch={false}
        >
          Collect observations <ArrowUpRight size={14} />
        </Link>
      </div>
      {scene && (
        <progress
          aria-label="Observation collection"
          className={styles.collectionProgress}
          value={scene.frames}
          max={scene.target}
        />
      )}
      {lanes.length > 0 && (
        <div className={styles.inputLanes}>
          {lanes.map(({ Icon, title, codes }) => (
            <section key={title} aria-label={title}>
              <h3>
                <Icon size={15} />
                {title}
              </h3>
              {codes.map((code) => (
                <Fragment key={code}>{node(code)}</Fragment>
              ))}
              {codes.includes("1E") && (
                <div className={styles.direct}>
                  <Activity size={16} />
                  <div>
                    <strong>Direct player inputs</strong>
                    <span>Pose, health and hunger when enabled</span>
                  </div>
                </div>
              )}
            </section>
          ))}
        </div>
      )}
      {fusion && (
        <>
          <div className={styles.join}>
            <span />
            Available observations · optional encoder reuse
            <span />
          </div>
          <div className={styles.integration}>
            {node("1H")}
            {node("1F")}
          </div>
          <div className={styles.stateOutput}>
            <Layers3 size={17} />
            <strong>Shared decision state</strong>
            <span>
              Exact player state + optional perception and memory features
            </span>
          </div>
        </>
      )}
      {goal && (
        <div className={styles.goalBranch}>
          <div>
            <Target size={16} />
            Progression examples
          </div>
          <ArrowRight size={16} />
          {goal}
          <ArrowRight size={16} />
          <span>Goal prediction</span>
        </div>
      )}
    </div>
  );
}

export function ArchitectureMap({
  recordedWorlds,
  recordingRuns,
  collectionStatus,
  ...props
}: MapProps & {
  recordedWorlds?: number;
  recordingRuns?: number;
  collectionStatus?: import("./use-training-history").CollectionStatus;
}) {
  const rotation = useRotation();
  const [filter, setFilter] = useState<Filter>("All");
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const filtered = filter !== "All" || !!query;
  const showSimulate =
    filter !== "Planned" &&
    "simulate survival complete minecraft trained random agents".includes(
      query,
    );
  function matches(stage: Stage, title: string) {
    if (filter !== "All" && available(stage) !== (filter === "Available"))
      return false;
    const phaseMatch = matchesPhase(stage, query);
    if (phaseMatch !== undefined) return phaseMatch;
    return [
      title,
      "Phase " + stage.code,
      stage.name,
      stage.phase === 1
        ? stage.description + " " + stage.inputs + " observation collection"
        : "",
      stage.phase === 7 ? "neural skill classifier arbitration" : "",
      names[stage.id],
      previousStageNames(stage),
      stage.phase === 8 ? "Generalist training" : "",
      isTrainer(stage.id) ? components[stage.id].join(" ") : "",
    ].some((text) => text?.toLowerCase().includes(query));
  }
  function groupedPanel(section: GroupedSection) {
    const groups = trainingGroups
      .filter((group) => group.section === section)
      .map((group) => ({
        ...group,
        stages: group.stages.filter((stage) =>
          matches(stage, section.name + " " + group.name),
        ),
      }))
      .filter((group) => group.stages.length > 0);
    return groups.length ? (
      <PhasePanel
        section={section}
        groups={groups}
        searching={!!query}
        {...props}
      />
    ) : null;
  }
  const training = trainingStages.filter(
    (stage) =>
      (loopSteps.has(stage.id) || isCurriculum(stage.id)) &&
      matches(
        stage,
        "Training loop Learning loop " +
          (stage.phase === 9 ? "Curriculum integration " : "") +
          stage.description,
      ),
  );
  // Keep matching lessons inside their parent, even for a lesson-only search.
  if (
    training.some((stage) => stage.phase === 9) &&
    !training.some((stage) => stage.id === "phase9")
  ) {
    training.unshift(trainingStages.find((stage) => stage.id === "phase9")!);
  }
  function panel(
    section:
      | typeof sections.inputs
      | typeof sections.skills
      | typeof sections.arbitration,
    Icon: typeof ScanEye,
    tone: string,
  ) {
    const group = trainingGroups.find((group) => group.section === section)!;
    const stages = group.stages.filter((stage) => matches(stage, section.name));
    if (!stages.length) return null;
    const skills = section === sections.skills;
    return (
      <section
        className={styles.trackPanel}
        data-tone={tone}
        data-phase={group.phase}
        aria-label={section.name}
      >
        <h2>
          <Icon size={19} />
          {section.name}
          <span>{section.label}</span>
        </h2>
        {skills && <RotationControls {...rotation} />}
        {section === sections.inputs ? (
          <InputMap
            stages={stages}
            recordedWorlds={recordedWorlds}
            recordingRuns={recordingRuns}
            collectionStatus={collectionStatus}
            {...props}
          />
        ) : (
          <div className={styles.nodes}>
            {stages.map((stage) => (
              <StageNode
                key={stage.id}
                stage={stage}
                {...props}
                rotation={skills ? rotation.status : undefined}
              />
            ))}
          </div>
        )}
      </section>
    );
  }
  const inputs = panel(sections.inputs, ScanEye, "mint");
  const goals = groupedPanel(sections.goals);
  const memory = groupedPanel(sections.memory);
  const arbitration = panel(sections.arbitration, Workflow, "pink");
  const skills = panel(sections.skills, Waypoints, "amber");
  const showMap = !!(inputs || goals || memory || arbitration || skills);
  return (
    <div className={styles.page}>
      <header className={styles.heading}>
        <div>
          <h1>Agent architecture</h1>
          {memory && (
            <a className={styles.memoryJump} href="#memory-planning">
              {sections.memory.name} <ArrowDown size={13} />
            </a>
          )}
        </div>
        <Link href="/?view=training" className="secondary">
          Training overview <ArrowUpRight size={15} />
        </Link>
      </header>
      <div className={styles.tools}>
        <div
          className={styles.filters}
          role="group"
          aria-label="Component availability"
        >
          {filters.map((option) => (
            <button
              key={option}
              aria-pressed={option === filter}
              onClick={() => setFilter(option)}
            >
              {option === "Planned" && <CircleDashed size={13} />}
              {option} <span>{counts[option]}</span>
            </button>
          ))}
        </div>
        <div className={styles.search}>
          <Search size={16} />
          <input
            aria-label="Search components"
            placeholder="Search components…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <button aria-label="Clear search" onClick={() => setSearch("")}>
              <X size={15} />
            </button>
          )}
        </div>
      </div>
      {!showMap && !training.length && !showSimulate ? (
        <p className={styles.empty}>
          No matching components.{" "}
          <button
            onClick={() => {
              setFilter("All");
              setSearch("");
            }}
          >
            Reset filters
          </button>
        </p>
      ) : (
        <TrainingLoop stages={training} {...props}>
          {showMap && (
            <div className={styles.flow} data-filtered={filtered}>
              <div className={styles.levels}>
                {inputs}
                {!filtered && <Branch fork />}
                {(goals || memory) && (
                  <div
                    className={styles.level}
                    data-parallel={!!goals && !!memory}
                  >
                    {goals}
                    {!filtered && (
                      <div
                        className={styles.exchange}
                        title="Memory informs planning and records outcomes"
                      >
                        <ArrowLeftRight
                          size={21}
                          aria-label="Memory informs planning and records outcomes"
                        />
                      </div>
                    )}
                    {memory}
                  </div>
                )}
                {!filtered && <Branch fork={false} />}
                {arbitration && (
                  <div className={styles.level}>{arbitration}</div>
                )}
                {!filtered && (
                  <div className={styles.straight}>
                    <ArrowDown size={17} /> Highest-ranked available skill
                  </div>
                )}
                {skills}
              </div>
            </div>
          )}
        </TrainingLoop>
      )}
      {showSimulate && (
        <Link className={styles.simulate} href="/?view=training&stage=simulate">
          <MinecraftIcon name="ender_eye" size={25} />
          <strong>Simulate</strong>
          <ArrowUpRight size={17} />
        </Link>
      )}
    </div>
  );
}
