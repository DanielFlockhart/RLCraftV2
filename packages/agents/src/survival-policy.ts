import { currentVersions } from "../../core/src/skill-course.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { Vec3 } from "vec3";
import type { Bot } from "mineflayer";
import type {
  Action,
  ModelInspection,
  Policy,
  PolicyObservation,
  RunSpec,
} from "@mlcraft/core";
import type {
  SimulationSource,
  RandomArchitecture,
  SavedController,
} from "../../core/src/simulation.js";
import { MotorNeat, MotorPolicy } from "./motor-neat.js";
import { InteractionPolicy } from "./interaction-neat.js";
import { CombatNeat, CombatPolicy, loadCombatSkill } from "./combat-neat.js";
import {
  generalistIds,
  phaseGeneralist,
  type NetworkId,
} from "../../core/src/phase3.js";
import {
  decide,
  choices,
  TaskStack,
  type Choice,
} from "../../core/src/arbitration.js";

// Each phase gets a different reproducible genome. No population evolves.
export function randomGeneralists(model: RandomArchitecture) {
  return generalistIds.map((network, index) => {
    const combat = network === "3D.1" ? "C10" : undefined;
    const spec: RunSpec = {
      stage: combat ? "pvp" : "skill",
      skill: combat
        ? undefined
        : {
            network,
            generalist: true,
            ...currentVersions(network),
            step: 3,
            population: 8,
          },
      combat,
      mode: "minecraft",
      component: "evaluation",
      agents: 1,
      episodes: 1,
      tickMs: 100,
      ticksPerEpisode: 100000,
      seed: (model.seed ^ Math.imul(index + 1, 0x9e3779b9)) >>> 0,
    };
    return {
      c: spec,
      policy: combat
        ? new CombatPolicy(new CombatNeat(spec, undefined, "random-agent"), 0)
        : new MotorPolicy(new MotorNeat(spec, undefined, "random-agent"), 0),
    };
  });
}

