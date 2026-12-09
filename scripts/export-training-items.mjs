import { createRequire } from "node:module";
import { readFile, writeFile } from "node:fs/promises";
const require = createRequire(import.meta.url);
const data = require("minecraft-data")("1.18.1");
if (data.version.minecraftVersion !== "1.18.1")
  throw new Error("Expected exact 1.18.1 registry");
const catalog = Object.fromEntries(
  data.itemsArray
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((item) => [
      item.name,
      { displayName: item.displayName, stackSize: item.stackSize },
    ]),
);
// Embed the snapshot so frozen teacher files remain self-contained and hashed.
const path = new URL("./datasets/progression.py", import.meta.url);
let source = await readFile(path, "utf8");
source = source.replace(/^ITEM_CATALOG = json\.loads\(.*\)\r?\n/m, "");
source = source.replace(
  /^initialize\(\)/m,
  `ITEM_CATALOG = json.loads('${JSON.stringify(catalog).replaceAll("'", "\\u0027")}')\n\ninitialize()`,
);
await writeFile(path, source);
console.log(`Embedded ${Object.keys(catalog).length} Minecraft 1.18.1 items`);
