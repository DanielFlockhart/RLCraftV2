import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { Run } from "@mlcraft/core";
import { config, root } from "./config.js";

/** Current execution boundary: workers remain colocated with the control runtime. */
export interface RunExecutor {
  launch(run: Run): ChildProcess;
}

export class LocalProcessExecutor implements RunExecutor {
  constructor(private simulationDir?: string) {}
  launch(run: Run) {
    if (Boolean(run.spec.simulation) !== Boolean(this.simulationDir))
      throw Error("Worker assigned to the wrong Minecraft server");
    return spawn(
      process.execPath,
      [
        "--import",
        "tsx",
        fileURLToPath(new URL("./worker.ts", import.meta.url)),
      ],
      {
        cwd: root,
        env: {
          ...process.env,
          DATA_DIR: config.dataDir,
          ARTIFACT_DIR: config.artifactDir,
          SERVER_DIR: this.simulationDir ?? config.serverDir,
          // The controller may own an isolated arena on a dynamically allocated
          // port. Its worker must use the same endpoint as the managed server.
          MC_HOST: config.MC_HOST,
          MC_BIND_HOST: config.MC_BIND_HOST,
          MC_PORT: String(config.MC_PORT),
          MC_AUTH: config.MC_AUTH,
          ...(this.simulationDir
            ? {
                MC_HOST: "127.0.0.1",
                MC_BIND_HOST: "127.0.0.1",
                MC_PORT: String(config.SIMULATION_MC_PORT),
                MC_AUTH: "offline",
              }
            : {}),
          RUN_PAYLOAD: JSON.stringify(run),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        windowsHide: true,
      },
    );
  }
}
