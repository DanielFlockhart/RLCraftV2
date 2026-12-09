# Local first, portable runtime

`npm run dev` still runs everything on this PC, bound to loopback. Cloud deployment is opt-in; no cloud account or Docker installation is required locally.

The first migration target is **one larger Linux VM**. Its control runtime owns Minecraft, training subprocesses and SQLite. The dashboard can run there or remain on your PC and connect remotely. A bigger VM provides more CPU/RAM within configured admission limits. Multi-machine training is a later step.

## Recommended deployment: cloud runtime and dashboard, private access

Run the dashboard, control service, Minecraft and training workers on the same
Linux x86-64 VM. Your PC only needs a browser, Minecraft 1.18.1 and Tailscale.
Closing your browser, disconnecting Minecraft or turning off your PC does not
stop training. ChilledVibe keeps the existing spectator guard, HUD, dashboard
Watch action and `/spectate <agent>` commands.

Start with an 8-vCPU / 32-GB machine and SSD storage, then measure actual Paper
TPS, memory, steps/second and CPU before raising agent counts. This is an initial
budget, not a guarantee of 16 or 64 simultaneous agents. Prefer persistent compute
for the managed world; preemptible workers need more recovery infrastructure.

Install Node 24+, Docker Engine with Compose, and Tailscale on the destination.
Transfer the current project source (including your uncommitted changes if you
have not committed them) to `/opt/mlcraft`, keeping secrets and runtime state out
of the source repository. Then:

```sh
cd /opt/mlcraft
npm ci
npm run cloud -- init
# Edit deploy/cloud.env for the destination's CPU/RAM budget and storage paths.
npm run cloud -- config
npm run cloud -- build
```

`init` creates `deploy/cloud.env`, persistent state directories and a private
control token without replacing existing files. Cloud settings are independent
of the local `.env`. Process environment variables override `deploy/cloud.env`.
Use `CLOUD_ENV_FILE=/absolute/path/cloud.env` for a separate config file. Relative
state and backup paths resolve against the project's `deploy` directory.

For an existing world/history, follow **Move an existing runtime** below. For a
fresh server, copy your compatible Paper 1.18.1 jar to
`deploy/cloud.state/server/server.jar`, then run:

```sh
npm run cloud -- prepare
# Read the Minecraft EULA; set eula=true in deploy/cloud.state/server/eula.txt
# only if you agree. Never copy a Windows .env or Windows Fabric toolchain.
npm run cloud -- doctor
npm run cloud -- up
npm run cloud -- verify
npm run cloud -- status
```

`doctor` validates Docker, the private token, Minecraft bindings/EULA and the
image's PyTorch installation; GPU mode also checks CUDA availability. `up` builds
and starts containers; `start` reuses built images. `verify` creates a short
simulator run through the production dashboard proxy and downloads its artifacts.
It does not measure Minecraft performance. `status` reports container health,
background Minecraft startup and each interrupted run's recovery outcome. A
healthy control API can report that Minecraft is still starting or needs attention.

Authenticate Tailscale on both your PC and the VM. On the VM:

```sh
npm run cloud -- access
```

This configures persistent **private** Tailscale Serve forwarding: HTTPS to the
loopback dashboard, and TCP on the configured Minecraft port to the loopback
server. It does not enable public Funnel access. It uses HTTPS port 443 and the
configured Minecraft port; check for existing services on those ports first.
Enable HTTPS in your Tailscale admin settings if Serve asks for it. Restrict the
VM's dashboard/Minecraft access to your own user/devices with the tailnet policy.
See [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve).

Set `DASHBOARD_PUBLIC_ORIGIN` in `deploy/cloud.env` to the exact private HTTPS
origin printed by Serve, without a trailing slash, then run `npm run cloud --
start` to apply it. This preserves the dashboard's Origin protection when the
gateway changes Host. Open that HTTPS URL in your browser. In Minecraft, join the
same Tailscale hostname using `CLOUD_MC_PORT` (default 25565), as ChilledVibe.
The control API stays internal to Docker. Keep public dashboard/Minecraft ports
closed: the dashboard has no account login and the bots use offline authentication.
The SSH forwarding example below remains an alternative to Tailscale.

## Restart and checkpoint recovery

