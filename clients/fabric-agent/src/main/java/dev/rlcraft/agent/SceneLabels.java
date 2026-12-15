package dev.rlcraft.agent;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.util.*;
import net.minecraft.client.MinecraftClient;
import net.minecraft.client.render.Camera;
import net.minecraft.entity.Entity;
import net.minecraft.entity.ItemEntity;
import net.minecraft.entity.LivingEntity;
import net.minecraft.entity.mob.HostileEntity;
import net.minecraft.entity.passive.PassiveEntity;
import net.minecraft.util.hit.BlockHitResult;
import net.minecraft.util.hit.HitResult;
import net.minecraft.util.math.*;
import net.minecraft.util.registry.Registry;
import net.minecraft.world.RaycastContext;

/** Instrumented collection only. Never send annotation values to the policy. */
public final class SceneLabels {
    private static Matrix4f inverse;
    private static Vec3d origin;
    private static float delta;
    private static long lastMask;

    public static void view(Camera camera, Matrix4f model, Matrix4f projection, float tickDelta) {
        if (AgentClient.INSTANCE == null || !AgentClient.INSTANCE.collectingLabels()) return;
        Matrix4f transform = projection.copy();
        transform.multiply(model);
        inverse = transform.invert() ? transform : null;
        origin = camera.getPos();
        delta = tickDelta;
    }

    // Entries 0..4 also accept legacy manually labelled data.
    static int blockClass(String key) {
        if (key.equals("fire") || key.equals("soul_fire") || key.contains("lava") || key.contains("campfire")
            || key.equals("magma_block") || key.equals("cactus")) return 11;
        if (key.equals("water") || key.equals("bubble_column")) return 6;
        if (key.endsWith("_ore") || key.equals("ancient_debris") || key.contains("raw_")) return 3;
        if (key.endsWith("_log") || key.endsWith("_leaves") || key.endsWith("_planks") || key.endsWith("_wood")
            || key.endsWith("_stem")) return 5;
        if (key.contains("chest") || key.contains("furnace") || key.endsWith("_table") || key.endsWith("barrel")
            || key.contains("brewing_stand") || key.contains("anvil")) return 9;
        if (key.contains("portal") || key.contains("bricks") || key.contains("spawner") || key.endsWith("_door")
            || key.equals("bookshelf") || key.contains("glass")) return 12;
        if (key.contains("dirt") || key.contains("sand") || key.contains("grass") || key.contains("stone")
            || key.equals("gravel") || key.equals("netherrack") || key.contains("snow") || key.equals("deepslate")) return 4;
        return 2;
    }

    static int entityClass(Entity entity) {
        if (entity instanceof ItemEntity) return 10;
        if (entity instanceof HostileEntity) return 8;
        if (entity instanceof PassiveEntity) return 7;
        return 1;
    }

