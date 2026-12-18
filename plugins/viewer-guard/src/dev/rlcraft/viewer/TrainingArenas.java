package dev.rlcraft.viewer;

import java.util.*;
import java.util.function.Predicate;
import java.nio.charset.StandardCharsets;
import java.net.InetSocketAddress;
import java.nio.channels.DatagramChannel;
import java.io.IOException;
import org.bukkit.*;
import org.bukkit.block.Container;
import org.bukkit.command.*;
import org.bukkit.configuration.ConfigurationSection;
import org.bukkit.configuration.file.YamlConfiguration;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.player.PlayerMoveEvent;
import org.bukkit.event.player.PlayerTeleportEvent;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.CreatureSpawnEvent;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.inventory.ItemStack;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;
import org.bukkit.util.RayTraceResult;
import com.destroystokyo.paper.event.server.ServerTickEndEvent;

/** Console-only, bounded arena preparation. All block/entity mutations stay on the main thread. */
final class TrainingArenas implements Listener {
    private final JavaPlugin plugin;
    private final Expeditions courses;
    private final Predicate<Player> viewer;
    private final Map<String, Job> jobs = new HashMap<>();
    private final Map<String, Plan> ready = new HashMap<>();
    private final Map<String, Integer> tickets = new HashMap<>();
    private final Map<UUID, String> trackedMobs = new HashMap<>();
    private final Map<String, CombatStep> combatSteps = new HashMap<>();
    private record CombatStep(Plan plan, String request, int targetTick) {}
    private final Map<String, CombatStream> combatStreams = new HashMap<>();
    private DatagramChannel combatChannel;
    private record CombatStream(Plan plan, InetSocketAddress address, String token) {}
    private static final Set<String> MOB_TYPES = Set.of("cow", "pig", "sheep", "chicken", "rabbit", "wolf", "zombie", "skeleton", "spider", "husk", "drowned", "stray", "cave_spider", "creeper", "witch", "pillager", "vindicator", "ravager", "slime", "magma_cube", "blaze", "wither_skeleton", "zombified_piglin", "zoglin", "polar_bear", "llama");
    TrainingArenas(JavaPlugin plugin, Predicate<Player> viewer) {
        this.plugin = plugin; this.viewer = viewer;
        this.courses = new Expeditions(plugin);
        Bukkit.getPluginManager().registerEvents(this, plugin);
        Bukkit.getMessenger().registerOutgoingPluginChannel(plugin, "rlcraft:boat");
    }
    @EventHandler
    public void onBoat(org.bukkit.event.vehicle.VehicleMoveEvent event) {
        if (!(event.getVehicle() instanceof Boat boat) || ready.isEmpty()) return;
        Location pos = event.getTo();
        if (ready.values().stream().noneMatch(plan -> plan.contains(pos))) return;
        for (Entity rider : boat.getPassengers()) if (rider instanceof Player player) {
            player.sendPluginMessage(plugin, "rlcraft:boat", java.nio.ByteBuffer.allocate(28)
                .putInt(boat.getEntityId()).putDouble(pos.getX()).putDouble(pos.getY()).putDouble(pos.getZ()).array());
        }
    }
    private record Point(int x, int y, int z) {}
    private record Region(Point from, Point to, Material block) {}
    private record Stock(Point position, Material block, Map<Integer, ItemStack> items) {}
    private record Drop(Point position, ItemStack item) {}
    private record Mob(Point position, EntityType type, int count) {}
    private static int integer(Object value, int min, int max) {
        if (!(value instanceof Number)) throw new IllegalArgumentException("Expected integer");
        double number = ((Number)value).doubleValue();
        if (!Double.isFinite(number) || number != Math.floor(number) || number < min || number > max) throw new IllegalArgumentException("Integer out of bounds");
        return (int)number;
    }
    private static Point point(Map<?, ?> row) { return new Point(integer(row.get("x"), 0, 31), integer(row.get("y"), 0, 15), integer(row.get("z"), 0, 31)); }
    private static Material material(Object value) {
        if (!(value instanceof String) || !((String)value).matches("minecraft:[a-z0-9_]+")) throw new IllegalArgumentException("Invalid block identifier");
        Material result = Material.matchMaterial((String)value);
        if (result == null || !result.isBlock()) throw new IllegalArgumentException("Unknown block");
        return result;
    }
    private static boolean within(Point p, Point min, Point max) { return p.x >= min.x && p.x <= max.x && p.y >= min.y && p.y <= max.y && p.z >= min.z && p.z <= max.z; }
    private final class Plan {
        final String run; final World world; final int agents, width, height, depth; final Material floor, walls, roof;
        final Point spawn; final List<Point> cells = new ArrayList<>();
        final List<Set<UUID>> mobIds = new ArrayList<>(); final int[] kills;
        final double[] damage;
        final boolean combat, paired, practice;
        boolean released;
        final List<Drop> drops = new ArrayList<>();
        final List<Region> regions = new ArrayList<>(); final List<Stock> stocks = new ArrayList<>(); final List<Mob> mobs = new ArrayList<>();
        Plan(String run, YamlConfiguration payload) {
            this.run = run;
            World.Environment dimension = switch (payload.getString("arena.curriculumDimension", "overworld")) {
                case "nether" -> World.Environment.NETHER;
                case "end" -> World.Environment.THE_END;
                case "overworld" -> World.Environment.NORMAL;
                default -> throw new IllegalArgumentException("Unsupported curriculum dimension");
            };
            this.world = Bukkit.getWorlds().stream().filter(w -> w.getEnvironment() == dimension).findFirst()
                .orElseThrow(() -> new IllegalStateException("Curriculum dimension unavailable: " + dimension));
            agents = integer(payload.get("agents"), 1, 128);
            combat = payload.getBoolean("combat");
            ConfigurationSection spec = Objects.requireNonNull(payload.getConfigurationSection("arena"));
            ConfigurationSection blueprint = Objects.requireNonNull(spec.getConfigurationSection("blueprint"));
            practice = blueprint.getBoolean("playerPractice");
            width = integer(blueprint.get("width"), 3, 32); depth = integer(blueprint.get("depth"), 3, 32); height = integer(blueprint.get("height"), 3, 16);
            floor = material(blueprint.get("floor")); walls = material(blueprint.get("walls")); roof = material(blueprint.get("roof"));
            if (!floor.isSolid()) throw new IllegalArgumentException("Floor must be solid");
            ConfigurationSection s = Objects.requireNonNull(blueprint.getConfigurationSection("spawn"));
            spawn = new Point(integer(s.get("x"), 0, width-1), integer(s.get("y"), 0, height-2), integer(s.get("z"), 0, depth-1));
            if (blueprint.getMapList("regions").size() > 32 || blueprint.getMapList("containers").size() > 8 || blueprint.getMapList("entities").size() > 16) throw new IllegalArgumentException("Too many arena contents");
            for (Map<?, ?> row : blueprint.getMapList("regions")) {
                Point from = point((Map<?, ?>)row.get("from")), to = point((Map<?, ?>)row.get("to"));
                check(from); check(to);
                if (from.x > to.x || from.y > to.y || from.z > to.z) throw new IllegalArgumentException("Inverted region");
                regions.add(new Region(from, to, material(row.get("block"))));
            }
            if (blueprint.getMapList("drops").size()>8) throw new IllegalArgumentException("Too many drops");
            for (Map<?, ?> row : blueprint.getMapList("drops")) {
                Point p = point((Map<?, ?>)row.get("position")); check(p);
                Material type = Material.matchMaterial((String)row.get("item"));
                if (type==null || !type.isItem() || type.isAir()) throw new IllegalArgumentException("Invalid drop");
                drops.add(new Drop(p,new ItemStack(type,integer(row.get("count"),1,type.getMaxStackSize()))));
            }
            Set<Point> occupied = new HashSet<>();
            for (Map<?, ?> row : blueprint.getMapList("containers")) {
                Point p = point((Map<?, ?>)row.get("position")); check(p);
                Material block = material(row.get("block"));
                if ((block != Material.CHEST && block != Material.BARREL) || !occupied.add(p)) throw new IllegalArgumentException("Invalid/duplicate container");
                Map<Integer, ItemStack> items = new HashMap<>();
                List<?> rows = (List<?>)row.get("items");
                if (rows.size() > 27) throw new IllegalArgumentException("Too many container items");
                for (Object value : rows) {
                    Map<?, ?> item = (Map<?, ?>)value;
                    int slot = integer(item.get("slot"), 0, 26), count = integer(item.get("count"), 1, 64);
                    Material type = Material.matchMaterial((String)item.get("item"));
                    if (type == null || !type.isItem() || type.isAir() || count > type.getMaxStackSize() || items.containsKey(slot)) throw new IllegalArgumentException("Invalid container stock");
                    items.put(slot, new ItemStack(type, count));
                }
                stocks.add(new Stock(p, block, items));
            }
            if (!at(spawn).isAir() || !at(new Point(spawn.x, spawn.y+1, spawn.z)).isAir() || (spawn.y > 0 && !at(new Point(spawn.x, spawn.y-1, spawn.z)).isSolid())) throw new IllegalArgumentException("Spawn must have clear feet/head and support");
            int mobCount = 0;
            for (Map<?, ?> row : blueprint.getMapList("entities")) {
                Point p = point((Map<?, ?>)row.get("position")); check(p);
                String type = (String)row.get("type");
                int count = integer(row.get("count"), 1, 8); mobCount += count;
                if (!MOB_TYPES.contains(type) || p.y+1 >= height || !at(p).isAir() || !at(new Point(p.x, p.y+1, p.z)).isAir()) throw new IllegalArgumentException("Invalid mob spawn");
                mobs.add(new Mob(p, EntityType.valueOf(type.toUpperCase(Locale.ROOT)), count));
            }
            String layout = spec.getString("layout");
            if (!Set.of("shared", "individual", "paired").contains(layout)) throw new IllegalArgumentException("Invalid layout");
            paired = layout.equals("paired");
            if (paired && (!combat || agents % 2 != 0 || mobCount != 0))
                throw new IllegalArgumentException("Paired arenas require an even combat batch and no mobs");
            int count = layout.equals("shared") ? 1 : paired ? agents / 2 : agents;
            if ((long)(width+2)*(depth+2)*(height+2)*count > 524288 || mobCount > 16 || mobCount*count > 128) throw new IllegalArgumentException("Arena block/mob budget exceeded");
            int columns = integer(spec.get("columns"), 1, 16), gap = integer(spec.get("gap"), 2, 32);
            ConfigurationSection origin = Objects.requireNonNull(spec.getConfigurationSection("origin"));
            int x = integer(origin.get("x"), -29999984, 29999984), y = integer(origin.get("y"), world.getMinHeight(), world.getMaxHeight()-1), z = integer(origin.get("z"), -29999984, 29999984);
            for (int i=0; i<count; i++) {
                Point cell = new Point(x + (i%columns)*(width+2+gap), y, z + (i/columns)*(depth+2+gap));
                if (Math.abs((long)cell.x+width+1) > 29999984 || Math.abs((long)cell.z+depth+1) > 29999984 || cell.y+height+1 >= world.getMaxHeight()) throw new IllegalArgumentException("Layout outside world bounds");
                cells.add(cell);
                mobIds.add(new HashSet<>());
            }
            kills = new int[paired ? agents : count];
            damage = new double[kills.length];
        }
        void check(Point p) { if (p.x >= width || p.y >= height || p.z >= depth) throw new IllegalArgumentException("Contents outside cell"); }
        Material at(Point p) {
            Material value = Material.AIR;
            for (Region r : regions) if (within(p, r.from, r.to)) value = r.block;
            for (Stock stock : stocks) if (stock.position.equals(p)) value = stock.block;
            return value;
        }
        boolean contains(Location location) {
            if (location.getWorld() != world) return false;
            Point p = new Point(location.getBlockX(), location.getBlockY(), location.getBlockZ());
            for (Point c : cells) if (within(p, c, new Point(c.x+width+1, c.y+height+1, c.z+depth+1))) return true;
            return false;
        }
        boolean containsCell(int index, Location location) {
            if (location.getWorld() != world || index < 0 || index >= cells.size()) return false;
            Point c = cells.get(index), p = new Point(location.getBlockX(), location.getBlockY(), location.getBlockZ());
            return within(p, c, new Point(c.x+width+1, c.y+height+1, c.z+depth+1));
        }
        boolean owned(Player player) {
            String prefix = "rl_"+run.substring(0,6)+"_";
            if (!player.getName().startsWith(prefix)) return false;
            try { int index = Integer.parseInt(player.getName().substring(prefix.length())); return index >= 0 && index < agents && player.getName().equals(prefix+index); } catch (Exception ignored) { return false; }
        }
        Location position(Point cell, Point local) { return new Location(world, cell.x+1+local.x+0.5, cell.y+1+local.y, cell.z+1+local.z+0.5); }
        int cellIndex(int agent) { return paired ? agent / 2 : cells.size()==1 ? 0 : agent; }
        int agentIndex(Player player) { return Integer.parseInt(player.getName().substring(player.getName().lastIndexOf('_') + 1)); }
        Player agent(int index) { return Bukkit.getPlayerExact("rl_" + run.substring(0, 6) + "_" + index); }
        Location spawn(int agent) {
            Point local = paired && agent % 2 == 1 ? new Point(spawn.x, spawn.y, depth - 1 - spawn.z) : spawn;
            return position(cells.get(cellIndex(agent)), local);
        }
        boolean pairedAttack(Player attacker, Player victim) {
            if (!released || attacker == null || !owned(attacker) || !owned(victim)) return false;
            int index = agentIndex(attacker);
            return (index ^ 1) == agentIndex(victim) &&
                containsCell(cellIndex(index), attacker.getLocation()) &&
                containsCell(cellIndex(index), victim.getLocation());
        }
        void checkPlayers() { for (Player player : world.getPlayers()) if (contains(player.getLocation()) && !viewer.test(player) && !owned(player)) throw new IllegalArgumentException("Another player occupies the arena bounds"); }
    }
    private void result(String request, String error) {
        if (error == null) plugin.getLogger().info("RLCRAFT_ARENA_OK " + request);
        else plugin.getLogger().warning("RLCRAFT_ARENA_ERROR " + request + " " + error.replace('\n',' ').replace('\r',' '));
    }
    private void syncRegionBlocks(Plan plan, Point cell, Player player, boolean restore) {
        int sent = 0;
        for (Region region : plan.regions) {
            for (int y=region.from.y; y<=region.to.y && sent<512; y++)
                for (int z=region.from.z; z<=region.to.z && sent<512; z++)
                    for (int x=region.from.x; x<=region.to.x && sent<512; x++) {
                        org.bukkit.block.Block block = plan.world.getBlockAt(cell.x+1+x, cell.y+1+y, cell.z+1+z);
                        // A capped resync can stop before a later, overlapping bank or pier.
                        Material expected = plan.practice ? plan.at(new Point(x,y,z)) : region.block;
                        if (restore && block.getType()!=expected) block.setType(expected,false);
                        player.sendBlockChange(block.getLocation(),block.getBlockData());
                        sent++;
                    }
        }
    }
    boolean command(CommandSender sender, String[] args) {
        if (!(sender instanceof ConsoleCommandSender)) { sender.sendMessage("Training arenas are console-only."); return true; }
        if (args.length == 2 && args[0].equals("cancel") && args[1].matches("[a-f0-9-]{36}")) { cancel(args[1]); return true; }
        if (args.length != 3 || !args[0].matches("[a-f0-9-]{36}") || !args[1].matches("[a-f0-9-]{36}")) return false;
        try {
            if (args[2].length() > 49152 || jobs.containsKey(args[1])) throw new IllegalArgumentException("Arena request too large or already running");
            YamlConfiguration payload = new YamlConfiguration();
            payload.loadFromString(new String(Base64.getUrlDecoder().decode(args[2]), StandardCharsets.UTF_8));
            Plan plan = new Plan(args[1], payload); plan.checkPlayers();
            courses.clear(args[1]);
            ready.remove(args[1]);
            Job job = new Job(args[0], plan); jobs.put(args[1], job); job.start();
        } catch (Exception error) { result(args[0], String.valueOf(error.getMessage())); }
        return true;
    }
    boolean spawn(CommandSender sender, String[] args) {
        if (!(sender instanceof ConsoleCommandSender)) { sender.sendMessage("Arena spawning is console-only."); return true; }
        if (args.length != 4 || !args[0].matches("[a-f0-9-]{36}") || !args[1].matches("[a-f0-9-]{36}")) return false;
        try {
            Plan plan = ready.get(args[1]);
            int index = integer(Integer.valueOf(args[3]), 0, 127);
            Player player = Bukkit.getPlayerExact(args[2]);
            if (plan == null || index >= plan.agents || player == null || viewer.test(player) || !player.getName().equals("rl_"+plan.run.substring(0,6)+"_"+index)) throw new IllegalArgumentException("Unowned agent or arena not ready");
            Location spawn = plan.spawn(index);
            if (!plan.world.getBlockAt(spawn).isPassable() || !plan.world.getBlockAt(spawn.clone().add(0,1,0)).isPassable()) throw new IllegalArgumentException("Arena spawn is now obstructed");
            Point cell = plan.cells.get(plan.cellIndex(index));
            // A late dig packet from the previous trial can remove a target
            // after the arena build acknowledged completion. Restore this
            // agent's region blocks at the final spawn boundary as well.
            syncRegionBlocks(plan,cell,player,true);
            player.setFallDistance(0);
            if (!player.teleport(spawn)) throw new IllegalArgumentException("Arena teleport rejected");
            // A rebuild can leave an already-loaded client chunk showing the
            // previous trial's mined blocks. Explicitly resync the small arena
            // regions after teleport, when the client has its destination chunk.
            Bukkit.getScheduler().runTaskLater(plugin, () -> {
                if (!player.isOnline() || !plan.owned(player) || !plan.containsCell(plan.cellIndex(index), player.getLocation())) return;
                syncRegionBlocks(plan,cell,player,false);
            }, 2L);
            result(args[0], null);
        } catch (Exception error) { result(args[0], String.valueOf(error.getMessage())); }
        return true;
    }
    boolean status(CommandSender sender, String[] args) {
        if (!(sender instanceof ConsoleCommandSender)) return true;
        if ((args.length != 2 && args.length != 3) || !args[0].matches("[a-f0-9-]{36}") || !args[1].matches("[a-f0-9-]{36}")) return false;
        Plan plan = ready.get(args[1]);
        if (plan == null) { plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + args[0] + " Arena not ready"); return true; }
        if (args.length == 3 && args[2].startsWith("course:")) {
            try {
                String[] fields = args[2].split(":");
                int i = integer(Integer.valueOf(fields[1]),0,7);
                Player player = plan.agent(i);
                if (player==null || plan.combat || !plan.owned(player) || viewer.test(player) ||
                    plan.width!=21 || plan.depth!=21 || plan.height!=10 || plan.cells.size()!=plan.agents)
                    throw new IllegalArgumentException("Invalid expedition participant");
                Point cell = plan.cells.get(i);
                courses.step(plan.run,player,plan.world,cell.x+1,cell.y+1,cell.z+1,fields[2],fields[3].equals("1"));
                publishCombatStatus(plan,args[0],Bukkit.getCurrentTick());
            } catch(RuntimeException error) {
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR "+args[0]+" "+error.getMessage());
            }
            return true;
        }
        if (args.length == 3 && args[2].startsWith("event:")) {
            try {
                String[] fields = args[2].split(":");
                int i = integer(Integer.valueOf(fields[1]), 0, plan.cells.size()-1);
                Player player = plan.agent(i);
                if (plan.combat || player == null || !plan.owned(player) || !plan.containsCell(i,player.getLocation()))
                    throw new IllegalArgumentException("Missing arena participant");
                switch(fields[2]) {
                    case "hunger" -> { player.setSaturation(0); player.setFoodLevel(10); }
                    case "fire" -> player.setFireTicks(100);
                    case "water" -> {
                        org.bukkit.block.Block head = player.getEyeLocation().getBlock();
                        if (!head.getType().isAir()) throw new IllegalArgumentException("Head obstructed");
                        head.setType(org.bukkit.Material.WATER,false);
                        player.setRemainingAir(60);
                    }
                    case "obstruction" -> {
                        org.bukkit.block.Block target=plan.world.getBlockAt(plan.position(plan.cells.get(i),new Point(7,1,8)));
                        org.bukkit.block.Block replacement=target.getRelative(1,0,0);
                        if (target.getType()!=org.bukkit.Material.OAK_LOG || !replacement.getType().isAir())
                            throw new IllegalArgumentException("Target unavailable");
                        target.setType(org.bukkit.Material.AIR,false);
                        replacement.setType(org.bukkit.Material.OAK_LOG,false);
                    }
                    case "hostile" -> {
                        if (!plan.mobIds.get(i).isEmpty()) throw new IllegalArgumentException("Encounter already active");
                        plan.world.setTime(18000L);
                        Location at=player.getLocation().clone().add(player.getLocation().getDirection().setY(0).normalize().multiply(3));
                        if (!plan.containsCell(i,at) || !at.getBlock().isPassable()) at=plan.position(plan.cells.get(i),new Point(6,0,6));
                        Zombie mob=plan.world.spawn(at,Zombie.class);
                        mob.setAdult(); mob.setTarget(player); mob.setRemoveWhenFarAway(false);
                        mob.addScoreboardTag("rlcraft.arena."+plan.run);
                        plan.mobIds.get(i).add(mob.getUniqueId());
                        trackedMobs.put(mob.getUniqueId(),plan.run);
                    }
                    case "safe" -> {
                        // Only retire a pursuer after verified separation within this cell.
                        for(UUID id:plan.mobIds.get(i)) {
                            Entity mob=Bukkit.getEntity(id);
                            if(mob!=null && mob.getLocation().distanceSquared(player.getLocation())>=64) mob.remove();
                        }
                    }
                    default -> throw new IllegalArgumentException("Unknown event");
                }
                publishCombatStatus(plan,args[0],Bukkit.getCurrentTick());
            } catch(RuntimeException error){
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR "+args[0]+" "+error.getMessage());
            }
            return true;
        }
        if (args.length == 3 && args[2].startsWith("stream:")) {
            try {
                if (!plan.combat || !plan.released || !args[2].matches("stream:[0-9]{4,5}:[a-f0-9]{32}"))
                    throw new IllegalArgumentException("Combat tick stream is unavailable");
                String[] fields = args[2].split(":");
                int port = integer(Integer.valueOf(fields[1]), 1024, 65535);
                if (combatChannel == null) {
                    combatChannel = DatagramChannel.open();
                    combatChannel.bind(new InetSocketAddress("127.0.0.1", 0));
                    combatChannel.configureBlocking(false);
                }
                combatStreams.put(args[1], new CombatStream(plan, new InetSocketAddress("127.0.0.1", port), fields[2]));
                publishCombatStatus(plan, args[0], Bukkit.getCurrentTick());
            } catch (IOException | IllegalArgumentException error) {
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + args[0] + " " + error.getMessage());
            }
            return true;
        }
        if (args.length == 3 && args[2].startsWith("tick:")) {
            try {
                if (!plan.combat || !plan.released || combatSteps.containsKey(args[1]))
                    throw new IllegalArgumentException("Combat step is unavailable");
                int now = Bukkit.getCurrentTick();
                int requested = Integer.parseInt(args[2].substring(5));
                if (requested < 0 || requested > now + 400)
                    throw new IllegalArgumentException("Combat tick is out of bounds");
                combatSteps.put(args[1], new CombatStep(plan, args[0], Math.max(now + 1, requested)));
            } catch (IllegalArgumentException error) {
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + args[0] + " " + error.getMessage());
            }
            return true;
        }
        if (args.length == 3) {
            if (!plan.combat || plan.released) {
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + args[0] + " No combat trial is awaiting release");
                return true;
            }
            if (args[2].equals("release")) {
                for (Set<UUID> cell : plan.mobIds) for (UUID id : cell) {
                    if (Bukkit.getEntity(id) instanceof LivingEntity mob) {
                        mob.setInvulnerable(false);
                        mob.setAI(true);
                    }
                }
                plan.released = true;
            } else {
                try {
                    if (plan.paired) throw new IllegalArgumentException("Paired combat has no mobs to respawn");
                    int index = integer(Integer.valueOf(args[2]), 0, plan.cells.size()-1);
                    for (UUID id : plan.mobIds.get(index)) {
                        trackedMobs.remove(id);
                        Entity entity = Bukkit.getEntity(id);
                        if (entity != null) entity.remove();
                    }
                    plan.mobIds.get(index).clear();
                    spawnMobs(plan, index);
                } catch (Exception error) {
                    plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + args[0] + " " + error.getMessage());
                    return true;
                }
            }
        }
        publishCombatStatus(plan, args[0], Bukkit.getCurrentTick());
        return true;
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void resolveCombatSteps(ServerTickEndEvent event) {
        if (combatSteps.isEmpty() && combatStreams.isEmpty()) return;
        int tick = Bukkit.getCurrentTick();
        Iterator<Map.Entry<String, CombatStep>> iterator = combatSteps.entrySet().iterator();
        while (iterator.hasNext()) {
            Map.Entry<String, CombatStep> entry = iterator.next();
            CombatStep step = entry.getValue();
            if (ready.get(entry.getKey()) != step.plan()) {
                plugin.getLogger().warning("RLCRAFT_ARENA_STATUS_ERROR " + step.request() + " Combat arena was replaced");
                iterator.remove();
            } else if (tick >= step.targetTick()) {
                publishCombatStatus(step.plan(), step.request(), tick);
                iterator.remove();
            }
        }
        Iterator<Map.Entry<String, CombatStream>> streams = combatStreams.entrySet().iterator();
        while (streams.hasNext()) {
            Map.Entry<String, CombatStream> entry = streams.next();
            CombatStream stream = entry.getValue();
            if (ready.get(entry.getKey()) != stream.plan()) {
                streams.remove();
                continue;
            }
            try {
                combatChannel.send(StandardCharsets.UTF_8.encode(stream.token() + " " +
                    combatStatusPayload(stream.plan(), tick)), stream.address());
            } catch (IOException error) {
                streams.remove();
                plugin.getLogger().warning("Combat tick stream closed: " + error.getMessage());
            }
        }
    }
    private String combatStatusPayload(Plan plan, int tick) {
        StringJoiner rows = new StringJoiner(";");
        for (int i=0; i<plan.kills.length; i++) {
            int alive=0;
            if (plan.paired) {
                Player opponent = plan.agent(i ^ 1);
                if (opponent != null && !opponent.isDead() && opponent.getHealth() > 0) alive = 1;
            } else {
                for (UUID id : plan.mobIds.get(i)) {
                    Entity entity = Bukkit.getEntity(id);
                    if (entity != null && entity.isValid() && !entity.isDead()) alive++;
                }
            }
            rows.add(alive + "," + plan.kills[i] + "," + plan.damage[i]);
        }
        return "tick=" + tick + " " + rows;
    }
    private void publishCombatStatus(Plan plan, String request, int tick) {
        plugin.getLogger().info("RLCRAFT_ARENA_STATUS_OK " + request + " " + combatStatusPayload(plan, tick));
    }
    private void spawnMobs(Plan plan, int index) {
        for (Mob mob : plan.mobs) for (int i=0; i<mob.count; i++) {
            Entity entity = plan.world.spawnEntity(plan.position(plan.cells.get(index), mob.position), mob.type);
            entity.addScoreboardTag("rlcraft.arena."+plan.run);
            if (plan.combat && entity instanceof LivingEntity living) {
                living.setRemoveWhenFarAway(false);
                living.setAI(false);
                living.setInvulnerable(true);
            }
            plan.mobIds.get(index).add(entity.getUniqueId());
            trackedMobs.put(entity.getUniqueId(), plan.run);
        }
    }
    private Player damagePlayer(Entity source) {
        if (source instanceof Projectile projectile && projectile.getShooter() instanceof Player shooter) return shooter;
        return source instanceof Player player ? player : null;
    }
    @EventHandler(priority=EventPriority.HIGHEST, ignoreCancelled=true)
    public void protectDuel(EntityDamageByEntityEvent event) {
        Player attacker = damagePlayer(event.getDamager());
        Player victim = event.getEntity() instanceof Player player ? player : null;
        for (Plan plan : ready.values()) {
            if (!plan.paired || !((attacker != null && plan.owned(attacker)) ||
                (victim != null && plan.owned(victim)))) continue;
            if (victim == null || !plan.pairedAttack(attacker, victim)) event.setCancelled(true);
            return;
        }
    }
    @EventHandler(priority=EventPriority.MONITOR)
    public void onDuelDeath(PlayerDeathEvent event) {
        Player victim = event.getEntity();
        Player killer = victim.getKiller();
        for (Plan plan : ready.values()) {
            if (plan.paired && plan.pairedAttack(killer, victim)) {
                plan.kills[plan.agentIndex(killer)]++;
                return;
            }
        }
    }
    @EventHandler(priority=EventPriority.MONITOR, ignoreCancelled=true)
    public void onCombatDamage(EntityDamageByEntityEvent event) {
        if (!(event.getEntity() instanceof LivingEntity target)) return;
        Player player = damagePlayer(event.getDamager());
        if (player == null) return;
        double amount = Math.max(0, Math.min(event.getFinalDamage(), target.getHealth()));
        if (target instanceof Player victim) {
            for (Plan plan : ready.values()) {
                if (plan.paired && plan.pairedAttack(player, victim)) {
                    plan.damage[plan.agentIndex(player)] += amount;
                    return;
                }
            }
            return;
        }
        Plan plan = ready.get(trackedMobs.get(target.getUniqueId()));
        if (plan == null || !plan.combat || !plan.released || !plan.owned(player)) return;
        int index = plan.agentIndex(player);
        if (index < plan.mobIds.size() && plan.mobIds.get(index).contains(target.getUniqueId())) plan.damage[index] += amount;
    }
    @EventHandler(priority=EventPriority.MONITOR, ignoreCancelled=true)
    public void onChildMob(CreatureSpawnEvent event) {
        if (event.getSpawnReason() != CreatureSpawnEvent.SpawnReason.SLIME_SPLIT) return;
        for (Plan plan : ready.values()) {
            if (!plan.combat || !plan.released) continue;
            for (int index=0; index<plan.cells.size(); index++) {
                if (!plan.containsCell(index, event.getLocation())) continue;
                event.getEntity().setRemoveWhenFarAway(false);
                plan.mobIds.get(index).add(event.getEntity().getUniqueId());
                trackedMobs.put(event.getEntity().getUniqueId(), plan.run);
                return;
            }
        }
    }
    @EventHandler(priority=EventPriority.MONITOR, ignoreCancelled=true)
    public void onMobDeath(EntityDeathEvent event) {
        String run = trackedMobs.remove(event.getEntity().getUniqueId());
        if (run == null) return;
        Plan plan = ready.get(run);
        if (plan == null) return;
        Player killer = event.getEntity().getKiller();
        if (killer == null || !plan.owned(killer)) return;
        int index = Integer.parseInt(killer.getName().substring(killer.getName().lastIndexOf('_')+1));
        if (index < plan.cells.size() && plan.mobIds.get(index).contains(event.getEntity().getUniqueId())) plan.kills[index]++;
    }
    @EventHandler(priority=EventPriority.HIGHEST, ignoreCancelled=true)
    public void enforceMiningReach(BlockBreakEvent event) {
        Player player = event.getPlayer();
        for (Plan plan : ready.values()) {
            if (!plan.owned(player) || !plan.contains(event.getBlock().getLocation())) continue;
            // Use the server's current eye position, look direction, and block
            // collision shapes. Survival players can only break what their
            // crosshair reaches within 4.5 blocks.
            RayTraceResult hit = player.rayTraceBlocks(4.5);
            if (hit == null || hit.getHitBlock() == null || !hit.getHitBlock().equals(event.getBlock())) {
                event.setCancelled(true);
            } else {
                org.bukkit.block.Block broken = event.getBlock();
                Bukkit.getScheduler().runTask(plugin, () -> {
                    if (player.isOnline() && broken.getType().isAir())
                        player.sendBlockChange(broken.getLocation(), Material.AIR.createBlockData());
                });
            }
            return;
        }
    }
    void cancel(String run) { courses.clear(run); Job job = jobs.get(run); if (job != null) job.finish("Arena operation cancelled"); ready.remove(run); trackedMobs.entrySet().removeIf(entry -> entry.getValue().equals(run)); }
    void close() {
        for (String run : new ArrayList<>(jobs.keySet())) cancel(run);
        courses.clear(null);
        ready.clear();
        combatStreams.clear();
        if (combatChannel != null) try { combatChannel.close(); } catch (IOException ignored) {}
    }
    @EventHandler(priority=EventPriority.HIGHEST, ignoreCancelled=true)
    public void freeze(PlayerMoveEvent event) {
        if (event instanceof PlayerTeleportEvent) return;
        for (Job job : jobs.values()) if (job.protectedPlayers.containsKey(event.getPlayer().getUniqueId())) {
            Location from = event.getFrom().clone();
            if (event.getTo() != null) { from.setYaw(event.getTo().getYaw()); from.setPitch(event.getTo().getPitch()); }
            event.setTo(from); return;
        }
    }
    private final class Job {
        final String request; final Plan plan; final List<Point> chunks = new ArrayList<>(); final List<Point> held = new ArrayList<>();
        final Map<UUID, Boolean> protectedPlayers = new HashMap<>();
        BukkitTask task, deadline; int cursor = 0;
        Job(String request, Plan plan) {
            this.request=request; this.plan=plan;
            Set<String> seen = new HashSet<>();
            for (Point c : plan.cells) for (int x=c.x>>4; x<=(c.x+plan.width+1)>>4; x++) for (int z=c.z>>4; z<=(c.z+plan.depth+1)>>4; z++) if (seen.add(x+":"+z)) chunks.add(new Point(x,0,z));
        }
        boolean active() { return jobs.get(plan.run)==this; }
        String ticket(Point chunk) { return plan.world.getUID()+":"+chunk.x+":"+chunk.z; }
        void start() { deadline=Bukkit.getScheduler().runTaskLater(plugin, () -> finish("Arena preparation exceeded 300 seconds"), 6000L); preload(0); }
        void preload(int index) {
            if (!active()) return;
            if (index == chunks.size()) {
                try {
                    plan.checkPlayers();
                    for (Player player : plan.world.getPlayers()) if (plan.owned(player) && !viewer.test(player) && !player.isDead()) {
                        protectedPlayers.put(player.getUniqueId(), player.isInvulnerable()); player.setInvulnerable(true);
                        int agent = Integer.parseInt(player.getName().substring(player.getName().lastIndexOf('_')+1));
                        Location location = plan.spawn(agent);
                        plan.world.getBlockAt(location).setType(Material.AIR, false);
                        plan.world.getBlockAt(location.clone().add(0,1,0)).setType(Material.AIR, false);
                        plan.world.getBlockAt(location.clone().add(0,-1,0)).setType(plan.spawn.y==0 ? plan.floor : plan.at(new Point(plan.spawn.x,plan.spawn.y-1,plan.spawn.z)), false);
                        if (!player.teleport(location) &&
                            (player.getWorld() != location.getWorld() || player.getLocation().distanceSquared(location) > 0.64))
                            throw new IllegalArgumentException("Agent holding teleport rejected for " + player.getName());
                    }
                    trackedMobs.entrySet().removeIf(entry -> entry.getValue().equals(plan.run));
                    for (Entity entity : plan.world.getEntities()) if (!(entity instanceof Player) && plan.contains(entity.getLocation())) entity.remove();
                    task=Bukkit.getScheduler().runTaskTimer(plugin, this::step, 1L, 1L);
                } catch (Exception error) { finish(String.valueOf(error.getMessage())); }
                return;
            }
            Point chunk = chunks.get(index);
            plan.world.getChunkAtAsync(chunk.x, chunk.z, true).whenComplete((loaded,error) -> {
                if (!plugin.isEnabled()) return;
                Bukkit.getScheduler().runTask(plugin, () -> {
                    if (!active()) return;
                    if (error != null) { finish("Arena chunk load failed: "+error.getMessage()); return; }
                    String key=ticket(chunk);
                    if (!tickets.containsKey(key)) plan.world.addPluginChunkTicket(chunk.x, chunk.z, plugin);
                    tickets.put(key,tickets.getOrDefault(key,0)+1); held.add(chunk); preload(index+1);
                });
            });
        }
        void step() {
            if (!active()) return;
            try {
                plan.checkPlayers();
                int volume=(plan.width+2)*(plan.depth+2)*(plan.height+2), total=volume*plan.cells.size();
                int changed=0;
                for (int visited=0; visited<4096 && changed<512 && cursor<total; visited++,cursor++) {
                    Point c=plan.cells.get(cursor/volume); int offset=cursor%volume;
                    int x=offset%(plan.width+2), z=(offset/(plan.width+2))%(plan.depth+2), y=offset/((plan.width+2)*(plan.depth+2));
                    Material block = y==0 ? plan.floor : y==plan.height+1 ? plan.roof : x==0 || x==plan.width+1 || z==0 || z==plan.depth+1 ? plan.walls : plan.at(new Point(x-1,y-1,z-1));
                    org.bukkit.block.Block target = plan.world.getBlockAt(c.x+x,c.y+y,c.z+z);
                    if (target.getType() != block || (plan.practice && (block == Material.FURNACE || block == Material.WATER || block == Material.OAK_FENCE_GATE || block == Material.OAK_DOOR || block == Material.OAK_TRAPDOOR || block == Material.LEVER || block == Material.STONE_BUTTON))) {
                        if (block==Material.FURNACE && target.getType()==block) target.setType(Material.AIR,false);
                        target.setBlockData(block.createBlockData(),false); changed++;
                    }
                    if (plan.practice && block == Material.OAK_DOOR && target.getBlockData() instanceof org.bukkit.block.data.Bisected door) {
                        door.setHalf(target.getRelative(0,-1,0).getType()==block ? org.bukkit.block.data.Bisected.Half.TOP : org.bukkit.block.data.Bisected.Half.BOTTOM);
                        target.setBlockData(door,false);
                    }
                    if (target.getState() instanceof Container) {
                        Container empty = (Container)target.getState(); empty.getSnapshotInventory().clear(); empty.update(true,false);
                    }
                }
                if (cursor == total) {
                    // Barrier roofs admit skylight; keep daylight-sensitive opponents alive.
                    if (!plan.mobs.isEmpty()) plan.world.setTime(18000L);
                    for (int cellIndex=0; cellIndex<plan.cells.size(); cellIndex++) {
                        Point c=plan.cells.get(cellIndex);
                        for (Stock stock : plan.stocks) {
                            Container container=(Container)plan.world.getBlockAt(plan.position(c,stock.position)).getState();
                            container.getSnapshotInventory().clear();
                            for (Map.Entry<Integer,ItemStack> item : stock.items.entrySet()) container.getSnapshotInventory().setItem(item.getKey(),item.getValue().clone());
                            container.update(true,false);
                        }
                        for (Drop drop : plan.drops) {
                            org.bukkit.entity.Item item = plan.world.dropItem(plan.position(c,drop.position),drop.item.clone());
                            item.setVelocity(new org.bukkit.util.Vector());
                            item.setPickupDelay(0);
                        }
                        spawnMobs(plan, cellIndex);
                    }
                    ready.put(plan.run,plan); finish(null);
                }
            } catch (Exception error) { finish(String.valueOf(error.getMessage())); }
        }
        void finish(String error) {
            if (!active()) return;
            jobs.remove(plan.run); if (task!=null) task.cancel(); if (deadline!=null) deadline.cancel();
            for (Map.Entry<UUID,Boolean> entry : protectedPlayers.entrySet()) { Player player=Bukkit.getPlayer(entry.getKey()); if (player!=null && !viewer.test(player)) { player.setInvulnerable(entry.getValue()); player.setFallDistance(0); } }
            for (Point chunk : held) {
                String key=ticket(chunk); int count=tickets.getOrDefault(key,1)-1;
                if (count<=0) { tickets.remove(key); plan.world.removePluginChunkTicket(chunk.x,chunk.z,plugin); } else tickets.put(key,count);
            }
            result(request,error);
        }
    }
}
