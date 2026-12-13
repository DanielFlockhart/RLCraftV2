# Simulate

Open **Training stages → Simulate**, or use **Simulate** below the loop on the Architecture page. The goal of every run is to complete Minecraft. Simulation never updates model weights, unlocks training phases or counts toward the speedrunning gate.

## Pick the players

- **Trained agents** lists saved action networks and agent compositions. Select one or more. A composition uses its frozen specialist champions with a survival controller that chooses actions based on the current world, inventory and nearby threats. A single checkpoint uses its own champion. A specialist can attempt survival even if it only learned a small part of the game.
- **Random agent** initializes the survival architecture from a fresh seed for each batch. It uses the 2G perception encoder, 1F goal model, spatial and episodic memory, transition forecasts, planning, arbitration and all 24 specialist networks. Learned parameters start untrained. The planner, valid goal checks and emergency rules still apply. The configured Python runtime needs PyTorch. Repeats use the same initialization seed and start with empty memory. No training checkpoints are loaded.

Set **Runs per agent** and start. With three agents and ten runs per agent, the service plays 30 separate games. It rotates through the agents on matching seeds, creating a fresh survival world for each attempt. Previous worlds are retained.

## What counts as a win

The dedicated Minecraft 1.18.1 server runs Mineflayer on Normal difficulty with generated structures, an empty starting inventory and normal hunger and damage. Deaths count and the player respawns. A verified win requires entry to the End, a dragon kill confirmed by an advancement or statistic, and the server's credits event in order. Attempts end at victory or 100,000 decisions. Neither trained specialists nor random agents are guaranteed to finish.

## Running alongside training

Simulate starts its own local Minecraft server on demand. It has a separate worker queue and two player slots, one for the agent and one for a spectator. Only one simulation batch runs at a time. Training keeps its own world, server process, settings and worker limits. Both processes use the same computer, so CPU, memory and disk contention can affect speed.

The simulation server binds to `127.0.0.1` on `SIMULATION_MC_PORT` (default `25566`). Choose an unused port different from `MC_PORT`. Simulate copies the prepared server binaries, required plugin and existing EULA acceptance into `DATA_DIR/simulation-server`. It generates its own properties, world catalog and logs. Its Java heap is capped at 2 GiB. The agent worker and Python use additional memory.

Only the simulation server restarts between attempts. It shuts down after completion, cancellation or failure. World files and logs use disk space, and large batches are subject to the world manager's profile and generation limits. Pause stops agent decisions while the world continues ticking. Cancel retains completed attempts. After a service interruption, retry to continue from the last saved result.

When upgrading from the shared server version, wait until training has finished before restarting the control service. The dashboard disables launching against the older service.

## Watch in Minecraft

While the attempt is running, join `127.0.0.1:25566` in Minecraft Java 1.18.1 as **ChilledVibe**. Use your configured `SIMULATION_MC_PORT` if different. Viewer Guard automatically puts you in spectator mode. Use `/spectate <agent-username>` or the agent's **Watch** button to follow its camera. Use `/spectate` to fly freely again. Reconnect after each world restart.

If you upgraded from the one-slot version, restart the control service once after active runs finish. It writes the new capacity when it prepares the next simulation.

## Live minimap

**Run simulation** opens **Minimap** while the server prepares the new world. Once the player joins, the marker follows its position and heading. **Surface** shows the top of each loaded column. **Underground** shows a slice at the player’s feet. Drag to pan, zoom with the buttons or wheel, and use **Follow** to return to the player. Unexplored areas remain blank. Terrain is separate for each world, dimension and underground level.

The map polls the active player about every 1.2 seconds while the tab is visible. **Run controls** opens the current results and pause or cancel controls. The map is live only.

## Results

**Results** and **History** show wins, deaths, times and the milestones each player reached. Expand a run’s milestone count to see when the agent reached each step. **Export CSV** downloads all recorded attempts in the selected batch. **Data Science** opens the batch's trial outcomes, grouped by model. Results appear after each attempt.

For a local integration check with an already prepared server, run `npx tsx scripts/verify-simulation.ts`. It uses temporary directories, a separate database and private loopback ports. A simulator worker fills the training queue while two short Minecraft attempts run. The check verifies that training advances, no agent connects to the training port, training properties stay unchanged, the simulation worlds differ, both terrain layers work and the simulation server shuts down.
