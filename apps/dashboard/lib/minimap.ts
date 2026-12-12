import type { Run, TerrainFrame, TerrainLayer } from "@mlcraft/core";

export type Tile = { x: number; z: number; y: number; name: string };
export type Tiles = Map<string, Tile>;
export type Atlas = Map<string, Tiles>;

export function worldKey(run: Run) {
  const world = run.world;
  return JSON.stringify([
    world?.profileId,
    world?.generationId ?? run.id,
    ...(run.spec.arena?.resetEachEpisode ? [run.id, run.episode] : []),
  ]);
}

export function mapKey(
  world: string,
  dimension: string,
  layer: TerrainLayer,
  y: number,
) {
  return JSON.stringify([
    world,
    dimension,
    layer,
    layer === "surface" ? null : Math.floor(y),
  ]);
}

export function mergeTerrain(
  atlas: Atlas,
  world: string,
  layer: TerrainLayer,
  frame: TerrainFrame,
) {
  const { position, dimension, radius, blocks, heights, palette } = frame;
  const side = 2 * radius + 1;
  if (
    !Number.isInteger(radius) ||
    radius < 0 ||
    radius > 32 ||
    blocks.length !== side * side ||
    heights.length !== blocks.length
  )
    throw new Error("Invalid terrain dimensions");
  const key = mapKey(world, dimension, layer, position.y);
  const tiles = atlas.get(key) ?? new Map<string, Tile>();
  const left = Math.floor(position.x) - radius,
    top = Math.floor(position.z) - radius;
  for (let i = 0; i < blocks.length; i++) {
    if (!blocks[i]) continue; // An unloaded chunk must never erase explored terrain.
    const x = left + (i % side),
      z = top + Math.floor(i / side),
      name = palette[blocks[i]];
    if (!name) continue;
    const id = x + "," + z;
    tiles.delete(id);
    tiles.set(id, { x, z, y: heights[i], name });
  }
  while (tiles.size > 32768) tiles.delete(tiles.keys().next().value!);
  atlas.delete(key);
  atlas.set(key, tiles);
  while (atlas.size > 8) atlas.delete(atlas.keys().next().value!);
}

const storageKey = "mlcraft-minimap-v1";
export function readAtlas(): Atlas {
  const atlas: Atlas = new Map();
  try {
    for (const [key, rows] of JSON.parse(
      sessionStorage.getItem(storageKey) ?? "[]",
    )) {
      const tiles: Tiles = new Map();
      for (const [x, z, y, name] of rows)
        tiles.set(x + "," + z, { x, z, y, name });
      atlas.set(key, tiles);
    }
  } catch {
    /* Storage can be disabled. */
  }
  return atlas;
}

export function saveAtlas(atlas: Atlas) {
  try {
    // Prefer recently viewed layers if the tab has limited storage.
    const maps: string[] = [];
    let remaining = 2_000_000;
    for (const [key, tiles] of [...atlas].reverse()) {
      const entry = JSON.stringify([
        key,
        Array.from(tiles.values(), ({ x, z, y, name }) => [x, z, y, name]),
      ]);
      if (entry.length > remaining) break;
      remaining -= entry.length;
      maps.unshift(entry);
    }
    sessionStorage.setItem(storageKey, "[" + maps.join(",") + "]");
  } catch {
    /* Keep the in-memory map when storage is unavailable. */
  }
}

export const legend = {
  Grass: "#86b957",
  Trees: "#367544",
  Water: "#387ed0",
  Sand: "#e4ce8d",
  Stone: "#94979a",
  Lava: "#fb702e",
  Unexplored: "#15231f",
};

export function tileColor(name: string) {
  if (name === "air") return "#080e10";
  if (/lava|magma|fire/.test(name)) return legend.Lava;
  if (/water|kelp|seagrass|bubble_column/.test(name)) return legend.Water;
  if (/snow|quartz|white_/.test(name)) return "#e7f3f5";
  if (/ice|prismarine|diamond/.test(name)) return "#81cfd8";
  if (/leaves|vine|azalea|sapling|cactus/.test(name)) return legend.Trees;
  if (/grass|fern|moss|bush|bamboo|lily_pad|wheat|flower/.test(name))
    return legend.Grass;
  if (/red_sand|terracotta|copper/.test(name)) return "#c57447";
  if (/sand|birch|end_stone/.test(name)) return legend.Sand;
  if (/dirt|podzol|mud|farmland|wood|log|stem/.test(name)) return "#97673f";
  if (/path|planks|oak|spruce|chest|crafting/.test(name)) return "#c09960";
  if (/obsidian|coal|blackstone|bedrock/.test(name)) return "#403c4b";
  if (/deepslate|basalt|tuff/.test(name)) return "#636472";
  if (/nether|crimson|brick|red_/.test(name)) return "#99443c";
  if (/gold|yellow|hay/.test(name)) return "#e1b942";
  return legend.Stone;
}
