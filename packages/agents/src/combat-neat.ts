import type {
  Action,
  CombatBehavior,
  ModelInspection,
  Policy,
  PolicyObservation,
  RunSpec,
  Trainer,
  Transition,
} from "@mlcraft/core";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MOTOR_TRIALS_PER_EVOLUTION } from "../../core/src/motor.js";
import { combatMobTypes, combatMobTemperament, combatTrialPlan, combatDuelGenomeSlot, combatDuelPopulationOrder, combatRebatchEpisode } from "../../core/src/combat.js";
import {
  clamp,
  COMPATIBILITY_THRESHOLD,
  NeatPopulation,
  SPECIES_STAGNATION_GENERATIONS,
  TRANSFER_COMPATIBILITY_THRESHOLD,
  validGenome,
  upgradeNeatSchema,
  type Genome,
  type SpeciesLineage,
} from "./neat-learning.js";
import { combatBudget, combatSpeciesTarget } from "./neat-diversity.js";
import { combatBehaviorNiche } from "./combat-diversity.js";
import { CombatMotion, combatMotionInputs, combatTrackingInputs } from "./combat-motion.js";

const hotbarInputs = Array.from({ length: 9 }, (_, slot) =>
  ["melee", "ranged", "consumable"].map((kind) => `hotbar_${slot + 1}_${kind}`),
).flat();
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
  "health",
  "food",
  "opponent_count",
  "opponent_dx",
  "opponent_dy",
  "opponent_dz",
  "opponent_health",
  "attack_ready",
  "has_sword",
  "has_axe",
  "armor_fraction",
  "has_shield",
  "opponent_velocity_x",
  "opponent_velocity_y",
  "opponent_velocity_z",
  "opponent_forward",
  "opponent_right",
  "opponent_distance",
  "opponent_on_fire",
  "opponent_recently_hurt",
  "creeper_fuse",
  "creeper_charged",
  "creeper_ignited",
  "opponent_passive",
  "opponent_neutral",
  "opponent_hostile",
  "opponent_ranged",
  "opponent_explosive",
  ...combatMobTypes.map((mob) => `opponent_${mob}`),
  "second_opponent_dx",
  "second_opponent_dy",
  "second_opponent_dz",
  "second_opponent_passive",
  "second_opponent_neutral",
  "second_opponent_hostile",
  ...combatMobTypes.map((mob) => `second_opponent_${mob}`),
  "weapon_fist",
  "weapon_bow",
  "weapon_crossbow",
  "weapon_trident",
  "weapon_wood",
  "weapon_gold",
  "weapon_stone",
  "weapon_iron",
  "weapon_diamond",
  "weapon_netherite",
  "arrow_count",
  "item_use_charge",
  "weapon_loaded",
  "projectile_count",
  "projectile_dx",
  "projectile_dy",
  "projectile_dz",
  "projectile_velocity_x",
  "projectile_velocity_y",
  "projectile_velocity_z",
  "self_on_fire",
  "self_poisoned",
  "self_slowed",
  "self_withered",
  "opponent_health_known",
  "armor_leather",
  "armor_iron",
  "armor_diamond",
  "armor_netherite",
  "shield_raised",
  "objective_defend",
  "objective_retreat",
  "retreat_dx",
  "retreat_dz",
  "opponent_player",
  "opponent_in_view",
  "opponent_line_of_sight",
  "opponent_yaw_error",
  "opponent_pitch_error",
  "crosshair_on_target",
  "target_within_reach",
  "opponent_facing",
  "opponent_shield_raised",
  "opponent_using_item",
  "opponent_recent_swing",
  "opponent_sprinting",
  "opponent_on_ground",
  "opponent_falling",
  "opponent_weapon_sword",
  "opponent_weapon_axe",
  "opponent_weapon_ranged",
  "opponent_offhand_shield",
  "opponent_offhand_totem",
  "recent_hit",
  "recent_hurt",
  "last_forward",
  "last_sprint",
  "last_attack",
  "last_block",
  "last_use",
  "last_seen_present",
  "last_seen_age",
  "last_seen_dx",
  "last_seen_dy",
  "last_seen_dz",
  "projectile_incoming",
  "projectile_impact_ticks",
  "projectile_miss_distance",
  "cover_left",
  "cover_center",
  "cover_right",
  "selected_hotbar_slot",
  "offhand_consumable",
  "saturation",
  "absorption",
  "effect_speed",
  "effect_strength",
  "effect_resistance",
  "effect_regeneration",
  "effect_weakness",
  "effect_jump_boost",
  ...hotbarInputs,
  ...combatMotionInputs,
  ...combatTrackingInputs,
];
const outputNames = [
  "forward",
  "back",
  "left",
  "right",
  "jump",
  "sprint",
  "yaw_delta",
  "pitch_delta",
  "sneak",
  "attack",
  "block",
  "use",
  "hotbar_next",
  "hotbar_previous",
  "consume_main",
  "consume_offhand",
];

const upgradeCheckpoint = (checkpoint: unknown) => upgradeNeatSchema(checkpoint, inputNames, outputNames);
const number = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? value : 0;