The generated cloud profile enables `MC_AUTOSTART=true` and
`RUN_RECOVERY=checkpoint`; local `.env` defaults stay false/manual. After a cloud
restart, control starts the prepared Minecraft server in the background, waits
for Paper readiness, validates queued work against its backend/world, and attempts
to continue interrupted **motor, locomotion, interaction and combat pipeline** runs
from their most recent complete NEAT episode checkpoint. Workers wait for the
managed server's setup/rules/arena protocols. Simulator jobs can still run when
Minecraft is unavailable.

Recovery creates a new run, preserves the interrupted record, links the continuation
to its curriculum/terrain plan, restores acknowledged playback settings and keeps
previously paused runs paused. Recovery intent is durable and retries do not admit
the same continuation twice. A graceful cloud stop preserves recovery intent;
explicit cancellation remains cancellation. The last unfinished episode is lost.
This restores learner state and resets agents through the existing training plugin;
it is not an exact rollback of Minecraft terrain to the checkpoint's timestamp.

Missing/incompatible checkpoints, changed worlds/backends, completed checkpoints
and unsupported stages remain flagged for attention. Inspect `cloud status` and
the dashboard's recovery logs, fix the cause, then use `npm run cloud -- recover`
to retry pending/blocked recovery. Legacy placeholder/evaluation runs, dataset jobs
and Python goal-model jobs do not auto-resume; use their existing rerun controls.
Python jobs retain any checkpoint files in persistent storage, but their complete
restart continuation is not implemented. Backups defer while a dataset or Python
goal-model job is running; an explicit `cloud backup --interrupt-jobs` overrides
that guard. A host failure can still interrupt those jobs.

Docker restart policies restart containers after a host reboot unless explicitly
stopped. To bring back explicitly stopped containers at boot too, the optional
`deploy/systemd/mlcraft.service` runs `cloud start`. Install only after building
images and checking the configured paths:

```sh
sudo cp deploy/systemd/mlcraft.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mlcraft.service
```

The templates assume `/opt/mlcraft` and `/usr/bin/node`; adjust both if necessary.
Run lifecycle commands and timers under the same OS user so their operation lock
is shared. Mutating cloud commands refuse overlapping operations. After an abruptly
terminated CLI, inspect the PID in `CLOUD_STATE_DIR/.cloud-operation.lock` and remove
that file only after confirming no cloud operation is still running.

## Full backups and restore

```sh
npm run cloud -- backup
npm run cloud -- restore /absolute/path/mlcraft-TIMESTAMP-ID.tar.gz /srv/mlcraft-restored
```

Completed dashboard dataset-analysis reports persist under `data/dashboard` and
are included in backups. An in-progress analysis can be restarted from the dashboard.

Backup stops the services that are currently running so Minecraft saves and SQLite
closes. It archives data (including goal models and Fabric assets), run artifacts,
worlds/plugins and the control token, plus a copy of the deployment configuration.
It then restarts exactly the services that were running, even if the backup fails.
Expect a disconnect and a training interruption; supported NEAT jobs recover as above.
The archive and SHA-256 sidecar are written to `CLOUD_BACKUP_DIR`, outside runtime
state. Copy both files to separate persistent/offsite storage. Backups contain the
control secret; keep them private. There is no automatic pruning or offsite upload.

Restore verifies the checksum and archive paths/links and refuses an existing
destination. It never replaces live state. Inspect the restored directory, stop
the old runtime, set `CLOUD_STATE_DIR` in `deploy/cloud.env` to the restored path,
then start and verify it. `cloud.env.backup` is a reference copy; it is not applied
automatically. Restoring on a different OS requires preparing Fabric assets again.

Optional daily backups run at 04:00 in the VM's timezone with up to ten minutes of
jitter. Install the templates only if the brief stop fits your workload:

```sh
sudo cp deploy/systemd/mlcraft-backup.service deploy/systemd/mlcraft-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mlcraft-backup.timer
systemctl list-timers mlcraft-backup.timer
```

## Rendered clients and CUDA

Set `CLOUD_MODE=render` to build the `control-render` target with Xvfb/Mesa. Prepare
Fabric clients from the dashboard **on Linux** and start with one client. Its
assets live under the backed-up `data/fabric` directory. This uses software OpenGL;
it does not promise hardware-accelerated Minecraft rendering.

