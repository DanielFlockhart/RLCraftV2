import type { Bot } from "mineflayer";
import type { CombatTargetSight } from "@mlcraft/core";
import type { Vec3 } from "vec3";
import { sightRay } from "./vision.js";

export const COMBAT_REACH = 3.2;
export const COMBAT_MEMORY_TICKS = 60;

export function combatSight(bot: Bot, entity: Bot["entity"], fov: number) {
  const eyeHeight = (bot.entity as unknown as { eyeHeight?: number }).eyeHeight ?? 1.62;
  const origin = bot.entity.position.offset(0, eyeHeight, 0);
  const center = entity.position.offset(0, (entity.height || 1) / 2, 0);
  const delta = center.minus(origin);
  const yawError = Math.atan2(Math.sin(Math.atan2(-delta.x, -delta.z) - bot.entity.yaw),
    Math.cos(Math.atan2(-delta.x, -delta.z) - bot.entity.yaw));
  const elevation = Math.atan2(delta.y, Math.hypot(delta.x, delta.z));
  const pitchError = elevation - bot.entity.pitch;
  const extent = Math.atan2(Math.max(entity.width || 0.1, entity.height || 0.1) / 2, delta.norm());
  const halfFov = fov * Math.PI / 360;
  const inView = Math.abs(yawError) <= halfFov + extent &&
    Math.abs(pitchError) <= Math.atan(Math.tan(halfFov) * 0.75) + extent;
  const visible = inView && [center, center.offset(0, (entity.height || 0.1) * 0.35, 0)].some((point) => {
    const ray = point.minus(origin);
    const distance = ray.norm();
    if (distance < 0.01) return true;
    const hit = sightRay(bot, origin, ray.scaled(1 / distance), distance);
    return !hit.unknown && hit.distance >= distance - 0.05;
  });
  return { inView, visible, yawError, pitchError, elevation };
}

export function combatTargetSight(
  bot: Bot, entity: Bot["entity"], fov: number, recentSwing: boolean,
): CombatTargetSight {
  const sight = combatSight(bot, entity, fov);
  const flags = Number(entity.metadata?.[0] ?? 0);
  const metadataKeys = (bot.registry.entitiesByName[entity.name ?? entity.type] as
    { metadataKeys?: string[] } | undefined)?.metadataKeys;
  const useIndex = metadataKeys?.indexOf("living_entity_flags") ?? -1;
  const handFlags = Number(entity.metadata?.[useIndex >= 0 ? useIndex : 8] ?? 0);
  const usingItem = (handFlags & 1) !== 0;
  const weapon = entity.heldItem?.name;
  const offhand = entity.equipment?.[1]?.name;
  const facing = Math.cos(entity.yaw - Math.atan2(
    entity.position.x - bot.entity.position.x, entity.position.z - bot.entity.position.z,
  ));
  return {
    ...sight, facing, weapon, offhand, usingItem, recentSwing,
    shieldRaised: usingItem && ((handFlags & 2) !== 0 ? offhand : weapon) === "shield",
    sprinting: (flags & 8) !== 0,
    onGround: Boolean(entity.onGround),
    falling: entity.velocity.y < -0.03,
  };
}

export function projectileIntercept(offset: Vec3, relativeVelocity: Vec3) {
  const speed = relativeVelocity.dot(relativeVelocity);
  const ticks = speed > 1e-6 ? -offset.dot(relativeVelocity) / speed : 0;
  if (ticks <= 0 || ticks > 40) return undefined;
  const miss = offset.plus(relativeVelocity.scaled(ticks)).norm();
  if (miss > 1.25) return undefined;
  return { ticks, miss };
}

export function combatItem(name: string | undefined, foods: Record<string, unknown>) {
  return {
    melee: !!name && (name.endsWith("_sword") || name.endsWith("_axe") || name === "mace"),
    ranged: name === "bow" || name === "crossbow" || name === "trident",
    consumable: !!name && (Object.hasOwn(foods, name) || name === "potion" || name === "milk_bucket"),
  };
}

export function combatAttackTicks(bot: Bot) {
  const entry = bot.registry.attributesByName.attackSpeed as string | { resource?: string } | undefined;
  const key = (typeof entry === "string" ? entry : entry?.resource) ?? "minecraft:attack_speed";
  const attributes = (bot.entity as unknown as {
    attributes?: Record<string, { value: number; modifiers?: { amount: number; operation: number }[] }>;
  }).attributes;
  const attribute = attributes?.[key] ?? attributes?.["minecraft:generic.attack_speed"] ?? attributes?.["generic.attack_speed"];
  if (!attribute) return bot.heldItem?.name.endsWith("_axe") ? 22 : 13;
  const modifiers = attribute.modifiers ?? [];
  const base = modifiers.filter((m) => m.operation === 0).reduce((value, m) => value + m.amount, attribute.value);
  const scaled = modifiers.filter((m) => m.operation === 1).reduce((value, m) => value + base * m.amount, base);
  const speed = modifiers.filter((m) => m.operation === 2).reduce((value, m) => value * (1 + m.amount), scaled);
  return Number.isFinite(speed) && speed > 0 ? Math.max(1, 20 / speed) : 13;
}