export function combatFeatures(observation: PolicyObservation, motion = new CombatMotion()): number[] {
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
              Math.floor(row * (height - 1)) * width +
                Math.floor(column * (width - 1))
            ],
          ) / Math.max(1, number(geometry?.distance)),
          0,
          1,
        )
      : 0;
  const cover = (column: number) => {
    const ray = Math.floor(0.5 * (height - 1)) * width + Math.floor(column * (width - 1));
    return geometry?.valid?.[ray] && !geometry.entityIds?.[ray] ? 1 - sampleDepth(column) : 0;
  };
  const target = observation.motor ?? { targetDx: 0, targetDy: 0, targetDz: 0 };
  const yaw = number(pose?.yaw);
  const sinYaw = Math.sin(yaw),
    cosYaw = Math.cos(yaw);
  const targetForward = -target.targetDx * sinYaw - target.targetDz * cosYaw;
  const targetRight = target.targetDx * cosYaw - target.targetDz * sinYaw;
  const velocityForward =
    -number(velocity.x) * sinYaw - number(velocity.z) * cosYaw;
  const velocityRight =
    number(velocity.x) * cosYaw - number(velocity.z) * sinYaw;
  const center =
    Math.floor(0.5 * (height - 1)) * width + Math.floor(0.5 * (width - 1));
  const movement = [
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
  ];
  const combat = observation.combat;
  const temperament = combatMobTemperament[combat?.targetType ?? ""];
  const secondTemperament = combatMobTemperament[combat?.secondType ?? ""];
  const opponentForward =
    -number(combat?.targetDx) * sinYaw - number(combat?.targetDz) * cosYaw;
  const opponentRight =
    number(combat?.targetDx) * cosYaw - number(combat?.targetDz) * sinYaw;
  const weapon = combat?.weapon ?? "";
  const cues = combat?.cues;
  const sight = combat?.targetSight;
  const intercept = combat?.projectileIntercept;
  const recency = (age: number | undefined) => age === undefined ? 0 : clamp(1 - age / 60, 0, 1);
  return [
    ...movement,
    clamp(number(combat?.health) / 20, 0, 1),
    clamp(number(combat?.food) / 20, 0, 1),
    clamp(number(combat?.targets) / 2, 0, 1),
    clamp(number(combat?.targetDx) / 20, -1, 1),
    clamp(number(combat?.targetDy) / 8, -1, 1),
    clamp(number(combat?.targetDz) / 20, -1, 1),
    clamp(number(combat?.targetHealth) / 20, 0, 1),
    clamp(number(combat?.attackReady), 0, 1),
    clamp(number(combat?.sword), 0, 1),
    clamp(number(combat?.axe), 0, 1),
    clamp(number(combat?.armor), 0, 1),
    clamp(number(combat?.shield), 0, 1),
    clamp(number(combat?.targetVx), -1, 1),
    clamp(number(combat?.targetVy), -1, 1),
    clamp(number(combat?.targetVz), -1, 1),
    clamp(opponentForward / 20, -1, 1),
    clamp(opponentRight / 20, -1, 1),
    clamp(
      Math.hypot(number(combat?.targetDx), number(combat?.targetDz)) / 24,
      0,
      1,
    ),
    clamp(number(combat?.targetOnFire), 0, 1),
    clamp(number(combat?.targetRecentlyHurt), 0, 1),
    clamp(number(combat?.creeperFuse), -1, 1),
    clamp(number(combat?.creeperCharged), 0, 1),
    clamp(number(combat?.creeperIgnited), 0, 1),
    temperament === "passive" ? 1 : 0,
    temperament === "neutral" ? 1 : 0,
    temperament === "hostile" ? 1 : 0,
    ["skeleton", "stray", "pillager", "witch", "blaze"].includes(
      combat?.targetType ?? "",
    )
      ? 1
      : 0,
    combat?.targetType === "creeper" ? 1 : 0,
    ...combatMobTypes.map((mob) => (combat?.targetType === mob ? 1 : 0)),
    clamp(number(combat?.secondDx) / 20, -1, 1),
    clamp(number(combat?.secondDy) / 8, -1, 1),
    clamp(number(combat?.secondDz) / 20, -1, 1),
    secondTemperament === "passive" ? 1 : 0,
    secondTemperament === "neutral" ? 1 : 0,
    secondTemperament === "hostile" ? 1 : 0,
    ...combatMobTypes.map((mob) => (combat?.secondType === mob ? 1 : 0)),
    weapon ? 0 : 1,
    weapon === "bow" ? 1 : 0,
    weapon === "crossbow" ? 1 : 0,
    weapon === "trident" ? 1 : 0,
    weapon.startsWith("wooden_") ? 1 : 0,
    weapon.startsWith("golden_") ? 1 : 0,
    weapon.startsWith("stone_") ? 1 : 0,
    weapon.startsWith("iron_") ? 1 : 0,
    weapon.startsWith("diamond_") ? 1 : 0,
    weapon.startsWith("netherite_") ? 1 : 0,
    clamp(number(combat?.ammo) / 64, 0, 1),
    clamp(number(combat?.itemUseTicks) / 25, 0, 1),
    clamp(number(combat?.weaponLoaded), 0, 1),
    clamp(number(combat?.projectileCount) / 4, 0, 1),
    clamp(number(combat?.projectileDx) / 20, -1, 1),
    clamp(number(combat?.projectileDy) / 8, -1, 1),
    clamp(number(combat?.projectileDz) / 20, -1, 1),
    clamp(number(combat?.projectileVx), -1, 1),
    clamp(number(combat?.projectileVy), -1, 1),
    clamp(number(combat?.projectileVz), -1, 1),
    clamp(number(combat?.selfOnFire), 0, 1),
    clamp(number(combat?.poisoned), 0, 1),
    clamp(number(combat?.slowed), 0, 1),
    clamp(number(combat?.withered), 0, 1),
    clamp(number(combat?.targetHealthKnown), 0, 1),
    combat?.armorMaterial === "leather" ? 1 : 0,
    combat?.armorMaterial === "iron" ? 1 : 0,
    combat?.armorMaterial === "diamond" ? 1 : 0,
    combat?.armorMaterial === "netherite" ? 1 : 0,
    clamp(number(combat?.shieldRaised), 0, 1),
    combat?.objective === "defend" ? 1 : 0,
    combat?.objective === "retreat" ? 1 : 0,
    clamp(number(combat?.retreatDx) / 20, -1, 1),
    clamp(number(combat?.retreatDz) / 20, -1, 1),
    combat?.targetType === "player" ? 1 : 0,
    Number(!!sight?.inView), Number(!!sight?.visible),
    clamp(number(sight?.yawError) / Math.PI, -1, 1),
    clamp(number(sight?.pitchError) / (Math.PI / 2), -1, 1),
    Number(!!cues?.crosshairOnTarget), Number(!!cues?.targetWithinReach),
    clamp(number(sight?.facing), -1, 1), Number(!!sight?.shieldRaised),
    Number(!!sight?.usingItem), Number(!!sight?.recentSwing), Number(!!sight?.sprinting),
    Number(!!sight?.onGround), Number(!!sight?.falling),
    Number(!!sight?.weapon?.endsWith("_sword")), Number(!!sight?.weapon?.endsWith("_axe")),
    Number(["bow", "crossbow", "trident"].includes(sight?.weapon ?? "")),
    Number(sight?.offhand === "shield"), Number(sight?.offhand === "totem_of_undying"),
    recency(cues?.hitAgeTicks), recency(cues?.hurtAgeTicks),
    Number(!!cues?.lastAction.forward), Number(!!cues?.lastAction.sprint),
    Number(!!cues?.lastAction.attack), Number(!!cues?.lastAction.block), Number(!!cues?.lastAction.use),
    Number(!!cues?.lastSeen), clamp(number(cues?.lastSeen?.ageTicks) / 60, 0, 1),
    clamp(number(combat?.lastSeenDx) / 20, -1, 1),
    clamp(number(combat?.lastSeenDy) / 8, -1, 1),
    clamp(number(combat?.lastSeenDz) / 20, -1, 1),
    Number(!!intercept), clamp(number(intercept?.ticks) / 40, 0, 1),
    clamp(number(intercept?.miss) / 1.25, 0, 1),
    cover(0.25), cover(0.5), cover(0.75), clamp(number(cues?.selectedSlot) / 8, 0, 1),
    Number(!!cues?.offhandConsumable), clamp(number(cues?.saturation) / 20, 0, 1),
    clamp(number(cues?.absorption) / 20, 0, 1),
    number(cues?.effects.speed), number(cues?.effects.strength), number(cues?.effects.resistance),
    number(cues?.effects.regeneration), number(cues?.effects.weakness), number(cues?.effects.jumpBoost),
    ...Array.from({ length: 9 }, (_, slot) => {
      const item = cues?.hotbar[slot];
      return [Number(!!item?.melee), Number(!!item?.ranged), Number(!!item?.consumable)];
    }).flat(),
    ...motion.sample(observation),
    ...motion.tracking,
  ];
}

