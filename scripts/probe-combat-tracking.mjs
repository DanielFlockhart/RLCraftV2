// Read-only diagnostic. Freeze translation and feed the predicted camera pose
// back into the next observation for a target crossing in both directions.
import { CombatNeat } from "../packages/agents/src/combat-neat.ts";
import { readFileSync } from "node:fs";
const root = "data/runs/",
  id = process.argv[2];
if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id))
  throw Error("Supply a local Phase 3D training run ID");
const { spec } = JSON.parse(readFileSync(root + id + "/config.json", "utf8"));
if (spec.stage !== "pvp" || spec.component !== "pipeline")
  throw Error("Choose a combat training run");
class TrackingProbe extends CombatNeat {
  reset(slot) {
    this.assignGenome(0, slot);
  }
}
const common = {
  ...spec,
  combatTransfer: false,
  combatSource: undefined,
  combatRebatch: false,
  combatRecall: undefined,
};
const original = new TrackingProbe({ ...common, combatResume: id }, root);
const fresh = new TrackingProbe({ ...common, combatResume: undefined }, root);
console.log("Checkpoint", id, "generation", original.checkpoint().generation);
const board = (type, d, yaw = 0, side = 0) => {
  const x = side * Math.cos(yaw) - d * Math.sin(yaw),
    z = -d * Math.cos(yaw) - side * Math.sin(yaw);
  return {
    tick: 1,
    inputs: {
      channels: {
        "self.pose": {
          data: {
            yaw,
            pitch: 0,
            onGround: true,
            velocity: { x: 0, y: 0, z: 0 },
          },
        },
        "self.physics": { data: {} },
        "vision.geometry": {
          data: {
            width: 8,
            height: 6,
            depth: Array(48).fill(10),
            distance: 16,
            valid: Array(48).fill(true),
          },
        },
      },
    },
    motor: { targetDx: x, targetDz: z, targetDy: 0 },
    combat: {
      health: 20,
      food: 20,
      targets: 1,
      targetType: type,
      targetDx: x,
      targetDy: 0,
      targetDz: z,
      attackReady: 1,
      weapon: "iron_sword",
      sword: 1,
      armor: 1,
      armorMaterial: "iron",
      targetSight: {
        inView: true,
        visible: true,
        yawError: Math.atan2(-side, d),
        pitchError: -Math.atan2(0.72, d),
        facing: 1,
        onGround: true,
        weapon: type === "player" ? "iron_sword" : "bow",
      },
      cues: {
        lastAction: {},
        effects: {},
        hotbar: [{ melee: true }],
        selectedSlot: 0,
        saturation: 5,
        targetWithinReach: d <= 3.2,
        crosshairOnTarget: d <= 3.2 && !side,
      },
      objective: "defeat",
      lastSeenDx: x,
      lastSeenDy: 0,
      lastSeenDz: z,
    },
  };
};

for (const [name, n] of [
  ["inherited", original],
  ["new", fresh],
]) {
  const c = n.checkpoint();
  for (const family of n === original ? ["all"] : ["random", "guided", "all"]) {
    // Only classify fresh seeds, before any mutations.
    const yaw = c.inputs.indexOf("opponent_yaw_error"),
      out = c.inputs.length + 1 + c.outputs.indexOf("yaw_delta");
    const indices = c.population
      .map((g, i) => [
        i,
        g.connections.some(
          (e) =>
            e.from === yaw && e.to === out && e.enabled && e.weight === 3.8,
        ),
      ])
      .filter(([i, g]) => family === "all" || g === (family === "guided"))
      .map(([i]) => i);
    let both = 0,
      moving = 0,
      close = 0,
      switched = 0,
      stationary = 0;
    for (const i of indices) {
      let turned = true,
        tracked = true;
      for (const side of [-1, 1]) {
        n.reset(i);
        const a = n.act(0, board("player", 9, 0, side * 2));
        if (a.look.yaw * side >= 0) turned = false;
        n.reset(i);
        let yaw = 0,
          pitch = 0,
          success = 0;
        for (let t = 0; t < 30; t++) {
          const x = side * (2 - (t * 4) / 29),
            angle = Math.atan2(-x, 9),
            dist = Math.hypot(x, 9),
            dy = Math.atan2(-0.72, dist);
          const yawError = Math.atan2(
            Math.sin(angle - yaw),
            Math.cos(angle - yaw),
          );
          if (
            Math.abs(yawError) > Math.PI / 4 ||
            Math.abs(pitch - dy) > Math.PI / 4
          )
            break;
          const obs = board("player", 9, 0, x);
          const pose = obs.inputs.channels["self.pose"].data;
          pose.yaw = yaw;
          pose.pitch = pitch;
          obs.combat.targetSight.yawError = yawError;
          obs.combat.targetSight.pitchError = dy - pitch;
          obs.combat.targetVx = (-side * 4) / 29;
          obs.tick = t + 1;
          const a = n.act(0, obs);
          yaw = a.look.yaw;
          pitch = a.look.pitch;
          if (
            t >= 10 &&
            Math.abs(yawError) < 0.1 &&
            Math.abs(dy - pose.pitch) < 0.1
          )
            success++;
        }
        if (success < 15) tracked = false;
      }
      if (turned) both++;
      if (tracked) moving++;
      n.reset(i);
      let a = n.act(0, board("player", 9));
      if (a.hotbarSlot !== undefined) switched++;
      if (a.controls.forward) close++;
      n.reset(i);
      a = n.act(0, board("player", 2.5));
      if (a.controls.forward) stationary++;
    }
    console.log({
      name,
      family,
      count: indices.length,
      both,
      moving,
      switched,
      forward9: close,
      forward2_5: stationary,
    });
  }
}
