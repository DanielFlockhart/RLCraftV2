import type { Bot, Furnace } from "mineflayer";
import type { Entity } from "prismarine-entity";
import { Vec3 } from "vec3";
import type { Action, ArenaPoint } from "@mlcraft/core";
import type {
  SkillFixture,
  SkillTrial,
  SkillFeedback,
} from "../../../core/src/phase3.js";
import { arenaCellOrigin } from "../../../core/src/arenas.js";
import { OperationRetry } from "./operation-retry.js";
import { objectiveKinds } from "../skill-policy.js";

const vector = (p: ArenaPoint) => new Vec3(p.x, p.y, p.z);
const center = (v: Vec3) => v.offset(0.5, 0.5, 0.5);
const flat = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
const wool = (name: string) => name.endsWith("_wool");
export async function playerTrial(
  b: Bot,
  f: SkillFixture,
  index: number,
  apply: (a: Action) => Promise<void>,
): Promise<SkillTrial> {
  const task = f.player!,
    goals = task.objectives;
  const origin = vector(arenaCellOrigin(f.arena, index)).offset(1, 1, 1);
  const pos = (p: ArenaPoint) => origin.plus(vector(p));
  const inside = (p: Vec3) =>
    p.x >= origin.x &&
    p.z >= origin.z &&
    p.x < origin.x + f.arena.blueprint.width &&
    p.z < origin.z + f.arena.blueprint.depth;
  const water = (p: Vec3) => b.blockAt(p)?.name === "water";
  const count = (item: string) =>
    (b.currentWindow ?? b.inventory)
      .items()
      .reduce(
        (n, t) =>
          (item === "wool" ? wool(t.name) : t.name === item) ? n + t.count : n,
        0,
      );
  const itemId = (name: string) => b.registry.itemsByName[name].id;
  const vehicle = () => (b as Bot & { vehicle?: Entity }).vehicle;
  const initialItems = new Map(goals.map((g) => [g.item, count(g.item)]));
  const seenAnimals = new Set<number>(),
    evidence: string[] = [];
  let step = 0,
    actionCount = 0,
    observed = -1,
    focus = 0,
    speed = 0;
  let attempted = false,
    verified = false,
    touchedWater = false,
    turned = false,
    lost = false,
    reacquired = false;
  let lureStart: Vec3 | undefined;
  let selectedAnimal: Entity | undefined;
  let reverseDistance = 0,
    settled = 0;
  let lastLaunchCheck = "no launch request";
  const revised=f.session.neatRevision===2;
  const retry=new OperationRetry();
  const stats=retry.stats;
  let holdLaunchUntil=0;
  let sight: Vec3 | undefined,
    boat: Entity | undefined,
    confirmed: Vec3 | undefined;
  let interacted: Entity | undefined, furnace: Furnace | undefined;
  let failure: string | undefined, error: string | undefined;
  const boatChannel = "rlcraft:boat";
  // Mineflayer 1.18 keeps bot.vehicle on an empty passenger list.
  function onPassengers(packet: { entityId: number; passengers: number[] }) {
    const last = vehicle();
    if (
      !last ||
      last.id !== packet.entityId ||
      packet.passengers.includes(b.entity.id)
    )
      return;
    delete (b as Bot & { vehicle?: Entity }).vehicle;
    Reflect.deleteProperty(b.entity, "vehicle");
    b._client.write("steer_vehicle", { sideways: 0, forward: 0, jump: 0 });
    b.emit("dismount", last);
  }
  function onPosition({ channel, data }: { channel: string; data: Buffer }) {
    if (
      channel !== boatChannel ||
      data.length !== 28 ||
      data.readInt32BE() !== vehicle()?.id
    )
      return;
    const next = new Vec3(
      data.readDoubleBE(4),
      data.readDoubleBE(12),
      data.readDoubleBE(20),
    );
    if (!inside(next) || !boat || boat.id !== vehicle()?.id) return;
    const goal = current();
    if (goal.kind === "sail" && confirmed) {
      const d = next.minus(confirmed);
      const distance = flat(next, confirmed);
      if (goal.reverse && speed < 0) {
        const backwards =
          d.x * Math.sin(b.entity.yaw) + d.z * Math.cos(b.entity.yaw);
        reverseDistance += Math.max(
          0,
          Math.min(
            backwards,
            flat(confirmed, pos(goal.at).offset(0.5, 0, 0.5)) -
              flat(next, pos(goal.at).offset(0.5, 0, 0.5)),
          ),
        );
      }
      settled =
        goal.stop &&
        distance < 0.025 &&
        flat(next, pos(goal.at).offset(0.5, 0, 0.5)) < 1.15
          ? settled + 1
          : 0;
    }
    confirmed = next;
    // Mineflayer suspends ordinary player physics while mounted.
    b.entity.position.update(next);
    if (boat) boat.position.update(next);
  }
  await b.look(f.yaw, 0, true);
  if (task.branch === "3L.1") {
    b._client.write("custom_payload", {
      channel: "minecraft:register",
      data: Buffer.from(boatChannel),
    });
    b._client.on("set_passengers", onPassengers);
    b._client.on("custom_payload", onPosition);
  }
  const current = () => goals[Math.min(step, goals.length - 1)];
  function snapshot() {
    const g = current();
    return {
      item: count(g.item),
      out: count(
        g.output ??
          (g.kind === "milk"
            ? "milk_bucket"
            : g.kind === "shear"
              ? "wool"
              : g.kind === "fill"
                ? "water_bucket"
                : "bucket"),
      ),
      food: b.food,
      health: b.health,
      wear:
        g.kind === "shear"
          ? (b.inventory.items().find((t) => t.name === "shears")
              ?.durabilityUsed ?? 0)
          : 0,
    };
  }
  let start = snapshot();
  const nearest = (test: (e: Entity) => boolean) =>
    b.nearestEntity((e) => inside(e.position) && test(e)) ?? undefined;
  function entity() {
    const g = current();
    if (g.kind === "mount") return boat;
    if (g.kind === "pickup")
      return nearest(
        (e) => e.name === "item" && e.getDroppedItem()?.name === g.item,
      );
    if (g.kind === "shear" && interacted) {
      const drop = nearest(
        (e) => e.name === "item" && wool(e.getDroppedItem()?.name ?? ""),
      );
      if (drop) return drop;
    }
    if (g.animalStart && g.animal) {
      // Bind once to the animal at the requested start, never the nearest decoy.
      selectedAnimal ??= Object.values(b.entities ?? {})
        .filter((e) => e.name === g.animal && inside(e.position))
        .sort(
          (a, b) =>
            flat(a.position, center(pos(g.animalStart!))) -
            flat(b.position, center(pos(g.animalStart!))),
        )[0];
      return selectedAnimal;
    }
    if (g.animal)
      return nearest(
        (e) =>
          e.name === g.animal &&
          ((g.kind !== "shear" && g.kind !== "feed") || !seenAnimals.has(e.id)),
      );
  }
  // Reacquisition starts with an actual sighting, followed by a forced turn.
  if (task.branch === "3J.1" && [40, 41].includes(task.lesson)) {
    const first = entity();
    if (first) {
      const point = first.position.offset(0, first.height / 2, 0);
      const eye = b.entity.position.offset(0, 1.62, 0);
      await b.lookAt(point, true);
      if (
        !b.world.raycast(
          eye,
          point.minus(eye).normalize(),
          eye.distanceTo(point) - 0.15,
        )
      )
        sight = point;
      await b.look(f.yaw, 0, true);
    }
  }
  const navigate = (p: Vec3) => p.offset(0.5, 0, 0.5);
  function inspect(): SkillFeedback {
    const g = current(),
      q = pos(g.at),
      kind = g.kind,
      player = b.entity.position,
      eyes = player.offset(0, 1.62, 0);
    const at = b.blockAt(q),
      mounted = !!vehicle(),
      submerged = water(player.floored());
    const face = g.face ? vector(g.face) : new Vec3(0, 1, 0);
    const ref = kind === "place" || kind === "pour" ? q.minus(face) : q;
    const aim = center(ref).plus(
      kind === "place" || kind === "pour"
        ? face.scaled(0.49)
        : new Vec3(0, 0, 0),
    );
    const e = entity(),
      ep = e?.position.offset(0, e.height * 0.5, 0);
    const angle = ep
      ? Math.atan2(player.x - ep.x, player.z - ep.z) - b.entity.yaw
      : 0;
    const visible = ep
      ? Math.cos(angle) > 0.55 &&
        !b.world.raycast(
          eyes,
          ep.minus(eyes).normalize(),
          Math.max(0, eyes.distanceTo(ep) - 0.15),
        )
      : kind === "pickup"
        ? false
        : !!at && b.canSeeBlock(at);
    if (ep && visible) sight = ep;
    if(revised) {
      if(visible)stats.firstSight??=actionCount;
      if(reacquired)stats.reacquired??=actionCount;
      if(!!e && visible)stats.entitySight??=actionCount;
      if(submerged) {
        stats.minOxygen=Math.min(Number(stats.minOxygen??20),b.oxygenLevel??20);
        stats.lastSubmerged=actionCount;
      }
    }
    if (g.reacquire && turned) {
      if (!visible) lost = true;
      else if (lost) reacquired = true;
    }
    const lead = kind === "lead" && !!e && flat(e.position, player) < 5;
    const target =
      kind === "pickup" || g.hidden
        ? (sight ?? eyes)
        : kind === "walk" || kind === "sail" || lead
          ? navigate(q)
          : (ep ?? aim);
    const look = new Vec3(
      -Math.sin(b.entity.yaw) * Math.cos(b.entity.pitch),
      Math.sin(b.entity.pitch),
      -Math.cos(b.entity.yaw) * Math.cos(b.entity.pitch),
    );
    const aligned = e
      ? b.entityAtCursor(4.5)?.id === e.id
      : kind === "fill" || kind === "launch"
        ? look.dot(aim.minus(eyes).normalize()) > 0.986
        : kind === "pickup"
          ? false
          : (b.blockAtCursor(4.5)?.position.equals(ref) ?? false);
    const held =
      !!g.item &&
      b.heldItem?.name === g.item &&
      (kind !== "equip" ||
        task.branch !== "3E.1" ||
        !b.heldItem.durabilityUsed);
    const inventory = count(g.item),
      now = snapshot(),
      gain = now.out - start.out;
    const loaded = !!furnace?.inputItem(),
      fuelled = !!furnace?.fuel,
      ready = !!furnace?.outputItem();
    const delta = inventory - start.item;
    const wet =
      water(player.floored()) || water(player.offset(0, -0.1, 0).floored());
    if (wet) touchedWater = true;
    if (g.safe && b.health < start.health) failure = "DAMAGE";
    if (
      g.minHeight !== undefined &&
      (task.branch === "3F.2" ||
        (task.branch === "3I.1" && task.lesson === 20)) &&
      player.y < origin.y + g.minHeight - 0.25
    )
      failure = "FELL";
    if (kind === "launch" && !boat && !error)
      lastLaunchCheck = !water(q)
        ? "no water"
        : !held
          ? "not held"
          : !aligned
            ? "not aligned"
            : eyes.distanceTo(target) >= 4.5
              ? "out of range"
              : "ready";
    if (b.health <= 0) failure = "AGENT_DIED";
    let pass = false,
      partial = 0;
    switch (kind) {
      case "craft":
        pass = attempted && delta >= g.count;
        partial = delta / g.count;
        break;
      case "equip":
        pass = attempted && held;
        break;
      case "place":
        pass = attempted && at?.name === g.item && delta === -1;
        break;
      case "retrieve":
      case "store":
        pass = verified && delta === (kind === "store" ? -g.count : g.count);
        break;
      case "prime":
        pass = verified && delta === -g.count;
        break;
      case "smelt":
        pass = verified && gain >= g.count;
        partial = (+loaded + +fuelled + (2 * gain) / g.count) / 4;
        break;
      case "consume":
        pass = attempted && -delta === g.count && b.food > start.food;
        partial = -delta / g.count;
        break;
      case "heal":
        pass = b.health >= f.setup.health + g.count && b.food >= 17;
        break;
      case "activate": {
        const prop =
          g.item === "lever" || g.item === "stone_button" ? "powered" : "open";
        pass =
          attempted &&
          (verified ||
            (at?.name === g.item &&
              String(at.getProperties()[prop]) === String(!g.close)));
        break;
      }
      case "fill":
        pass =
          attempted &&
          gain === 1 &&
          delta === -1 &&
          (!water(q) || Number(at?.getProperties().level) > 0);
        break;
      case "pour":
        pass =
          attempted &&
          gain === 1 &&
          delta === -1 &&
          water(q) &&
          Number(at?.getProperties().level) === 0 &&
          (!g.flow || water(pos(g.flow)));
        break;
      case "walk":
        pass =
          !mounted &&
          flat(player, target) < 0.92 &&
          Math.abs(target.y - player.y) <
            (g.minHeight !== undefined ? 0.4 : 1.15) &&
          (g.submerged
            ? submerged && water(eyes.floored())
            : g.water && !g.safe
              ? wet || b.entity.onGround
              : b.entity.onGround && !submerged) &&
          (!g.water || touchedWater);
        break;
      case "pickup": {
        const need = goals
          .slice(0, step + 1)
          .filter((o) => o.item === g.item)
          .reduce((n, o) => n + o.count, 0);
        const gained = inventory - (initialItems.get(g.item) ?? 0);
        if (g.exact && gained > need) failure = "EXCESS_PICKUP";
        if (g.ordered && start.item > (initialItems.get(g.item) ?? 0))
          failure = "OUT_OF_ORDER";
        pass =
          gained >= need &&
          (!g.ordered || delta >= g.count) &&
          (!g.reacquire || reacquired);
        partial = sight ? 0.25 : 0;
        break;
      }
      case "focus":
        if (observed !== actionCount) {
          focus = aligned && visible ? focus + 1 : 0;
          observed = actionCount;
        }
        pass = focus >= g.count && (!g.reacquire || reacquired);
        break;
      case "feed":
        pass = !!interacted && delta === -1;
        break;
      case "lead":
        if (e && held) lureStart ??= e.position.clone();
        pass =
          !!e &&
          held &&
          !!lureStart &&
          flat(e.position, lureStart) >= 3 &&
          (!g.separate ||
            !nearest(
              (other) =>
                other.name === "sheep" && flat(other.position, e.position) < 3,
            )) &&
          flat(e.position, navigate(q)) < 2.2 &&
          flat(player, navigate(q)) < 2;
        break;
      case "milk":
        pass = !!interacted && gain > 0 && delta < 0;
        break;
      case "shear":
        pass = !!interacted && gain > 0 && now.wear > start.wear;
        break;
      case "launch":
        pass = !!boat?.isValid && inside(boat.position) && delta === -1;
        break;
      case "mount":
        pass = !!boat && vehicle()?.id === boat.id;
        break;
      case "dismount":
        pass = attempted && !mounted;
        break;
      case "sail":
        pass =
          mounted &&
          !!confirmed &&
          flat(confirmed, target) < 1.15 &&
          (!g.stop || (Math.abs(speed) < 0.025 && settled >= 2)) &&
          (!g.reverse || reverseDistance >= 1);
        break;
    }
    if (pass && step === goals.length - 1 && task.branch === "3F.2") {
      pass = goals.every(
        (o) => o.kind !== "place" || b.blockAt(pos(o.at))?.name === o.item,
      );
    }
    if (pass && step < goals.length && !failure) {
      if(revised) {
        stats.lastProgress=actionCount;
        stats["confirmed_"+kind]=actionCount;
      }
      if (interacted && (kind === "shear" || kind === "feed"))
        seenAnimals.add(interacted.id);
      evidence.push(
        [kind, g.item || g.animal, g.count].filter(Boolean).join(" "),
      );
      step++;
      attempted = verified = touchedWater = turned = lost = reacquired = false;
      selectedAnimal = undefined;
      lureStart = undefined;
      reverseDistance = settled = 0;
      interacted = sight = undefined;
      focus = 0;
      if (step < goals.length) {
        start = snapshot();
        return inspect();
      }
    }
    const done = step === goals.length && !failure;
    const ahead = player.offset(
      -Math.sin(b.entity.yaw),
      0,
      -Math.cos(b.entity.yaw),
    );
    const hazard = [0, -1].some((h) =>
      ["fire", "lava", "magma_block", "cactus"].includes(
        b.blockAt(ahead.offset(0, h, 0))?.name ?? "",
      ),
    );
    const clearance=revised && task.branch==="3I.1" ? [-1,0,1].map(side=>{
      const yaw=b.entity.yaw-side*Math.PI/4;
      for(let n=1;n<=3;n++) {
        const at=player.offset(-Math.sin(yaw)*n,0,-Math.cos(yaw)*n);
        if([0,1].some(h=>b.blockAt(at.offset(0,h,0).floored())?.boundingBox!=="empty"))return (n-1)/3;
      }
      return 1;
    }):undefined;
    if(revised) {
      if(aligned)stats.firstAligned??=actionCount;
      if(eyes.distanceTo(target)<4.5)stats.firstInRange??=actionCount;
      if(held)stats.firstHeld??=actionCount;
      if(clearance)stats.bestClearance=Math.max(Number(stats.bestClearance??0),...clearance);
      if(kind==="launch")stats.launchStatus=lastLaunchCheck;
      if(g.animal)stats.animalStatus=!e?"search":e.name!==g.animal?"wrong species":
        !visible?"obstructed":!held?"item":!aligned?"aim":!interacted?"interaction":"inventory";
    }
    const inputs = [
      ...objectiveKinds.map((k) => +(kind === k)),
      Math.min(1, g.count / 64),
      Math.min(1, inventory / 64),
      Number(!!sight),
      Number(!!g.fuelFirst),
      Number(!!g.reverse),
      Number(!!g.stop),
      +hazard,
      Number(!!g.animal && !!e && flat(e.position, player) < 4),
      speed / 0.32,
      face.x,
      face.y,
      face.z,
      Number(!!g.close),
      step / goals.length,
      ...Array.from({ length: 9 }, (_, i) =>
        Number(b.inventory.slots[36 + i]?.name === g.item),
      ),
    ];
    return {
      task: task.branch,
      step: task.lesson,
      player: {
        inputs,
        objective: step,
        ...(revised ? {diagnostics:{...stats},clearance} : {}),
        kind,
        evidence:
          kind === "launch" && !done
            ? [...evidence, lastLaunchCheck]
            : [...evidence],
        failure,
      },
      target,
      progress: done
        ? 1
        : (step + Math.min(0.95, Math.max(0, partial))) / goals.length,
      aligned,
      visible,
      inRange: eyes.distanceTo(target) < 4.5,
      held,
      done,
      ready,
      mounted,
      submerged,
      hungry: b.food < 20,
      loaded,
      fuelled,
      health: b.health,
      food: b.food,
      oxygen: b.oxygenLevel ?? 20,
      error,
    };
  }

  async function steer(a: Action) {
    if (!boat || vehicle()?.id !== boat.id) return;
    const c = a.controls ?? {},
      yaw = b.entity.yaw + Number(!!c.left) * 0.15 - Number(!!c.right) * 0.15;
    const thrust = c.forward ? 0.04 : c.back ? -0.025 : 0;
    speed = Math.min(0.32, Math.max(-0.19, speed * 0.86 + thrust));
    const from = confirmed ?? boat.position;
    const next = from.offset(-Math.sin(yaw) * speed, 0, -Math.cos(yaw) * speed);
    if (!inside(next) || !water(next.offset(0, -0.1, 0).floored())) {
      speed = 0;
      return;
    }
    // The server reports accepted vehicle positions through ViewerGuard.
    b._client.write("steer_boat", {
      leftPaddle: !!thrust || !!c.right,
      rightPaddle: !!thrust || !!c.left,
    });
    b._client.write("vehicle_move", {
      x: next.x,
      y: next.y,
      z: next.z,
      yaw: 180 - (yaw * 180) / Math.PI,
      pitch: 0,
    });
  }
  return {
    inspect,
    async apply(a) {
      if (failure || step >= goals.length) return;
      error = undefined;
      actionCount++;
      if (current().reacquire && sight && !turned) {
        await b.look(b.entity.yaw + Math.PI, 0, true);
        turned = true;
        focus = 0;
        return;
      }
      await apply(
        furnace || (revised && actionCount<=holdLaunchUntil) ? {} :
          { controls: vehicle() ? {} : a.controls, look: a.look },
      );
      if (vehicle()) await steer(a);
      const prior = step,
        s = inspect(),
        op = a.operation;
      if (
        !op ||
        s.done ||
        failure ||
        step !== prior ||
        !f.operations.includes(op)
      )
        return;
      const g = current(),
        q = pos(g.at),
        block = b.blockAt(q),
        e = entity();
      let request=false;
      const permit=(context:string)=>{
        request=revised;
        return !revised || retry.allow(actionCount,op,b.entity.position,
          [step,context,b.heldItem?.name,b.heldItem?.count,block?.name].join(":"));
      };
      try {
        if (
          op === "equip" &&
          [
            "equip",
            "place",
            "consume",
            "fill",
            "pour",
            "milk",
            "shear",
            "lead",
            "feed",
          ].includes(g.kind)
        ) {
          const item = b.inventory
            .items()
            .find(
              (t) =>
                t.name === g.item &&
                (g.kind !== "equip" ||
                  task.branch !== "3E.1" ||
                  !t.durabilityUsed),
            );
          // In equipment exercises the policy must choose the requested hotbar slot.
          if (
            g.kind === "equip" &&
            task.branch === "3G.1" &&
            item &&
            item.slot >= 36 &&
            item.slot < 45
          ) {
            if (
              a.hotbarSlot === undefined ||
              !Number.isInteger(a.hotbarSlot) ||
              a.hotbarSlot < 0 ||
              a.hotbarSlot > 8
            )
              return;
            if(revised) {
              stats.firstSlot??=a.hotbarSlot;
              stats.firstSlotCorrect??=Number(a.hotbarSlot===item.slot-36);
              if(a.hotbarSlot!==b.quickBarSlot)stats.switches=Number(stats.switches??0)+1;
            }
            if(!revised || a.hotbarSlot!==b.quickBarSlot) b.setQuickBarSlot(a.hotbarSlot);
          } else if (item && !s.held) await b.equip(item, "hand");
          if (g.kind === "equip") attempted = true;
          return;
        }
        switch (g.kind) {
          case "craft": {
            // Sneak-use with an item bypasses the table. No window will open.
            if (g.table && a.controls?.sneak && b.heldItem) break;
            if (
              op !== "craft" ||
              (g.table &&
                (!block || block.name !== "crafting_table" || !s.aligned))
            )
              break;
            const table = g.table ? block : null;
            const recipe = b.recipesFor(itemId(g.item), null, 1, table)[0];
            if (recipe) {
              if(revised) stats.firstRecipe??=actionCount;
              await b.craft(recipe, 1, table ?? undefined);
              attempted = true;
            }
            break;
          }
          case "place": {
            const face = vector(g.face!),
              support = b.blockAt(q.minus(face));
            if (
              op === "place" &&
              s.held &&
              s.aligned &&
              support &&
              block?.name === "air"
            ) {
              if(revised) {
                stats.face=face.toString();
                stats.support=support.name;
                stats.range=b.entity.position.distanceTo(q);
                stats.overlap=Number(flat(b.entity.position,center(q))<.8 && Math.abs(b.entity.position.y-q.y)<1.8);
              }
              if(!permit([support.name,face.toString(),stats.overlap].join(":")))break;
              await b.placeBlock(support, face);
              if(revised)retry.accepted();
              attempted = true;
            }
            break;
          }
          case "retrieve":
          case "store": {
            if (g.kind !== op || !block || !s.aligned || verified) break;
            const box = await b.openContainer(block);
            try {
              const stock = () =>
                box
                  .containerItems()
                  .reduce((n, t) => n + (t.name === g.item ? t.count : 0), 0);
              const before = stock();
              if (op === "store")
                await box.deposit(itemId(g.item), null, g.count);
              else await box.withdraw(itemId(g.item), null, g.count);
              verified =
                stock() - before === (op === "store" ? g.count : -g.count);
            } finally {
              await box.close();
            }
            break;
          }
          case "prime": {
            if (op !== "load" || !s.aligned || block?.name !== "furnace") break;
            const window = await b.openFurnace(block);
            try {
              await window.putInput(itemId(g.item), null, g.count);
              verified =
                window.inputItem()?.name === g.item &&
                window.inputItem()?.count === g.count;
            } finally {
              await window.close();
            }
            break;
          }
          case "smelt": {
            if (!["load", "fuel", "collect"].includes(op) || !block) break;
            if (!furnace && s.aligned) furnace = await b.openFurnace(block);
            if (!furnace) break;
            if (
              op === "load" &&
              !s.loaded &&
              (!g.fuelFirst || furnace.fuelItem() || s.fuelled) &&
              count(g.item) >= (g.portions ? 1 : g.count) &&
              (!g.portions || !s.ready)
            )
              await furnace.putInput(
                itemId(g.item),
                null,
                g.portions ? 1 : g.count,
              );
            if (
              op === "fuel" &&
              !s.fuelled &&
              !furnace.fuelItem() &&
              count(g.fuel!)
            )
              await furnace.putFuel(itemId(g.fuel!), null, 1);
            if (op === "collect" && furnace.outputItem()?.name === g.output) {
              const total = count(g.output!) + furnace.outputItem()!.count;
              await furnace.takeOutput();
              if (total >= start.out + g.count) {
                await furnace.close();
                furnace = undefined;
                verified = true;
              }
            }
            break;
          }
          case "consume":
            if (op === "consume" && s.held && s.hungry) {
              if(revised)stats.firstConsume??=actionCount;
              await b.consume();
              attempted = true;
            }
            break;
          case "activate":
            if (op !== "activate" || !s.aligned || block?.name !== g.item)
              break;
            if (g.item === "crafting_table" || g.item === "barrel") {
              const window = await b.openBlock(block);
              verified = String(window.type).includes(
                g.item === "barrel" ? "generic_9x3" : "crafting",
              );
              b.closeWindow(window);
            } else await b.activateBlock(block);
            attempted = true;
            break;
          case "fill":
          case "pour":
            if (
              op === g.kind &&
              s.held &&
              s.aligned &&
              s.inRange &&
              (op === "pour" || water(q))
            ) {
              // The server uses the most recent movement packet for bucket raycasts.
              await b.waitForTicks(2);
              b.activateItem();
              await b.waitForTicks(3);
              attempted = true;
            }
            break;
          case "feed":
          case "milk":
          case "shear":
            if (
              op === "interact" &&
              s.held &&
              s.aligned &&
              e?.name === g.animal &&
              e
            ) {
              if(revised)stats.firstInteraction??=actionCount;
              await b.activateEntity(e);
              interacted = e;
              await b.waitForTicks(2);
            }
            break;
          case "launch":
            if (
              op === "launch" &&
              water(q) &&
              s.aligned &&
              s.inRange &&
              s.held &&
              block
            ) {
              if(revised && (boat?.isValid || actionCount<=holdLaunchUntil))break;
              if(!permit(q.toString()))break;
              if(revised) {
                await apply({});
                holdLaunchUntil=actionCount+2;
              }
              lastLaunchCheck = "awaiting boat entity";
              boat = await b.placeEntity(block, new Vec3(0, 1, 0));
              if(revised) {
                stats.boatSpawn=actionCount;
                retry.accepted();
              }
              lastLaunchCheck = "awaiting inventory debit";
            }
            break;
          case "mount":
            if (op === "mount" && boat && s.inRange && !s.mounted) {
              b.mount(boat);
              confirmed = undefined;
              speed = 0;
            }
            break;
          case "dismount":
            if (op === "dismount" && s.mounted) {
              b.dismount();
              attempted = true;
              speed = 0;
            }
            break;
        }
      } catch (cause) {
        error = String(cause).slice(0, 160);
        if(request)retry.failed(actionCount,error);
      }
    },
    async close() {
      if (vehicle()) {
        b.dismount();
        for (let i = 0; i < 20 && vehicle(); i++)
          await new Promise((resolve) => setTimeout(resolve, 50));
      }
      if (task.branch === "3L.1") {
        b._client.removeListener("set_passengers", onPassengers);
        b._client.removeListener("custom_payload", onPosition);
        b._client.write("custom_payload", {
          channel: "minecraft:unregister",
          data: Buffer.from(boatChannel),
        });
      }
      if (furnace) await furnace.close();
      if (b.currentWindow) b.closeWindow(b.currentWindow);
      await apply({});
    },
  };
}