export function usefulSlot(cues: NonNullable<PolicyObservation["combat"]>["cues"], direction: 1 | -1) {
  if (cues?.selectedSlot === undefined) return;
  for (let offset = 1; offset < 9; offset++) {
    const slot = (cues.selectedSlot + direction * offset + 9) % 9;
    const item = cues.hotbar[slot];
    if (item?.melee || item?.ranged || item?.consumable) return slot;
  }
}

export class CombatNeat extends NeatPopulation<CombatBehavior> {
  private motion = new Map<number, CombatMotion>();
  private switches = new Map<number, { held: boolean; remaining: number }>();
  protected override signature(trials: readonly CombatBehavior[]) {
    if (trials.length !== 2) return undefined;
    const bin = (v: number) => v <= 0 ? 0 : v < 0.1 ? 1 : v < 0.5 ? 2 : 3;
    return trials.map(t => [t.tracking ?? 0, t.aligned ?? 0, t.approach, t.inReach, t.lateral, t.disengage]
      .map(bin).join("") + Math.min(3, t.hits ?? 0)).join("/");
  }
  protected override initial() {
    const g = super.initial();
    if (this.random() < 0.5) return g;
    // Leave most connections free. Reduce competing random signals on the
    // seeded controls so that a small angular error still changes direction.
    const links: [string, string, number][] = [
      ["opponent_yaw_error","yaw_delta",3.8], ["opponent_pitch_error","pitch_delta",3.5],
      ["opponent_yaw_velocity","yaw_delta",0.12], ["opponent_pitch_velocity","pitch_delta",0.12],
      ["opponent_yaw_acceleration","yaw_delta",0.03], ["opponent_pitch_acceleration","pitch_delta",0.03],
      ["opponent_relative_velocity_forward","forward",0.2],
      ["opponent_distance","forward",2], ["target_forward","forward",1],
      ["target_within_reach","forward",-0.45], ["opponent_distance","sprint",1.5],
      ["crosshair_on_target","attack",0.6], ["attack_ready","attack",0.4],
      ["target_within_reach","attack",0.5], ["bias","attack",-0.94],
    ];
    const output = (name: string) => inputNames.length + 1 + outputNames.indexOf(name);
    const seeded = new Set(links.map(([, name]) => output(name)));
    for (const e of g.connections) if (seeded.has(e.to)) e.weight *= 0.04;
    for (const [sensor, control, weight] of links) {
      const from = sensor === "bias" ? inputNames.length : inputNames.indexOf(sensor);
      const to = output(control);
      const edge = g.connections.find(e => e.from === from && e.to === to);
      if (edge) Object.assign(edge, { enabled: true, weight });
      else g.connections.push({from, to, innovation: this.innovation(from,to), weight, enabled:true});
    }
    return g;
  }
  private duelPopulationPairingFrom = 1;
  private duelSeating?: { evolution: number; scenario: number; order: number[] };
  constructor(
    spec: RunSpec,
    private artifactRoot = process.env.ARTIFACT_DIR,
    initialization?: "random-agent",
  ) {
    super(
      spec,
      inputNames.length,
      outputNames.length,
      combatBehaviorNiche,
      spec.component === "pipeline" && spec.combat === "C5" && !spec.combatDuel && !spec.continuous
        ? 0.15
        : undefined,
    );
    this.evolutionVersion = 3;
    // Standalone inference uses one random genome without training's seeded behaviours.
    if (initialization === "random-agent") {
      this.genomes.push(super.initial());
      return;
    }
    if (!spec.combatResume && !spec.combatSource) {
      const { population } = this.trial(1);
      for (let i = 0; i < population; i++)
        this.genomes.push(this.initial());
    }
    if (spec.combatResume) {
      const root = this.artifactRoot;
      if (!root) throw new Error("Combat checkpoint directory is unavailable");
      const checkpoint = upgradeCheckpoint(
        JSON.parse(
          readFileSync(
            resolve(root, spec.combatResume, "checkpoint.json"),
            "utf8",
          ),
        ),
      );
      const saved = checkpoint.resumeState;
      if (!saved) {
        if (spec.combatRebatch) throw new Error("Changing combat batch size requires a resumable checkpoint");
        this.restoreLegacyPopulation(checkpoint);
        return;
      }
      if (
        checkpoint.kind !== "neat-rl" ||
        saved?.version !== 1 ||
        (!spec.combatTransfer && (checkpoint.session !== spec.combat || !!checkpoint.duel !== !!spec.combatDuel)) ||
        checkpoint.seed !== spec.seed ||
        (!spec.combatTransfer && !spec.combatRebatch && checkpoint.agents !== spec.agents) ||
        checkpoint.population?.length !== this.trial(1).population ||
        JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames) ||
        JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames) ||
        !Number.isSafeInteger(checkpoint.episode) ||
        checkpoint.episode < 0 ||
        !Number.isSafeInteger(checkpoint.generation) ||
        checkpoint.generation < 0 ||
        !Number.isSafeInteger(checkpoint.species) ||
        checkpoint.species < 1 ||
        !Number.isFinite(checkpoint.generationBestFitness) ||
        !Number.isSafeInteger(saved.randomState) ||
        saved.randomState < 0 ||
        !Number.isSafeInteger(saved.nextInnovation) ||
        saved.nextInnovation < 1 ||
        !Number.isSafeInteger(saved.nextNode) ||
        saved.nextNode < 1 ||
        !Number.isSafeInteger(saved.nextSpeciesId) ||
        saved.nextSpeciesId < 1 ||
        !Number.isSafeInteger(saved.lastGlobalImproved) ||
        (saved.evolutionVersion !== undefined &&
          saved.evolutionVersion !== 1 &&
          saved.evolutionVersion !== 2 && saved.evolutionVersion !== 3) ||
        (saved.evolutionVersion >= 2 &&
          (!Number.isFinite(saved.compatibilityThreshold) ||
            saved.compatibilityThreshold < 0.03 ||
            saved.compatibilityThreshold > 1.2)) ||
        typeof saved.hasChampion !== "boolean" ||
        !Array.isArray(saved.innovations) ||
        !Array.isArray(saved.splitNodes) ||
        !Array.isArray(saved.evaluated) ||
        !Array.isArray(checkpoint.speciesLineages) ||
        !Array.isArray(checkpoint.speciesHistory) ||
        checkpoint.population.some(
          (genome: Genome) => !validGenome(genome),
        )
      )
        throw new Error(
          "Combat checkpoint cannot restore the complete NEAT state",
        );
      this.state = saved.randomState;
      // Preserve the entire in-flight generation. Only reproduction changes at its boundary.
      if (saved.evolutionVersion === 3) {
        const d = saved.diversity;
        if (!d || !Array.isArray(d.archive) || !Array.isArray(d.history) ||
            !Array.isArray(d.origins) || !Number.isSafeInteger(d.stale) ||
            d.archive.some((a: { genome: Genome }) => !validGenome(a.genome)))
          throw new Error("Invalid combat diversity checkpoint");
        if (spec.combatTransfer) {
          this.diversity.history = d.history;
          this.diversity.origins = d.origins;
          this.diversity.cohorts = d.cohorts;
        } else this.diversity = d;
      }
      this.compatibilityThreshold =
        saved.evolutionVersion >= 2 &&
        Number.isFinite(saved.compatibilityThreshold)
          ? saved.compatibilityThreshold
          : COMPATIBILITY_THRESHOLD;
      this.innovations = new Map(saved.innovations);
      this.splitNodes = new Map(saved.splitNodes);
      if (spec.combatRecall) {
        const {runId, slot} = spec.combatRecall;
        const prior = upgradeCheckpoint(JSON.parse(readFileSync(resolve(root, runId, "checkpoint.json"), "utf8")));
        const teacher = slot === undefined ? prior.champion : prior.population[slot];
        if (!validGenome(teacher) || JSON.stringify(prior.inputs) !== JSON.stringify(inputNames) ||
            JSON.stringify(prior.outputs) !== JSON.stringify(outputNames) ||
            !teacher.connections.every((e: Genome["connections"][number]) =>
              this.innovations.get(e.from + ":" + e.to) === e.innovation))
          throw new Error("Incompatible combat recall lineage");
        this.recall = this.copy(teacher);
      }
      this.nextInnovation = saved.nextInnovation;
      this.nextNode = saved.nextNode;
      this.genomes = structuredClone(checkpoint.population).map((genome: Genome) => ({
        ...genome,
        wins: Number.isSafeInteger(genome.wins) ? genome.wins : 0,
      }));
      this.evaluated = new Map(
        saved.evaluated.map(([index, scenarios]: [number, number[]]) => [
          index,
          new Set(scenarios),
        ]),
      );
      this.heldoutRewards = new Map(saved.heldoutRewards ?? []);
      this.trainingBehaviors = new Map(saved.trainingBehaviors ?? []);
      this.behaviorNiches = Number(checkpoint.behaviorNiches) || 0;
      this.behaviorPreserved = Number(checkpoint.behaviorPreserved) || 0;
      this.overflowImmigrants = Number(checkpoint.overflowImmigrants) || 0;
      this.heldoutPopulationMeanReward = Number(saved.heldoutPopulationMeanReward) || 0;
      this.episode = spec.combatRebatch ? combatRebatchEpisode(
        checkpoint.episode, checkpoint.generation, checkpoint.agents, spec.agents, this.trial(1).population, spec.combatDuel || spec.continuous,
      ) : checkpoint.episode;
      if (spec.combatDuel && !spec.combatTransfer && !spec.combatRebatch) {
        const { batches } = this.trial(1);
        const nextScenario = Math.ceil(this.episode / batches) * batches + 1;
        const start = saved.duelPopulationPairingFrom ?? nextScenario;
        if (!Number.isSafeInteger(start) || start < 1 || start > nextScenario || (start - 1) % batches !== 0)
          throw new Error("Combat checkpoint has an invalid duel matchmaking boundary");
        this.duelPopulationPairingFrom = start;
      }
      this.generation = checkpoint.generation;
      this.species = checkpoint.species;
      this.generationBestFitness = checkpoint.generationBestFitness;
      this.generationMeanFitness = Number(checkpoint.generationMeanFitness) || 0;
      this.generationBestWins = Number(checkpoint.generationBestWins) || 0;
      this.nextSpeciesId = saved.nextSpeciesId;
      this.lastGlobalImproved = saved.lastGlobalImproved;
      this.lineages = structuredClone(checkpoint.speciesLineages).map((lineage: SpeciesLineage) => ({
        ...lineage,
        bestWins: Number.isSafeInteger(lineage.bestWins) ? lineage.bestWins : -1,
        representative: { ...lineage.representative, wins: Number(lineage.representative.wins) || 0 },
      }));
      this.history = structuredClone(checkpoint.speciesHistory);
      this.champion =
        saved.hasChampion && checkpoint.champion
          ? { ...structuredClone(checkpoint.champion), wins: Number(checkpoint.champion.wins) || 0 }
          : undefined;
      if (spec.combatTransfer) {
        this.episode =
          this.generation * this.trial(1).episodesPerEvolution;
        this.evaluated.clear();
        this.heldoutRewards.clear();
        this.trainingBehaviors.clear();
        this.behaviorNiches = 0;
        this.behaviorPreserved = 0;
        this.overflowImmigrants = 0;
        this.heldoutPopulationMeanReward = 0;
        this.genomes.forEach((genome) => {
          genome.fitness = 0;
          genome.wins = 0;
        });
        this.champion = undefined;
        this.generationBestFitness = 0;
        this.generationMeanFitness = 0;
        this.generationBestWins = 0;
        this.lastGlobalImproved = this.generation;
        this.lineages.forEach((lineage) => {
          lineage.bestFitness = 0;
          lineage.bestWins = -1;
          lineage.lastImproved = this.generation;
        });
      }
      return;
    }
    if (spec.combatSource) {
      const root = this.artifactRoot;
      if (!root) throw new Error("Combat checkpoint directory is unavailable");
      const checkpoint = upgradeCheckpoint(
        JSON.parse(
          readFileSync(
            resolve(root, spec.combatSource, "checkpoint.json"),
            "utf8",
          ),
        ),
      );
      const legacyInputs =
        JSON.stringify(checkpoint.inputs) ===
        JSON.stringify(inputNames.slice(0, -1));
      if (
        checkpoint.kind !== "neat-rl" ||
        !validGenome(checkpoint.champion) ||
        (!legacyInputs &&
          JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames)) ||
        JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames)
      )
        throw new Error("Combat source checkpoint is incompatible");
      const original: Genome = spec.combatCandidate === undefined ? checkpoint.champion : checkpoint.population?.[spec.combatCandidate];
      if (!validGenome(original)) throw new Error("Missing frozen candidate");
      const remap = (id: number) =>
        legacyInputs && id >= inputNames.length - 1 ? id + 1 : id;
      const source: Genome = legacyInputs
        ? {
            fitness: original.fitness,
            wins: Number(original.wins) || 0,
            nodes: [
              ...original.nodes.map((node) => ({
                ...node,
                id: remap(node.id),
              })),
              { id: inputNames.length - 1, depth: 0 },
            ],
            connections: original.connections.map((connection) => ({
              ...connection,
              from: remap(connection.from),
              to: remap(connection.to),
            })),
          }
        : original;
      for (const connection of source.connections) {
        this.innovations.set(
          `${connection.from}:${connection.to}`,
          connection.innovation,
        );
        this.nextInnovation = Math.max(
          this.nextInnovation,
          connection.innovation + 1,
        );
      }
      this.nextNode = Math.max(
        this.nextNode,
        ...source.nodes.map((node) => node.id + 1),
      );
      if (spec.component !== "evaluation")
        this.compatibilityThreshold = TRANSFER_COMPATIBILITY_THRESHOLD;
      const { population } = this.trial(1);
      this.genomes = Array.from({ length: population }, (_, index) => {
        if (
          spec.component !== "evaluation" &&
          index >= Math.ceil(population * 0.75)
        )
          return this.initial();
        const genome = this.copy(source);
        if (index && spec.component !== "evaluation") this.mutate(genome);
        return genome;
      });
      if (spec.component === "evaluation")
        this.champion = { ...this.copy(source), fitness: source.fitness, wins: Number(source.wins) || 0 };
      if (spec.combatOpponent) {
        const other = new CombatNeat({...spec, combatOpponent:undefined,
          combatSource:spec.combatOpponent.runId, combatCandidate:spec.combatOpponent.slot}, root);
        if (!other.champion) throw new Error("Missing league opponent");
        for (let i=1; i<spec.agents; i+=2) this.genomes[i] = this.copy(other.champion);
      }
    }
  }
  private restoreLegacyPopulation(checkpoint: any) {
    this.evolutionVersion = 3;
    this.compatibilityThreshold = COMPATIBILITY_THRESHOLD;
    const legacyInputs =
      JSON.stringify(checkpoint.inputs) ===
      JSON.stringify(inputNames.slice(0, -1));
    if (
      checkpoint.kind !== "neat-rl" ||
      checkpoint.session !== this.spec.combat ||
      checkpoint.seed !== this.spec.seed ||
      (!legacyInputs &&
        JSON.stringify(checkpoint.inputs) !== JSON.stringify(inputNames)) ||
      JSON.stringify(checkpoint.outputs) !== JSON.stringify(outputNames) ||
      !Number.isSafeInteger(checkpoint.generation) ||
      checkpoint.generation < 0 ||
      !Array.isArray(checkpoint.population) ||
      checkpoint.population.length !== this.trial(1).population ||
      checkpoint.population.some(
        (genome: Genome) =>
          !Array.isArray(genome.nodes) || !Array.isArray(genome.connections),
      ) ||
      !Array.isArray(checkpoint.speciesLineages) ||
      !Array.isArray(checkpoint.speciesHistory)
    )
      throw new Error("Legacy checkpoint has no compatible full population");
    const remap = (id: number) =>
      legacyInputs && id >= inputNames.length - 1 ? id + 1 : id;
    const convert = (genome: Genome): Genome => ({
      fitness: 0,
      wins: 0,
      nodes: [
        ...genome.nodes.map((node) => ({ ...node, id: remap(node.id) })),
        ...(legacyInputs ? [{ id: inputNames.length - 1, depth: 0 }] : []),
      ],
      connections: genome.connections.map((connection) => ({
        ...connection,
        from: remap(connection.from),
        to: remap(connection.to),
      })),
    });
    this.genomes = checkpoint.population.map(convert);
    this.champion =
      checkpoint.generation > 0 && checkpoint.champion
        ? {
            ...convert(checkpoint.champion),
            fitness: checkpoint.champion.fitness,
            wins: Number(checkpoint.champion.wins) || 0,
          }
        : undefined;
    this.lineages = checkpoint.speciesLineages.map(
      (lineage: SpeciesLineage) => ({
        ...lineage,
        bestWins: -1,
        representative: convert(lineage.representative),
      }),
    );
    this.history = structuredClone(checkpoint.speciesHistory);
    this.generation = checkpoint.generation;
    this.episode =
      this.generation *
      this.trial(1).episodesPerEvolution;
    this.species = Math.max(1, this.lineages.length);
    this.generationBestFitness = Number(checkpoint.generationBestFitness) || 0;
    this.generationMeanFitness = Number(checkpoint.generationMeanFitness) || 0;
    this.nextSpeciesId = Math.max(
      1,
      ...this.lineages.map((lineage) => lineage.id + 1),
      ...this.history.flatMap((entry) =>
        entry.species.map((species) => species.id + 1),
      ),
    );
    this.lastGlobalImproved = this.champion ? this.generation : 0;
    this.state =
      (this.spec.seed ^ Math.imul(this.generation + 1, 0x9e3779b9)) >>> 0;
    const graphs = [
      ...this.genomes,
      ...this.lineages.map((lineage) => lineage.representative),
      ...(this.champion ? [this.champion] : []),
    ];
    for (const genome of graphs) {
      for (const node of genome.nodes)
        this.nextNode = Math.max(this.nextNode, node.id + 1);
      for (const connection of genome.connections) {
        this.nextInnovation = Math.max(
          this.nextInnovation,
          connection.innovation + 1,
        );
        this.innovations.set(
          `${connection.from}:${connection.to}`,
          connection.innovation,
        );
      }
    }
    // Legacy checkpoints omitted the split registry. Recover splits still
    // represented in a genome; extinct splits receive new innovations later.
    for (const genome of graphs)
      for (const connection of genome.connections.filter(
        (edge) => !edge.enabled,
      )) {
        const split = genome.nodes.find(
          (node) =>
            node.id >= inputNames.length + 1 + outputNames.length &&
            genome.connections.some(
              (edge) => edge.from === connection.from && edge.to === node.id,
            ) &&
            genome.connections.some(
              (edge) => edge.from === node.id && edge.to === connection.to,
            ),
        );
        if (split) this.splitNodes.set(connection.innovation, split.id);
      }
  }
  protected trial(episode: number) {
    return combatTrialPlan(episode, this.spec.agents, this.spec.combatPopulation);
  }
  protected override assignGenome(index: number, candidate: number) {
    this.motion.set(index, new CombatMotion());
    this.switches.delete(index);
    super.assignGenome(index, candidate);
  }
  override assign(index: number) {
    if (this.spec.combatOpponent) {
      this.assignGenome(index, index ^ (this.episode % 2));
      return;
    }
    if (!this.spec.combatDuel || this.spec.component === "evaluation") {
      super.assign(index);
      return;
    }
    const trial = this.trial(this.episode + 1);
    const offset = trial.batch * this.spec.agents;
    let candidate = offset + index;
    if (this.spec.combatDuel) {
      if (this.episode + 1 < this.duelPopulationPairingFrom) {
        candidate = offset + combatDuelGenomeSlot(index, this.spec.agents, trial.scenario, trial.evolution);
      } else {
        if (this.duelSeating?.evolution !== trial.evolution || this.duelSeating.scenario !== trial.scenario) {
          const reverse = trial.scenario === 1 && trial.evolution >= (this.spec.combatMirroredFrom ?? Infinity);
          const order = combatDuelPopulationOrder(this.genomes.length, reverse ? 0 : trial.scenario, trial.evolution, this.spec.seed);
          this.duelSeating = {
            evolution: trial.evolution, scenario: trial.scenario,
            order: reverse ? order.map((_,i) => order[i ^ 1]) : order,
          };
        }
        candidate = this.duelSeating.order[offset + index] ?? this.genomes.length;
      }
    }
    this.assignGenome(index, candidate);
  }
  act(index: number, observation: PolicyObservation): Action {
    const output = this.activate(index, observation.tick, inputNames, () => combatFeatures(observation, this.motion.get(index)));
    if (!output) return {};
    const sneak = output[8] > 0.5 && output[8] > output[5];
    const controls = {
      forward: output[0] > 0,
      back: output[1] > 0 && output[0] <= 0,
      left: output[2] > 0 && output[3] <= 0,
      right: output[3] > 0 && output[2] <= 0,
      jump: output[4] > 0,
      sprint: output[5] > 0 && !sneak,
      sneak,
    };
    const pose = observation.inputs.channels["self.pose"]?.data as
      Record<string, unknown> | undefined;
    const bowLike = ["bow", "crossbow"].includes(
      observation.combat?.weapon ?? "",
    );
    const cues = observation.combat?.cues;
    const slot = cues?.selectedSlot;
    const press = Math.max(output[12], output[13]) > 0.5 && output[12] !== output[13];
    const previous = this.switches.get(index);
    const hotbarSlot = press && !previous?.held && !previous?.remaining
      ? usefulSlot(cues, output[12] > output[13] ? 1 : -1) : undefined;
    const switchSlot = hotbarSlot !== undefined;
    this.switches.set(index, { held: press, remaining: switchSlot ? 6 : Math.max(0, (previous?.remaining ?? 0) - 1) });
    const useOffhand = !switchSlot && output[15] > 0.5 && cues?.offhandConsumable;
    const useMain = !switchSlot && output[14] > 0.5 && slot !== undefined && cues?.hotbar[slot]?.consumable;
    const consume = useOffhand && (!useMain || output[15] > output[14]) ? "off" : useMain ? "main" : undefined;
    const use = !switchSlot && !consume && output[11] > 0.2 &&
      ["bow", "crossbow", "trident"].includes(observation.combat?.weapon ?? "");
    const block = !switchSlot && !consume && output[10] > 0.2 && !!observation.combat?.shield &&
      (!use || output[10] >= output[11]);
    return {
      controls,
      attack: !switchSlot && !consume && output[9] > 0.2 && !sneak && !bowLike && !block && !use,
      block,
      use: use && !block,
      ...(hotbarSlot !== undefined ? { hotbarSlot } : {}),
      ...(consume ? { consume } : {}),
      look: {
        yaw: number(pose?.yaw) + output[6] * 0.25,
        pitch: clamp(
          number(pose?.pitch) + output[7] * 0.12,
          -Math.PI / 2,
          Math.PI / 2,
        ),
      },
    };
  }
  override report() {
    return {
      ...super.report(),
      ...(this.spec.combatDuel ? { duelPopulationPairingFrom: this.duelPopulationPairingFrom } : {}),
    };
  }
  checkpoint() {
    const state = this.checkpointState();
    return {
      kind: "neat-rl",
      session: this.spec.combat,
      combatRevision: 5,
      duel: this.spec.combatDuel ?? false,
      sourceRunId: this.spec.combatSource,
      resumeRunId: this.spec.combatResume,
      ...state,
      inputs: inputNames,
      outputs: outputNames,
      resumeState: {
        ...state.resumeState,
        duelPopulationPairingFrom: this.spec.combatDuel ? this.duelPopulationPairingFrom : undefined,
      },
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
    const { hyperparameters, ...topology } = this.inspectTopology(genome, inputNames, outputNames);
    return {
      implementation:
        role === "policy" ? "CombatNeatPolicy" : "CombatNeatEvolution",
      framework: "TypeScript",
      status: "ready",
      ...topology,
      hyperparameters: {
        ...hyperparameters,
        algorithm: "NEAT evolutionary reinforcement learning",
        session: this.spec.combat ?? "C0",
        population: this.genomes.length,
        generation: this.generation,
        species: this.species,
        ...(candidate !== undefined && (this.spec.component !== "evaluation" || this.spec.combatOpponent)
          ? { genomeIndex: candidate }
          : {}),
        ...(this.spec.combatDuel ? {
          duelMatchmaking: this.spec.combatOpponent ? "league" : this.episode + 1 >= this.duelPopulationPairingFrom ? "population" : "batch",
        } : {}),
        ...(role === "policy" && candidate === undefined
          ? {
              assignment:
                "No active trial; showing champion or first population genome",
            }
          : {}),
        partialFitness: genome.fitness,
        selectedChampion: !!this.champion && candidate === undefined,
        trainingWins: genome.wins,
        selectionPriority: "verified training wins, then reward",
        evaluationOnly: this.spec.component === "evaluation",
        trialsPerGenome: MOTOR_TRIALS_PER_EVOLUTION,
        trainingTrialsPerGenome: MOTOR_TRIALS_PER_EVOLUTION - 1,
        heldoutPopulationMeanReward: this.heldoutPopulationMeanReward,
        agentsPerBatch: this.spec.agents,
        batchesPerScenario: this.trial(1).batches,
        episodesPerEvolution: this.trial(1).episodesPerEvolution,
        compatibilityThreshold: this.compatibilityThreshold,
        targetSpecies: combatSpeciesTarget(this.genomes.length),
        preservedSpeciesCap: combatBudget(this.genomes.length).species,
        evolutionVersion: this.evolutionVersion,
        immigrantGenomesPerEvolution: this.diversity.history.at(-1)?.allocations.fresh ?? combatBudget(this.genomes.length).fresh,
        architectureCells: this.diversity.archive.length,
        generationsWithoutImprovement: this.diversity.stale,
        speciesStagnationGenerations: SPECIES_STAGNATION_GENERATIONS,
        bestFitness: this.champion?.fitness ?? 0,
        bestWins: this.champion?.wins ?? 0,
      },
    };
  }
}

