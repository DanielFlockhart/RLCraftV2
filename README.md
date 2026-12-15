# MLCraft

A local control room for Minecraft agent experiments. Next.js + Tailwind dashboard, TypeScript/Fastify control service, isolated run processes, SQLite history, structured logs and performance charts. The AI policy and trainer are explicit placeholders, ready for your implementations.

The Paper plugin's existing `rlcraft*` commands and saved world filenames remain compatible with prepared servers and worlds from earlier versions.

## Start

Use Node **24+**. From this directory:

```powershell
npm.cmd install
Copy-Item .env.example .env
npm.cmd run dev
```

Open **http://127.0.0.1:3000**. The control service listens at **127.0.0.1:4100**. New runs default to Minecraft: prepare and start the managed server first. For infrastructure checks without Java, explicitly choose **Simulator**; this mode creates no visible Minecraft players. AI policies and trainers remain placeholders.

For a production dashboard build: `npm run build`, then `npm start`. Scripts work on Windows, Linux and macOS. Set `DASHBOARD_PORT` and `CONTROL_PORT` in `.env` if needed.

See [Phase 7 skill arbitration](docs/arbitration.md) for supervised pre-training in 7A, physical Minecraft scenarios in 7B and mandatory selector updates in Phase 10.

Use [Simulate](docs/simulate.md) to play full Minecraft survival runs with saved agents or a randomly initialized agent. Its dedicated local server lets training continue during simulations.

See [Phase 9 curriculum integration](docs/curriculum.md) for lesson setup, frozen model selection, evaluation gates and current coverage.

## Minecraft server

```powershell
npm.cmd run server:prepare
# Read the Minecraft EULA and set eula=true in runtime/server/eula.txt if you agree.
```

The prepare script copies only the Paper 1.18.1 jar from `../RLCraft/server/` into a **new** runtime. It never copies old worlds, credentials, plugins, logs or EULA acceptance. It preserves existing runtime settings while enforcing the player capacity minimum and installing the viewer guard. To use another jar: `npm run server:prepare -- C:/path/to/paper.jar`; match `MC_VERSION` and your Java version to that server. The bundled Paper 1.18.1 build requires **Java 17** and rejects newer Java versions. Install Java 17 separately or use a portable runtime, then set `JAVA_PATH` in `.env` to its `bin/java.exe` on Windows. Restart `npm run dev` after changing `.env`.

The server has **at least 100 total player slots**. Set `MC_MAX_PLAYERS` in `.env` to raise this minimum. Preparation and managed server startup preserve a higher existing limit and allow at least `MAX_AGENTS + 4` slots. `MAX_AGENTS` defaults to 64 and separately controls training-worker concurrency; player capacity does not automatically increase the number of training agents. The default 64-agent limit is an admission limit, so measure server tick rate and memory use before running a full population on your hardware.

Start or stop Minecraft under **Server & logs**. The **Activity & logs** tab combines the Minecraft console and training logs. Choose **All activity**, **Minecraft console**, or a specific run in the source menu. World management and server preparation are under **Training worlds** and **Setup & plugins**. Startup waits for Paper's readiness line, with a 180-second deadline. Stop returns immediately with a `stopping` status while Paper saves its world, and forces termination only after 60 seconds. Shutdown affects only the process V2 owns. Console commands use stdin, so no RCON secret is needed. Offline bot authentication and a loopback-only server are configured by default.

Minecraft runs use the selected registered agent backend; Mineflayer remains the default. The training plugin handles starting state, generation resets and respawn; the control service must own the Java console locally or on its cloud runtime. An unrelated external server does not provide this reset protocol. The default isolated world is normal survival. Configure an arena or world profile for your experiment.

## Training world profiles

Use **Minecraft server → Training worlds** to choose normal terrain, superflat, large biomes or amplified, customise seed/difficulty/game mode, and edit flat biomes/layers. Stop Minecraft after finishing/cancelling live runs before switching. Same-seed resets and random-seed refreshes create fresh generations while keeping previous worlds available to restore. World metadata follows the portable server directory; live runs record their generation. See [world management](docs/worlds.md) for the workflow and `npm run worlds:verify` for isolated live verification.

## Starting inventories and player setup

Use **Training → Agent setup presets**, or the starting-setup editor when creating a run, to choose items and slots, armor/off-hand equipment, health, hunger, XP, game mode and optional spawn coordinates. Save reusable presets and choose whether to apply once or before every episode. Runs record their own setup snapshot; later preset edits do not change existing experiments. The Agents page shows observed inventory and hunger.

Use **Minecraft server → Prepare/update server** while Minecraft and live runs are stopped to install/update the training plugin. Starting kits require the managed server with the updated plugin; simulator kits also work. See [starting setup workflow](docs/agent-setup.md) for details, limits and verification.

