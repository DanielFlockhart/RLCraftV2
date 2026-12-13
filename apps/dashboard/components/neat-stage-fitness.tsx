"use client";
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";

export type StageFitnessPoint = { stageGeneration: number; fitness: number };

function withBestFit(points: StageFitnessPoint[]) {
  const samples = points.filter(({ stageGeneration, fitness }) =>
    Number.isFinite(stageGeneration) && Number.isFinite(fitness));
  if (samples.length < 2) return;

  const meanGeneration = samples.reduce((sum, point) => sum + point.stageGeneration, 0) / samples.length;
  const meanFitness = samples.reduce((sum, point) => sum + point.fitness, 0) / samples.length;
  let covariance = 0;
  let variance = 0;
  for (const { stageGeneration, fitness } of samples) {
    const offset = stageGeneration - meanGeneration;
    covariance += offset * (fitness - meanFitness);
    variance += offset ** 2;
  }
  if (variance === 0) return;

  const slope = covariance / variance;
  return points.map((point) => ({
    ...point,
    bestFit: meanFitness + slope * (point.stageGeneration - meanGeneration),
  }));
}

export function NeatStageFitnessChart({ points, loading, complete, label, showBestFit = false, height = 132 }: {
  points: StageFitnessPoint[];
  loading: boolean;
  complete: boolean;
  label: string;
  showBestFit?: boolean;
  height?: number;
}) {
  const latest = points.at(-1)?.fitness;
  const fittedPoints = showBestFit ? withBestFit(points) : undefined;
  return <div className="neat-stage-fitness">
    <div className="neat-stage-fitness-heading">
      <strong>{label}</strong>
      {latest !== undefined && <span>{latest.toFixed(2)}</span>}
    </div>
    {points.length ? <ResponsiveContainer width="100%" height={height}>
      <LineChart data={fittedPoints ?? points} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
        <CartesianGrid stroke="#25332f" vertical={false} strokeDasharray="3 5" />
        <XAxis dataKey="stageGeneration" stroke="#788b82" fontSize={10} tickLine={false}
          {...(fittedPoints ? { type: "number", domain: ["dataMin", "dataMax"], allowDecimals: false } : {})} />
        <YAxis stroke="#788b82" fontSize={10} tickLine={false} width={42} />
        <Tooltip labelFormatter={(value) => `Stage generation ${value}`}
          formatter={(value, name) => [Number(value).toFixed(2), name]}
          contentStyle={{ background: "#17231d", border: "1px solid #35483c" }} />
        {fittedPoints && <Legend iconType="plainline" iconSize={14} wrapperStyle={{ fontSize: 10 }} />}
        <Line dataKey="fitness" name={label} type="monotone" stroke="#e8b875"
          strokeWidth={2} dot={points.length === 1} isAnimationActive={false} />
        {fittedPoints && <Line dataKey="bestFit" name="Line of best fit" type="linear"
          stroke="#79c9ef" strokeWidth={1.5} strokeDasharray="5 4" dot={false}
          activeDot={false} isAnimationActive={false} />}
      </LineChart>
    </ResponsiveContainer> : <small>{loading ? "Loading fitness history…" : complete
      ? "Fitness history unavailable for this stage" : "Waiting for a completed generation"}</small>}
  </div>;
}

// Older motor and locomotion logs can contain only the winning genome's
// score. Preserve those generation positions without treating them as zeros.
export function PopulationFitnessChart({
  generations,
  complete,
}: {
  generations: ReadonlyArray<{ generation: number; generationMeanFitness?: number }>;
  complete: boolean;
}) {
  const points = generations.flatMap(({ generationMeanFitness: fitness }, index) =>
    typeof fitness === "number" && Number.isFinite(fitness)
      ? [{ stageGeneration: index + 1, fitness }]
      : [],
  );
  return (
    <NeatStageFitnessChart
      label="Average fitness"
      height={300}
      showBestFit
      points={points}
      loading={false}
      complete={complete || generations.length > 0}
    />
  );
}