export class CombatPolicy implements Policy {
  constructor(
    private population: CombatNeat,
    private index: number,
  ) {}
  async reset(_seed: number) {
    this.population.assign(this.index);
  }
  async act(observation: PolicyObservation) {
    return this.population.act(this.index, observation);
  }
  inspectInputs() {
    return this.population.inspectInputs(this.index);
  }
  inspectModel() {
    return this.population.inspect("policy", this.index);
  }
  async close() {}
}
/** Load a frozen champion for a downstream skill caller. Call reset before act. */
export function loadCombatSkill(
  sourceRunId: string,
  artifactRoot: string,
  session: RunSpec["combat"] = "C0",
): CombatPolicy {
  if (!/^[a-f0-9-]{36}$/.test(sourceRunId))
    throw new Error("Invalid combat skill source run ID");
  const population = new CombatNeat(
    {
      stage: "pvp",
      combat: session,
      combatSource: sourceRunId,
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
  return new CombatPolicy(population, 0);
}
export class ScriptedCombatPolicy implements Policy {
  async reset() {}
  async close() {}

  async act(observation: PolicyObservation): Promise<Action> {
    const combat = observation.combat;
    if (!combat) return {};
    if (combat.objective === "defend") return { block: true, look: {
      yaw: Math.atan2(-number(combat.targetDx), -number(combat.targetDz)), pitch: 0,
    } };
    if (combat.objective === "retreat") return { controls: { forward: true, sprint: true }, look: {
      yaw: Math.atan2(-number(combat.retreatDx), -number(combat.retreatDz)), pitch: 0,
    } };
    if (!combat.targets || (combat.cues && !combat.targetSight?.visible)) {
      const x = number(combat.lastSeenDx), z = number(combat.lastSeenDz);
      const pose = observation.inputs.channels["self.pose"]?.data as Record<string, unknown> | undefined;
      return { look: {
        yaw: Math.hypot(x, z) > 0.25 ? Math.atan2(-x, -z) : number(pose?.yaw) + 0.25,
        pitch: 0,
      } };
    }
    const dx = number(combat.targetDx);
    const dz = number(combat.targetDz);
    const distance = Math.hypot(dx, dz);
    const weapon = combat.weapon ?? "";
    const bow = weapon === "bow";
    const crossbow = weapon === "crossbow";
    const trident = weapon === "trident";
    const ranged = bow || crossbow || trident;
    const charge = number(combat.itemUseTicks);
    return {
      look: {
        yaw: Math.atan2(-dx, -dz),
        pitch: Math.atan2(number(combat.targetDy) - 0.8, Math.max(0.1, distance)),
      },
      controls: { forward: distance > (ranged ? 7 : 2.4), sprint: !ranged && distance > 4 },
      attack: !ranged && distance <= 3.2 && number(combat.attackReady) >= 0.99,
      use: ranged && charge < (crossbow ? (combat.weaponLoaded ? 2 : 25) : bow ? 20 : 10),
    };
  }

  inspectModel(): ModelInspection {
    return {
      implementation: "ScriptedCombatPolicy", framework: "TypeScript",
      status: "ready", parameters: 0, trainableParameters: 0,
      hyperparameters: { evaluationOnly: true }, nodes: [], edges: [],
    };
  }
}

export class CombatTrainer implements Trainer {
  constructor(private population: CombatNeat) {}
  async observe(agentId: string, transition: Transition) {
    const index = Number(agentId.slice(agentId.lastIndexOf(":") + 1));
    this.population.observe(index, transition.reward, transition.won === true, transition.combatBehavior);
  }
  async endEpisode(_episode: number) {
    this.population.endEpisode();
    return this.population.report();
  }
  async checkpoint() {
    return this.population.checkpoint();
  }
  inspectModel() {
    return this.population.inspect("trainer");
  }
}
