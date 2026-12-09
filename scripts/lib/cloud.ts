import { readFileSync, existsSync } from "node:fs";
import { resolve, isAbsolute, relative } from "node:path";
import { spawn } from "node:child_process";
import dotenv from "dotenv";

export function cloudSettings(root: string, inherited = process.env) {
  const envFile = resolve(root, inherited.CLOUD_ENV_FILE ?? "deploy/cloud.env");
  const values = existsSync(envFile) ? dotenv.parse(readFileSync(envFile)) : {};
  const env = {
    ...values,
    ...Object.fromEntries(
      Object.entries(inherited).filter(([, v]) => v !== undefined),
    ),
  };
  const mode = env.CLOUD_MODE ?? "cpu";
  if (!["cpu", "render", "gpu"].includes(mode))
    throw new Error("CLOUD_MODE must be cpu, render or gpu");
  const path = (key: string, fallback: string) => {
    const value = env[key] ?? fallback;
    if (/[\r\n,\0]/.test(value)) throw new Error(`Invalid ${key}`);
    return isAbsolute(value) ? resolve(value) : resolve(root, "deploy", value);
  };
  const port = (key: string, fallback: number) => {
    const n = Number(env[key] ?? fallback);
    if (!Number.isInteger(n) || n < 1024 || n > 65535)
      throw new Error(`Invalid ${key}`);
    return n;
  };
  if (
    mode === "gpu" &&
    !/^https:\/\/download\.pytorch\.org\/whl\/cu\d+$/.test(
      env.TORCH_INDEX_URL ?? "",
    )
  )
    throw new Error(
      "GPU mode requires TORCH_INDEX_URL=https://download.pytorch.org/whl/cu<VERSION>, matching your driver and pinned torch version",
    );
  const stateDir = path("CLOUD_STATE_DIR", "./cloud.state");
  const backupDir = path("CLOUD_BACKUP_DIR", "./backups");
  const backupRelative = relative(stateDir, backupDir);
  if (
    !backupRelative ||
    (!backupRelative.startsWith("..") && !isAbsolute(backupRelative))
  )
    throw new Error("CLOUD_BACKUP_DIR must be outside CLOUD_STATE_DIR");
  // Fix image identity per mode so backups cannot accidentally reuse a CPU image for GPU training.
  env.CONTROL_IMAGE =
    mode === "cpu" ? "mlcraft-control:local" : `mlcraft-control-${mode}:local`;
  env.CONTROL_BUILD_TARGET = mode === "cpu" ? "control" : "control-render";
  if (mode !== "gpu")
    env.TORCH_INDEX_URL = "https://download.pytorch.org/whl/cpu";
  env.CLOUD_STATE_DIR = stateDir;
  return {
    root,
    envFile,
    env,
    mode,
    stateDir,
    backupDir,
    dashboardPort: port("CLOUD_DASHBOARD_PORT", 3000),
    mcPort: port("CLOUD_MC_PORT", 25565),
  };
}
export type CloudSettings = ReturnType<typeof cloudSettings>;

export async function command(
  file: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    capture?: boolean;
  } = {},
) {
  return new Promise<string>((done, reject) => {
    const child = spawn(file, args, {
      cwd: options.cwd,
      env: options.env,
      windowsHide: true,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let output = "",
      errors = "";
    child.stdout?.on("data", (value) => {
      output += value;
    });
    child.stderr?.on("data", (value) => {
      errors = (errors + value).slice(-10000);
    });
    child.once("error", reject);
    child.once("close", (code) =>
      code === 0
        ? done(output)
        : reject(
            new Error(`${file} ${args[0] ?? ""} failed (${code}): ${errors}`),
          ),
    );
  });
}
export function composeArgs(settings: CloudSettings) {
  return [
    "compose",
    ...(existsSync(settings.envFile) ? ["--env-file", settings.envFile] : []),
    "-f",
    resolve(settings.root, "deploy/compose.yml"),
    ...(settings.mode === "gpu"
      ? ["-f", resolve(settings.root, "deploy/compose.gpu.yml")]
      : []),
  ];
}
export const compose = (
  settings: CloudSettings,
  args: string[],
  capture = false,
) =>
  command("docker", [...composeArgs(settings), ...args], {
    cwd: settings.root,
    env: settings.env,
    capture,
  });