    private record ObjectBox(Box box, int category) {}
    public static JsonObject mask(MinecraftClient c, long sequence, long now) {
        if (inverse == null || now-lastMask < 450 || c.currentScreen != null || c.getOverlay()!=null
            || !c.options.hudHidden || !c.options.getPerspective().isFirstPerson()) return null;
        lastMask = now;
        var boxes = new ArrayList<ObjectBox>();
        for (Entity entity : c.world.getEntities()) {
            if (entity==c.player || entity.isInvisibleTo(c.player) || entity.squaredDistanceTo(origin)>1156) continue;
            if (!(entity instanceof LivingEntity || entity instanceof ItemEntity)) continue;
            boxes.add(new ObjectBox(entity.getBoundingBox().offset(entity.getLerpedPos(delta).subtract(entity.getPos())),entityClass(entity)));
        }
        byte[] pixels = new byte[64*48];
        for (int y=0;y<48;y++) for(int x=0;x<64;x++) {
            Vector4f point = new Vector4f((x+.5f)/32-1,1-(y+.5f)/24,0,1);
            point.transform(inverse);
            Vec3d ray = new Vec3d(point.getX(),point.getY(),point.getZ()).normalize();
            Vec3d end = origin.add(ray.multiply(32));
            BlockHitResult hit = c.world.raycast(new RaycastContext(origin,end,
                RaycastContext.ShapeType.OUTLINE,RaycastContext.FluidHandling.ANY,c.player));
            int label = 0;
            if (hit.getType() == HitResult.Type.BLOCK) {
                end = hit.getPos();
                label = blockClass(Registry.BLOCK.getId(c.world.getBlockState(hit.getBlockPos()).getBlock()).getPath());
            }
            for(ObjectBox object: boxes) {
                var intersection = object.box().raycast(origin,end);
                if (intersection.isPresent()) { end = intersection.get(); label = object.category(); }
            }
            pixels[y*64+x] = (byte)label;
        }
        JsonObject result = new JsonObject();
        result.addProperty("sequence",sequence);
        result.addProperty("data",Base64.getEncoder().encodeToString(pixels));
        result.addProperty("source","fabric-raycast-v1");
        return result;
    }

    static JsonObject blocks(MinecraftClient c, int radius) {
        JsonArray blocks = new JsonArray();
        BlockPos center = c.player.getBlockPos();
        for(BlockPos p:BlockPos.iterate(center.add(-radius,-radius,-radius),center.add(radius,radius,radius))) {
            if(!c.world.isChunkLoaded(p) || c.world.isOutOfHeightLimit(p)) continue;
            var state=c.world.getBlockState(p);
            JsonObject row = new JsonObject();
            row.addProperty("loaded",true);
            row.addProperty("name",Registry.BLOCK.getId(state.getBlock()).getPath());
            row.add("position",AgentClient.vector(p.getX(),p.getY(),p.getZ()));
            JsonArray shapes=new JsonArray();
            for(Box box : state.getCollisionShape(c.world,p).getBoundingBoxes()) {
                JsonArray bounds=new JsonArray();
                for(double n:new double[]{box.minX,box.minY,box.minZ,box.maxX,box.maxY,box.maxZ})bounds.add(n);
                shapes.add(bounds);
            }
            row.add("shapes",shapes);
            blocks.add(row);
        }
        JsonObject result=new JsonObject();result.add("blocks",blocks);
        return result;
    }

    static JsonObject entities(MinecraftClient c, int limit) {
        ArrayList<Entity> visible=new ArrayList<>();
        Vec3d eye=c.player.getEyePos();
        for(Entity e:c.world.getEntities()){
            if(e==c.player || e.isInvisibleTo(c.player) || e.squaredDistanceTo(c.player)>1024)continue;
            Vec3d target=e.getBoundingBox().getCenter();
            if(c.player.getRotationVec(1).dotProduct(target.subtract(eye))<=0)continue;
            if(c.world.raycast(new RaycastContext(eye,target,RaycastContext.ShapeType.COLLIDER,
                RaycastContext.FluidHandling.NONE,c.player)).getType()==HitResult.Type.MISS) visible.add(e);
        }
        visible.sort(Comparator.comparingDouble(e->e.squaredDistanceTo(c.player)));
        JsonArray entities=new JsonArray();
        for(Entity e:visible) {
            if(entities.size()>=limit) break;
            JsonObject row=new JsonObject();
            row.addProperty("id",e.getId());
            row.addProperty("name",Registry.ENTITY_TYPE.getId(e.getType()).getPath());
            row.add("position",AgentClient.vector(e.getX(),e.getY(),e.getZ()));
            Vec3d v=e.getVelocity();
            row.add("velocity",AgentClient.vector(v.x,v.y,v.z));
            row.addProperty("height",e.getHeight());
            row.addProperty("width",e.getWidth());
            entities.add(row);
        }
        JsonObject result=new JsonObject();result.add("entities",entities);
        return result;
    }
}
