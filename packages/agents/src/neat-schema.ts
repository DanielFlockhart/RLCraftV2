import type { Genome } from "./neat-learning.js";

// The viewer can map just the displayed genomes. Training also maps the
// population, lineage, archive and innovation tables below.
export function neatSchemaMigration(
  priorInputs: readonly string[],
  priorOutputs: readonly string[],
  inputs: readonly string[],
  outputs: readonly string[],
) {
  if (!Array.isArray(priorInputs) || !Array.isArray(priorOutputs) ||
      (JSON.stringify(priorInputs) === JSON.stringify(inputs) &&
       JSON.stringify(priorOutputs) === JSON.stringify(outputs)) ||
      priorInputs.some((name) => !inputs.includes(name)) ||
      priorOutputs.some((name) => !outputs.includes(name)) ||
      new Set(priorInputs).size !== priorInputs.length ||
      new Set(priorOutputs).size !== priorOutputs.length) return;

  const firstOldHidden = priorInputs.length + 1 + priorOutputs.length;
  const shift = inputs.length + outputs.length + 1 - firstOldHidden;
  const mapId = (id: number) => {
    if (id < priorInputs.length) return inputs.indexOf(priorInputs[id]);
    if (id === priorInputs.length) return inputs.length;
    if (id < firstOldHidden) return inputs.length + 1 + outputs.indexOf(priorOutputs[id - priorInputs.length - 1]);
    return id + shift;
  };
  const addedNodes = [
    ...inputs.flatMap((name, id) => priorInputs.includes(name) ? [] : [{ id, depth: 0 }]),
    ...outputs.flatMap((name, index) => priorOutputs.includes(name) ? [] : [{ id: inputs.length + 1 + index, depth: 1 }]),
  ];
  // Keep the original hidden-node order for deterministic structural mutations.
  const firstHidden = firstOldHidden + shift;
  const remap = (genome: Genome) => ({
    ...genome,
    nodes: [...genome.nodes.map((node) => ({ ...node, id: mapId(node.id) })), ...addedNodes]
      .sort((a, b) => Math.min(a.id, firstHidden) - Math.min(b.id, firstHidden)),
    connections: genome.connections.map((edge) => ({ ...edge, from: mapId(edge.from), to: mapId(edge.to) })),
  });
  return { mapId, remap };
}
