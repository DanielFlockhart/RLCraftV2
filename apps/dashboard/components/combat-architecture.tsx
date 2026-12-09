"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Run } from "@mlcraft/core";
import type { CombatArchitecture, CombatArchitectureSnapshot } from "../lib/combat-architectures";

type NetworkNode = CombatArchitecture["nodes"][number];
type PositionedNode = NetworkNode & { x: number; y: number };
const nodeColors = { input: "#73b4a0", bias: "#e3b575", hidden: "#c0a4fd", output: "#96d9fc" };
const pretty = (name: string) => name.replaceAll("_", " ");
const runLabel = (run: Run) => `${run.spec.combat}${run.spec.combatDuel ? " duel" : ""} · ${run.status} · ${run.id.slice(0, 8)}`;

function NetworkGraph({ model }: { model: CombatArchitecture }) {
  const [output, setOutput] = useState("");
  const [showDisabled, setShowDisabled] = useState(false);
  const [hover, setHover] = useState<PositionedNode>();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const positioned = useRef<PositionedNode[]>([]);
  const outputs = model.nodes.filter((node) => node.kind === "output");
  const graph = useMemo(() => {
    const available = model.connections.filter((edge) => edge.enabled || showDisabled);
    if (!output) return { edges: available, nodes: model.nodes };
    const incoming = new Map<number, typeof available>();
    for (const edge of available) {
      const group = incoming.get(edge.to);
      if (group) group.push(edge);
      else incoming.set(edge.to, [edge]);
    }
    const ids = new Set([Number(output)]);
    const edges: typeof available = [];
    for (const id of ids) {
      for (const edge of incoming.get(id) ?? []) {
        edges.push(edge);
        ids.add(edge.from);
      }
    }
    return { edges, nodes: model.nodes.filter((node) => ids.has(node.id)) };
  }, [model, output, showDisabled]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    function draw() {
      if (!canvas || !context) return;
      const { width, height } = canvas.getBoundingClientRect();
      if (width === 0 || height === 0) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(height * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      const byDepth = new Map<number, NetworkNode[]>();
      for (const node of graph.nodes) {
        const column = byDepth.get(node.depth);
        if (column) column.push(node);
        else byDepth.set(node.depth, [node]);
      }
      const columns = [...byDepth].sort(([a], [b]) => a - b);
      const left = (byDepth.get(0)?.length ?? 0) <= 12 ? Math.min(126, width * .25) : 30;
      const right = width - Math.min(132, width * .29);
      const top = 46;
      const bottom = height - 24;
      positioned.current = columns.flatMap(([depth, column]) => column.map((node, i) => ({
        ...node,
        x: left + (right - left) * depth,
        y: column.length === 1 ? (top + bottom) / 2 : top + (bottom - top) * i / (column.length - 1),
      })));
      const positions = new Map(positioned.current.map((node) => [node.id, node]));
      context.font = "12px system-ui, sans-serif";
      context.textAlign = "center";
      context.fillStyle = "#9fb9ae";
      if (byDepth.has(0)) context.fillText("Inputs", left, 22);
      if (columns.some(([depth]) => depth > 0 && depth < 1))
        context.fillText("Hidden nodes", (left + right) / 2, 22);
      context.fillText("Actions", right, 22);

      for (const edge of graph.edges) {
        const from = positions.get(edge.from), to = positions.get(edge.to);
        if (!from || !to) continue;
        const bend = (to.x - from.x) * 0.42;
        const opacity = (output ? .28 : .075) + Math.min(Math.abs(edge.weight), 2) * .075;
        context.strokeStyle = !edge.enabled
          ? "rgba(143,162,155,.22)"
          : edge.recurrent
            ? "rgba(246,198,104,.75)"
            : `rgba(${edge.weight < 0 ? "223,153,201" : "114,222,172"},${opacity})`;
        context.lineWidth = edge.enabled ? 1 : 0.8;
        context.setLineDash(edge.enabled ? [] : [3, 3]);
        context.beginPath();
        if (edge.recurrent && from.id === to.id) {
          context.arc(from.x - 9, from.y, 9, 0, Math.PI * 2);
        } else {
          context.moveTo(from.x, from.y);
          const offset = edge.recurrent ? -24 : 0;
          context.bezierCurveTo(from.x + bend + offset, from.y, to.x - bend + offset, to.y, to.x, to.y);
        }
        context.stroke();
      }
      context.setLineDash([]);
      context.textBaseline = "middle";
      for (const node of positioned.current) {
        const dense = (byDepth.get(node.depth)?.length ?? 0) > 85;
        context.fillStyle = nodeColors[node.kind];
        context.beginPath();
        context.arc(node.x, node.y, dense ? 1.45 : node.kind === "input" ? 2.6 : 4.2, 0, 2 * Math.PI);
        context.fill();
        if (node.kind === "output") {
          context.textAlign = "left";
          context.fillText(pretty(node.label), node.x + 10, node.y, width - node.x - 12);
        } else if (node.depth === 0 && (byDepth.get(0)?.length ?? 0) <= 12) {
          context.textAlign = "right";
          context.fillText(pretty(node.label), node.x - 8, node.y, node.x - 10);
        }
      }
    }
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [graph, output]);

  return <>
    <div className="combat-network-options">
      <label>Trace an action{" "}
        <select aria-label="Trace an action" value={output} onChange={(event) => {
          setOutput(event.target.value);
          setHover(undefined);
        }}>
          <option value="">All actions</option>
          {outputs.map((node) => <option key={node.id} value={node.id}>{pretty(node.label)}</option>)}
        </select>
      </label>
      <label><input type="checkbox" checked={showDisabled} onChange={(event) => {
        setShowDisabled(event.target.checked);
        setHover(undefined);
      }} /> Include disabled connections</label>
    </div>
    <div className="combat-network">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={`${model.label} NEAT network, ${graph.nodes.length} nodes and ${graph.edges.length} displayed connections`}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const x = event.clientX - rect.left, y = event.clientY - rect.top;
          let closest: PositionedNode | undefined;
          let distance = 64;
          for (const node of positioned.current) {
            const squared = (node.x - x) ** 2 + (node.y - y) ** 2;
            if (squared < distance) {
              closest = node;
              distance = squared;
            }
          }
          setHover(closest);
        }}
        onPointerLeave={() => setHover(undefined)}
      />
      {hover && <div className="combat-network-tooltip" style={{ top: hover.y, left: hover.x }}>
        {pretty(hover.label)} · {hover.kind}
      </div>}
    </div>
    <div className="combat-network-legend">
      <span>Green: positive weight</span><span>Pink: negative weight</span>
      {graph.edges.some((edge) => edge.enabled && edge.recurrent) && <span>Gold feedback uses the previous decision</span>}
      {showDisabled && <span>Dashed: disabled connection</span>}
    </div>
  </>;
}

