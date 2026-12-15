export type ObservationCounts = Record<string, Record<string, number>>;
export const requiredInputs: Record<string, string> = {
  "2a": "rgb",
  "2b": "mask",
  "2c": "geometry",
  "2d": "frames",
  "2e": "entities",
  "2f": "inventory",
  "2g": "sequences",
};
export function observationCoverage(stage: string, counts?: ObservationCounts) {
  const channel = requiredInputs[stage];
  const splits = ["train", "validation", "test"].map(
    (split) => counts?.[split]?.[channel] ?? 0,
  );
  return { channel, splits, ready: splits.every((n) => n > 0) };
}
