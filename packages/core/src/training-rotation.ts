export const rotationPhases = [
  "3A",
  "3B",
  "3C",
  "3D",
  "3E",
  "3F",
  "3G",
  "3H",
  "3I",
  "3J",
  "3K",
  "3L",
] as const;
export type RotationPhase = (typeof rotationPhases)[number];
export const secondaryPhase = (phase: string) => /^3[ACEGIK]$/.test(phase);
export type RotationSettings = { minutes: number; parallel: 1 | 2 };
export type RotationTurn = {
  phase: RotationPhase;
  remainingMs: number;
  status: string;
  // Absent on a turn already in flight when upgrading the controller.
  baseMinutes?: number;
  allocation?: {
    kind: "normal" | "behind" | "corrective" | "maintenance";
    minutes: number;
    target?: string;
  };
};
export type RotationCommand =
  "start" | "pause" | "resume" | "next" | "stop" | "configure";
export type RotationStatus = {
  state:
    | "stopped"
    | "starting"
    | "running"
    | "pausing"
    | "paused"
    | "switching"
    | "stopping";
  settings: RotationSettings;
  round: number;
  current: RotationTurn[];
  next: RotationPhase[];
  saved: Partial<Record<RotationPhase, number>>;
  error?: string;
};
