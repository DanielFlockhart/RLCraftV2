import type { Bot } from "mineflayer";
import type { TerrainFrame, TerrainLayer } from "@mlcraft/core";
import { Vec3 } from "vec3";

/** Read only the synchronous client cache. Avoid constructing Block objects
 * and skip empty 16-block sections above the terrain. */
export function sampleTerrain(bot: Bot, layer: TerrainLayer): TerrainFrame {
  const { position, yaw } = bot.entity;
  const radius = 32;
  const center = position.floored();
  const palette = ["unknown", "air"];
  const indices = new Map<string, number>();
  const blocks: number[] = [],
    heights: number[] = [];
  const local = new Vec3(0, 0, 0);
  for (let z = center.z - radius; z <= center.z + radius; z++) {
    for (let x = center.x - radius; x <= center.x + radius; x++) {
      const chunk = bot.world.getColumn(x >> 4, z >> 4);
      if (!chunk) {
        blocks.push(0);
        heights.push(0);
        continue;
      }
      // Prismarine's 1.18 column stores the dimension bounds at runtime.
      const { minY, worldHeight, sections } = chunk as typeof chunk & {
        minY: number;
        worldHeight: number;
        sections: { solidBlockCount: number }[];
      };
      const top = minY + worldHeight - 1;
      const underground = layer === "underground";
      const bottom = underground ? Math.max(center.y - 12, minY) : minY;
      local.x = x & 15;
      local.z = z & 15;
      let index = 1;
      for (
        local.y = underground ? Math.min(top, center.y) : top;
        local.y >= bottom;
        local.y--
      ) {
        const section = (local.y - minY) >> 4;
        if (!sections[section]?.solidBlockCount) {
          local.y = minY + section * 16;
          continue;
        }
        const name =
          bot.registry.blocksByStateId[chunk.getBlockStateId(local)]?.name;
        if (
          !name ||
          name === "air" ||
          name === "cave_air" ||
          name === "void_air"
        )
          continue;
        index = indices.get(name) ?? palette.length;
        if (index === palette.length) {
          indices.set(name, index);
          palette.push(name);
        }
        break;
      }
      blocks.push(index);
      heights.push(index === 1 ? bottom - 1 : local.y);
    }
  }
  return {
    position: { x: position.x, y: position.y, z: position.z },
    yaw,
    dimension: bot.game.dimension,
    radius,
    palette,
    blocks,
    heights,
  };
}
