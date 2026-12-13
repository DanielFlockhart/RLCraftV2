"use client";

import { useId, useEffect, useMemo, useRef, useState } from "react";
import { sessionName } from "../lib/training-progress";
import { CombatDiversity } from "./combat-diversity";
import { combatNetworkLayout, type PositionedNode } from "../lib/combat-network-layout";
import type { Run } from "@mlcraft/core";
import type { CombatArchitecture, CombatArchitectureSnapshot } from "../lib/combat-architectures";

const nodeColors = { input: "#73b4a0", bias: "#e3b575", hidden: "#c0a4fd", output: "#96d9fc" };
const pretty = (name: string) => name.replaceAll("_", " ");
const runLabel = (run: Run) => `${sessionName(run)} · ${run.status} · ${run.id.slice(0, 8)}`;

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
  const layout = useMemo(() => combatNetworkLayout(graph.nodes), [graph.nodes]);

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
      const { placed, headings } = layout.position(width);
      positioned.current = placed;
      const positions = new Map(positioned.current.map((node) => [node.id, node]));
      context.font = "600 12px system-ui, sans-serif";
      context.textAlign = "center";
      context.fillStyle = "#9fb9ae";
      for (const heading of headings) context.fillText(heading.text, heading.x, 28);

      const density = Math.min(1, Math.sqrt(400 / Math.max(1, graph.edges.length)));
      for (const edge of graph.edges) {
        const from = positions.get(edge.from), to = positions.get(edge.to);
        if (!from || !to) continue;
        const bend = (to.x - from.x) * 0.42;
        const opacity = ((output ? .28 : .085) + Math.min(Math.abs(edge.weight), 2) * .075) * density;
        context.strokeStyle = !edge.enabled
          ? `rgba(143,162,155,${.22 * density})`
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
      context.font = "12px system-ui, sans-serif";
      context.strokeStyle = "#0f1c17";
      context.lineWidth = 2;
      for (const node of positioned.current) {
        context.fillStyle = nodeColors[node.kind];
        context.beginPath();
        context.arc(node.x, node.y, node.radius, 0, 2 * Math.PI);
        context.stroke();
        context.fill();
        if (node.kind === "output") {
          context.textAlign = "left";
          context.fillText(pretty(node.label), node.x + 14, node.y, width - node.x - 30);
        } else if (node.depth === 0 && layout.showInputLabels) {
          context.textAlign = "right";
          context.fillText(pretty(node.label), node.x - 14, node.y, node.x - 30);
        }
      }
    }
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    draw();
    return () => observer.disconnect();
  }, [graph, output, layout]);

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
    <div className="combat-network" tabIndex={0} role="region" aria-label="Network diagram" onScroll={() => setHover(undefined)}>
      <canvas
        ref={canvasRef}
        style={{ minWidth: layout.minimumWidth, height: layout.height }}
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
      {hover && <div className="combat-network-tooltip" style={{ top: hover.y, left: hover.x,
        transform: `translate(${hover.kind === "output" ? "-75%" : hover.depth === 0 ? "-10%" : "-50%"}, -135%)` }}>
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
  const titleId=useId();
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
        if (!response.ok) throw new Error((await response.json()).error ?? "Cannot load NEAT architectures.");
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
  return <section className="panel combat-architecture" aria-labelledby={titleId}>
    <div className="arch-section-heading">
      <div>
        <h3 id={titleId} className="combat-architecture-title">Leading NEAT architectures</h3>
        <p>Compare the champion, scored genomes, archive leaders and the most complex networks in the current population.</p>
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
        !run ? "An architecture will appear when training saves a checkpoint." :
        data ? "Waiting for a genome to finish both training scenarios." : "Loading the saved checkpoint…")}
    </p> : <>
      <div className="combat-architecture-pickers">
        <label>Genome{" "}
          <select value={model.id} onChange={(event) => setModelId(event.target.value)}>
            {data?.architectures.map((item) => <option key={item.id} value={item.id}>
              {item.label} · gen {item.generation} · {item.id.startsWith("shape-") ? "architecture sample" :
                `${item.wins} wins · ${item.fitness.toFixed(2)} fitness`}
            </option>)}
          </select>
        </label>
        <span>Saved at batch {data?.episode.toLocaleString()}{data && data.scored > 0 &&
          ` · ${data.scored} of ${data.population} genomes scored in the current generation`}</span>
      </div>
      <dl className="combat-architecture-stats">
        <div><dt>Inputs</dt><dd>{inputs.length}<small>{inputs.filter((node) => connected.has(node.id)).length} connected</small></dd></div>
        <div><dt>Hidden nodes</dt><dd>{hidden.length}<small>path depth {model.pathDepth}</small></dd></div>
        <div><dt>Actions</dt><dd>{outputs.length}<small>{outputs.filter((node) => connected.has(node.id)).length} connected</small></dd></div>
        <div><dt>Connections</dt><dd>{active.length}<small>{model.connections.length - active.length} disabled · {active.filter((edge) => edge.recurrent).length} feedback</small></dd></div>
      </dl>
      <NetworkGraph key={`${id}-${model.id}`} model={model} />
      {!!data?.live.length && <div className="combat-network-legend">
        <strong>Current population · Gen {data.generation + 1}</strong>
        <span>{data.live.length} genomes</span>
        <span>Max hidden nodes {Math.max(...data.live.map(p => p.hidden))}</span>
        <span>Max depth {Math.max(...data.live.map(p => p.depth))}</span>
        <span>{data.live.filter(p => p.feedback > 0).length} with feedback</span>
      </div>}
    </>}
    {data?.evolution && <CombatDiversity key={id} evolution={data.evolution} onInspect={cell=>{
      setModelId("archive-" + cell);
      document.getElementById(titleId)?.scrollIntoView({block:"start"});
    }}/>}
  </section>;
}