## Custom training structures

Training speed presets, generation limits in steps or active seconds, and manual advancement are configurable in the new-run form and selected-run details. You can extend a generation, advance a paused run by steps/seconds, or end the generation early. Speed changes agent sampling pace; Minecraft world physics continues normally. See [training playback controls](docs/playback.md).

Use **Training → Training structure blueprints** to design reusable cages, boxes and resource rooms with configurable dimensions/materials, block regions, stocked chests/barrels and mobs. Select a blueprint when creating a Minecraft run, choose a shared arena or separate cells per agent, and optionally rebuild it before every episode. The run records the full layout and placement. See [arena workflow](docs/arenas.md) and `npm run arenas:verify` for isolated live checks.

## Experiment game rules

Experiment setup includes keep inventory, no hunger loss, separate creeper block/agent damage switches, PvP, environmental damage, difficulty and native world rules. Agent switches apply to owned players; shared overworld settings require compatible concurrent experiments and restore when the final run exits. See [game rules](docs/training-rules.md).

## Human training viewer

ChilledVibe also receives a personal training sidebar and generation progress boss bar. It shows experiment/generation, step counts, current/previous generation length and total runtime. It follows the agent being spectated; `/rlcrafthud next` switches experiments and `/rlcrafthud off` hides it. Generation currently means training episode. See [the in-game HUD guide](docs/viewer-hud.md).

**ChilledVibe** is protected by the `RLCraftViewerGuard` Paper plugin. It grants operator permissions on join, restores them if removed while online, locks the player to spectator mode, and reapplies protection after reconnect/respawn/world changes. The viewer cannot collide, pick up/drop items, attack, modify blocks/inventories, become a mob target or influence mob spawning or sleep votes through normal player actions. The plugin hides the viewer from other players, including Mineflayer agents. The agent package also exports `trainingEntities()` to filter viewers when adding entity observations/targets.

The plugin sets `spectatorsGenerateChunks=false` in loaded worlds, including worlds loaded later. This limits spectators to terrain already available around agents/spawn and avoids spectator-driven generation/simulation; normal survival agents keep their own normal world behavior. Observing still consumes networking/CPU resources. Full operator commands are intentionally available, so commands such as `/give` or `/summon` can deliberately affect a run. Spectator mode changes for this viewer are blocked.

The plugin is installed by `npm run server:prepare`. For an existing prepared server, run `npm run viewer:build`, then restart **Minecraft** from the dashboard to load the jar. Building needs a JDK 17 or newer (`javac` and `jar`); running Paper still uses Java 17. Set `JAVAC_PATH` and `JAR_PATH` in `.env` if the compiler tools are not on PATH. Source and default viewer names live under `plugins/viewer-guard/`; the installed plugin config is `runtime/server/plugins/RLCraftViewerGuard/config.yml`.

To watch through an agent's camera, use `/spectate <agent-username>`. Use `/spectate` to stop following. `viewerguard ChilledVibe` in the server console reports current protection. `npm run viewer:verify` runs live protection tests in a temporary isolated world/port and leaves the training world alone.

## Run stages and components

See [Goals & Planning and Memory](docs/memory-planning.md) for predictions and plans in phases 3–4 and spatial mapping and recall in phases 5–6.

See [Phase 1 and 2 training](docs/goal-perception.md) for goal comparisons, recorded perception datasets, encoder reuse and live inspection.

Choose movement, wood collection, block collection, survival, or combat in the dashboard. Each has its own configuration, metrics, logs and checkpoint directory. Components:

- **Full pipeline:** environment → policy → transition → trainer → episode report → checkpoint.
- **Environment check:** connects/spawns each agent and samples observations without a policy/trainer update.
- **Evaluation:** runs the policy and rewards without trainer updates.

Runs support queueing, pause/resume at tick boundaries, cancellation and rerunning the same configuration. Paused runs retain their slots. On service restart, queued work resumes; formerly active work is marked interrupted, and may be rerun. Model checkpoint resume is deliberately left to your trainer.

CLI submission to the running control service:

```powershell
npm.cmd run train -- movement
npm.cmd run train -- wood_collection --minecraft
npm.cmd run train -- block_collection --environment
npm.cmd run train -- movement --evaluation
npm.cmd run train -- movement --simulator
# Optional CLI overrides: AGENTS, EPISODES, TICKS, TICK_MS, SEED
```

## Add your AI

For the Phase 2B0 mob-segmentation dataset and baseline trainer, see
[semantic perception](docs/semantic-perception.md).

