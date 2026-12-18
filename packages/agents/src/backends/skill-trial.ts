import {expeditionTrial} from "./expedition-trial.js";
import {playerTrial} from "./player-trial.js";
import { motorTracker,motorKeys,type MotorFrame } from "../../../core/src/motor-feedback.js";
import { travelTracker } from "../../../core/src/travel-feedback.js";
import {miningTrial} from "./mining-trial.js";
import { SurvivalPolicy } from "../survival-policy.js";
import type { SimulationSource } from "../../../core/src/simulation.js";
import { MinecraftEnvironment } from "./mineflayer.js";
import type { Bot, Furnace } from "mineflayer";
import { Vec3 } from "vec3";
import type { Action, ArenaPoint } from "@mlcraft/core";
import type {
  SkillFixture,
  SkillTrial,
  SkillFeedback,
} from "../../../core/src/phase3.js";
import { arenaCellOrigin, arenaSpawn } from "../../../core/src/arenas.js";

// Loaded only for skill sessions. Keep the pinned combat backend intact.
import { runPreview } from "./preview.js";
import type { PreviewRequest } from "../../../core/src/preview.js";
export class SkillMinecraftEnvironment extends MinecraftEnvironment {
  async executePreview(request: PreviewRequest) {
    const bot = this["bot"];
    if (this["failure"] || !bot) throw this["failure"] ?? Error("Preview disconnected");
    return runPreview(bot, request, (r) => this.executeSkill(r));
  }
  createSurvivalPolicy(agent: SimulationSource, root: string) {
    return new SurvivalPolicy(agent, root, () => {
      const bot = this["bot"];
      if (!bot) throw Error("Survival agent is disconnected");
      return bot;
    });
  }
  survival() {
    const b = this["bot"]!;
    return {
      air: b.oxygenLevel ?? 20,
      burning: (Number(b.entity.metadata?.[0] ?? 0) & 1) !== 0,
    };
  }
  interrupt() {
    const b = this["bot"]!;
    b.clearControlStates();
    if (b.targetDigBlock) b.stopDigging();
    b.deactivateItem();
    if (b.currentWindow) b.closeWindow(b.currentWindow);
  }
  async createSkillTrial(fixture: SkillFixture, index: number) {
    const bot = this["bot"];
    if (!bot) throw new Error("Skill trial requires a connected player");
    return createSkillTrial(bot, fixture, index, (action) =>
      this.apply(action),
    );
  }
}

