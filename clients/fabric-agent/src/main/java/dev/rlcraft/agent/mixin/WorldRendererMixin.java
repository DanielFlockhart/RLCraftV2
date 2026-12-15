package dev.rlcraft.agent.mixin;
import dev.rlcraft.agent.SceneLabels;
import net.minecraft.client.render.*;
import net.minecraft.client.util.math.MatrixStack;
import net.minecraft.util.math.Matrix4f;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;
import org.spongepowered.asm.mixin.injection.Inject;
import org.spongepowered.asm.mixin.injection.callback.CallbackInfo;

@Mixin(WorldRenderer.class)
public abstract class WorldRendererMixin {
    @Inject(method="render", at=@At("HEAD"))
    private void sceneCamera(MatrixStack matrices, float delta, long limit, boolean outline,
        Camera camera, GameRenderer renderer, LightmapTextureManager light, Matrix4f projection, CallbackInfo ci) {
        SceneLabels.view(camera, matrices.peek().getPositionMatrix(), projection, delta);
    }
}