Select **Fabric RGB** in a new run to use an actual Minecraft client and first-person
camera. Prepare from the dashboard or `npm run clients:prepare`, then use **View agent
feed** in Agents. See [Fabric client setup](docs/fabric-clients.md) for resource limits,
supported inputs, live viewing and cloud requirements. Mineflayer remains the default.

The **Progress** tab tracks the [75-step Minecraft 1.18.1 completion checklist](docs/progression/README.md),
including minimum resource formulas and alternate routes. The public checklist counts only live survival or adventure evidence from
Minecraft survival pipeline runs without arenas or previews. Individual skill
results remain available in their training histories. History persists across world resets.
Native player evidence is collected independently of policy input selection.
Read-only Paper attribution adds crystal/spawner sightings and accepted player combat
events. After updating, restart control/dashboard and Minecraft; the updated viewer
plugin is installed with `npm run viewer:build`. Regenerate the shared checklist and
README with `npm run progress:catalog`. Optional Firebase archiving includes progress
and tracker records; the live dashboard reads local SQLite.

See the [complete player output/action reference](docs/player-outputs/README.md)
for movement, combat, every inventory click mode, crafting/workstations, item use,
client UI and restricted actions, plus all 1.18.1 item IDs and outgoing packet schemas.
It distinguishes possible Minecraft actions from the small action API implemented today.
The matching [human-readable input reference](docs/agent-inputs/README.md) lists
every observation channel and field, incoming event and packet, with availability
and coverage limits.

Select an **Agent backend** in the new-run dialog. The common contract supports
TypeScript factories and external-process adapters while preserving the same policy
input schema. See [switching backends](docs/agent-backends.md) and the
[20-project research survey](docs/backend-research.md) for recommendations, coverage
and version constraints. Alternatives require an installed adapter; the included
module/process examples are simulators.

Configure observations in **New training run → Agent inputs**, then inspect a
connected player under **Agent fleet → Agent inputs**. The [full JSON catalog](docs/agent-inputs.catalog.json)
lists structured channels and every incoming Minecraft 1.18.1 PLAY packet schema.
Policies/trainers receive only selected channels and fields. See [agent inputs](docs/agent-inputs.md)
for native geometry vision, sound events/PCM, exact RGB/audio capture integration,
sampling, recordings, limits and unavailable-data handling.

The **Architecture** dashboard tab maps the full training roadmap into system
components and shows each component's contracts, saved models and available
performance metrics. Phase 1A reads saved network configuration and evaluation;
Phase 3A reads motor run inspections and telemetry. Components without a model
show their planned contracts without fabricated metrics. New goal models carry
their roadmap stage ID so they appear under the right component automatically.
See [model inspection](docs/model-inspection.md) for the runtime inspection API.

1. Implement `Policy` in `packages/agents/src/policy.ts`: reset, act, close.
2. Implement `Trainer`: consume transitions, update at episode boundaries, serialize model checkpoint state. Evaluation skips updates.
3. Add task-specific preparation and reward functions in `packages/agents/src/stages.ts`. Agent spawning, generation reset/respawn and configured arena reconstruction are already handled by the worker.
4. Register your stage-specific policy/trainer factories in `packages/agents/src/registry.ts`; the worker loads them automatically.
5. Extend the core observation/action contract and participating backend adapters together; keep client-specific APIs inside those adapters.
6. Implement the policy/trainer inspection hooks against your actual model and optimizer so the Architecture tab follows runtime changes automatically.

The runner supplies a run seed and deterministic policy reset seeds. World randomness is not controlled until your environment setup implements seeding/reset. Policy and trainer hooks have deadlines so a stuck component fails its run. Keep CPU-heavy inference in the run worker or a dedicated external model service.

## Phase 3 player skills

