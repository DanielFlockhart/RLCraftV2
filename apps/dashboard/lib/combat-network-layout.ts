import type { CombatArchitecture } from "./combat-architectures";

type NetworkNode = CombatArchitecture["nodes"][number];
export type PositionedNode = NetworkNode & { x: number; y: number; radius: number };

// The input column sets the graph height. Only dense hidden layers can wrap.
export function combatNetworkLayout(nodes: NetworkNode[]) {
  const groups = new Map<number, NetworkNode[]>();
  for (const node of nodes) {
    const group = groups.get(node.depth) ?? [];
    group.push(node);
    groups.set(node.depth, group);
  }
  const inputs = groups.get(0) ?? [];
  const showInputLabels = inputs.length > 0 && inputs.length <= 12;
  const left = showInputLabels
    ? Math.max(112, ...inputs.map(node => node.label.length * 8 + 32))
    : inputs.length ? 40 : 62;
  const right = 158;
  const top = 62;
  const bottom = 32;
  const rows = Math.max(0, ...Array.from(groups.values(), group => group.length));
  const span = Math.max(
    320,
    (inputs.length - 1) * 10,
    Math.min(460, (rows - 1) * 10),
    ((groups.get(1)?.length ?? 0) - 1) * 24,
  );
  const bands = [...groups].sort(([a], [b]) => a - b).map(([depth, group]) => {
    const lanes = depth === 0 || depth === 1 ? 1 : Math.ceil(group.length / (1 + Math.floor(span / 14)));
    return { depth, group, lanes, width: (lanes - 1) * 16 };
  });
  const laneWidth = bands.reduce((sum, band) => sum + band.width, 0);
  const gaps = Math.max(1, bands.length - 1);
  const minimumWidth = left + right + laneWidth + Math.max(242, gaps * 60);

  function position(width: number) {
    const available = Math.max(minimumWidth, width) - left - right - laneWidth;
    const gap = available / gaps;
    const placed: PositionedNode[] = [];
    const headings: { text: string; x: number }[] = [];
    const hidden: number[] = [];
    let start = bands.length === 1 ? left + available / 2 : left;
    for (const { depth, group, lanes, width: bandWidth } of bands) {
      const center = start + bandWidth / 2;
      if (depth === 0) headings.push({ text: "Inputs", x: center });
      else if (depth === 1) headings.push({ text: "Actions", x: center });
      else hidden.push(center);
      const laneRows = Math.ceil(group.length / lanes);
      const step = Math.min(Math.max(84, span / 12), span / Math.max(1, laneRows - 1));
      group.forEach((node, i) => {
        const lane = i % lanes;
        const count = Math.ceil((group.length - lane) / lanes);
        placed.push({
          ...node,
          x: start + lane * 16,
          y: top + span / 2 + (Math.floor(i / lanes) - (count - 1) / 2) * step,
          radius: depth === 0 ? 3 : 4.5,
        });
      });
      start += bandWidth + gap;
    }
    if (hidden.length) headings.push({ text: "Hidden nodes", x: (hidden[0] + hidden[hidden.length - 1]) / 2 });
    return { placed, headings };
  }
  return { minimumWidth, height: top + span + bottom, showInputLabels, position };
}