// Keep player actions and confirmations behind the backend boundary. A request
// sent to the server is never by itself a successful trial.
export async function createSkillTrial(
  b: Bot,
  f: SkillFixture,
  index: number,
  apply: (a: Action) => Promise<void>,
): Promise<SkillTrial> {
  if(f.expedition && !["log","planks"].includes(f.expedition.op))return expeditionTrial(b,f,index,apply);
  if(f.player)return playerTrial(b,f,index,apply);
  if(f.mining)return miningTrial(b,f,index,apply);
  const { network: id, step: k } = f.session;
  const { item, output, quantity } = f;
  const origin = arenaCellOrigin(f.arena, index);
  const pos = (p: ArenaPoint) =>
    new Vec3(origin.x + 1 + p.x, origin.y + 1 + p.y, origin.z + 1 + p.z);
  const targets = f.targets.map(pos),
    first = targets[0];
  const spawn = arenaSpawn(f.arena, index);
  if(f.motorTask){
    const task=f.motorTask;
    const tracker=motorTracker(task,spawn,f.session.neatRevision===2);
    b.clearControlStates();
    await b.look(task.startYaw,0,true);
    function frame():MotorFrame{
      const e=b.entity,p=e.position;
      const floor=(n:number)=>b.blockAt(p.offset(0,-.2-n,0).floored());
      let clearance=0,edge=0;
      while(clearance<4&&floor(clearance)?.boundingBox!=="block")clearance++;
      while(edge<4&&b.blockAt(p.offset(task.sign*(edge+.5),-.2,0).floored())?.boundingBox==="block")edge++;
      const feet=b.blockAt(p.floored())?.name;
      return {position:p,yaw:e.yaw,pitch:e.pitch,ground:e.onGround,vy:e.velocity.y,health:b.health,water:feet==="water"||!!(e as typeof e & {isInWater?:boolean}).isInWater,
        surface:floor(0)?.name??"",ladder:feet==="ladder",clearance,edge,
        controls:Object.fromEntries(motorKeys.map(key=>[key,b.getControlState(key)]))};
    }
    let state=tracker.sample(frame(),true),reward=0;
    const tick=()=>{
      if(state.done||state.motorFeedback.failure)return;
      const disturbance=tracker.disturb();
      if(disturbance==="H07")b.entity.velocity.z+=task.sign*.4;
      if(disturbance==="H08")void b.look(b.entity.yaw+1.6,0,true).catch(()=>{});
      state=tracker.sample(frame());
      reward+=state.motorFeedback.reward;
    };
    b.on("physicsTick",tick);
    return {inspect(){
      const total=reward;reward=0;
      return {...state,motorFeedback:{...state.motorFeedback,reward:total},task:task.lesson>=12&&task.lesson<24?"3A.2":"3A.1",
       visible:true,held:false,ready:true,mounted:false,submerged:b.blockAt(b.entity.position.floored())?.name==="water",hungry:false,loaded:false,fuelled:false,
       health:b.health,oxygen:b.oxygenLevel??20,food:b.food,step:0};
    },async apply(a){await apply({controls:a.controls,look:a.look})},async close(){b.off("physicsTick",tick);await apply({})}};
  }
  if(f.travel){
    const track=travelTracker(f.travel,spawn,targets.map(t=>t.offset(.5,0,.5)));
    const lesson=f.travel.lesson;
    await b.look(f.yaw,0,true);
    // F01 starts in contact with the wall. Establish the blocked state
    // before handing control over so avoidance is never penalised.
    if(lesson===40){
      b.clearControlStates();
      b.setControlState("forward",true);
      try {
        for(let i=0;i<20;i++){
          await b.waitForTicks(1);
          const e=b.entity as typeof b.entity & {isCollidedHorizontally?:boolean};
          const state=track({position:e.position,velocity:e.velocity,ground:e.onGround,
            water:false,collision:!!e.isCollidedHorizontally,health:b.health,oxygen:b.oxygenLevel??20});
          if(state.travel.blocked) break;
        }
      } finally { b.clearControlStates(); }
    }
    return {inspect(){
      const entity=b.entity as typeof b.entity & {isInWater?:boolean;isCollidedHorizontally?:boolean};
      const water=entity.isInWater || b.blockAt(entity.position.floored())?.name==="water";
      const state=track({position:entity.position,velocity:entity.velocity,ground:entity.onGround,water,collision:!!entity.isCollidedHorizontally,
        health:b.health,oxygen:b.oxygenLevel??20});
      return {...state,travel:{...state.travel,...(f.session.neatRevision===2 ? {
          arrival:[f.travel!.radius/2, f.travel!.precision ? .06 : 1,
            Number(state.travel.stats.waypoints>=targets.length-1),Number(f.travel!.precision)]
        } : {})},
        task:lesson>=32&&lesson<38?"3B.2":lesson>=24&&lesson<31?"3B.3":"3B.1",
        aligned:false,visible:true,held:false,ready:true,mounted:false,submerged:water,hungry:false,loaded:false,fuelled:false,
        health:b.health,oxygen:b.oxygenLevel??20,food:b.food,step:0};
    },async apply(a){await apply({controls:a.controls,look:a.look});},async close(){await apply({});}};
  }
  if(f.route){
    let waypoint=0;
    await b.look(f.yaw,0,true);
    return {inspect(){
      const target=targets[Math.min(waypoint,targets.length-1)].offset(.5,0,.5);
      const reached=f.route==="motor"?b.entity.position.distanceTo(target)<=1.5:
        b.entity.onGround&&Math.hypot(b.entity.position.x-target.x,b.entity.position.z-target.z)<=1.25&&Math.abs(target.y-b.entity.position.y)<=.75;
      if(reached&&waypoint<targets.length)waypoint++;
      return {target,aligned:false,visible:true,inRange:reached,held:false,ready:true,progress:waypoint/targets.length,
        done:waypoint===targets.length&&b.health>0,mounted:false,submerged:b.blockAt(b.entity.position.floored())?.name==="water",hungry:false,loaded:false,fuelled:false,health:b.health,oxygen:b.oxygenLevel??20,food:b.food,step:0};
    },async apply(a){await apply({controls:a.controls,look:a.look});},async close(){await apply({});}};
  }
  const count = (name: string) =>
    b.inventory
      .items()
      .filter((i) => i.name === name)
      .reduce((n, i) => n + i.count, 0);
  const initialOutput = f.continuation ? count(output) : 0;
  const gained = () => Math.max(0, count(output) - initialOutput);
  const itemId = (name: string) => b.registry.itemsByName[name].id;
  const before = new Set(Object.values(b.entities).map((e) => e.id));
  let furnace: Furnace | undefined,
    error: string | undefined,
    opened = false,
    poured = false,
    boarded = false;
  let transferred = false;
  const mined = new Set<string>();
  const inside = (p: Vec3) =>
    p.x >= origin.x + 1 &&
    p.z >= origin.z + 1 &&
    p.x < origin.x + 16 &&
    p.z < origin.z + 16;
  const entity = () => {
    if (id === "3K.1") {
      if (k >= 2) {
        const wool = b.nearestEntity(
          (e) =>
            inside(e.position) &&
            e.name === "item" &&
            !before.has(e.id) &&
            !!e.getDroppedItem()?.name.endsWith("_wool"),
        );
        if (wool) return wool;
      }
      return b.nearestEntity(
        (e) => inside(e.position) && e.name === (k < 2 ? "cow" : "sheep"),
      );
    }
    if (id === "3L.1")
      return b.nearestEntity(
        (e) => inside(e.position) && e.name === "boat" && !before.has(e.id),
      );
    // Finish mining the seam before changing the aim target to a drop.
    if (id !== "3J.1" && !(id === "3C.3" && mined.size === quantity))
      return null;
    return b.nearestEntity(
      (e) =>
        inside(e.position) &&
        e.name === "item" &&
        !before.has(e.id) &&
        e.getDroppedItem()?.name === (id === "3J.1" ? item : output),
    );
  };
  let lastDrop: Vec3 | undefined;
  const lookAt = (p: Vec3) => p.offset(0.5, 0.5, 0.5);
  const waterAt = (p: Vec3) => b.blockAt(p)?.name === "water";
  const tool = f.tool ?? (k === 3 ? "stone_pickaxe" : "wooden_pickaxe");
  if (f.arena.curriculumDimension) {
    const dimension = String(b.game.dimension)
      .replace(/^minecraft:/, "")
      .replace(/^the_/, "");
    if (dimension !== f.arena.curriculumDimension)
      throw Error(
        "Curriculum dimension mismatch. Update the managed arena plugin.",
      );
  }
  const mining = id === "3C.2" || id === "3C.3";
  const placing = id === "3F.1" || id === "3F.2";
  const mounted = () =>
    !!(b as Bot & { vehicle?: unknown }).vehicle || !!b.entity.vehicle;
  if (id === "3J.1") {
    await b.lookAt(lookAt(first), true);
    if (k > 0) await b.look(b.entity.yaw, 0.28, true);
    const drop = b.inventory.items().find((i) => i.name === item);
    if (!drop) throw new Error("Missing pickup fixture item");
    await b.tossStack(drop);
    await b.waitForTicks(3);
    if (count(item))
      throw new Error("The pickup fixture did not release its item");
  }
  if (!f.continuation) await b.look(f.yaw, 0, true);
  const next = () =>
    targets.find((p) =>
      mining ? !mined.has(p.toString()) : b.blockAt(p)?.name !== item,
    );
  function inspect(): SkillFeedback {
    if (
      f.retarget &&
      id === "3C.3" &&
      !mined.has(targets[1].toString()) &&
      b.blockAt(targets[1])?.name !== item
    ) {
      const replacement = targets[1].offset(1, 0, 0);
      if (
        b.blockAt(replacement)?.name === item &&
        b.canSeeBlock(b.blockAt(replacement)!)
      )
        targets[1] = replacement;
    }
    const player = b.entity.position;
    const e = entity();
    const p = (mining || placing ? next() : undefined) ?? first;
    const cell = b.blockAt(p);
    const ref =
      placing || (id === "3H.2" && b.heldItem?.name === "water_bucket")
        ? p.offset(0, -1, 0)
        : p;
    const aimed = b.blockAtCursor(4.5)?.position.equals(ref) ?? false;
    const angle = e
      ? Math.atan2(player.x - e.position.x, player.z - e.position.z) -
        b.entity.yaw
      : 0;
    const entityCell = e ? b.blockAt(e.position) : null;
    const visible = e
      ? !!entityCell && Math.cos(angle) > 0.55 && !!b.canSeeBlock(entityCell)
      : !!cell && !!b.canSeeBlock(cell);
    const targetPoint = e?.position.offset(0, e.height * 0.5, 0);
    if (visible && targetPoint) lastDrop = targetPoint;
    // Local search receives only sightings, never a hidden item's live position.
    const target =
      id === "3J.1"
        ? (lastDrop ?? player.offset(0, 1.62, 0))
        : (targetPoint ?? lookAt(ref));
    const aligned = e ? b.entityAtCursor(4.5)?.id === e.id : aimed;
    let done = false,
      progress = 0;
    switch (id) {
      case "3A.1":
      case "3B.1":
      case "3B.2":
      case "3B.3":
      case "3I.1":
        target.y = first.y;
        done =
          player.distanceTo(target) < (id === "3B.3" ? 0.45 : 0.82) &&
          b.entity.onGround &&
          (id !== "3A.1" ||
            Math.hypot(b.entity.velocity.x, b.entity.velocity.z) < 0.15) &&
          (id !== "3I.1" || b.health >= f.setup.health);
        break;
      case "3A.2":
      case "3C.1":
        done = aimed && cell?.name === "coal_ore";
        break;
      case "3C.2":
        done = mined.size === 1;
        break;
      case "3C.3":
        progress = (mined.size + Math.min(quantity, gained())) / (2 * quantity);
        done = mined.size === quantity && gained() >= quantity;
        break;
      case "3E.1":
        done = gained() >= quantity;
        break;
      case "3F.1":
      case "3F.2":
        progress =
          targets.filter((t) => b.blockAt(t)?.name === item).length / quantity;
        done = progress === 1 && count(item) === 0;
        break;
      case "3G.1":
        done =
          k === 0
            ? b.heldItem?.name === item
            : transferred && count(item) === (k === 2 ? 0 : quantity);
        break;
      case "3G.2":
        progress =
          (Number(!!furnace?.inputItem()) +
            Number(!!furnace?.fuel) +
            (2 * gained()) / quantity) /
          4;
        done = gained() >= quantity;
        break;
      case "3H.1":
        done =
          k === 0
            ? b.food > f.setup.food && count(item) === 0
            : k === 3
              ? opened
              : cell?.name === item &&
                cell.getProperties()[k === 1 ? "open" : "powered"] === true;
        break;
      case "3H.2":
        progress = Number(poured && waterAt(first)) * 0.5;
        done =
          k === 1
            ? poured && waterAt(first) && count("bucket") > 0
            : (!(k === 3) || poured) &&
              count("water_bucket") > 0 &&
              !waterAt(first);
        break;
      case "3I.2":
        done =
          count(item) === 0 &&
          b.food > f.setup.food &&
          (k !== 3 || b.health > f.setup.health);
        break;
      case "3J.1":
        done = count(item) > 0;
        progress = lastDrop ? 0.25 : 0;
        break;
      case "3K.1":
        done =
          k < 2
            ? count(output) > 0
            : b.inventory.items().some((i) => i.name.endsWith("_wool"));
        break;
      case "3L.1":
        boarded ||= mounted();
        progress = boarded ? 0.66 : e?.isValid ? 0.33 : 0;
        if (boarded && !mounted()) Object.assign(target, spawn);
        done =
          k === 0
            ? !!e && count(item) === 0
            : k === 1
              ? mounted()
              : boarded &&
                !mounted() &&
                (k === 2 || (player.z >= origin.z + 12 && b.entity.onGround));
        break;
    }
    return {
      target,
      task:id,
      aligned,
      progress: done ? 1 : progress,
      held: b.heldItem?.name === (mining ? tool : item),
      visible,
      inRange: player.offset(0, 1.62, 0).distanceTo(target) < 4.4,
      done: done && b.health > 0,
      mounted: mounted(),
      submerged: waterAt(player.floored()),
      hungry: b.food < 20,
      loaded: !!furnace?.inputItem(),
      fuelled: !!furnace?.fuel,
      ready: !!furnace?.outputItem(),
      health: b.health,
      oxygen: b.oxygenLevel ?? 20,
      food: b.food,
      step: k,
      error,
    };
  }
  return {
    inspect,
    async apply(a) {
      error = undefined;
      await apply(furnace ? {} : { controls: a.controls, look: a.look });
      const op = a.operation;
      if (!op || !f.operations.includes(op)) return;
      const p = next() ?? first;
      const block = b.blockAt(first);
      const state = inspect();
      const e = entity();
      try {
        switch (op) {
          case "equip": {
            const toolItem = b.inventory
              .items()
              .find((i) => i.name === (mining ? tool : item));
            if (toolItem && !state.held) await b.equip(toolItem, "hand");
            break;
          }
          case "dig":
            if (
              next() &&
              b.blockAtCursor(4.5)?.position.equals(p) &&
              b.blockAt(p)?.name === item &&
              (!k || state.held)
            ) {
              await apply({ dig: true });
              if (b.blockAt(p)?.name === "air") mined.add(p.toString());
            }
            break;
          case "craft": {
            if (k >= 2 && (!block || !state.aligned)) break;
            const table = k >= 2 ? block : null;
            const recipe = b.recipesFor(
              itemId(output),
              null,
              quantity,
              table,
            )[0];
            if (recipe) await b.craft(recipe, 1, table ?? undefined);
            break;
          }
          case "place": {
            const support = b.blockAt(p.offset(0, -1, 0));
            if (state.aligned && support && state.held && next())
              await b.placeBlock(support, new Vec3(0, 1, 0));
            break;
          }
          case "retrieve":
          case "store": {
            if (
              !k ||
              !block ||
              !state.aligned ||
              (op === "store") !== (k === 2)
            )
              break;
            const box = await b.openContainer(block);
            try {
              if (k === 2) await box.deposit(itemId(item), null, quantity);
              else await box.withdraw(itemId(item), null, quantity);
              transferred =
                box
                  .containerItems()
                  .filter((i) => i.name === item)
                  .reduce((n, i) => n + i.count, 0) ===
                (k === 2 ? quantity : 4 - quantity);
            } finally {
              await box.close();
            }
            break;
          }
          case "load":
          case "fuel":
          case "collect":
            if (!furnace && block && state.aligned)
              furnace = await b.openFurnace(block);
            if (furnace) {
              if (op === "load" && count(item) >= quantity)
                await furnace.putInput(itemId(item), null, quantity);
              const fuel = k === 2 ? "charcoal" : "coal";
              if (op === "fuel" && count(fuel))
                await furnace.putFuel(itemId(fuel), null, 1);
              if (op === "collect" && state.ready) await furnace.takeOutput();
            }
            break;
          case "consume":
            if (state.held && state.hungry) await b.consume();
            break;
          case "activate":
            if (k && block && state.aligned) {
              if (k === 3) {
                const window = await b.openBlock(block);
                opened = String(window.type).includes("crafting");
                b.closeWindow(window);
              } else await b.activateBlock(block);
            }
            break;
          case "fill":
          case "pour":
            if (
              state.inRange &&
              b.heldItem?.name === (op === "fill" ? "bucket" : "water_bucket")
            ) {
              if (op === "pour") {
                if (
                  !b.blockAtCursor(4.5)?.position.equals(first.offset(0, -1, 0))
                )
                  break;
                b.activateItem();
                await b.waitForTicks(2);
                poured = waterAt(first) && count("bucket") === 1;
              } else if (waterAt(first)) b.activateItem();
            }
            break;
          case "interact":
            if (e && e.name !== "item" && state.aligned && state.held)
              await b.activateEntity(e);
            break;
          case "launch":
            if (block && state.held && state.inRange)
              await b.placeEntity(block, new Vec3(0, 1, 0));
            break;
          case "mount":
            if (e && state.inRange && !mounted()) b.mount(e);
            break;
          case "dismount":
            if (mounted()) b.dismount();
            break;
        }
      } catch (cause) {
        error = String(cause).slice(0, 160);
      }
    },
    async close() {
      if (furnace) await furnace.close();
      if (mounted()) b.dismount();
      if (b.currentWindow) b.closeWindow(b.currentWindow);
      await apply({});
    },
  };
}