export function CombatArchitectures({
  runs, online, currentRunId,
}: { runs: Run[]; online: boolean; currentRunId?: string }) {
  const trainingRuns = runs.filter((run) => run.spec.component === "pipeline" && run.episode > 0);
  const [runId, setRunId] = useState("");
  const [modelId, setModelId] = useState("");
  const [result, setResult] = useState<{ runId: string; data?: CombatArchitectureSnapshot; error?: string }>();
  const run = trainingRuns.find((entry) => entry.id === runId) ??
    trainingRuns.find((entry) => entry.id === currentRunId) ?? trainingRuns[0];
  const id = run?.id;
  useEffect(() => {
    if (!id || !online) return;
    const controller = new AbortController();
    void fetch(`/api/combat-architectures/${id}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error((await response.json()).error ?? "Cannot load combat architectures.");
        const data: CombatArchitectureSnapshot = await response.json();
        if (!controller.signal.aborted) setResult({ runId: id, data });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setResult({ runId: id, error: error.message });
      });
    return () => controller.abort();
  }, [id, online, run?.episode, run?.status]);
  const state = result?.runId === id ? result : undefined;
  const data = state?.data;
  const model = data?.architectures.find((entry) => entry.id === modelId) ?? data?.architectures[0];
  const active = model?.connections.filter((edge) => edge.enabled) ?? [];
  const connected = new Set(active.flatMap((edge) => [edge.from, edge.to]));
  const inputs = model?.nodes.filter((node) => node.kind === "input") ?? [];
  const hidden = model?.nodes.filter((node) => node.kind === "hidden") ?? [];
  const outputs = model?.nodes.filter((node) => node.kind === "output") ?? [];
  return <section className="panel combat-architecture" aria-labelledby="combat-architecture-title">
    <div className="arch-section-heading">
      <div>
        <h3 id="combat-architecture-title">Leading NEAT architectures</h3>
        <p>Compare the saved champion and genomes ranked by wins, then fitness.</p>
      </div>
      {run && <label>Training run{" "}
        <select aria-label="Architecture training run" value={run.id} onChange={(event) => {
          setRunId(event.target.value);
          setModelId("");
        }}>
          {trainingRuns.map((entry) => <option key={entry.id} value={entry.id}>{runLabel(entry)}</option>)}
        </select>
      </label>}
    </div>
    {!model ? <p role="status">
      {state?.error ?? (!online ? "Connect the control service to load architectures." :
        !run ? "An architecture will appear when combat training saves a checkpoint." :
        data ? "Waiting for a genome to finish both training scenarios." : "Loading the saved checkpoint…")}
    </p> : <>
      <div className="combat-architecture-pickers">
        <label>Genome{" "}
          <select value={model.id} onChange={(event) => setModelId(event.target.value)}>
            {data?.architectures.map((item) => <option key={item.id} value={item.id}>
              {item.label} · gen {item.generation} · {item.wins} wins · {item.fitness.toFixed(2)} fitness
            </option>)}
          </select>
        </label>
        <span>Saved at batch {data?.episode.toLocaleString()}{data && data.scored > 0 &&
          ` · ${data.scored} of ${data.population} genomes scored in the current generation`}</span>
      </div>
      <dl className="combat-architecture-stats">
        <div><dt>Inputs</dt><dd>{inputs.length}<small>{inputs.filter((node) => connected.has(node.id)).length} connected</small></dd></div>
        <div><dt>Hidden nodes</dt><dd>{hidden.length}<small>{new Set(hidden.map((node) => node.depth)).size} depth levels</small></dd></div>
        <div><dt>Actions</dt><dd>{outputs.length}<small>{outputs.filter((node) => connected.has(node.id)).length} connected</small></dd></div>
        <div><dt>Connections</dt><dd>{active.length}<small>{model.connections.length - active.length} disabled · {active.filter((edge) => edge.recurrent).length} feedback</small></dd></div>
      </dl>
      <NetworkGraph key={`${id}-${model.id}`} model={model} />
    </>}
  </section>;
}
