import assert from "node:assert/strict";
import test from "node:test";
import { combatNetworkLayout } from "../apps/dashboard/lib/combat-network-layout.js";
import type { CombatArchitecture } from "../apps/dashboard/lib/combat-architectures.js";

function network(counts: number[]) {
  const nodes: CombatArchitecture["nodes"] = [];
  counts.forEach((count, layer) => {
    const depth = layer / (counts.length - 1);
    for (let i = 0; i < count; i++) {
      nodes.push({
        depth, id: nodes.length, label: "consume_offhand",
        kind: depth === 0 ? "input" : depth === 1 ? "output" : "hidden",
      });
    }
  });
  return nodes;
}

test("the full input bank fits in one compact column at every width", () => {
  const nodes = network([222, 91, 68, 38, 19, 16]);
  nodes[221].kind = "bias";
  const layout = combatNetworkLayout(nodes);
  assert.ok(layout.height <= 2310);
  for (const width of [320, 800, 1440]) {
    const inputs = layout.position(width).placed.filter(node => node.depth === 0);
    assert.equal(inputs.length, 222);
    assert.equal(new Set(inputs.map(node => node.x)).size, 1);
    assert.ok(inputs[0].y >= 60 && inputs[221].y <= layout.height - 30);
    for (let i = 1; i < inputs.length; i++) {
      const gap = inputs[i].y - inputs[i - 1].y - inputs[i].radius - inputs[i - 1].radius;
      assert.ok(gap >= 4);
    }
  }
});

test("wide and deep combat graphs keep nodes apart and leave space for labels", () => {
  for (const counts of [[222, 91, 68, 38, 19, 16], [222, ...Array(12).fill(12), 16], [4, 2, 1]]) {
    const nodes = network(counts);
    const layout = combatNetworkLayout(nodes);
    for (const viewport of [320, 800, 1440]) {
      const width = Math.max(viewport, layout.minimumWidth);
      const { placed } = layout.position(width);
      assert.equal(placed.length, nodes.length);
      for (const [i, node] of placed.entries()) {
        assert.ok(node.y >= 60 && node.y <= layout.height - 30);
        if (node.kind === "output") assert.ok(width - node.x >= 150);
        if (node.kind === "input" && layout.showInputLabels) assert.ok(node.x >= 140);
        for (let j = 0; j < i; j++) {
          const other = placed[j];
          if (node.depth !== other.depth) assert.ok(node.x - other.x >= 59.99);
          else assert.ok(Math.hypot(node.x - other.x, node.y - other.y) >= node.radius + other.radius + 3);
        }
      }
    }
  }
});

test("an isolated action trace stays centred and has no phantom input heading", () => {
  const layout = combatNetworkLayout(network([0, 1]));
  const { placed, headings } = layout.position(800);
  assert.deepEqual(headings.map(h => h.text), ["Actions"]);
  assert.equal(headings[0].x, placed[0].x);
  assert.ok(placed[0].x > 300 && placed[0].x < 500);
});
