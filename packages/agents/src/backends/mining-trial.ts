import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import type { Action, ArenaPoint } from "@mlcraft/core";
import type { SkillFixture, SkillTrial } from "../../../core/src/phase3.js";
import { arenaCellOrigin } from "../../../core/src/arenas.js";
import { harvesting, materials, picks } from "../../../core/src/generalist.js";

const tools = [...picks, "iron_axe", "iron_shovel", "iron_hoe", "shears"];
const toolCode = (name?: string) =>
  (tools.indexOf(name ?? "") + 1) / tools.length;
const materialCode = (name?: string) =>
  (materials.indexOf(name ?? "") + 1) / materials.length;

export async function miningTrial(
  b: Bot,
  f: SkillFixture,
  index: number,
  apply: (a: Action) => Promise<void>,
): Promise<SkillTrial> {
  const m = f.mining!,
    origin = arenaCellOrigin(f.arena, index);
  const world = (p: ArenaPoint) =>
    new Vec3(origin.x + 1 + p.x, origin.y + 1 + p.y, origin.z + 1 + p.z);
  const targets = f.targets.map(world),
    clearance = m.clearance.map(world);
  const aim = m.variant < 16,
    extract = m.variant >= 32;
  const required = harvesting(f.item);
  const count = () =>
    b.inventory
      .items()
      .filter((i) => i.name === f.output)
      .reduce((n, i) => n + i.count, 0);
  const before = count(),
    initial = b.entity.position.clone();
  const removed = new Set<string>();
  let remembered: Vec3 | undefined,
    digging: Promise<void> | undefined,
    error: string | undefined;
  let firstSight: number | undefined, lostSight = false, reacquiredAt: number | undefined;
  let alignedTicks = 0,
    ticks = 0,
    acquired = 0,
    wrong = 0,
    attempts = 0,
    correct = 0,
    switches = 0,
    started = 0,
    digTime = 1,
    turned = false;
  const durability = (slot: number) => {
    const item = b.inventory.slots[36 + slot];
    return item?.maxDurability
      ? Math.max(0, item.maxDurability - (item.durabilityUsed ?? 0))
      : 0;
  };
  const initialUses=Array.from({length:9},(_,slot)=>durability(slot));
  if (m.replace && durability(0) !== 1)
    throw Error("Tool replacement lesson requires the updated setup plugin");
  const suitable = () =>
    m.replace && durability(0) > 0 && b.quickBarSlot !== 0
      ? false
      : m.tool === "hand"
        ? !b.heldItem
        : required.tier
          ? picks.indexOf(b.heldItem?.name ?? "") >= required.tier - 1
          : b.heldItem?.name === m.tool;
  const center = (p: Vec3) => p.offset(0.5, 0.5, 0.5);
  const visible = (p: Vec3) => {
    const pos = center(p),
      eye = b.entity.position.offset(0, 1.62, 0),
      diff = pos.minus(eye);
    const pitch = b.entity.pitch,
      yaw = b.entity.yaw;
    const dot =
      -(diff.x * Math.sin(yaw) + diff.z * Math.cos(yaw)) * Math.cos(pitch) +
      diff.y * Math.sin(pitch);
    const block = b.blockAt(p);
    return dot > 0.55 * diff.norm() && !!block && b.canSeeBlock(block);
  };
  await b.look(f.yaw, aim && m.variant === 2 ? -0.35 : 0, true);
  function inspect() {
    const pos = b.entity.position,
      eye = pos.offset(0, 1.62, 0),
      cursor = b.blockAtCursor(4.5);
    const remaining = targets.filter((t) => !removed.has(t.toString()));
    const covers = clearance.filter((t) => b.blockAt(t)?.name === "dirt");
    const candidates = covers.length ? covers : remaining;
    const seen = candidates
      .filter(visible)
      .sort((a, b) => eye.distanceTo(a) - eye.distanceTo(b));
    const aligned =
      !!cursor &&
      candidates.some((t) => cursor.position.equals(t)) &&
      cursor.name === (covers.length ? "dirt" : f.item);
    if (aligned && ticks > 0) alignedTicks++;
    if (aligned && !acquired) acquired = Math.max(1, ticks);
    if (seen.length) {
      remembered = center(seen[0]);
      firstSight ??= ticks;
      if (lostSight) reacquiredAt ??= ticks;
    } else if (firstSight !== undefined) lostSight = true;
    const drop =
      extract &&
      b.nearestEntity(
        (e) =>
          e.name === "item" &&
          e.position.x >= origin.x + 1 &&
          e.position.x < origin.x + 16 &&
          e.position.z >= origin.z + 1 &&
          e.position.z < origin.z + 16 &&
          e.getDroppedItem()?.name === f.output &&
          visible(e.position.floored()),
      );
    const target =
      drop && !remaining.length
        ? drop.position.clone()
        : seen.length
          ? center(seen[0])
          : !m.search && candidates.length
            ? center(candidates[0])
            : (remembered ?? eye);
    const gained = Math.max(0, count() - before);
    const progress = aim
      ? Number(aligned)
      : (removed.size + (extract ? Math.min(f.quantity, gained) : 0)) /
        (f.quantity * (extract ? 2 : 1));
    const done = aim
      ? aligned &&
        (m.variant !== 5 || (pos.distanceTo(initial) > 0.6 &&
          Math.hypot(b.entity.velocity.x, b.entity.velocity.z) > 0.04)) &&
        (m.variant !== 13 || turned)
      : !remaining.length && (!extract || gained >= f.quantity);
    const ahead = pos
      .offset(-Math.sin(b.entity.yaw), 0, -Math.cos(b.entity.yaw))
      .floored();
    const below = b.blockAt(ahead.offset(0, -1, 0))?.name;
    const inputs = [
      materialCode(f.item),
      materialCode(cursor?.name),
      required.tier / 4,
      toolCode(m.tool),
      Math.min(1, Math.max(0, cursor?.hardness ?? 0) / 50),
      +aim,
      +extract,
      Number(!!digging),
      1 - progress,
      Number(!!drop),
      Number(!!remembered),
      Number(
        below === "lava" || b.blockAt(ahead.offset(0, -2, 0))?.name === "lava",
      ),
      Number(below === "air"),
      digging ? Math.min(1, (Date.now() - started) / digTime) : 0,
    ];
    for (let i = 0; i < 9; i++) {
      const item = b.inventory.slots[36 + i];
      inputs.push(
        toolCode(item?.name),
        durability(i) / (item?.maxDurability || 1),
        Number(i === b.quickBarSlot),
      );
    }
    return {
      target,
      aligned,
      visible: !!seen.length || !!drop,
      inRange:
        eye.distanceTo(target) <= 4.5 && (!m.search || !!seen.length || !!drop),
      held: suitable(),
      progress,
      ready: !digging,
      done: done && b.health > 0,
      mounted: false,
      submerged: b.blockAt(pos.floored())?.name === "water",
      hungry: b.food < 20,
      loaded: false,
      fuelled: false,
      health: b.health,
      oxygen: b.oxygenLevel ?? 20,
      food: b.food,
      step: m.lesson,
      error,
      miningInputs: inputs,
      miningStats: {
        material: f.item,
        variant: m.variant,
        targetHeight: f.targets[0].y,
        environment: m.environment,
        lesson: m.lesson,
        ticks,
        alignedTicks,
        ...(f.session.neatRevision === 2 ? { firstSight: firstSight ?? -1, reacquiredAt: reacquiredAt ?? -1 } : {}),
        acquisitionTicks: acquired,
        acquired: Number(acquired > 0),
        quota: extract ? f.quantity : 0,
        recovered: extract ? Math.min(f.quantity, gained) : 0,
        wrongBlocks: wrong,
        attempts,
        correct,
        blocks: removed.size,
        collected: gained,
        wear:initialUses.reduce((sum,uses,slot)=>sum+Math.max(0,uses-durability(slot)),0),
        switches,
        damage: Math.max(0, 20 - b.health),
        deaths: Number(b.health <= 0),
      },
    };
  }
  return {
    inspect,
    async apply(action) {
      ticks++;
      error = undefined;
      if (m.variant === 13 && !turned && acquired) {
        turned = true;
        await b.look(b.entity.yaw + Math.PI, 0, true);
        return;
      }
      await apply({ controls: action.controls, look: action.look });
      if (action.cancelDig && digging) {
        b.stopDigging();
        return;
      }
      if (digging || aim) return;
      if (
        action.miningSlot !== undefined &&
        action.miningSlot !== b.quickBarSlot
      ) {
        b.setQuickBarSlot(action.miningSlot);
        switches++;
        return;
      }
      if (action.operation !== "dig") return;
      const block = b.blockAtCursor(4.5);
      if (!block || !b.canDigBlock(block)) return;
      const p = block.position;
      const cover = block.name === "dirt" && clearance.some((t) => p.equals(t));
      if (
        !cover &&
        !(block.name === f.item && targets.some((t) => p.equals(t)))
      ) {
        wrong++;
        error = "Wrong target";
        return;
      }
      attempts++;
      if (!cover && !suitable()) {
        error = "Incorrect tool";
        return;
      }
      correct++;
      started = Date.now();
      digTime = Math.max(1, b.digTime(block));
      // Mineflayer can predict a local break before the server accepts it.
      let confirmed = false;
      const confirm = (packet: { location: ArenaPoint; type: number }) => {
        const { x, y, z } = packet.location;
        if (packet.type === 0 && x === p.x && y === p.y && z === p.z)
          confirmed = true;
      };
      b._client.on("block_change", confirm);
      digging = apply({ dig: true })
        .then(() => {
          if (!confirmed) return;
          if (!cover) removed.add(p.toString());
          // Keep the last break point while the drop spawns or leaves view.
          remembered = extract && !cover ? center(p) : undefined;
        })
        .catch(() => {
          error = "Dig interrupted";
        })
        .finally(() => {
          b._client.removeListener("block_change", confirm);
          digging = undefined;
        });
    },
    async close() {
      if (digging) {
        b.stopDigging();
        await digging;
      }
      await apply({});
    },
  };
}
