import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import type { Bot } from "mineflayer";
import { Vec3 } from "vec3";
import type { Run, TerrainFrame } from "@mlcraft/core";
import { sampleTerrain } from "../packages/agents/src/terrain.js";
import {
  mapKey,
  mergeTerrain,
  worldKey,
  type Atlas,
} from "../apps/dashboard/lib/minimap.js";

test("terrain uses loaded 1.18 columns, with separate surface and cave floors at negative coordinates", () => {
  const require = createRequire(import.meta.url);
  const registry = require("prismarine-registry")("1.18.1");
  const Chunk = require("prismarine-chunk")(registry);
  const chunk = new Chunk();
  for (const [y, name] of [
    [85, "oak_leaves"],
    [68, "grass_block"],
    [-3, "stone"],
    [-4, "lava"],
  ] as const)
    chunk.setBlockStateId(
      new Vec3(15, y, 14),
      registry.blocksByName[name].defaultState,
    );
  const bot = {
    game: { dimension: "overworld" },
    entity: { position: new Vec3(-0.2, -2, -1.3), yaw: Math.PI / 2 },
    world: {
      getColumn: (x: number, z: number) =>
        x === -1 && z === -1 ? chunk : null,
    },
    registry,
  } as unknown as Bot;
  const surface = sampleTerrain(bot, "surface"),
    cave = sampleTerrain(bot, "underground");
  const middle = Math.floor(surface.blocks.length / 2);
  assert.equal(surface.blocks.length, 65 * 65);
  assert.equal(surface.palette[surface.blocks[middle]], "oak_leaves");
  assert.equal(surface.heights[middle], 85);
  assert.equal(cave.palette[cave.blocks[middle]], "stone");
  assert.equal(cave.heights[middle], -3);
  assert.equal(cave.blocks[middle + 1], 0);
  assert.equal(cave.blocks[middle - 1], 1);
  assert.equal(cave.yaw, Math.PI / 2);
});

test("exploration preserves unloaded columns and replaces changed terrain without leaking into another map", () => {
  const frame: TerrainFrame = {
    position: { x: -0.2, y: 20, z: 2 },
    yaw: 0,
    dimension: "overworld",
    radius: 0,
    palette: ["unknown", "air", "stone", "water"],
    blocks: [2],
    heights: [19],
  };
  const atlas: Atlas = new Map();
  mergeTerrain(atlas, "a", "surface", frame);
  const key = mapKey("a", "overworld", "surface", 100);
  const first = () => atlas.get(key)?.get("-1,2")?.name;
  mergeTerrain(atlas, "a", "surface", { ...frame, blocks: [0] });
  assert.equal(first(), "stone");
  mergeTerrain(atlas, "a", "surface", { ...frame, blocks: [3] });
  assert.equal(first(), "water");
  mergeTerrain(atlas, "a", "underground", frame);
  mergeTerrain(atlas, "a", "underground", {
    ...frame,
    position: { ...frame.position, y: 21 },
  });
  mergeTerrain(atlas, "b", "surface", frame);
  mergeTerrain(atlas, "a", "surface", { ...frame, dimension: "the_nether" });
  mergeTerrain(atlas, "a", "surface", {
    ...frame,
    position: { ...frame.position, x: 32 },
  });
  assert.equal(atlas.size, 5);
  assert.equal(atlas.get(key)?.size, 2);
  assert.equal(first(), "water");
  mergeTerrain(atlas, "a", "surface", { ...frame, blocks: [1] });
  assert.equal(first(), "air");
});
test("world generations and reset episodes have independent exploration histories", () => {
  const run = {
    id: "run",
    episode: 1,
    spec: {},
    world: { profileId: "profile", generationId: "a" },
  } as Run;
  const original = worldKey(run);
  run.episode++;
  assert.equal(worldKey(run), original);
  run.world!.generationId = "b";
  assert.notEqual(worldKey(run), original);
  run.spec.arena = { resetEachEpisode: true } as Run["spec"]["arena"];
  const reset = worldKey(run);
  run.episode++;
  assert.notEqual(worldKey(run), reset);
});
