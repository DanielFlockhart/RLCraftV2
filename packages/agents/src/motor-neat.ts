import { neatActions, actionIndex, type NeatAction } from "../../core/src/neat-actions.js";
import { skillRebatchEpisode } from "../../core/src/motor.js";
import {NeatPolicy,NeatTrainer} from "./neat-runtime.js";
import {stageSchema,stageFeatures,additionalFeatures,additionalSensors} from "./skill-policy.js";
import type {
  Action,
  ModelInspection,
  PolicyObservation,
  RunSpec,
  Transition,
} from "@mlcraft/core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  MOTOR_TRIALS_PER_EVOLUTION,
  motorTrialPlan,
} from "../../core/src/motor.js";
import {
  clamp,
  NeatPopulation,
  SPECIES_STAGNATION_GENERATIONS,

  upgradeNeatSchema, validGenome,
} from "./neat-learning.js";
import { motorBehaviorNiche, MotorTrialBehavior, type MotorBehavior } from "./motor-diversity.js";

import { combatBudget, combatSpeciesTarget } from "./neat-diversity.js";
import { screenSlot, skillSessionName, networkPhase, skillGeneralistIds } from "../../core/src/phase3.js";
import { skillFeatures, skillSensors, skillSignals } from "./skill-policy.js";
const inputNames = [
  "target_dx",
  "target_dy",
  "target_dz",
  "velocity_x",
  "velocity_y",
  "velocity_z",
  "yaw",
  "pitch",
  "on_ground",
  "depth_left",
  "depth_ahead",
  "depth_right",
  "yaw_cos",
  "target_forward",
  "target_right",
  "target_horizontal_distance",
  "velocity_forward",
  "velocity_right",
  "depth_low_left",
  "depth_low_ahead",
  "depth_low_right",
  "depth_high_ahead",
  "depth_valid_ahead",
  "in_water",
  "collided_horizontally",
  "collided_vertically",
  "jump_ticks",
];
const interactionInputNames = [
  ...inputNames,
  "interaction_target_tier",
  "interaction_weak_tool_tier",
  "interaction_strong_tool_tier",
];

const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export function motorFeatures(observation: PolicyObservation): number[] {
  const pose = observation.inputs.channels["self.pose"]?.data as
    Record<string, any> | undefined;
  const velocity = pose?.velocity ?? {};
  const physics = observation.inputs.channels["self.physics"]?.data as
    Record<string, any> | undefined;
  const geometry = observation.inputs.channels["vision.geometry"]?.data as
    Record<string, any> | undefined;
  const depth = Array.isArray(geometry?.depth) ? geometry.depth : [];
  const width = number(geometry?.width),
    height = number(geometry?.height);
  const sampleDepth = (column: number, row = 0.5) =>
    width > 0 && height > 0
      ? clamp(
          number(
            depth[
              Math.floor(row * (height - 1)) * width + Math.floor(column * (width - 1))
            ],
          ) / Math.max(1, number(geometry?.distance)),
          0,
          1,
        )
      : 0;
  const target = observation.motor ?? { targetDx: 0, targetDy: 0, targetDz: 0 };
  const yaw = number(pose?.yaw);
  const sinYaw = Math.sin(yaw), cosYaw = Math.cos(yaw);
  const targetForward = -target.targetDx * sinYaw - target.targetDz * cosYaw;
  const targetRight = target.targetDx * cosYaw - target.targetDz * sinYaw;
  const velocityForward = -number(velocity.x) * sinYaw - number(velocity.z) * cosYaw;
  const velocityRight = number(velocity.x) * cosYaw - number(velocity.z) * sinYaw;
  const center = Math.floor(0.5 * (height - 1)) * width + Math.floor(0.5 * (width - 1));
  return [
    clamp(target.targetDx / 24, -1, 1),
    clamp(target.targetDy / 8, -1, 1),
    clamp(target.targetDz / 24, -1, 1),
    clamp(number(velocity.x), -1, 1),
    clamp(number(velocity.y), -1, 1),
    clamp(number(velocity.z), -1, 1),
    sinYaw,
    clamp(number(pose?.pitch) / (Math.PI / 2), -1, 1),
    pose?.onGround ? 1 : 0,
    sampleDepth(0.25),
    sampleDepth(0.5),
    sampleDepth(0.75),
    cosYaw,
    clamp(targetForward / 24, -1, 1),
    clamp(targetRight / 24, -1, 1),
    clamp(Math.hypot(target.targetDx, target.targetDz) / 32, 0, 1),
    clamp(velocityForward, -1, 1),
    clamp(velocityRight, -1, 1),
    sampleDepth(0.25, 0.8),
    sampleDepth(0.5, 0.8),
    sampleDepth(0.75, 0.8),
    sampleDepth(0.5, 0.2),
    geometry?.valid?.[center] ? 1 : 0,
    physics?.isInWater ? 1 : 0,
    physics?.isCollidedHorizontally ? 1 : 0,
    physics?.isCollidedVertically ? 1 : 0,
    clamp(number(physics?.jumpTicks) / 20, 0, 1),
    ...(observation.interaction ? [
      clamp((observation.interaction.targetTier ?? 0) / 4, 0, 1),
      clamp((observation.interaction.weakToolTier ?? 0) / 4, 0, 1),
      clamp((observation.interaction.strongToolTier ?? 0) / 4, 0, 1),
    ] : []),
  ];
}

