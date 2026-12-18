import {
  copyFile,
  cp,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { join, relative, isAbsolute, sep } from "node:path";
import { DEFAULT_TRAINING_RULES, type RunSpec } from "@mlcraft/core";
import { config } from "./config.js";
import { backendRegistry } from "./backends.js";
import { LocalProcessExecutor } from "./executor.js";
import { motorInputConfig } from "./motor-inputs.js";
import { Scheduler } from "./scheduler.js";
import { MinecraftServer } from "./server.js";
import { WorldManager, worldSettingsSchema } from "./worlds.js";
import type { Store } from "./store.js";
import type { SurvivalAdapter } from "./simulations.js";

function contains(parent: string, child: string) {
  const path = relative(parent, child);
  return !isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep);
}

// Only the prepared binaries and the existing EULA acceptance are shared.
// Never copy a live world's files, plugin state, operators or server settings.
export async function prepareSimulationFiles(
  source: string,
  dir: string,
  port: number,
) {
  if (contains(source, dir) || contains(dir, source))
    throw Error("Simulation and training directories must be separate");
  const eula = await readFile(join(source, "eula.txt"), "utf8").catch(() => "");
  if (!/^eula=true\s*$/m.test(eula))
    throw Error("Prepare Minecraft and accept its EULA before simulating.");
  await mkdir(dir, { recursive: true });
  const origin = await realpath(source),
    destination = await realpath(dir);
  if (contains(origin, destination) || contains(destination, origin))
    throw Error("Simulation and training directories overlap");
  // Check availability before changing any simulation files. Paper must also
  // finish binding and report readiness before its worker can connect.
  const probe = createServer();
  await new Promise<void>((resolve, reject) => {
    probe.once("error", () =>
      reject(
        Error(
          "Simulation port " +
            port +
            " unavailable. Choose another SIMULATION_MC_PORT.",
        ),
      ),
    );
    probe.listen(port, "127.0.0.1", () => probe.close(() => resolve()));
  });
  await mkdir(join(dir, "plugins"), { recursive: true });
  for (const name of ["server.jar", "plugins/RLCraftViewerGuard.jar"]) {
    await copyFile(join(source, name), join(dir, name));
  }
  for (const name of ["cache", "libraries", "versions"]) {
    await cp(join(source, name), join(dir, name), {
      recursive: true,
      force: false,
    });
  }
  await writeFile(join(dir, "eula.txt"), eula);
  await writeFile(
    join(dir, "server.properties"),
    [
      "server-ip=127.0.0.1",
      "server-port=" + port,
      "online-mode=false",
      "enable-query=false",
      "enable-rcon=false",
      // One survival agent and one human spectator protected by Viewer Guard.
      "max-players=2",
      "spawn-protection=0",
      "allow-nether=true",
      "view-distance=5",
      "simulation-distance=4",
      "level-name=simulation",
      "",
    ].join("\n"),
  );
}

export function createSimulationRuntime(
  store: Store,
  parse: (input: unknown) => RunSpec,
) {
  const directory = join(config.dataDir, "simulation-server");
  const server = new MinecraftServer(store, () => {}, undefined, directory);
  const scheduler = new Scheduler(
    store,
    () => {},
    new LocalProcessExecutor(directory),
    (id, name, setup) => server.setupAgent(id, name, setup),
    undefined,
    {
      apply: (id, run, rules, agents) =>
        server.applyTrainingRules(id, run, rules, agents),
      release: (run) => server.releaseTrainingRules(run),
    },
    () =>
      server.state.status === "running" &&
      !!server.state.rulesReady &&
      !!server.state.setupReady,
    "simulation",
  );
  const worlds = new WorldManager(
    directory,
    () => (server.hasProcess ? "Simulation server is still saving" : undefined),
    (message) =>
      store.log({
        at: Date.now(),
        level: "info",
        source: "simulation-server",
        message,
      }),
  );
  const adapter: SurvivalAdapter = {
    assertIdle() {
      if (config.MC_VERSION !== "1.18.1")
        throw Error("Simulate requires Minecraft 1.18.1");
      if (config.SIMULATION_MC_PORT === config.MC_PORT)
        throw Error(
          "SIMULATION_MC_PORT must differ from the training MC_PORT.",
        );
      if (scheduler.hasMinecraftWorkers())
        throw Error("The previous simulation worker is still exiting");
    },
    async prepare(seed, signal) {
      await server.stop();
      signal.throwIfAborted();
      await prepareSimulationFiles(
        config.serverDir,
        directory,
        config.SIMULATION_MC_PORT,
      );
      signal.throwIfAborted();
      const settings = worldSettingsSchema.parse({
        type: "survival",
        seed: String(seed),
        gamemode: "survival",
        difficulty: "normal",
        structures: true,
        flat: {
          biome: "minecraft:plains",
          layers: [{ block: "minecraft:bedrock", height: 1 }],
        },
      });
      const catalog = await worlds.catalog();
      const profile = catalog.profiles.find(
        (p) =>
          p.name.startsWith("MLCraft Simulate ") && p.generations.length < 500,
      );
      const selected = profile
        ? await worlds.reset(
            profile.id,
            profile.generations.at(-1)!.id,
            false,
            settings,
          )
        : await worlds.create({
            name: "MLCraft Simulate " + (catalog.profiles.length + 1),
            settings,
          });
      if (!selected.active)
        throw Error("Could not select a fresh survival world");
      signal.throwIfAborted();
      server.start();
      const deadline = Date.now() + 185000;
      while (
        server.state.status !== "running" ||
        !server.state.rulesReady ||
        !server.state.setupReady
      ) {
        signal.throwIfAborted();
        if (server.state.status === "failed" || Date.now() > deadline)
          throw Error(
            server.state.error ?? "Simulation server did not become ready",
          );
        await new Promise((done) => setTimeout(done, 250));
      }
      return selected.active.generationId;
    },
    async launch(seed, generation, tag) {
      const world = await worlds.context();
      if (
        !world ||
        world.generationId !== generation ||
        world.settings.seed !== String(seed) ||
        world.settings.type !== "survival" ||
        !world.settings.structures ||
        world.settings.gamemode !== "survival" ||
        store.generationUsed(generation)
      )
        throw Error("Simulation requires a fresh survival world");
      const inputs = motorInputConfig();
      if (tag.agent.random || tag.fullGame) {
        inputs.limits.blockRadius = 4;
        for (const id of [
          "self.inventory",
          "self.vitals",
          "world.game",
          "world.time",
          "world.blocks",
          "entities.visible",
          "ui.window",
        ] as const)
          inputs.channels[id].enabled = true;
      }
      const spec = parse({
        stage: "survival",
        mode: "minecraft",
        backend: "mineflayer",
        component: "evaluation",
        agents: 1,
        episodes: 1,
        ticksPerEpisode: tag.fullGame?.ticks ?? 100000,
        tickMs: 100,
        seed,
        inputs,
        rules: { ...DEFAULT_TRAINING_RULES, keepInventory: false },
      });
      const backend = (await backendRegistry).select(spec, config.MC_VERSION);
      if (server.state.status !== "running")
        throw Error("Simulation server is unavailable");
      return scheduler.enqueue({ ...spec, simulation: tag }, world, backend);
    },
    async release() {
      await server.stop();
    },
  };
  return { server, scheduler, worlds, adapter, directory };
}
