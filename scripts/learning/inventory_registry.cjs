// Resolve recipes from the same installed Java registry used by the clients.
const registry = require("minecraft-data")("1.18.1");
const items = registry.itemsArray.map(({id, name, stackSize, maxDurability}) =>
  ({ id: id + 1, name, stack: stackSize, durability: maxDurability ?? 0 }));
const recipes = Object.values(registry.recipes).flat().map(recipe => {
  const counts = {};
  for (const id of recipe.ingredients ?? recipe.inShape.flat()) {
    if (id != null) counts[id + 1] = (counts[id + 1] ?? 0) + 1;
  }
  return { result: recipe.result.id + 1, needs: Object.entries(counts).map(([id,n])=>[Number(id),n]) };
}).filter(r => r.needs.length);
process.stdout.write(JSON.stringify({items, recipes}));