Open [Architecture](http://localhost:3000/?view=architecture) and select a player skill group.
The [player skills guide](docs/phase3-skills.md) covers one generalist per phase, checkpoint transfer and isolated evaluation. Each stage trains independently. The standalone motor, terrain, locomotion and interaction trainers have been retired.

## Motor training

Open **Training → Phase 3A** for [96 motor lessons](docs/phase3a-motor.md), including eight examinations, frozen evaluation and targeted revision.

## Locomotion training

Open **Training → Phase 3B · Locomotion** for 48 lessons in navigation, terrain, precision, water and recovery. Train an individual lesson or run the curriculum with frozen reviews and optional mixed practice. Legacy L0-L10 generalist checkpoints can transfer into the expanded curriculum. See [locomotion training](docs/locomotion-training.md) for qualification rules and Minecraft verification.

## Combat training

See [Combat NEAT revision 4](docs/combat-evolution.md) for mirrored duels, adaptive training, frozen panels, skill retention, architecture diversity and checkpoint migration.

Open **Training → Phase 3D · Combat** to train a fresh NEAT population or
continue a saved one. Set population size independently of agents per batch.
For example, 256 genomes with 32 connected agents run eight batches per scenario
and 24 trial episodes per generation. Individual sessions support defeating opponents,
surviving with at least half health, and reaching a retreat point. The Full Run
starts with the melee curriculum and advances when a frozen champion meets
the stage win-rate threshold. Extend a stage to train longer or advance it
manually. The final mixed phase samples the full encounter catalog. Choose
**All numbered stages in order** to screen up to three candidates and confirm
the strongest on two separate panels. The default threshold is 50%. Saved
plans keep their configured threshold. Failed gates extend C5 by five
generations and other stages by one. After the last gate, the same population
keeps training on mixed encounters. The controller retries interrupted workers
and panels. Historical checkpoints are reused for paired regression tests.
Add **agent duels between stages** for mirrored return matches in isolated
arenas. The stage budget is a maximum. Improvement in damaging trials or
decisive matches can extend the initial pilot within that budget.
The entire population continues between mob and duel stages.

Use **Frozen combat evaluation** to run the same scenarios with a saved
champion or the scripted baseline. The dashboard reports wins and survival
across those scenarios. The population validation trial uses its own spawn
layouts and does not contribute to fitness.

## Dataset generation

Use **Datasets** in the dashboard to run the Phase 1A synthetic goal-selection generator with configurable split sizes, seed and sampling settings. Jobs support progress/logs, cancellation, downloads, reproducible reruns and expansion into new versions. Python 3.10+ must be installed on the control host; set `PYTHON_PATH` if needed. See [dataset generators](docs/datasets.md) for CLI usage, output details and registration of future scripts.

Open **Training stages / Phase 1A · Goal prediction** to train the Phase 1A supervised MLP, inspect evaluation metrics,
download checkpoints, and compare predictions with dataset examples. See
[Phase 1A training](docs/phase1a-training.md) for Python dependencies and the reusable
prediction interface.

## Layout

```text
apps/control/src/        API, scheduler, Java lifecycle, persistence, worker entrypoint
apps/dashboard/app/     Next.js dashboard and same-origin control proxy
packages/core/src/      Shared contracts and stage registry
packages/agents/src/    Policy/trainer extension points, rewards and environments
packages/runtime/src/   Node-only connection, secret and storage configuration
scripts/                Cross-platform launcher, server preparation, CLI submission
deploy/                 Optional container deployment and ignored persistent state
tests/                  Lifecycle, queue, auth, artifacts and recovery integration tests
docs/                   Architecture and operations
data/                   Generated SQLite DB, access token, run artifacts (ignored)
runtime/server/         Isolated Minecraft runtime (ignored)
```

Run `npm test` and `npm run build` to verify the project. CI runs the same checks on Windows and Linux. Dependencies are pinned by `package-lock.json`.

See [architecture](docs/architecture.md) for scaling boundaries and [operations](docs/operations.md) for API, metrics, retention and backups.

## Future cloud deployment

For a managed private cloud runtime, run `npm run cloud -- init`, edit
`deploy/cloud.env`, and follow [the cloud deployment guide](docs/cloud.md).
The cloud command supports CPU/render/CUDA profiles, private Tailscale access,
Minecraft autostart, compatible NEAT checkpoint recovery, complete offline
backups and verified restore into a new directory. Your browser and Minecraft
spectator connect remotely while training continues on the VM.

An optional Firebase archive stores experiment metadata, batched logs/graph samples and run/model artifacts in Firestore and Cloud Storage. Local storage stays the default, and the live scheduler/dashboard still use SQLite. The dashboard shows archive backlog/status and can request a sync. No Firebase project or credentials are required until you enable it. See [Firebase setup](docs/firebase.md) for settings, the container secret overlay and remaining cloud-history work.

Local startup remains the default. The dashboard and CLI can connect to another runtime with `CONTROL_URL` and a server-side shared secret. Configurable data, artifact and Minecraft directories, separate container images, Java 17, persistent storage, health checks and graceful shutdown are provided for a larger Linux VM. `npm run cloud:init` prepares optional deployment state without starting services. See [cloud setup and migration](docs/cloud.md) for commands and the remaining steps before distributed training.

## Full-progression goal datasets

Phase 1A supports all 75 progression milestones, recipe and retrieval subgoals, separate known storage inventories, and streaming million-row datasets. See [the full-progression training guide](docs/progression-goal-training.md). The default full-progression job generates 1,075,000 examples; jobs support up to ten million rows.


https://huggingface.co/datasets/OlleOltorp/minecraft-mobs


upload dataset to huggingface