export class MotorNeat extends NeatPopulation<MotorBehavior> {
  private featureNames: string[];
  private extended=false;
  protected override signature(trials: readonly MotorBehavior[]) {
    const bin = (v: number) => (v <= 0 ? 0 : v < 0.1 ? 1 : v < 0.5 ? 2 : 3);
    return trials.length === 2
      ? trials
          .map((t) =>
            [t.progress, t.lateral, t.jump, t.sprintOrDig, ...(t.skill ?? [])]
              .map(bin)
              .join(""),
          )
          .join("/")
      : undefined;
  }
  protected override initial() {
    const g = super.initial();
    if (this.random() < 0.5) return g;
    const links: [string, NeatAction, number][] = [
      ["target_right", "yaw_delta", -4],
      ["target_forward", "forward", 3],
      ["target_dy", "pitch_delta", 2],
      ["collided_horizontally", "jump", 1.5],
    ];
    if (this.spec.skill)
      links.push(
        ["yaw_error", "yaw_delta", 4],
        ["pitch_error", "pitch_delta", 4],
        ["in_range", "forward", -1],
        ["aligned", "dig", 1],
        ["aligned", "place", 1],
        ["ready", "collect", 1],
        ["in_range", "craft", 0.6],
        ["aligned", "craft", 0.6],
        ["hungry", "consume", 1],
        ["in_range", "interact", 1],
        ["in_range", "activate", 1],
        ["held", "equip", -1],
        ["in_range", "equip", 0.5],
        ["in_range", "retrieve", 0.6],
        ["held", "store", 0.6],
        ["in_range", "load", 0.6],
        ["loaded", "fuel", 1],
        ["aligned", "fill", 0.6],
        ["held", "pour", 0.6],
        ["aligned", "launch", 0.6],
        ["in_range", "mount", 1],
        ["mounted", "dismount", 0.4],
        ["submerged", "jump", 1],
      );
    if(this.spec.skill?.neatRevision===2) {
      const id=this.spec.skill.network;
      if(id==="3A.1") {
        links.length=0;
        links.push(["heading_error","yaw_delta",4],["elevation_error","pitch_delta",4],
          ["desired_forward","forward",2],["desired_forward","back",-2],
          ["desired_right","right",2],["desired_right","left",-2]);
      }
      if(id==="3G.1" && this.random()<.5) {
        for(let i=0;i<9;i++)links.push(["requested_slot_"+i,("slot_"+i) as NeatAction,1.25]);
        links.push(["goal_equip","equip",1.2]);
      }
    }
    const seeded = new Set<number>();
    for (const [sensor, control, weight] of links) {
      const from = this.featureNames.indexOf(sensor),
        slot = actionIndex[control];
      if (from < 0) continue;
      const to = this.featureNames.length + 1 + slot;
      if (!seeded.has(to))
        for (const e of g.connections) if (e.to === to) e.weight *= 0.04;
      seeded.add(to);
      const edge = g.connections.find((e) => e.from === from && e.to === to);
      if (edge) Object.assign(edge, { enabled: true, weight });
      else
        g.connections.push({
          from,
          to,
          innovation: this.innovation(from, to),
          weight,
          enabled: true,
        });
    }
    return g;
  }
  constructor(
    spec: RunSpec,
    private artifactRoot = process.env.ARTIFACT_DIR,
    initialization?: "random-agent",
  ) {
    if (spec.stage === "skill" && spec.component === "pipeline" &&
        (!spec.skill?.generalist || !skillGeneralistIds.includes(spec.skill.network)))
      throw Error("Skill training requires a phase generalist");
    const frozen = spec.skill && spec.motorSource && artifactRoot
      ? JSON.parse(readFileSync(resolve(artifactRoot,spec.motorSource,"checkpoint.json"),"utf8")) : undefined;
    if(frozen && spec.skill) spec={...spec,skill:{...spec.skill,neatRevision:frozen.neatRevision}};
    const schema=spec.skill && (spec.skill.generalist || spec.skill.foundationRunId) ? stageSchema(spec.skill.network,spec.skill.motorVersion,spec.skill.skillVersion):undefined;
    const names = spec.skill
      ? [...inputNames, ...skillSensors,...(schema?.inputs??[]),
          ...(spec.skill.neatRevision===2 ? additionalSensors(spec.skill.network) : [])]
      : spec.interaction
        ? interactionInputNames
        : inputNames;
    super(spec, names.length, neatActions.length, motorBehaviorNiche);
    this.extended = !!schema;
    this.evolutionVersion = 3;
    this.featureNames = names;
    // Standalone inference uses one random genome without training's seeded behaviours.
    if (initialization === "random-agent") {
      this.genomes.push(super.initial());
      return;
    }
    if (!(spec.interactionResume ?? spec.motorResume) && !spec.motorSource)
      for (let i = 0; i < this.trial(1).population; i++)
        this.genomes.push(this.initial());
    if (spec.interactionResume ?? spec.motorResume) {
      const root = this.artifactRoot;
      if (!root) throw new Error("Motor checkpoint directory is unavailable");
      const checkpoint = this.upgradeCheckpoint(
        JSON.parse(
          readFileSync(
            resolve(
              root,
              (spec.interactionResume ?? spec.motorResume)!,
              "checkpoint.json",
            ),
            "utf8",
          ),
        ),
      );
      if (checkpoint.network!==spec.skill?.network || !!checkpoint.generalist!==!!spec.skill?.generalist)
        throw new Error("Wrong skill checkpoint");
      const saved = checkpoint.resumeState;
      if (!saved) {
        const legacy = motorTrialPlan(1, spec.agents);
        this.restoreLegacyPopulation(checkpoint, spec.motor, this.featureNames, neatActions, legacy.population, legacy.episodesPerEvolution);
        return;
      }
      const transfer = !!(spec.interactionTransfer ?? spec.motorTransfer);
      const session = spec.skill ? skillSessionName(spec.skill) : (spec.locomotion ?? spec.interaction ?? spec.motor);
      if (spec.skill?.rebatch && checkpoint.agents !== spec.agents) {
        checkpoint.episode = skillRebatchEpisode(checkpoint, spec.agents, spec.skill.population);
        checkpoint.agents = spec.agents;
      }
      if ((!transfer && (checkpoint.session !== session || checkpoint.seed !== spec.seed)) ||
          checkpoint.agents !== spec.agents)
        throw new Error("Motor checkpoint cannot restore the complete NEAT state");
      this.restorePopulation(checkpoint, this.featureNames, neatActions, transfer);
      const recall = spec.skill?.recall;
      if (recall) {
        const prior = JSON.parse(
          readFileSync(resolve(root, recall.runId, "checkpoint.json"), "utf8"),
        );
        if (prior.network !== spec.skill?.network || !!prior.generalist!==!!spec.skill?.generalist || !prior.resumeState?.hasChampion)
          throw Error("Incompatible skill recall lineage");
        this.restoreTeacher(this.upgradeCheckpoint(prior), recall.slot, this.featureNames, neatActions);
      }
      return;
    }
    if (spec.motorSource) {
      const root = this.artifactRoot;
      if (!root) throw new Error("Motor checkpoint directory is unavailable");
      const checkpoint = this.upgradeCheckpoint(frozen ?? JSON.parse(
        readFileSync(resolve(root,spec.motorSource,"checkpoint.json"),"utf8")));
      if (checkpoint.network !== this.spec.skill?.network || !!checkpoint.generalist !== !!this.spec.skill?.generalist)
        throw new Error("Wrong skill checkpoint");
      this.loadCandidate(checkpoint, spec.skill?.candidate, this.featureNames, neatActions);
      if(spec.skill?.screenSlots) {
        for(const slot of spec.skill.screenSlots) {
          const genome=checkpoint.population?.[slot];
          if(!validGenome(genome) || slot>=this.genomes.length)throw Error("Missing shared screen candidate");
          this.genomes[slot]=this.copy(genome);
        }
      }
    }
  }
  override assign(index:number) {
    const slots=this.spec.skill?.screenSlots;
    if(this.spec.component==="evaluation" && slots)
      this.assignGenome(index,screenSlot(slots,this.episode+1,index));
    else super.assign(index);
  }
  private upgradeCheckpoint(checkpoint: any) {
    if(this.spec.skill?.neatRevision===2 && checkpoint.neatRevision!==2) {
      if(this.spec.component==="pipeline" && !this.spec.motorTransfer &&
          checkpoint.runId===this.spec.motorResume && checkpoint.resumeState?.evaluated?.length)
        throw Error("Upgrade NEAT only on a completed generation");
      // Route the original lateral genes to their exact old signal. The
      // corrected sensor starts disconnected in inherited policies.
      if(this.spec.skill.network==="3A.1" && Array.isArray(checkpoint.inputs))
        checkpoint={...checkpoint,inputs:checkpoint.inputs.map((n:string)=>n==="desired_right"?"legacy_lateral":n)};
    }
    return upgradeNeatSchema(checkpoint, this.featureNames, neatActions);
  }
  act(index: number, observation: PolicyObservation): Action {
    const skill = this.spec.skill;
    const output = this.activate(
      index,
      observation.tick,
      this.featureNames,
      () =>
        skill
          ? [...motorFeatures(observation), ...skillFeatures(observation), ...(this.extended?stageFeatures(skill.network,observation,skill.motorVersion,skill.skillVersion):[]),
            ...(skill.neatRevision===2 ? additionalFeatures(skill.network,observation) : [])]
          : motorFeatures(observation),
    );
    if (skill && output) {
      const action=skillSignals(
        skill.network,
        observation,
        neatActions,
        output,
        this.extended,
      );
      if(skill.neatRevision===2 && observation.skill?.miningInputs?.[5]) {
        delete action.operation;
        delete action.miningSlot;
        delete action.cancelDig;
      }
      return action;
    }
    if (!output) return {};
    const sneak =
      this.spec.stage === "interaction"
        ? output[actionIndex.sneak] > 0
        : output[actionIndex.sneak] > 0.5 && output[actionIndex.sneak] > output[actionIndex.sprint];
    const controls = {
      forward: output[actionIndex.forward] > 0,
      back: output[actionIndex.back] > 0 && output[actionIndex.forward] <= 0,
      left: output[actionIndex.left] > 0 && output[actionIndex.right] <= 0,
      right: output[actionIndex.right] > 0 && output[actionIndex.left] <= 0,
      jump: output[actionIndex.jump] > 0,
      sprint: output[actionIndex.sprint] > 0 && (this.spec.stage === "interaction" || !sneak),
      sneak,
    };
    const pose = observation.inputs.channels["self.pose"]?.data as
      Record<string, unknown> | undefined;
    return {
      controls,
      look: {
        yaw: number(pose?.yaw) + output[actionIndex.yaw_delta] * 0.25,
        pitch: clamp(
          number(pose?.pitch) + output[actionIndex.pitch_delta] * 0.12,
          -Math.PI / 2,
          Math.PI / 2,
        ),
      },
    };
  }
  checkpoint() {
    const state = this.checkpointState();
    return {
      kind: "neat-rl",
      ...(this.spec.skill
        ? {
            ...(this.spec.skill.neatRevision ? {neatRevision:this.spec.skill.neatRevision} : {}),
            ...(this.spec.skill.skillVersion?{skillVersion:this.spec.skill.skillVersion}:{}),
            ...(this.spec.skill.motorVersion?{motorVersion:this.spec.skill.motorVersion}:{}),
            ...(this.spec.skill.travelVersion?{travelVersion:this.spec.skill.travelVersion}:{}),
            ...(this.spec.skill.generalist?{generalist:true}:{}),
            roadmapStage: networkPhase(this.spec.skill.network),
            network: this.spec.skill.network,
          }
        : {}),
      session: this.spec.skill
        ? skillSessionName(this.spec.skill)
        : (this.spec.locomotion ?? this.spec.interaction ?? this.spec.motor),
      ...(this.spec.locomotion
        ? { roadmapStage: "phase3b", locomotion: this.spec.locomotion }
        : {}),
      sourceRunId: this.spec.motorSource,
      resumeRunId: this.spec.interactionResume ?? this.spec.motorResume,
      ...state,
      inputs: this.featureNames,
      outputs: neatActions,
      resumeState: { ...state.resumeState, trialWins: [...this.trialWins] },
    };
  }
  inspect(role: "policy" | "trainer", agentIndex?: number): ModelInspection {
    const candidate =
      role === "policy" && agentIndex !== undefined
        ? this.assigned.get(agentIndex)
        : undefined;
    const genome =
      candidate !== undefined
        ? this.genomes[candidate]
        : (this.champion ?? this.genomes[0]);
    const { hyperparameters, ...topology } = this.inspectTopology(
      genome,
      this.featureNames,
      neatActions,
    );
    const trial = this.trial(1);
    return {
      implementation: this.spec.skill
        ? role === "policy"
          ? "SkillNeatPolicy"
          : "SkillNeatEvolution"
        : role === "policy"
          ? "MotorNeatPolicy"
          : "MotorNeatEvolution",
      framework: "TypeScript",
      status: "ready",
      ...topology,
      hyperparameters: {
        ...hyperparameters,
        algorithm: "NEAT evolutionary reinforcement learning",
        ...(this.spec.locomotion ? { roadmapStage: "phase3b" } : {}),
        ...(this.spec.skill
          ? {
              roadmapStage: networkPhase(this.spec.skill.network),
              network: this.spec.skill.network,
            }
          : {}),
        session: this.spec.skill
          ? skillSessionName(this.spec.skill)
          : (this.spec.locomotion ??
            this.spec.interaction ??
            this.spec.motor ??
            "M0"),
        population: this.genomes.length,
        generation: this.generation,
        species: this.species,
        ...(candidate !== undefined && (this.spec.component !== "evaluation" || this.spec.skill?.screenSlots)
          ? { genomeIndex: candidate }
          : {}),
        ...(role === "policy" && candidate === undefined
          ? {
              assignment:
                "No active trial; showing champion or first population genome",
            }
          : {}),
        partialFitness: genome.fitness,
        selectedChampion: !!this.champion && candidate === undefined,
        trainingSuccesses: genome.wins,
        selectionPriority: "verified training successes, then reward",
        evaluationOnly: this.spec.component === "evaluation",
        trialsPerGenome: MOTOR_TRIALS_PER_EVOLUTION,
        trainingTrialsPerGenome: MOTOR_TRIALS_PER_EVOLUTION - 1,
        heldoutPopulationMeanReward: this.heldoutPopulationMeanReward,
        agentsPerBatch: this.spec.agents,
        batchesPerScenario: trial.batches,
        episodesPerEvolution: trial.episodesPerEvolution,
        compatibilityThreshold: this.compatibilityThreshold,
        targetSpecies: combatSpeciesTarget(this.genomes.length),
        preservedSpeciesCap: Math.floor(this.genomes.length / 2),
        evolutionVersion: this.evolutionVersion,
        immigrantGenomesPerEvolution: combatBudget(this.genomes.length).fresh,
        architectureCells: this.diversity.archive.length,
        generationsWithoutImprovement: this.diversity.stale,
        allocation: combatBudget(this.genomes.length),
        speciesStagnationGenerations: SPECIES_STAGNATION_GENERATIONS,
        bestFitness: this.champion?.fitness ?? 0,
        bestSuccesses: this.champion?.wins ?? 0,
      },
    };
  }
}