For CUDA goal-model training, install the host's NVIDIA driver and
[NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html),
set `CLOUD_MODE=gpu`, and explicitly set `TORCH_INDEX_URL` to an official CUDA wheel
index that publishes the repository's pinned PyTorch version and matches your
driver, using the [PyTorch installation selector](https://pytorch.org/get-started/locally/).
The wrapper adds GPU device reservation and builds a distinct CUDA-enabled control
image with the same virtual display. Run `cloud up`, then `cloud doctor` to verify
CUDA inside that image. Select CUDA in the goal-model training form. NEAT's current
TypeScript learning code remains CPU-based. Accelerated OpenGL for a large Fabric
fleet still needs a provider-specific display/driver setup and benchmarking.

The low-level Compose commands below keep their original conservative defaults.
For the managed deployment, use `npm run cloud -- ...` consistently so every command
loads the same environment file, mode, paths and image selection.

## Connections and storage

| Setting                             | Local default              | Purpose                                        |
| ----------------------------------- | -------------------------- | ---------------------------------------------- |
| `CONTROL_HOST` / `CONTROL_PORT`     | `127.0.0.1` / `4100`       | API listener                                   |
| `DASHBOARD_HOST` / `DASHBOARD_PORT` | `127.0.0.1` / `3000`       | Dashboard listener                             |
| `CONTROL_URL`                       | `http://127.0.0.1:4100`    | Dashboard and CLI runtime destination          |
| `CONTROL_TOKEN_FILE`                | unset                      | Mounted shared secret                          |
| `CONTROL_TOKEN`                     | unset                      | Alternative secret; takes precedence over file |
| `DATA_DIR`                          | `<project>/data`           | SQLite and locally generated token             |
| `ARTIFACT_DIR`                      | `<DATA_DIR>/runs`          | Run configurations, metrics and checkpoints    |
| `SERVER_DIR`                        | `<project>/runtime/server` | Jar, plugins, configuration and worlds         |
| `MC_BIND_HOST`                      | `127.0.0.1`                | Minecraft binding for newly created properties |
| `MC_HOST`                           | `127.0.0.1`                | Address agents connect to                      |

Relative storage paths resolve from the project root. Workers receive resolved paths. Artifact downloads stream from disk through the API/dashboard. A remote dashboard needs neither SQLite nor shared access to world/artifact volumes.

Secrets must have at least 32 non-whitespace characters and stay server-side. Loopback startup still generates `data/control-token`. A non-loopback control binding requires an explicit token/file. Remote connections require explicit credentials and HTTPS. `CONTROL_ALLOW_INSECURE_HTTP=true` allows HTTP on a trusted private container network; avoid this exception for public internet traffic. Redirects are rejected.

For a local dashboard controlling a cloud runtime, leave `DASHBOARD_HOST=127.0.0.1`, set `CONTROL_URL` to its private HTTPS origin, and set `CONTROL_TOKEN_FILE` or `CONTROL_TOKEN`. Run only:

```powershell
npm.cmd run dev -w @mlcraft/dashboard
# npm.cmd run train -- movement also uses these connection settings.
```

Alternatively, forward a remote loopback API:

```sh
ssh -N -L 4410:127.0.0.1:4100 user@your-vm
```

Use `CONTROL_URL=http://127.0.0.1:4410` and the remote runtime's secret. Do not start another local control service for this dashboard.

## Optional containers

`Dockerfile` has separate control and dashboard targets. Control includes Java 17 and compiler tools for Viewer Guard. Images exclude local `.env`, secrets, databases, worlds and checkpoints. Compose mounts persistent host directories and a shared secret. Dashboard and Minecraft ports are published on the host's loopback only; the API remains inside the container network.

Install Docker Engine with the Compose plugin on your Linux VM (or use a local Docker installation). With Node 24 available:

```sh
npm ci
npm run cloud:init
docker compose -f deploy/compose.yml build
```

For a **new world**, place your compatible Paper 1.18.1 jar at `deploy/cloud.state/server/server.jar`, then prepare inside the Java 17 image:

```sh
docker compose -f deploy/compose.yml run --rm --no-deps control npm run server:prepare -- /server/server.jar
```

Read the Minecraft EULA and set `eula=true` in `deploy/cloud.state/server/eula.txt` if you agree. Preparation installs ChilledVibe's admin spectator guard, creates a container-compatible Minecraft binding, and sets at least 100 player slots. EULA acceptance remains explicit.

```sh
docker compose -f deploy/compose.yml up --detach --wait
npm run cloud:verify
docker compose -f deploy/compose.yml logs --follow control
# Shutdown waits for workers and Minecraft's world save:
docker compose -f deploy/compose.yml down
```

Open `http://127.0.0.1:3000` and use **Start server**. Minecraft is started through the existing controls, rather than automatically at container boot. `cloud:verify` submits a short simulator run through the dashboard and downloads its checkpoint, creating a normal run record. No Minecraft jar/world is required for that smoke check.

If local dev also runs, use other host ports. On Linux: `CLOUD_DASHBOARD_PORT=3100 CLOUD_MC_PORT=25575 docker compose -f deploy/compose.yml up --detach --wait`. Set the same `CLOUD_DASHBOARD_PORT` for `cloud:verify`. In PowerShell, set `$env:CLOUD_DASHBOARD_PORT='3100'` and `$env:CLOUD_MC_PORT='25575'` on separate lines before those commands.

Defaults allow 4 CPUs / 6 GB RAM for control, a 4 GB Java heap, and 1 CPU / 1 GB for the dashboard. Configure `CONTROL_CPUS`, `CONTROL_MEMORY`, `MC_MAX_MEMORY`, `DASHBOARD_CPUS` and `DASHBOARD_MEMORY` for a bigger VM. Leave RAM beyond Java's heap for agents, Node, native memory and the OS. `MAX_CONCURRENT_RUNS` supports 1–8; `MAX_AGENTS` supports 1–128. Player slots remain separately configurable with `MC_MAX_PLAYERS` (minimum 100). Capacity does not guarantee 100 active players at a target TPS; measure your workload before increasing concurrency.

Access a VM through a private tunnel:

```sh
ssh -N -L 3000:127.0.0.1:3000 -L 25565:127.0.0.1:25565 user@your-vm
```

Use the forwarded local addresses in your browser and Minecraft client. This dashboard has no user-account authentication and Minecraft uses offline authentication, so the supplied profile keeps access private. Public hosting needs an authenticated HTTPS gateway/VPN and appropriate Minecraft identity/access settings. A username alone cannot protect ChilledVibe's admin privileges on a publicly exposed offline server.

## Move an existing runtime

1. Finish or cancel active runs. Stop Minecraft from the dashboard and wait for `stopped`. Stop the control service so SQLite closes. Keep a backup.
2. Run `cloud:init` on the destination. Repeated runs preserve existing state and credentials.
3. Copy local `data/` contents into `deploy/cloud.state/data/`, including SQLite and any remaining WAL/SHM files. Copy `data/runs/` (or your configured artifact directory) contents into `deploy/cloud.state/artifacts/`. Copy complete `runtime/server/` contents into `deploy/cloud.state/server/`, including worlds, plugins, jar, EULA acceptance and properties. Transfer privately through SSH or equivalent.
4. In the **copied** `server.properties`, set `server-ip=0.0.0.0` and `server-port=25565`. Preparation preserves existing properties; `MC_BIND_HOST` affects only new files. Published host ports remain loopback. Do not copy Windows `.env` or portable Windows Java; the container uses its own Linux Java 17.
5. Build/start Compose, run the simulator check, start Minecraft, inspect its console/TPS, and connect ChilledVibe through your tunnel. Keep the old runtime stopped while validating the copied runtime.

The Compose secret is separate from the copied `data/control-token`. To retain that old secret, copy it to `deploy/cloud.state/control-token` while services are stopped. Otherwise use the new secret from `cloud:init`. Never commit either state or credentials. Back up all three persistent directories with services stopped. Rebuilding containers or `compose down` preserves these directories.

## Scaling boundaries

For real Minecraft RGB agents, see [Fabric clients](fabric-clients.md). The optional
`control-render` Docker target supplies Xvfb/Mesa display dependencies. Prepare
client assets on the destination OS and set a measured `MAX_RENDER_CLIENTS`; the
ordinary headless control image does not supply a rendering display by default.

Use **one control runtime per SQLite database and managed world**. Do not share those volumes between replicas. `RunExecutor` / `LocalProcessExecutor` isolates subprocess creation from orchestration; lifecycle supervision and worker messages still use local IPC. A remote worker implementation needs a different transport, leases, heartbeats, cancellation acknowledgement and recovery.

Multi-machine training also needs a durable queue, PostgreSQL/history ownership, an artifact adapter for object storage, per-worker world/arena allocation, and GPU/resource scheduling. Keep these behind runtime/agent contracts so the dashboard's HTTP interface can remain stable. Your policy/trainer can call an external model service today.

CI includes a Linux container build and dashboard-to-runtime simulator smoke job. Docker execution requires Docker; local TypeScript and lifecycle/connection checks work without it. A simulator check does not verify Paper performance, GPU integration or useful learning.
