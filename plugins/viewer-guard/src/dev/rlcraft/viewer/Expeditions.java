package dev.rlcraft.viewer;

import java.util.*;
import org.bukkit.*;
import org.bukkit.block.Block;
import org.bukkit.block.BlockFace;
import org.bukkit.block.data.type.EndPortalFrame;
import org.bukkit.entity.*;
import org.bukkit.event.*;
import org.bukkit.event.entity.*;
import org.bukkit.event.player.*;
import org.bukkit.inventory.EquipmentSlot;
import org.bukkit.plugin.java.JavaPlugin;

/** Controlled Phase 9 fixtures. Only the console-owned arena can request transitions.
 * A portal must be occupied in the source cell. The managed destination keeps the
 * same player and inventory without creating uncontrolled vanilla portal links. */
final class Expeditions implements Listener {
    private final Map<UUID, Cell> players = new HashMap<>();
    Expeditions(JavaPlugin plugin) {
        Bukkit.getPluginManager().registerEvents(this,plugin);
    }
    void clear(String run) {
        players.values().removeIf(c -> {
            if (run!=null && !c.run.equals(run)) return false;
            if(c.dragon!=null && c.dragon.isValid()) c.dragon.remove();
            if(c.signal!=null && c.signal.isValid()) c.signal.remove();
            return true;
        });
    }
    private static void require(boolean present,String error) {
        if(!present) throw new IllegalArgumentException(error);
    }
    private static final class Cell {
        final String run;
        final int x,y,z,sign;
        World world;
        EnderDragon dragon;
        EnderSignal signal;
        boolean defeated, stronghold;
        int nextStrike;
        Cell(String run, World world,int x,int y,int z,boolean right){
            this.run=run;this.world=world;this.x=x;this.y=y;this.z=z;sign=right?1:-1;
        }
        boolean inside(Location pos) {
            return pos.getWorld()==world && pos.getBlockX()>=x && pos.getBlockX()<x+21 &&
                pos.getBlockY()>=y && pos.getBlockY()<y+10 && pos.getBlockZ()>=z && pos.getBlockZ()<z+21;
        }
        Block block(int a,int b,int h) {return world.getBlockAt(x+a,y+h,z+b);}
        void put(int a,int b,int h,Material m) {block(a,b,h).setType(m,false);}
        Location point(int a,int b,int h) {return block(a,b,h).getLocation().add(.5,0,.5);}
        void netherFrame(boolean active) {
            for(int a=9;a<=12;a++)for(int h=0;h<=4;h++){
                boolean edge=a==9||a==12||h==0||h==4;
                if(!active && h==0 && a==10)continue;
                if(edge)put(a,10,h,Material.OBSIDIAN);
                else if(active)put(a,10,h,Material.NETHER_PORTAL);
            }
        }
        void frame(int a,int b,BlockFace face,boolean eye) {
            EndPortalFrame f=(EndPortalFrame)Material.END_PORTAL_FRAME.createBlockData();
            f.setFacing(face);f.setEye(eye);block(a,b,0).setBlockData(f,false);
        }
        void stronghold(){
            stronghold=true;
            int side=10+5*sign;
            for(int i=-1;i<=1;i++){
                put(side+i,13,-1,Material.STONE_BRICKS);
                put(side+i,12,2,Material.MOSSY_STONE_BRICKS);
                frame(10+i,7,BlockFace.SOUTH,true);
                frame(10+i,11,BlockFace.NORTH,i!=0);
                frame(8,9+i,BlockFace.EAST,true);
                frame(12,9+i,BlockFace.WEST,true);
            }
        }
        void fountain(){
            // Direct End exit contact starts the vanilla credits before Paper
            // delivers a cancellable portal event. Cover the trigger and verify
            // the player's position on its walkable surface instead.
            for(int i=9;i<=11;i++)for(int j=5;j<=7;j++){
                put(i,j,-1,Material.END_PORTAL);
                put(i,j,0,Material.SMOOTH_STONE_SLAB);
            }
        }
        void travel(Player p, World.Environment from, World.Environment to,Material portal){
            require(world.getEnvironment()==from,"Unexpected source dimension");
            Location feet=p.getLocation();
            boolean contact=from==World.Environment.THE_END
                ? feet.getBlock().getType()==Material.SMOOTH_STONE_SLAB &&
                  feet.getBlock().getRelative(BlockFace.DOWN).getType()==portal
                : feet.getBlock().getType()==portal || feet.clone().add(0,1,0).getBlock().getType()==portal;
            require(contact,"Missing server portal contact");
            World destination=Bukkit.getWorlds().stream().filter(w->w.getEnvironment()==to).findFirst().orElseThrow();
            for(Player other:destination.getPlayers()){
                Location q=other.getLocation();
                require(q.getX()<x-1 || q.getX()>=x+22 || q.getZ()<z-1 || q.getZ()>=z+22 ||
                        q.getY()<y-1 || q.getY()>=y+11,"Occupied expedition destination");
            }
            world=destination;
            Material floor=to==World.Environment.NETHER?Material.NETHERRACK:
                to==World.Environment.THE_END?Material.END_STONE:Material.STONE;
            for(int a=-1;a<=21;a++)for(int b=-1;b<=21;b++)for(int h=-1;h<=10;h++){
                Material m=h<0?floor:a<0||a>20||b<0||b>20||h==10?Material.BARRIER:Material.AIR;
                if(block(a,b,h).getType()!=m)put(a,b,h,m);
            }
            require(p.teleport(point(10,16,0)) && inside(p.getLocation()),"Missing destination arrival");
        }
    }
    @EventHandler(priority=EventPriority.HIGHEST)
    public void portal(PlayerPortalEvent e) {
        Cell c=players.get(e.getPlayer().getUniqueId());
        if(c!=null && c.inside(e.getFrom()))e.setCancelled(true);
    }
    @EventHandler(priority=EventPriority.HIGHEST)
    public void eye(PlayerInteractEvent event) {
        Player p=event.getPlayer(); Cell c=players.get(p.getUniqueId());
        if(c==null || !c.stronghold || c.signal!=null || !c.inside(p.getLocation()) ||
           event.getHand()!=EquipmentSlot.HAND || event.getMaterial()!=Material.ENDER_EYE ||
           event.getAction()!=org.bukkit.event.block.Action.RIGHT_CLICK_AIR) return;
        event.setCancelled(true);
        EnderSignal eye=c.world.spawn(p.getEyeLocation(),EnderSignal.class);
        eye.setTargetLocation(c.point(10+5*c.sign,13,2));eye.setDropItem(false);
        c.signal=eye;
        var hand=p.getInventory().getItemInMainHand();
        hand.setAmount(hand.getAmount()-1);
        p.getInventory().setItemInMainHand(hand);
    }
    // A stationary dragon has no reliable vanilla multipart hitbox. Score this
    // encounter from the owner's aimed sword swings, never a client kill claim.
    // Retire the fixture without advancing the world's vanilla dragon fight.
    @EventHandler(priority=EventPriority.HIGHEST,ignoreCancelled=true)
    public void strike(PlayerAnimationEvent event) {
        Player p=event.getPlayer();
        Cell c=players.get(p.getUniqueId());
        if(c==null || c.dragon==null || !c.dragon.isValid() || c.defeated ||
           event.getAnimationType()!=PlayerAnimationType.ARM_SWING || p.isDead() ||
           !c.inside(p.getLocation()) || !c.inside(c.dragon.getLocation()) ||
           p.getInventory().getItemInMainHand().getType()!=Material.DIAMOND_SWORD ||
           Bukkit.getCurrentTick()<c.nextStrike) return;
        Location eye=p.getEyeLocation();
        var delta=c.dragon.getLocation().add(0,1,0).toVector().subtract(eye.toVector());
        double distance=delta.length();
        if(distance>3.5 || distance<0.01 || eye.getDirection().dot(delta.normalize())<0.85 ||
           c.world.rayTraceBlocks(eye,delta,distance,FluidCollisionMode.NEVER,true)!=null) return;
        c.nextStrike=Bukkit.getCurrentTick()+13;
        if(c.dragon.getHealth()>6) c.dragon.setHealth(c.dragon.getHealth()-6);
        else {
            c.defeated=true;
            c.dragon.remove();
        }
    }
    void step(String run,Player p,World world,int x,int y,int z,String op,boolean right){
        require(x>=27001 && x<=27246 && (x-27001)%35==0 && y==97 && z==27001,"Invalid expedition bounds");
        Cell c=players.computeIfAbsent(p.getUniqueId(),id->new Cell(run,world,x,y,z,right));
        require(c.run.equals(run)&&c.inside(p.getLocation())&&!p.isDead(),"Player left the expedition");
        switch(op){
            case "deplete","obstruct" -> {
                for(int h=0;h<2;h++){
                    require(c.block(10,13,h).getType()==Material.OAK_LOG,"Resource already changed");
                    c.put(10,13,h,op.equals("deplete")?Material.AIR:Material.BEDROCK);
                    c.put(10+3*c.sign,9,h,Material.OAK_LOG);
                }
            }
            case "frame" -> c.netherFrame(false);
            case "nether" -> c.travel(p,World.Environment.NORMAL,World.Environment.NETHER,Material.NETHER_PORTAL);
            case "fortress" -> {
                require(c.world.getEnvironment()==World.Environment.NETHER,"Expected the Nether");
                c.netherFrame(true);
                int a=10+5*c.sign;
                for(int t=-1;t<=1;t++){
                    c.put(a+t,5,-1,Material.NETHER_BRICKS);
                    c.put(a+t,5,3,Material.NETHER_BRICKS);
                    if(t!=0)for(int h=0;h<3;h++)c.put(a+t,5,h,Material.NETHER_BRICKS);
                }
            }
            case "return" -> c.travel(p,World.Environment.NETHER,World.Environment.NORMAL,Material.NETHER_PORTAL);
            case "stronghold" -> c.stronghold();
            case "eye" -> require(c.signal!=null,"Missing eye launch");
            case "end" -> c.travel(p,World.Environment.NORMAL,World.Environment.THE_END,Material.END_PORTAL);
            case "dragon" -> {
                require(c.world.getEnvironment()==World.Environment.THE_END&&c.dragon==null,"Invalid dragon encounter");
                c.dragon=c.world.spawn(c.point(10,9,0),EnderDragon.class,d->{
                    d.setAI(false);d.setGravity(false);d.setHealth(12);d.setPersistent(false);
                });
            }
            case "kill" -> {
                require(c.defeated,"Missing verified dragon defeat");
                c.fountain();
            }
            case "fountain" -> c.fountain();
            case "exit" -> c.travel(p,World.Environment.THE_END,World.Environment.NORMAL,Material.END_PORTAL);
            default -> throw new IllegalArgumentException("Unknown expedition operation");
        }
    }
}