export class MotorPolicy extends NeatPolicy<MotorBehavior> {}
/** Load a frozen champion for a downstream skill caller. Call reset before act. */
export function loadMotorSkill(
  sourceRunId: string,
  artifactRoot: string,
  session: RunSpec["motor"] = "M0",
): MotorPolicy {
  if (!/^[a-f0-9-]{36}$/.test(sourceRunId))
    throw new Error("Invalid motor skill source run ID");
  const population = new MotorNeat(
    {
      stage: "motor",
      motor: session,
      motorSource: sourceRunId,
      mode: "minecraft",
      component: "evaluation",
      agents: 1,
      episodes: 1,
      ticksPerEpisode: 1,
      tickMs: 100,
      seed: 42,
    },
    artifactRoot,
  );
  return new MotorPolicy(population, 0);
}
export class MotorTrainer extends NeatTrainer<MotorBehavior,ReturnType<MotorNeat["checkpoint"]>> {
  private trialBehaviors = new Map<number, MotorTrialBehavior>();

  protected behavior(index:number, transition:Transition) {
    let behavior = this.trialBehaviors.get(index);
    if (!behavior) {
      behavior = new MotorTrialBehavior();
      this.trialBehaviors.set(index, behavior);
    }
    behavior.observe(transition);
    return undefined;
  }
  protected override finishBehaviors() {
    for (const [index, behavior] of this.trialBehaviors)
      this.population.observe(index, 0, false, behavior.summarize());
    this.trialBehaviors.clear();
  }
}
