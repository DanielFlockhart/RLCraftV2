import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import type { Action } from "@mlcraft/core";
import type { SkillFixture, SkillTrial } from "../../../core/src/phase3.js";
import { arenaCellOrigin } from "../../../core/src/arenas.js";

const dimension = (b: Bot) =>
  String(b.game.dimension)
    .replace(/^minecraft:/, "")
    .replace(/^the_/, "");
export async function expeditionTrial(
  b: Bot,
  f: SkillFixture,
  index: number,
  apply: (action: Action) => Promise<void>,
): Promise<SkillTrial> {
  const c = f.expedition!,
    { op } = c;
  const cell = arenaCellOrigin(f.arena, index);
  const at = (x: number, z: number, y = 0) =>
    new Vec3(cell.x + 1 + x, cell.y + 1 + y, cell.z + 1 + z);
  const inside = (p: Vec3) =>
    p.x >= cell.x + 1 &&
    p.x < cell.x + 22 &&
    p.z >= cell.z + 1 &&
    p.z < cell.z + 22;
  for (
    let n = 0;
    n < 100 &&
    (dimension(b) !== c.dimension ||
      !inside(b.entity.position) ||
      !b.blockAt(at(10, 16, -1)));
    n++
  )
    await b.waitForTicks(1);
  if (dimension(b) !== c.dimension || !inside(b.entity.position))
    throw Error("Expedition dimension did not synchronise");
  const t = f.targets[0];
  let point = at(t.x, t.z, t.y);
  const block = (p: Vec3) => b.blockAt(p)?.name;
  // Locate the arch and the approach to the frame from the loaded blocks.
  if (op === "fortress" || op === "stronghold" || op === "room") {
    const [name, z, y] =
      op === "fortress"
        ? (["nether_bricks", 5, -1] as const)
        : op === "stronghold"
          ? (["stone_bricks", 13, -1] as const)
          : (["end_portal_frame", 11, 0] as const);
    const find = () =>
      Array.from({ length: 19 }, (_, i) => i + 1).find((x) =>
        [-1, 0, 1].every((dx) => block(at(x + dx, z, y)) === name),
      );
    for (let i = 0; i < 60 && find() === undefined; i++)
      await b.waitForTicks(1);
    const x = find();
    if (x === undefined) throw Error("Missing expedition landmark " + name);
    point = at(x, op === "room" ? z + 2 : z);
  }
  const count = () =>
    b.inventory
      .items()
      .filter((i) => i.name === f.item)
      .reduce((n, i) => n + i.count, 0);
  const initial = count();
  let used = false,
    error: string | undefined,
    dragonId: number | undefined,
    hit = false;
  let shortcut: Vec3 | undefined,
    crossed = false,
    wrong = false;
  if (op === "shortcut") {
    const gaps = Array.from({ length: 21 }, (_, x) => at(x, 10)).filter(
      (p) => block(p) === "air",
    );
    if (gaps.length !== 2) throw Error("Expected two candidate routes");
    const cost = (p: Vec3) =>
      p.distanceTo(b.entity.position) + p.distanceTo(point);
    shortcut = gaps.sort((a, b) => cost(a) - cost(b))[0];
  }
  const portal =
    op === "enterNether" || op === "returnNether"
      ? "nether_portal"
      : op === "enterEnd" || op === "exitEnd"
        ? "end_portal"
        : undefined;
  const dragon = () =>
    b.nearestEntity((e) => e.name === "ender_dragon" && inside(e.position));
  if (op === "dragon") {
    for (let i = 0; i < 50 && !dragon(); i++) await b.waitForTicks(1);
    dragonId = dragon()?.id;
    if (dragonId === undefined) throw Error("Controlled dragon did not spawn");
  }
  const onTick = () => {
    if (!shortcut || crossed) return;
    const here = b.entity.position.floored();
    if (here.z === shortcut.z) {
      crossed = here.x === shortcut.x;
      wrong = !crossed;
    }
  };
  b.on("physicsTick", onTick);
  function inspect() {
    const feet = b.entity.position;
    const ref = op === "frame" ? point.offset(0, -1, 0) : point;
    const target =
      op === "dragon"
        ? (dragon()?.position ?? point).offset(0, 1, 0)
        : (shortcut && !crossed ? shortcut : ref).offset(
            0.5,
            ["frame", "insertEye", "light"].includes(op) ? 0.5 : 0,
            0.5,
          );
    const inRange = feet.offset(0, 1.62, 0).distanceTo(target) < 4.45;
    const aligned = b.blockAtCursor(4.5)?.position.equals(ref) ?? false;
    let done = feet.distanceTo(target) < 1.1 && b.entity.onGround;
    if (op === "shortcut")
      done = done && crossed && !wrong && feet.z < shortcut!.z;
    if (op === "fortress")
      done = done && block(point.offset(0, -1, 0)) === "nether_bricks";
    if (op === "stronghold")
      done = done && block(point.offset(0, -1, 0)) === "stone_bricks";
    if (op === "room") done = done && block(at(10, 11)) === "end_portal_frame";
    if (op === "frame")
      done = used && initial - count() === 1 && block(point) === "obsidian";
    if (op === "light")
      done = used && block(point.offset(0, 1, 0)) === "nether_portal";
    if (op === "castEye") done = used && initial - count() === 1;
    if (op === "insertEye")
      done =
        used && initial - count() === 1 && block(at(10, 9)) === "end_portal";
    if (op === "dragon") done = hit && !b.entities[dragonId!];
    if (op === "exitEnd")
      done =
        block(feet.floored()) === "smooth_stone_slab" &&
        block(feet.floored().offset(0, -1, 0)) === "end_portal";
    else if (portal)
      done = [0, 0.5, 1].some(
        (d) => block(feet.offset(0, d, 0).floored()) === portal,
      );
    return {
      target,
      expeditionTarget:
        dragonId !== undefined && b.entities[dragonId]
          ? { id: dragonId, type: "ender_dragon", position: target }
          : undefined,
      task: f.session.network,
      step: f.session.step,
      health: b.health,
      food: b.food,
      oxygen: b.oxygenLevel ?? 20,
      aligned,
      inRange,
      visible: true,
      held: b.heldItem?.name === f.item,
      progress: done ? 1 : crossed ? 0.5 : 0,
      done:
        done && b.health > 0 && dimension(b) === c.dimension && inside(feet),
      mounted: false,
      submerged: false,
      hungry: b.food < 18,
      loaded: false,
      fuelled: false,
      ready: !wrong,
      error: wrong ? "Took the longer route" : error,
    };
  }
  async function hold() {
    const item = b.inventory.items().find((i) => i.name === f.item);
    if (!item) return false;
    if (b.heldItem?.name !== f.item) await b.equip(item, "hand");
    return true;
  }
  return {
    inspect,
    async apply(a) {
      await apply({ look: a.look, controls: a.controls });
      const s = inspect();
      if (s.done) return;
      try {
        if (op === "dragon" && a.attack && s.inRange && (await hold())) {
          const entity = dragon();
          if (entity?.id === dragonId && entity) {
            b.swingArm("right");
            hit = true;
          }
        } else if (
          op === "frame" &&
          a.operation === "place" &&
          s.inRange &&
          s.aligned &&
          (await hold())
        ) {
          const floor = b.blockAt(point.offset(0, -1, 0));
          if (floor && block(point) === "air") {
            used = true;
            await b.placeBlock(floor, new Vec3(0, 1, 0));
          }
        } else if (a.operation === "activate") {
          if (op === "castEye" && !used && (await hold())) {
            used = true;
            b.activateItem();
          }
          if (
            (op === "insertEye" || op === "light") &&
            s.inRange &&
            s.aligned &&
            (await hold())
          ) {
            const frame = b.blockAt(point);
            if (frame) {
              used = true;
              await b.activateBlock(frame, new Vec3(0, 1, 0));
            }
          }
        }
      } catch (e) {
        error = (e as Error).message;
      }
    },
    async close() {
      b.off("physicsTick", onTick);
      await apply({});
    },
  };
}
