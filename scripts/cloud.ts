import { mkdir, readFile, access, open, unlink } from "node:fs/promises";
import { resolve, dirname, basename, relative, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { cloudSettings, compose, command } from "./lib/cloud.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const action = process.argv[2] ?? "help";
const argument = process.argv[3];
async function main() {
  if (action === "help") {
    console.log(
      "Cloud runtime: npm run cloud -- init|config|build|doctor|up|start|stop|down|logs|status|prepare|access|backup|restore|recover|verify\n" +
        "Edit deploy/cloud.env after init. restore takes <archive.tar.gz> <new-state-directory>.\n" +
        "up builds images; start uses existing images. access configures private Tailscale forwarding.",
    );
    return;
  }
  if (action === "init") {
    await import("./cloud-init.js");
    return;
  }
  const settings = cloudSettings(root);
  const mutating = [
    "build",
    "up",
    "start",
    "stop",
    "down",
    "prepare",
    "backup",
    "restore",
    "recover",
  ].includes(action);
  let lock: Awaited<ReturnType<typeof open>> | undefined;
  const lockPath = resolve(settings.stateDir, ".cloud-operation.lock");
  if (mutating) {
    await mkdir(settings.stateDir, { recursive: true, mode: 0o700 });
    try {
      lock = await open(lockPath, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST")
        throw new Error(
          `Another cloud operation holds ${lockPath}. If its process was interrupted, confirm no cloud command is running before removing that lock.`,
        );
      throw error;
    }
    await lock.writeFile(
      JSON.stringify({
        pid: process.pid,
        action,
        startedAt: new Date().toISOString(),
      }),
    );
  }
  try {
    const docker = (args: string[], capture = false) =>
      command("docker", args, { cwd: root, env: settings.env, capture });
    const call = (args: string[], capture = false) =>
      compose(settings, args, capture);
    const request = async (path: string, post = false) => {
      const response = await fetch(
        `http://127.0.0.1:${settings.dashboardPort}/api/control/${path}`,
        {
          method: post ? "POST" : "GET",
          headers: {
            origin: `http://127.0.0.1:${settings.dashboardPort}`,
            "content-type": "application/json",
          },
          body: post ? "{}" : undefined,
          signal: AbortSignal.timeout(15000),
          redirect: "error",
        },
      );
      if (!response.ok)
        throw new Error(
          `Runtime request failed (${response.status}): ${await response.text()}`,
        );
      return response.json();
    };
    if (action === "config") {
      await call(["config", "--quiet"]);
      console.log(
        `Valid Compose configuration (${settings.mode}). State: ${settings.stateDir}`,
      );
    } else if (action === "build") await call(["build"]);
    else if (action === "verify")
      await command(
        process.execPath,
        ["--import", "tsx", "scripts/verify-cloud.ts"],
        {
          cwd: root,
          env: {
            ...settings.env,
            CLOUD_DASHBOARD_PORT: String(settings.dashboardPort),
          },
        },
      );
    else if (action === "up" || action === "start") {
      await access(resolve(settings.stateDir, "control-token"));
      await call([
        "up",
        ...(action === "up" ? ["--build"] : ["--no-build"]),
        "--detach",
        "--wait",
        "--wait-timeout",
        "240",
      ]);
      console.log(
        `Dashboard: http://127.0.0.1:${settings.dashboardPort}\nMinecraft: 127.0.0.1:${settings.mcPort}\nUse cloud access for private remote connections, or the SSH tunnel in docs/cloud.md.`,
      );
    } else if (action === "stop" || action === "down") await call([action]);
    else if (action === "logs")
      await call(["logs", "--follow", "--tail", "100"]);
    else if (action === "status") {
      await call(["ps"]);
      console.log(JSON.stringify(await request("runtime"), null, 2));
    } else if (action === "recover")
      console.log(
        JSON.stringify(await request("runtime/recover", true), null, 2),
      );
    else if (action === "prepare") {
      await access(resolve(settings.stateDir, "server/server.jar"));
      const running = (
        await call(["ps", "--status", "running", "--services"], true)
      ).trim();
      if (running)
        throw new Error(
          "Stop the cloud runtime before offline server preparation: npm run cloud -- stop",
        );
      await call([
        "run",
        "--rm",
        "--no-deps",
        "control",
        "npm",
        "run",
        "server:prepare",
        "--",
        "/server/server.jar",
      ]);
      console.log(
        "Read the Minecraft EULA, then explicitly set eula=true in your state directory's server/eula.txt.",
      );
    } else if (action === "access") {
      await command("tailscale", [
        "serve",
        "--bg",
        "--https=443",
        `http://127.0.0.1:${settings.dashboardPort}`,
      ]);
      await command("tailscale", [
        "serve",
        "--bg",
        `--tcp=${settings.mcPort}`,
        `tcp://127.0.0.1:${settings.mcPort}`,
      ]);
      await command("tailscale", ["serve", "status"]);
      console.log(
        "Open the private HTTPS URL above and join the same Tailscale hostname on the Minecraft port. Limit access to your own devices in the tailnet policy.",
      );
    } else if (action === "doctor") {
      await call(["config", "--quiet"]);
      await docker(["info", "--format", "Docker server: {{.OSType}}"]);
      await access(resolve(settings.stateDir, "control-token"));
      const token = (
        await readFile(resolve(settings.stateDir, "control-token"), "utf8")
      ).trim();
      if (token.length < 32 || /\s/.test(token))
        throw new Error("Invalid cloud control token");
      const properties = await readFile(
        resolve(settings.stateDir, "server/server.properties"),
        "utf8",
      );
      if (
        !/^server-ip=0\.0\.0\.0\s*$/m.test(properties) ||
        !/^server-port=25565\s*$/m.test(properties)
      )
        throw new Error(
          "Set server-ip=0.0.0.0 and server-port=25565 in the copied server.properties",
        );
      if (
        !/^eula=true\s*$/m.test(
          await readFile(resolve(settings.stateDir, "server/eula.txt"), "utf8"),
        )
      )
        throw new Error(
          "Read and explicitly accept the Minecraft EULA in server/eula.txt",
        );
      await call([
        "run",
        "--rm",
        "--no-deps",
        "control",
        "/opt/goal-training/bin/python",
        "-c",
        settings.mode === "gpu"
          ? "import torch; assert torch.cuda.is_available(), 'CUDA unavailable'; print(torch.__version__, torch.cuda.get_device_name(0))"
          : "import torch; print('PyTorch', torch.__version__)",
      ]);
      console.log(
        `Ready for ${settings.mode} deployment. Persistent state: ${settings.stateDir}`,
      );
    } else if (action === "backup") {
      await mkdir(settings.backupDir, { recursive: true, mode: 0o700 });
      const running = (
        await call(["ps", "--status", "running", "--services"], true)
      )
        .trim()
        .split(/\r?\n/)
        .filter(Boolean);
      if (running.includes("control") && argument !== "--interrupt-jobs") {
        const script =
          "const token=require('node:fs').readFileSync(process.env.CONTROL_TOKEN_FILE,'utf8').trim();" +
          "(async()=>{const jobs=[];for(const kind of ['datasets','goal-models']){" +
          "const res=await fetch('http://127.0.0.1:4100/'+kind,{headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(10000)});" +
          "if(!res.ok)throw Error(kind+' status unavailable');for(const job of (await res.json()).jobs)if(job.status==='running')jobs.push({kind,id:job.id});}" +
          "console.log(JSON.stringify(jobs));})().catch(e=>{console.error(e.message);process.exitCode=1;});";
        const jobs = JSON.parse(
          (
            await call(["exec", "-T", "control", "node", "-e", script], true)
          ).trim(),
        ) as unknown[];
        if (jobs.length)
          throw new Error(
            "Backup deferred: a dataset or Python goal-model job is running and cannot auto-resume. Retry after it finishes, or explicitly use backup --interrupt-jobs.",
          );
      }
      // Close SQLite and save Minecraft before taking a full filesystem snapshot.
      // Always restart only services that were running before this backup.
      try {
        if (running.length) await call(["stop", ...running]);
        await docker([
          "run",
          "--rm",
          "--network",
          "none",
          "--entrypoint",
          "python3",
          "--mount",
          `type=bind,source=${settings.stateDir},target=/state,readonly`,
          "--mount",
          `type=bind,source=${settings.backupDir},target=/backups`,
          "--mount",
          `type=bind,source=${settings.envFile},target=/cloud.env,readonly`,
          settings.env.CONTROL_IMAGE!,
          "/app/deploy/backup.py",
          "backup",
          "/state",
          "/backups",
          "--config",
          "/cloud.env",
        ]);
      } finally {
        if (running.length)
          await call([
            "up",
            "--no-build",
            "--no-deps",
            "--detach",
            "--wait",
            "--wait-timeout",
            "240",
            ...running,
          ]);
      }
    } else if (action === "restore") {
      if (!argument || !process.argv[4])
        throw new Error(
          "Usage: npm run cloud -- restore <archive.tar.gz> <new-state-directory>",
        );
      const archive = resolve(argument),
        target = resolve(process.argv[4]);
      const inside = (parent: string, path: string) => {
        const value = relative(parent, path);
        return !value || (!value.startsWith("..") && !isAbsolute(value));
      };
      if (
        inside(settings.stateDir, target) ||
        inside(target, settings.stateDir) ||
        inside(settings.backupDir, target)
      )
        throw new Error(
          "Restore into a new directory outside the active state and backup directories",
        );
      await access(archive);
      await access(`${archive}.sha256`);
      await mkdir(target, { mode: 0o700 }); // Never overwrite an existing runtime.
      await docker([
        "run",
        "--rm",
        "--network",
        "none",
        "--entrypoint",
        "python3",
        "--mount",
        `type=bind,source=${dirname(archive)},target=/backups,readonly`,
        "--mount",
        `type=bind,source=${target},target=/restore`,
        settings.env.CONTROL_IMAGE!,
        "/app/deploy/backup.py",
        "restore",
        `/backups/${basename(archive)}`,
        "/restore",
      ]);
      console.log(
        `Restored to ${target}. Inspect it, then stop the old runtime and set CLOUD_STATE_DIR in deploy/cloud.env. cloud.env.backup is a reference, not automatically applied.`,
      );
    } else throw new Error(`Unknown cloud command: ${action}`);
  } finally {
    if (lock) {
      await lock.close();
      await unlink(lockPath);
    }
  }
}
main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
