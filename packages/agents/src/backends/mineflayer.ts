import mineflayer, { type Bot } from "mineflayer";
import type {
  Action,
  Environment,
  Observation,
  AgentSetup,
  ArenaPoint,
  AgentInputConfig,
  CaptureFrame,
  CombatCues,
  CombatSwings,
} from "@mlcraft/core";
import { defaultInputs, inputCatalog } from "@mlcraft/core";
import { combatMobTypes } from "../../../core/src/combat.js";
import { chooseMiningTool, INTERACTION_TARGET_LOAD_TIMEOUT_MS, skillAffordance } from "../../../core/src/interaction.js";
import type { InteractionTargetState, SkillRequest, SkillResult } from "../../../core/src/interaction.js";
import { Vec3 } from "vec3";
import { MinecraftInputs } from "../inputs/minecraft.js";
import { sampleTerrain } from "../terrain.js";
import {
  COMBAT_MEMORY_TICKS, COMBAT_REACH, combatAttackTicks, combatItem,
  combatSight, combatTargetSight, projectileIntercept,
} from "../inputs/combat-perception.js";
import { MinecraftProgress } from "../progression.js";
import type { ProgressEvidence } from "@mlcraft/core";
export class MinecraftEnvironment implements Environment {
  private clientTick = 0;
  private lastPhysicsAtMs?: number;
  private lastOpponentUpdates = new Map<number, number>();
  private lastAttackTick = -Infinity;
  private lastHitTick = -Infinity;
  private lastHurtTick = -Infinity;
  private recentSwing = new Map<number, number>();
  private lastSeen?: { position: ArenaPoint; tick: number };
  private lastCombatAction: CombatCues["lastAction"] = {
    forward: false, sprint: false, attack: false, block: false, use: false,
  };
  private combatSwings: CombatSwings = { attempted: 0, executed: 0, cooldown: 0, aim: 0, range: 0 };
  private itemUseMode?: "ranged" | "main" | "off";
  private itemUseStartTick = 0;
  private blocking = false;
  private lastAttackAt = 0;
  private lastAttackTarget?: number;
  private lastRangedAttackAt = 0;
  private lastRangedAttackTick = -Infinity;
  private lastRangedAttackTarget?: number;
  private confirmedHits = 0;
  private recentHurt = new Map<number, number>();
  private usingItemSince = 0;
  private lastDigTarget?: ArenaPoint;
  private static readonly combatMobs = new Set<string>(combatMobTypes);
  private static readonly projectiles = new Set([
    "arrow",
    "spectral_arrow",
    "small_fireball",
    "fireball",
    "potion",
    "trident",
    "llama_spit",
  ]);
  private progression?: MinecraftProgress;
  private progressListener?: (evidence: ProgressEvidence) => void;
  watchProgress(listener: (evidence: ProgressEvidence) => void) {
    this.progressListener = listener;
    return () => {
      this.progressListener = undefined;
      this.progression?.close();
    };
  }
  private sensors?: MinecraftInputs;
  private bot?: Bot;
  async terrain(layer: import("@mlcraft/core").TerrainLayer) {
    if (this.bot?.entity?.position) return sampleTerrain(this.bot, layer);
  }
  private failure?: Error;
  private initialPosition?: ArenaPoint;
  private resetPosition?: ArenaPoint;
  constructor(
    private username: string,
    private config: {
      host: string;
      port: number;
      version: string;
      auth: "offline" | "microsoft";
    },
    private applySetup?: (setup: AgentSetup) => Promise<void>,
    private moveToArena?: () => Promise<void>,
    private inputs: AgentInputConfig = structuredClone(defaultInputs),
    private assetDirectory?: string,
    private combatBounds?: {
      minX: number;
      maxX: number;
      minZ: number;
      maxZ: number;
    },
    private combatOpponent?: string,
  ) {}
  private isCombatTarget(entity: Bot["entity"]) {
    const bounds = this.combatBounds;
    return (this.combatOpponent
      ? entity.username === this.combatOpponent
      : MinecraftEnvironment.combatMobs.has(entity.name ?? "")) &&
      (!bounds || (entity.position.x >= bounds.minX && entity.position.x <= bounds.maxX &&
        entity.position.z >= bounds.minZ && entity.position.z <= bounds.maxZ));
  }
  async connect() {
    const bot = mineflayer.createBot({
      ...this.config,
      username: this.username,
      respawn: false,
    });
    this.bot = bot;
    bot.on("physicsTick", () => {
      this.clientTick++;
      this.lastPhysicsAtMs = performance.now();
    });
    const opponentUpdated = (entity: Bot["entity"]) => {
      if (this.combatBounds && this.isCombatTarget(entity)) this.lastOpponentUpdates.set(entity.id, performance.now());
    };
    bot.on("entityMoved", opponentUpdated);
    bot.on("entitySpawn", opponentUpdated);
    bot.on("entitySwingArm", (entity) => {
      if (this.combatBounds && this.isCombatTarget(entity)) this.recentSwing.set(entity.id, this.clientTick);
    });
    bot.on("entityHurt", (entity) => {
      const timedCombat = Boolean(this.combatBounds);
      const now = timedCombat ? this.clientTick : Date.now();
      if (entity?.id !== undefined) this.recentHurt.set(entity.id, now);
      if (entity?.id === bot.entity?.id) this.lastHurtTick = this.clientTick;
      if (
        (entity?.id === this.lastAttackTarget &&
          now - (timedCombat ? this.lastAttackTick : this.lastAttackAt) < (timedCombat ? 24 : 1200)) ||
        (entity?.id === this.lastRangedAttackTarget &&
          now - (timedCombat ? this.lastRangedAttackTick : this.lastRangedAttackAt) < (timedCombat ? 60 : 3000))
      ) {
        this.confirmedHits++;
        this.lastHitTick = this.clientTick;
      }
    });
    this.sensors = new MinecraftInputs(bot, this.inputs, this.assetDirectory);
    if (this.progressListener && this.config.version === "1.18.1")
      this.progression = new MinecraftProgress(bot, (evidence) =>
        this.progressListener?.(evidence),
      );
    bot.on("error", (err) => {
      this.failure = err;
    });
    bot.on("kicked", (reason) => {
      this.failure = new Error(
        `Kicked: ${typeof reason === "string" ? reason : JSON.stringify(reason)}`,
      );
    });
    bot.on("end", () => {
      this.failure ??= new Error("Minecraft connection ended");
    });
    await new Promise<void>((resolve, reject) => {
      let spawned = false,
        positioned = false;
      const timeout = setTimeout(
        () => finish(new Error("Minecraft spawn timed out after 30 seconds")),
        30000,
      );
      const spawn = () => {
        spawned = true;
        if (positioned) finish();
      };
      // Await Mineflayer's delayed initial position acknowledgement before teleporting.
      const position = () => {
        positioned = true;
        if (spawned) finish();
      };
      const error = (err: Error) => finish(err);
      const end = () =>
        finish(this.failure ?? new Error("Disconnected before spawn"));
      const finish = (err?: Error) => {
        clearTimeout(timeout);
        bot.removeListener("spawn", spawn);
        bot.removeListener("forcedMove", position);
        bot.removeListener("error", error);
        bot.removeListener("end", end);
        err ? reject(err) : resolve();
      };
      bot.once("spawn", spawn);
      bot.once("forcedMove", position);
      bot.once("error", error);
      bot.once("end", end);
    });
    this.initialPosition = { ...bot.entity.position };
    this.progression?.sample();
    this.progression?.setOrigin("live");
  }
  observe(tick: number): Observation {
    if (this.failure) throw this.failure;
    if (!this.bot?.entity) throw new Error("Agent is not spawned");
    const b = this.bot;
    const sampledAtMs = performance.now();
    const p = b.entity.position;
    const useCombatCues = Boolean(this.combatBounds);
    const fov = this.inputs.limits.visionFov;
    const inventory: Record<string, number> = {};
    for (const item of b.inventory.slots
      .slice(5)
      .filter((item) => item !== null))
      inventory[item.name] = (inventory[item.name] ?? 0) + item.count;
    const targets = Object.values(b.entities)
      .filter(
        (entity) =>
          this.isCombatTarget(entity) && entity.position.distanceTo(p) < 32,
      )
      .sort((a, c) => a.position.distanceTo(p) - c.position.distanceTo(p))
      .map((entity) => ({
        id: entity.id,
        type: this.combatOpponent ? "player" : entity.name!,
        position: {
          x: entity.position.x,
          y: entity.position.y,
          z: entity.position.z,
        },
        velocity: {
          x: entity.velocity.x,
          y: entity.velocity.y,
          z: entity.velocity.z,
        },
        onFire: (Number(entity.metadata?.[0] ?? 0) & 1) !== 0,
        recentlyHurt: (useCombatCues ? this.clientTick : Date.now()) -
          (this.recentHurt.get(entity.id) ?? -Infinity) < (useCombatCues ? 14 : 700),
        ...(useCombatCues ? {
          sight: combatTargetSight(b, entity, fov,
            this.clientTick - (this.recentSwing.get(entity.id) ?? -Infinity) <= 6),
        } : {}),
        ...(entity.name === "creeper"
          ? {
              creeperFuse: Number(entity.metadata?.[16] ?? 0),
              creeperCharged: Boolean(entity.metadata?.[17]),
              creeperIgnited: Boolean(entity.metadata?.[18]),
            }
          : {}),
        ...(typeof (entity as unknown as { health?: number }).health ===
        "number"
          ? { health: (entity as unknown as { health: number }).health }
          : {}),
      }));
    const projectiles = Object.values(b.entities)
      .filter(
        (entity) =>
          MinecraftEnvironment.projectiles.has(entity.name ?? "") &&
          entity.position.distanceTo(p) < 24 &&
          (!this.combatBounds ||
            (entity.position.x >= this.combatBounds.minX &&
              entity.position.x <= this.combatBounds.maxX &&
              entity.position.z >= this.combatBounds.minZ &&
              entity.position.z <= this.combatBounds.maxZ)),
      )
      .filter((entity) => !useCombatCues || combatSight(b, entity, fov).visible)
      .map((entity) => ({
        position: {
          x: entity.position.x,
          y: entity.position.y,
          z: entity.position.z,
        },
        velocity: {
          x: entity.velocity.x,
          y: entity.velocity.y,
          z: entity.velocity.z,
        },
        ...(useCombatCues ? {
          intercept: projectileIntercept(entity.position.minus(p.offset(0, 0.9, 0)),
            entity.velocity.minus(b.entity.velocity)),
        } : {}),
        distanceSquared: entity.position.distanceSquared(p),
      }))
      .sort((a, c) => ((("intercept" in a ? a.intercept?.ticks : undefined) ?? Infinity) -
        (("intercept" in c ? c.intercept?.ticks : undefined) ?? Infinity)) ||
        a.distanceSquared - c.distanceSquared)
      .slice(0, 4)
      .map(({ distanceSquared, ...projectile }) => projectile);
    const effects = Object.values(b.entity.effects ?? {}) as Array<{
      id?: number;
    }>;
    const crossbowNbt = b.heldItem?.nbt as
      { value?: { Charged?: { value?: number | boolean } } } | undefined;
    const visibleTarget = targets.find((target) => target.sight?.visible);
    if (visibleTarget) this.lastSeen = { position: visibleTarget.position, tick: this.clientTick };
    const targetWithinReach = targets.some(({ sight, position }) => sight?.visible &&
      Math.hypot(position.x - p.x, position.y - p.y, position.z - p.z) <= COMBAT_REACH);
    const crosshairTarget = targetWithinReach ? b.entityAtCursor(COMBAT_REACH) : null;
    const effectsStrength = (name: string) => {
      const id = b.registry.effectsByName[name]?.id;
      const effect = id === undefined ? undefined : b.entity.effects?.[id];
      return effect ? Math.min(1, (effect.amplifier + 1) / 4) : 0;
    };
    const memoryAge = this.clientTick - (this.lastSeen?.tick ?? -Infinity);
    const hitAgeTicks = this.clientTick - this.lastHitTick;
    const hurtAgeTicks = this.clientTick - this.lastHurtTick;
    const absorptionIndex = (b.registry.entitiesByName.player as { metadataKeys?: string[] } | undefined)
      ?.metadataKeys?.indexOf("player_absorption") ?? -1;
    const cues: CombatCues | undefined = useCombatCues ? {
      crosshairOnTarget: targets.some((target) => target.id === crosshairTarget?.id && target.sight?.visible),
      targetWithinReach,
      ...(this.lastSeen && memoryAge <= COMBAT_MEMORY_TICKS ? {
        lastSeen: { position: this.lastSeen.position, ageTicks: memoryAge },
      } : {}),
      ...(hitAgeTicks <= COMBAT_MEMORY_TICKS ? { hitAgeTicks } : {}),
      ...(hurtAgeTicks <= COMBAT_MEMORY_TICKS ? { hurtAgeTicks } : {}),
      lastAction: this.lastCombatAction,
      hotbar: Array.from({ length: 9 }, (_, slot) =>
        combatItem(b.inventory.slots[36 + slot]?.name, b.registry.foodsByName)),
      selectedSlot: b.quickBarSlot,
      offhandConsumable: combatItem(b.inventory.slots[45]?.name, b.registry.foodsByName).consumable,
      saturation: b.foodSaturation,
      absorption: Number(b.entity.metadata?.[absorptionIndex >= 0 ? absorptionIndex : 15] ?? 0),
      effects: {
        speed: effectsStrength("Speed"), strength: effectsStrength("Strength"),
        resistance: effectsStrength("Resistance"), regeneration: effectsStrength("Regeneration"),
        weakness: effectsStrength("Weakness"), jumpBoost: effectsStrength("JumpBoost"),
      },
    } : undefined;
    return {
      position: { x: p.x, y: p.y, z: p.z },
      health: b.health,
      food: b.food,
      inventory,
      tick,
      combat: {
        targets,
        projectiles,
        ...(cues ? {
          cues, swings: { ...this.combatSwings },
          clock: {
            sampledAtMs, physicsTick: this.clientTick, lastPhysicsAtMs: this.lastPhysicsAtMs,
            lastOpponentUpdateMs: this.lastOpponentUpdates.get(targets[0]?.id),
          },
        } : {}),
        confirmedHits: this.confirmedHits,
        shieldRaised: this.blocking,
        selfOnFire: (Number(b.entity.metadata?.[0] ?? 0) & 1) !== 0,
        poisoned: effects.some((effect) => effect.id === 19),
        slowed: effects.some((effect) => effect.id === 2),
        withered: effects.some((effect) => effect.id === 20),
        itemUseTicks: this.usingItemSince
          ? useCombatCues ? this.clientTick - this.itemUseStartTick : (Date.now() - this.usingItemSince) / 50
          : 0,
        weaponLoaded:
          crossbowNbt?.value?.Charged?.value === 1 ||
          crossbowNbt?.value?.Charged?.value === true,
        equippedWeapon: b.heldItem?.name,
        equippedArmor: b.inventory.slots.slice(5, 9).flatMap((item) => item ? [item.name] : []),
        equippedShield: b.inventory.slots[45]?.name === "shield",
        attackReady: Math.min(
          1,
          useCombatCues ? (this.clientTick - this.lastAttackTick) / combatAttackTicks(b) :
            (Date.now() - this.lastAttackAt) / (b.heldItem?.name.endsWith("_axe") ? 1100 : 650),
        ),
      },
      inputs: this.sensors!.observe(tick),
    };
  }
  async apply(action: Action) {
    if (this.failure) throw this.failure;
    const b = this.bot!;
    this.lastDigTarget = undefined;
    b.clearControlStates();
    for (const [control, value] of Object.entries(action.controls ?? {}))
      b.setControlState(control as mineflayer.ControlState, Boolean(value));
    if (action.look) await b.look(action.look.yaw, action.look.pitch, true);
    if (action.hotbarSlot !== undefined && Number.isInteger(action.hotbarSlot) &&
      action.hotbarSlot >= 0 && action.hotbarSlot < 9 && action.hotbarSlot !== b.quickBarSlot) {
      if (this.blocking || this.usingItemSince) b.deactivateItem();
      this.blocking = false;
      this.usingItemSince = 0;
      this.itemUseMode = undefined;
      b.setQuickBarSlot(action.hotbarSlot);
      this.lastAttackTick = this.clientTick;
    }
    if (action.equip && b.heldItem?.name !== action.equip) {
      const item = b.inventory.items().find((entry) => entry.name === action.equip);
      if (item) await b.equip(item, "hand");
    }
    const trackRangedShot = () => {
      const aimed = b.entityAtCursor(32);
      if (
        aimed &&
        this.isCombatTarget(aimed)
      ) {
        this.lastRangedAttackTarget = aimed.id;
        this.lastRangedAttackAt = Date.now();
        this.lastRangedAttackTick = this.clientTick;
      }
    };
    const block = !!action.block && b.inventory.slots[45]?.name === "shield";
    const selected = action.consume === "off" ? b.inventory.slots[45] : b.heldItem;
    const consume = action.consume && combatItem(selected?.name, b.registry.foodsByName).consumable;
    const useMode = block ? undefined : consume ? action.consume :
      action.use && combatItem(b.heldItem?.name, b.registry.foodsByName).ranged ? "ranged" : undefined;
    this.lastCombatAction = {
      forward: !!action.controls?.forward, sprint: !!action.controls?.sprint,
      attack: !!action.attack, block, use: !!useMode,
    };
    if (this.blocking && !block) {
      b.deactivateItem();
      this.blocking = false;
    }
    if (this.usingItemSince && this.itemUseMode !== useMode) {
      if (this.itemUseMode === "ranged") trackRangedShot();
      b.deactivateItem();
      this.usingItemSince = 0;
      this.itemUseMode = undefined;
    }
    if (block && !this.blocking) {
      b.activateItem(true);
      this.blocking = true;
    }
    if (useMode && !this.usingItemSince) {
      if (useMode === "ranged" && b.heldItem?.name === "crossbow") trackRangedShot();
      b.activateItem(useMode === "off");
      this.usingItemSince = Date.now();
      this.itemUseStartTick = this.clientTick;
      this.itemUseMode = useMode;
    }
    if (action.attack) {
      const combat = Boolean(this.combatBounds);
      const ready = combat ? this.clientTick - this.lastAttackTick >= combatAttackTicks(b) :
        Date.now() - this.lastAttackAt >= (b.heldItem?.name.endsWith("_axe") ? 1100 : 650);
      const entity = ready && !block && !useMode ? b.entityAtCursor(COMBAT_REACH) : null;
      const validTarget = entity && this.isCombatTarget(entity) &&
        (!combat || combatSight(b, entity, this.inputs.limits.visionFov).visible);
      if (combat) {
        this.combatSwings.attempted++;
        if (!ready) this.combatSwings.cooldown++;
        else if (validTarget) this.combatSwings.executed++;
        else if (b.nearestEntity((target) => this.isCombatTarget(target) &&
          target.position.distanceSquared(b.entity.position) <= COMBAT_REACH ** 2)) this.combatSwings.aim++;
        else this.combatSwings.range++;
      }
      if (entity && validTarget && !block && !useMode) {
        b.attack(entity);
        this.lastAttackAt = Date.now();
        this.lastAttackTick = this.clientTick;
        this.lastAttackTarget = entity.id;
      }
    }
    if (action.dig) {
      const block = b.blockAtCursor(4.5);
      // The policy must supply its own look action. Mineflayer otherwise
      // rotates to the block as part of dig(), hiding an aim action from NEAT.
      if (block && b.canDigBlock(block)) {
        this.lastDigTarget = { x: block.position.x, y: block.position.y, z: block.position.z };
        let aborted = false;
        let confirmed = false;
        let confirm = () => {};
        const confirmation = new Promise<void>((resolve) => { confirm = resolve; });
        const onBlockChange = (packet: { location: ArenaPoint; type: number }) => {
          if (packet.type === 0 && packet.location.x === block.position.x &&
              packet.location.y === block.position.y && packet.location.z === block.position.z) {
            confirmed = true;
            confirm();
          }
        };
        b._client.on("block_change", onBlockChange);
        const keepTarget = setInterval(() => {
          if (!b.blockAtCursor(4.5)?.position.equals(block.position)) {
            aborted = true;
            b.stopDigging();
          }
        }, 50);
        try {
          try {
            await b.dig(block, "ignore");
          } catch (error) {
            if (!aborted) throw error;
          }
          if (!aborted && !confirmed) {
            let timer: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([confirmation, new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 500);
            })]);
            if (timer) clearTimeout(timer);
          }
        } finally {
          clearInterval(keepTarget);
          b._client.removeListener("block_change", onBlockChange);
        }
        if (aborted || !confirmed) this.lastDigTarget = undefined;
      }
    }
  }
  async prepareInteraction(request: SkillRequest) {
    if (this.failure) throw this.failure;
    const target = request.target.position;
    if (!target) throw new Error("Interaction target position is missing");
    const b = this.bot!;
    const position = new Vec3(target.x, target.y, target.z);
    const expected = request.target.block?.replace(/^minecraft:/, "");
    const deadline = Date.now() + INTERACTION_TARGET_LOAD_TIMEOUT_MS;
    let nextRepairAt = Date.now() + 2500;
    while (b.blockAt(position)?.name !== expected && Date.now() < deadline) {
      if (this.failure) throw this.failure;
      if (this.moveToArena && Date.now() >= nextRepairAt) {
        // A previous trial's late dig can remove a block after the arena
        // rebuild. Arena spawn restores this cell's target on the server and
        // sends a fresh block update to this client.
        await this.moveToArena();
        nextRepairAt = Date.now() + 2500;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const observed = b.blockAt(position)?.name;
    if (observed !== expected)
      throw new Error(`Interaction target did not load: expected ${expected} at ${position.toString()}, observed ${observed ?? "unloaded chunk"}`);
    await b.lookAt(position.offset(0.5, 0.5, 0.5), true);
    await b.look(request.parameters?.startYaw ?? b.entity.yaw + 0.45,
      request.parameters?.startPitch ?? Math.max(-1.5, Math.min(1.5, b.entity.pitch + 0.2)), true);
  }
  async inspectInteraction(request: SkillRequest): Promise<InteractionTargetState> {
    if (this.failure) throw this.failure;
    const target = request.target.position;
    if (!target) throw new Error("Interaction target position is missing");
    const b = this.bot!;
    const position = new Vec3(target.x, target.y, target.z);
    const eyeHeight = (b.entity as typeof b.entity & { eyeHeight?: number }).eyeHeight ?? 1.62;
    const eye = b.entity.position.offset(0, eyeHeight, 0);
    const delta = position.offset(0.5, 0.5, 0.5).minus(eye);
    const distance = delta.norm();
    const yaw = b.entity.yaw, pitch = b.entity.pitch;
    const dot = (-Math.sin(yaw) * Math.cos(pitch) * delta.x + Math.sin(pitch) * delta.y -
      Math.cos(yaw) * Math.cos(pitch) * delta.z) / Math.max(0.001, distance);
    const cursor = b.blockAtCursor(4.5);
    return {
      targetExists: b.blockAt(position)?.name === request.target.block?.replace(/^minecraft:/, ""),
      aimed: !!cursor?.position.equals(position),
      ...(cursor ? { cursorBlock: cursor.name } : {}),
      ...(this.lastDigTarget ? { lastDigTarget: this.lastDigTarget } : {}),
      ...(b.heldItem ? { heldItem: b.heldItem.name } : {}),
      distance,
      aimErrorDegrees: Math.acos(Math.max(-1, Math.min(1, dot))) * 180 / Math.PI,
    };
  }
  async executeSkill(request: SkillRequest): Promise<SkillResult> {
    if (this.failure) throw this.failure;
    const started = Date.now();
    const bot = this.bot!;
    let actions = 0;
    let toolCorrect: boolean | undefined;
    const inventory = () => Object.fromEntries(
      bot.inventory.items().map((item) => [
        item.name,
        bot.inventory.items().filter((entry) => entry.name === item.name)
          .reduce((count, entry) => count + entry.count, 0),
      ]),
    );
    const before = inventory();
    const result = (
      status: SkillResult["status"],
      reason?: SkillResult["reason"],
      targetRemoved?: boolean,
      missing?: SkillResult["missing"],
    ): SkillResult => {
      const after = inventory();
      const delta = Object.fromEntries(
        [...new Set([...Object.keys(before), ...Object.keys(after)])]
          .map((item) => [item, (after[item] ?? 0) - (before[item] ?? 0)])
          .filter(([, count]) => count !== 0),
      ) as Record<string, number>;
      return {
        status,
        ...(reason ? { reason } : {}),
        state_delta: { inventory: delta, ...(targetRemoved !== undefined ? { targetRemoved } : {}) },
        duration_ms: Date.now() - started,
        metrics: { actions, ...(toolCorrect !== undefined ? { toolCorrect } : {}) },
        ...(missing ? { missing } : {}),
      };
    };
    const target = request.target.position;
    if (!target || !request.target.block || !["AIM", "MINE"].includes(request.skill))
      return result("FAILURE", "INTERACTION_FAILED");
    const position = new Vec3(target.x, target.y, target.z);
    const expected = request.target.block.replace(/^minecraft:/, "");
    const readyDeadline = Date.now() + 5000;
    let block = bot.blockAt(position);
    while (block?.name !== expected && Date.now() < readyDeadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      block = bot.blockAt(position);
    }
    const distance = bot.entity.position.offset(0, 1.62, 0)
      .distanceTo(position.offset(0.5, 0.5, 0.5));
    const affordance = skillAffordance(request, {
      inventory: before,
      distance,
      targetExists: block?.name === expected,
    });
    if (!affordance.executable)
      return result("FAILURE", affordance.reason, undefined, affordance.missing);
    try {
      if (request.parameters?.startYaw !== undefined) {
        await bot.look(request.parameters.startYaw, request.parameters.startPitch ?? 0, true);
        actions++;
      }
      await bot.lookAt(position.offset(0.5, 0.5, 0.5), true);
      actions++;
      if (!bot.blockAtCursor(4.5)?.position.equals(position))
        return result("FAILURE", "TARGET_UNREACHABLE");
      if (request.skill === "AIM") return result("SUCCESS");
      const tool = chooseMiningTool(expected, before);
      if (tool) {
        const item = bot.inventory.items().find((entry) => entry.name === tool);
        if (!item) return result("FAILURE", "MISSING_TOOL");
        await bot.equip(item, "hand");
        actions++;
        toolCorrect = true;
      }
      if (!bot.canDigBlock(block!)) return result("FAILURE", "TARGET_UNREACHABLE");
      await bot.dig(block!, true);
      actions++;
      const deadline = Date.now() + 1500;
      while (Date.now() < deadline && bot.blockAt(position)?.name === expected)
        await new Promise((resolve) => setTimeout(resolve, 50));
      const removed = bot.blockAt(position)?.name !== expected;
      return removed ? result("SUCCESS", undefined, true) : result("FAILURE", "INTERACTION_FAILED", false);
    } catch (error) {
      const message = String((error as Error).message);
      return result("FAILURE", /far|reach|view/i.test(message) ? "TARGET_UNREACHABLE" : "INTERACTION_FAILED");
    }
  }
  async close() {
    this.blocking = false;
    if (this.usingItemSince) this.bot?.deactivateItem();
    this.usingItemSince = 0;
    this.progression?.close();
    this.progression = undefined;
    this.sensors?.close();
    this.sensors = undefined;
    this.bot?.clearControlStates();
    this.bot?.quit();
    this.bot = undefined;
  }
  capture(frame: CaptureFrame) {
    if (!this.sensors) throw new Error("Agent is not connected");
    this.sensors.capture(frame);
  }
  async reset(setup: AgentSetup) {
    if (!this.applySetup)
      throw new Error(
        "This Minecraft connection has no managed agent setup adapter",
      );
    this.progression?.setOrigin("setup");
    this.bot!.clearControlStates();
    if (this.blocking) {
      this.bot!.deactivateItem();
      this.blocking = false;
    }
    if (this.usingItemSince) {
      this.bot!.deactivateItem();
      this.usingItemSince = 0;
    }
    this.lastAttackAt = 0;
    this.lastAttackTick = -Infinity;
    this.lastHitTick = -Infinity;
    this.lastHurtTick = -Infinity;
    this.lastSeen = undefined;
    this.lastOpponentUpdates.clear();
    this.recentSwing.clear();
    this.lastCombatAction = { forward: false, sprint: false, attack: false, block: false, use: false };
    this.combatSwings = { attempted: 0, executed: 0, cooldown: 0, aim: 0, range: 0 };
    this.itemUseMode = undefined;
    this.lastDigTarget = undefined;
    this.lastAttackTarget = undefined;
    this.lastRangedAttackAt = 0;
    this.lastRangedAttackTick = -Infinity;
    this.lastRangedAttackTarget = undefined;
    this.confirmedHits = 0;
    this.recentHurt.clear();
    await this.respawn();
    const resetBot = this.bot!;
    let vitalsSynced = !setup.resetVitals;
    const healthUpdate = () => {
      if (
        Math.abs(resetBot.health - setup.health) < 0.1 &&
        resetBot.food === setup.food
      )
        vitalsSynced = true;
    };
    resetBot.on("health", healthUpdate);
    try {
      await this.applySetup(setup);
      const deadline = Date.now() + 5000;
      this.resetPosition ??= setup.spawn ?? this.initialPosition;
      const position = setup.spawn ?? this.resetPosition;
      const minecraftSlot = (slot: number) =>
        slot <= 8 ? slot + 36 : slot <= 35 ? slot : slot <= 39 ? 44 - slot : 45;
      while (Date.now() < deadline) {
        if (this.failure) throw this.failure;
        const bot = this.bot!;
        const ready =
          setup.items.every((item) => {
            const actual = bot.inventory.slots[minecraftSlot(item.slot)];
            return (
              actual?.name === item.item.replace(/^minecraft:/, "") &&
              actual.count === item.count
            );
          }) &&
          (!setup.clearInventory ||
            bot.inventory.slots
              .slice(5)
              .every(
                (item, index) =>
                  !item ||
                  setup.items.some(
                    (configured) =>
                      minecraftSlot(configured.slot) === index + 5,
                  ),
              )) &&
          (!setup.resetVitals ||
            (vitalsSynced && bot.experience.level === setup.experienceLevel)) &&
          bot.quickBarSlot === setup.heldSlot &&
          (setup.gamemode === "world" ||
            bot.game.gameMode === setup.gamemode) &&
          (!position ||
            (Math.abs(bot.entity.position.x - position.x) < 1 &&
              Math.abs(bot.entity.position.z - position.z) < 1));
        if (ready) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(
        `Agent setup was applied but client inventory/vitals did not synchronise before the deadline: ${JSON.stringify({ observed: this.observe(0), expected: setup, heldSlot: this.bot!.quickBarSlot, experienceLevel: this.bot!.experience.level, gamemode: this.bot!.game.gameMode })}`,
      );
    } finally {
      resetBot.removeListener("health", healthUpdate);
      this.progression?.sample();
      this.progression?.setOrigin("live");
    }
  }
  async respawn() {
    if (this.failure) throw this.failure;
    const bot = this.bot!;
    if (bot.health > 0) return;
    await new Promise<void>((resolve, reject) => {
      let spawned = false,
        positioned = false;
      const timer = setTimeout(
        () => finish(new Error("Agent respawn timed out")),
        15000,
      );
      const spawn = () => {
        spawned = true;
        if (positioned) finish();
      };
      const position = () => {
        positioned = true;
        if (spawned) finish();
      };
      const end = () =>
        finish(this.failure ?? new Error("Disconnected during respawn"));
      const finish = (error?: Error) => {
        clearTimeout(timer);
        bot.removeListener("spawn", spawn);
        bot.removeListener("forcedMove", position);
        bot.removeListener("end", end);
        error ? reject(error) : resolve();
      };
      bot.once("spawn", spawn);
      bot.once("forcedMove", position);
      bot.once("end", end);
      bot.respawn();
    });
  }
  async teleport(position: ArenaPoint) {
    if (!this.moveToArena)
      throw new Error("This Minecraft connection has no arena spawn adapter");
    this.bot!.clearControlStates();
    await this.moveToArena();
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (this.failure) throw this.failure;
      const actual = this.bot!.entity.position;
      if (
        Math.abs(actual.x - position.x) < 0.8 &&
        Math.abs(actual.y - position.y) < 0.8 &&
        Math.abs(actual.z - position.z) < 0.8
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("Arena teleport was not synchronised to the agent client");
  }
}
