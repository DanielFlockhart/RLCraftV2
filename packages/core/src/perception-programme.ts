export const perceptionScenarios = ["9A.3", "9B.2", "9F.3"] as const;

export type ProgrammeStep = {
  key: string;
  label: string;
  stage?: string;
  parents?: string[];
  width?: number;
  window?: number;
  freeze?: boolean;
  jobId?: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  message?: string;
};
export type Programme = {
  id: string;
  status: "running" | "paused" | "completed" | "failed" | "waiting" | "pausing";
  createdAt: number;
  updatedAt: number;
  epochs: number;
  message: string;
  steps: ProgrammeStep[];
  datasetId?: string;
  collectionId?: string;
  goalId?: string;
  inventoryId?: string;
};

export function trainingOrder(compare: boolean): ProgrammeStep[] {
  const steps: ProgrammeStep[] = [];
  const add = (
    key: string,
    label: string,
    stage: string,
    options: Partial<ProgrammeStep> = {},
  ) => steps.push({ key, label, stage, status: "pending", ...options });
  add("visual", "1A · Visual encoder", "2a");
  add("semantic", "1B · Semantic perception", "2b", { parents: ["visual"] });
  add("spatial", "1C · Spatial encoder", "2c");
  add("entity", "1D · Entity attention", "2e");
  add("inventory", "1E · Recorded inventories", "2f");
  const encoders = ["visual", "semantic", "spatial", "entity", "inventory"];
  for (const width of compare ? [32, 64, 128, 256] : [32]) {
    const key = "fusion-" + width;
    if (compare) {
      add(key + "-scratch", "1H · From scratch · " + width, "2d", { width });
      add(key + "-frozen", "1H · Frozen encoders · " + width, "2d", {
        width,
        parents: encoders,
        freeze: true,
      });
    }
    add(key, "1H · Joint training · " + width, "2d", {
      width,
      parents: encoders,
    });
    for (const window of compare ? [3, 8, 16, 32] : [3])
      add(
        "temporal-" + width + "-" + window,
        "1F · " + window + " frames · " + width,
        "2g",
        { parents: [key], width, window },
      );
  }
  return steps;
}