const workSkills: Record<string, NetworkId[]> = {
  INSPECT: ["3A.2", "3C.1"],
  OPEN: ["3G.1", "3H.1"],
  OBSERVE: ["3G.1"],
  MINE: ["3C.2", "3C.3"],
  AIM: ["3A.2", "3C.1"],
  CRAFT: ["3E.1"],
  PLACE: ["3F.1", "3F.2"],
  BUILD: ["3F.2"],
  RETRIEVE: ["3G.1"],
  STORE: ["3G.1"],
  SMELT: ["3G.2"],
  USE: ["3H.1", "3H.2", "3K.1"],
  INTERACT: ["3K.1"],
  TRAVEL: ["3A.1", "3B.1", "3B.2", "3B.3", "3L.1"],
  EXPLORE: ["3A.1", "3B.1", "3J.1"],
  PICKUP: ["3J.1"],
};
function load(c: SavedController, root: string): Policy {
  const bytes = readFileSync(join(root, c.id, "checkpoint.json"));
  if (createHash("sha256").update(bytes).digest("hex") !== c.hash)
    throw Error("Simulation checkpoint has changed");
  if (c.stage === "pvp") return loadCombatSkill(c.id, root, c.combat);
  const spec: RunSpec = {
    stage: c.stage,
    skill: c.skill,
    interaction: c.interaction,
    motor: c.motor,
    locomotion: c.locomotion,
    motorSource: c.id,
    mode: "minecraft",
    component: "evaluation",
    agents: 1,
    episodes: 1,
    tickMs: 100,
    ticksPerEpisode: 1,
    seed: 42,
  };
  const pop = new MotorNeat(spec, root);
  return c.stage === "interaction"
    ? new InteractionPolicy(pop, 0, spec)
    : new MotorPolicy(pop, 0);
}
export class SurvivalPolicy implements Policy {
  private frozen;
  private stack = new TaskStack();
  private active: Choice = "work";
  private since = 0;
  private goal?: Vec3;
  private lastGoal = -100;
  private lastDimension = "";
  constructor(
    private source: SimulationSource,
    root: string,
    private player: () => Bot,
  ) {
    this.frozen = source.random
      ? randomGeneralists(source.random)
      : (source.controllers ?? []).map((c) => ({ c, policy: load(c, root) }));
    if (!this.frozen.length) throw Error("Missing survival controller");
  }
  async reset(seed: number) {
    this.active = "work";
    this.since = 0;
    this.stack = new TaskStack();
    this.goal = undefined;
    this.lastGoal = -100;
    this.lastDimension = "";
    for (const p of this.frozen) await p.policy.reset(seed);
  }
  async close() {
    for (const p of this.frozen) await p.policy.close();
  }
  inspectModel(): ModelInspection {
    const r = this.source.random;
    if (r) {
      const nodes = [
        "Perception · 2G",
        "Spatial and episodic memory",
        "Transition prediction",
        "Goals · 1F",
        "Plan ranking",
        "Arbitration",
        "Actions",
      ].map((label, i) => ({
        id: String(i),
        label,
        kind: i === 0 ? "input" : i === 6 ? "output" : "hidden",
      }));
      const links = [
        [0, 1],
        [1, 2],
        [0, 3],
        [1, 3],
        [2, 4],
        [3, 4],
        [4, 5],
        [6, 1],
      ];
      return {
        implementation: "Random survival hierarchy",
        framework: "PyTorch + NEAT",
        status: "ready",
        trainableParameters: 0,
        hyperparameters: {
          seed: r.seed,
          architecture: r.version,
          generalists: generalistIds.length,
        },
        nodes: [
          ...nodes,
          ...generalistIds.map((id) => ({
            id,
            label: id.slice(0, 2) + " generalist",
            kind: "generalist",
          })),
        ],
        edges: [
          ...links.map(([a, b]) => ({ from: String(a), to: String(b) })),
          ...generalistIds.flatMap((id) => [
            { from: "5", to: id },
            { from: id, to: "6" },
          ]),
        ],
      };
    }
    const names = this.frozen.map(
      ({ c }) => c.skill?.network ?? c.combat ?? c.motor ?? c.stage,
    );
    const nodes = ["Observations", ...names, "Actions"].map((label, i) => ({
      label,
      id: String(i),
      kind: i === 0 ? "input" : i === names.length + 1 ? "output" : "hidden",
    }));
    return {
      implementation: "Frozen survival policy",
      status: "ready",
      framework: "TypeScript",
      trainableParameters: 0,
      hyperparameters: { source: this.source.id },
      nodes,
      edges: nodes.slice(1, -1).flatMap((n) => [
        { from: "0", to: n.id },
        { from: n.id, to: String(nodes.length - 1) },
      ]),
    };
  }
  async act(o: PolicyObservation): Promise<Action> {
    const b = this.player(),
      p = b.entity.position,
      items = b.inventory.items(),
      dim = String(b.game.dimension);
    const count = (pattern: RegExp) =>
      items.reduce((n, i) => n + (pattern.test(i.name) ? i.count : 0), 0);
    const food = items.find((i) => b.registry.foodsByName[i.name]);
    const eyes = count(/^ender_eye$/);
    const hostile = Object.values(b.entities)
      .filter(
        (e) =>
          e.position &&
          /^(ender_dragon|end_crystal|blaze|enderman|zombie|skeleton|spider|creeper)$/.test(
            e.name ?? "",
          ),
      )
      .sort((a, c) => a.position.distanceTo(p) - c.position.distanceTo(p))[0];
    const fight =
      hostile &&
      (hostile.position.distanceTo(p) < 8 ||
        dim.includes("end") ||
        hostile.name === "blaze" ||
        hostile.name === "enderman");
    // Re-plan from loaded terrain, inventory and dimension. No arena, server
    // commands, supplied tools or ground-truth structure coordinates are used.
    if (this.source.random && !o.survival)
      throw Error("Missing survival inference");
    if (o.survival) {
      if (this.lastDimension !== dim) {
        this.stack = new TaskStack();
        this.lastDimension = dim;
      }
      const interrupted = this.stack.frames.find(
        (f) => f.skill === "work" && f.goal === o.survival!.goal,
      );
      const t = o.survival.target ?? interrupted?.target;
      this.goal = t
        ? new Vec3(t.x, t.y, t.z)
        : p.offset(
            -Math.sin(b.entity.yaw) * 12,
            0,
            -Math.cos(b.entity.yaw) * 12,
          );
    } else if (
      dim !== this.lastDimension ||
      o.tick - this.lastGoal >= 20 ||
      !this.goal
    ) {
      this.lastDimension = dim;
      this.lastGoal = o.tick;
      const wanted = dim.includes("end")
        ? /^end_portal$/
        : dim.includes("nether")
          ? count(/blaze_rod/) > 5
            ? /^nether_portal$/
            : /nether_bricks|spawner/
          : eyes > 0
            ? /^end_portal(_frame)?$|stone_bricks/
            : !count(/_log$|_planks$|pickaxe$/)
              ? /_log$/
              : !count(/stone_pickaxe|iron_pickaxe|diamond_pickaxe/)
                ? /^stone$|cobblestone/
                : /nether_portal|obsidian|iron_ore|diamond_ore/;
      this.goal =
        b
          .findBlock({
            matching: (block) => !!block && wanted.test(block.name),
            maxDistance: 16,
          })
          ?.position.offset(0.5, 0.5, 0.5) ??
        p.offset(-Math.sin(b.entity.yaw) * 12, 0, -Math.cos(b.entity.yaw) * 12);
    }
    const target = fight ? hostile.position : this.goal;
    const delta = target.minus(p),
      dist = delta.norm();
    const block = b.blockAtCursor(4.5);
    const canDig = !!block && b.canDigBlock(block) && b.digTime(block) < 8000;
    let a: Action;
    {
      let selected: NetworkId | undefined;
      if (o.survival) {
        const intent = o.survival;
        const decision = decide(
          {
            health: b.health,
            food: b.food,
            air: b.oxygenLevel ?? 20,
            burning: !!(Number(b.entity.metadata?.[0] ?? 0) & 1),
            threat: !!fight,
            bread: !!food,
            progress: 1 / (1 + dist),
            available: choices,
            active: this.active,
            goal: intent.goal,
            age: o.tick - this.since,
            forecast: intent.forecast,
          },
          intent.selector,
        );
        if (this.active !== decision.selected) {
          this.stack.transition(
            {
              skill: this.active,
              goal: intent.goal,
              progress: 1 / (1 + dist),
              tick: o.tick,
              target: this.active === "work" ? intent.target : target,
            },
            decision.selected,
          );
          this.active = decision.selected;
          this.since = o.tick;
        }
        if (this.active === "wait") return {};
        const work =
          dist > 4.5 && intent.target && intent.skill !== "EXPLORE"
            ? "TRAVEL"
            : intent.skill;
        const eligible: NetworkId[] =
          this.active === "escape"
            ? ["3I.1", "3B.2"]
            : this.active === "eat"
              ? ["3I.2", "3H.1"]
              : this.active === "fight"
                ? ["3D.1", "3D.2", "3D.4"]
                : this.active === "flee"
                  ? ["3D.3"]
                  : (workSkills[work] ?? workSkills.EXPLORE);
        selected =
          intent.ranking.find((n) => eligible.includes(n)) ?? eligible[0];
      }
      if(o.fullGameSkill) {
        selected=o.fullGameSkill;
        if(!this.frozen.some(({c})=>(c.stage==="pvp"?"3D.1":c.skill?.network)===selected))
          throw Error("Sampled survival skill is unavailable");
      }
      const choose = (pattern: RegExp) =>
        this.frozen.find(({ c }) => pattern.test(c.skill?.network ?? c.stage));
      const { policy, c } =
        (selected &&
          this.frozen.find(
            ({ c }) =>
              (c.stage === "pvp" ? "3D.1" : c.skill?.network) ===
              phaseGeneralist(selected!),
          )) ||
        (fight && choose(/^3D|pvp/)) ||
        (b.food < 14 && food && choose(/^3I|^3H/)) ||
        (o.tick % 10 === 0 && choose(/^3E/)) ||
        (dist < 4 && choose(/^3C|interaction/)) ||
        choose(/^3A|^3B|motor/) ||
        this.frozen[o.tick % this.frozen.length];
      const tools = items
        .filter((i) => /pickaxe|_axe|shovel/.test(i.name))
        .map((i) => i.name);
      a = await policy.act({
        ...o,
        motor: { targetDx: delta.x, targetDy: delta.y, targetDz: delta.z },
        interaction: {
          targetTier: 0,
          weakToolTier: 0,
          strongToolTier: 0,
          tools,
        },
        skill: {
          target,
          health: b.health,
          food: b.food,
          oxygen: b.oxygenLevel ?? 20,
          task: selected,
          step: c.skill?.step ?? 0,
          visible: !!block,
          aligned: !!block && block.position.distanceTo(target) < 1,
          ready: true,
          inRange: dist < 4.5,
          held: !!b.heldItem,
          progress: 0,
          done: false,
          mounted: !!(b as Bot & { vehicle?: unknown }).vehicle,
          submerged: b.blockAt(p)?.name === "water",
          hungry: b.food < 18,
          loaded: false,
          fuelled: false,
        },
      });
      if (!o.fullGameSkill && !o.survival && fight && dist < 3.5 && c.stage !== "pvp")
        a.attack = true;
      if (
        canDig &&
        (a.operation === "dig" ||
          (!choose(/^3C|interaction/) &&
            dist < 4 &&
            block!.position.distanceTo(target) < 1))
      )
        a.dig = true;
      if (!canDig) a.dig = false;
      if (food && b.food < 12 && !choose(/^3I|^3H/)) a.operation = "consume";
      else if (!fight && o.tick % 20 === 0 && !choose(/^3E/))
        a.operation = "craft";
      else if (!o.fullGameSkill && !o.survival && eyes && o.tick % 80 === 0)
        a.operation = "activate";
    }
    if (a.operation === "equip")
      a.equip = items.find((i) => /pickaxe|_axe/.test(i.name))?.name;
    if (a.operation === "consume" && food && b.food < 20) {
      a.equip = food.name;
      a.consume = "main";
    }
    // Textbook inventory actions use only recipes the player can currently craft.
    if (a.operation === "craft" && o.tick % 5 === 0) {
      const table = b.findBlock({
        matching: b.registry.blocksByName.crafting_table.id,
        maxDistance: 4,
      });
      const wood = items
        .find((i) => i.name.endsWith("_log"))
        ?.name.replace(/_log$/, "_planks");
      for (const name of [
        "ender_eye",
        "blaze_powder",
        "diamond_pickaxe",
        "iron_pickaxe",
        "stone_pickaxe",
        "wooden_pickaxe",
        "crafting_table",
        "stick",
        wood,
      ]) {
        if (
          !name ||
          (!["ender_eye", "blaze_powder"].includes(name) &&
            items.some((i) => i.name === name))
        )
          continue;
        const recipe = b.recipesFor(
          b.registry.itemsByName[name].id,
          null,
          1,
          table,
        )[0];
        if (recipe) {
          await b.craft(recipe, 1, table ?? undefined).catch(() => {});
          break;
        }
      }
    }
    if (o.tick % 10 === 0) {
      const placement = items.find(
        (i) => i.name === "crafting_table" || i.name === "obsidian",
      );
      if (
        placement &&
        block &&
        (a.operation === "place" ||
          (!o.fullGameSkill && !this.source.random && placement.name === "crafting_table"))
      ) {
        await b
          .equip(placement, "hand")
          .then(() => b.placeBlock(block, new Vec3(0, 1, 0)))
          .catch(() => {});
      } else if (a.operation === "activate") {
        const item = items.find(
          (i) => i.name === "ender_eye" || i.name === "flint_and_steel",
        );
        if (item) {
          await b.equip(item, "hand");
          if (block) await b.activateBlock(block).catch(() => {});
          else b.activateItem();
        }
      }
    }
    if (a.attack) {
      const entity = b.entityAtCursor(3);
      if (
        entity &&
        ["ender_dragon", "end_crystal", "blaze", "enderman"].includes(
          entity.name ?? "",
        )
      ) {
        b.attack(entity);
        a.attack = false;
      }
    }
    return a;
  }
}
