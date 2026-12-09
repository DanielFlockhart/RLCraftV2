"""Extract pinned vanilla inventory assets and project textured item/player models.

No external dependencies; uses the prepared official Minecraft 1.18.1 client JAR.
"""
import base64
import json
import math
import sys
import struct
import zlib
import zipfile
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
JAR = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "data/fabric/minecraft/client-1.18.1.jar"
OUTPUT = ROOT / "apps/dashboard/public/minecraft/inventory"
OUTPUT.mkdir(parents=True, exist_ok=True)
SPAWN_COLORS = json.loads((ROOT / "scripts/minecraft-item-tints.json").read_text())["spawn_eggs"]


def tint_image(content, color, identifier):
    return (f'<defs><filter id="{identifier}" color-interpolation-filters="sRGB">'
            f'<feFlood flood-color="{color}" result="color"/><feComposite in="color" in2="SourceGraphic" operator="in"/>'
            f'<feBlend in2="SourceGraphic" mode="multiply"/></filter></defs><g filter="url(#{identifier})">{content}</g>')


def project(point, yaw, pitch, scale, center):
    x, y, z = point
    x, z = x * math.cos(yaw) + z * math.sin(yaw), -x * math.sin(yaw) + z * math.cos(yaw)
    y, z = y * math.cos(pitch) - z * math.sin(pitch), y * math.sin(pitch) + z * math.cos(pitch)
    return center[0] + x * scale, center[1] - y * scale, z


def quad_image(points, texture, crop, dimensions, opacity=1):
    a, b, c = points[:3]
    width, height = crop[2:]
    transform = [(b[0]-a[0])/width, (b[1]-a[1])/width, (c[0]-a[0])/height,
                 (c[1]-a[1])/height, a[0], a[1]]
    uri = "data:image/png;base64," + base64.b64encode(texture).decode()
    return (f'<g transform="matrix({" ".join(str(v) for v in transform)})" opacity="{opacity}">'
            f'<svg width="{width}" height="{height}" viewBox="{crop[0]} {crop[1]} {width} {height}">'
            f'<image width="{dimensions[0]}" height="{dimensions[1]}" href="{uri}"/></svg></g>')


def font_metrics(png, chars):
    # Read the original RGBA bitmap to preserve Minecraft's proportional advances.
    width, height, depth, color, *_ = struct.unpack(">IIBBBBB", png[16:29])
    if depth != 8 or color != 6:
        raise ValueError("Expected vanilla RGBA ASCII font")
    chunks = []
    cursor = 8
    while cursor < len(png):
        size = int.from_bytes(png[cursor:cursor+4], "big")
        if png[cursor+4:cursor+8] == b"IDAT":
            chunks.append(png[cursor+8:cursor+8+size])
        cursor += size + 12
    raw = zlib.decompress(b"".join(chunks))
    rows = []
    row_width = width * 4
    for y in range(height):
        start = y * (row_width + 1)
        mode, row = raw[start], bytearray(raw[start+1:start+1+row_width])
        previous = rows[-1] if rows else bytearray(row_width)
        for i in range(row_width):
            left = row[i-4] if i >= 4 else 0
            above, upper_left = previous[i], previous[i-4] if i >= 4 else 0
            prediction = left + above - upper_left
            paeth = min([left, above, upper_left], key=lambda value: abs(prediction-value))
            value = [0, left, above, (left+above)//2, paeth][mode]
            row[i] = (row[i] + value) % 256
        rows.append(row)
    metrics = {}
    for gy, line in enumerate(chars):
        for gx, character in enumerate(line):
            occupied = [x for x in range(8) if any(rows[gy*8+y][(gx*8+x)*4+3] for y in range(8))]
            metrics[character] = {"x": gx*8, "y": gy*8, "advance": max(occupied)+2 if occupied else 4}
    return metrics


def item_model(archive, path):
    """Resolve vanilla parent models, preserving child texture overrides."""
    path = path.removeprefix("minecraft:")
    if path.startswith("builtin/"):
        return {}
    model = json.loads(archive.read(f"assets/minecraft/models/{path}.json"))
    parent = item_model(archive, model["parent"]) if "parent" in model else {}
    return {**parent, **model,
            "textures": {**parent.get("textures", {}), **model.get("textures", {})},
            "display": {**parent.get("display", {}), **model.get("display", {})}}


def model_icon(archive, model, item):
    textures = model.get("textures", {})
    def texture_path(name):
        while name.startswith("#"):
            name = textures[name[1:]]
        return "assets/minecraft/textures/" + name.removeprefix("minecraft:") + ".png"
    layers = [textures[key] for key in sorted(textures) if key.startswith("layer")]
    if layers:
        # Flat generated items can have multiple layers (e.g. tipped arrows).
        images = []
        for index, layer in enumerate(layers):
            png = archive.read(texture_path(layer))
            uri = "data:image/png;base64," + base64.b64encode(png).decode()
            image = f'<image width="16" height="16" href="{uri}"/>'
            color = SPAWN_COLORS[item][index] if item in SPAWN_COLORS else "#385dc6" if index == 0 and item in ("potion", "splash_potion", "lingering_potion", "tipped_arrow") else None
            images.append(tint_image(image,color,"layer" + str(index)) if color else image)
        return "".join(images)
    gui = model.get("display", {}).get("gui", {})
    pitch, yaw, roll = map(math.radians, gui.get("rotation", [30, 225, 0]))
    scale = gui.get("scale", [.625] * 3)
    offset = gui.get("translation", [0, 0, 0])
    def point(vertex):
        transformed = project(tuple((v - 8) * s for v, s in zip(vertex, scale)), yaw, pitch, 1, (0, 0))
        x, y, z = transformed
        return (8 + offset[0] + x * math.cos(roll) - y * math.sin(roll),
                8 - offset[1] + x * math.sin(roll) + y * math.cos(roll), z)
    result = []
    for element in model.get("elements", []):
        x0, y0, z0 = element["from"]
        x1, y1, z1 = element["to"]
        # The vanilla GUI camera exposes the top, north and east faces.
        faces = {
            "up": ([(x0,y1,z0), (x1,y1,z0), (x0,y1,z1)], [x0,z0,x1,z1], 1),
            "north": ([(x1,y1,z0), (x0,y1,z0), (x1,y0,z0)], [16-x1,16-y1,16-x0,16-y0], .8),
            "east": ([(x1,y1,z1), (x1,y1,z0), (x1,y0,z1)], [16-z1,16-y1,16-z0,16-y0], .6),
        }
        for name, (vertices, default_uv, shade) in faces.items():
            face = element.get("faces", {}).get(name)
            if not face:
                continue
            u0,v0,u1,v1 = face.get("uv", default_uv)
            points = [point(v) for v in vertices]
            if u1 < u0:
                a,b,c = points
                points = [b,a,(b[0]+c[0]-a[0],b[1]+c[1]-a[1],b[2]+c[2]-a[2])]
                u0,u1 = u1,u0
            if v1 < v0:
                a,b,c = points
                points = [c,(b[0]+c[0]-a[0],b[1]+c[1]-a[1],b[2]+c[2]-a[2]),a]
                v0,v1 = v1,v0
            if u1 == u0 or v1 == v0:
                continue
            png = archive.read(texture_path(face["texture"]))
            width, height = struct.unpack(">II", png[16:24])
            crop = (u0*width/16, v0*height/16, (u1-u0)*width/16, (v1-v0)*height/16)
            content = quad_image(points, png, crop, (width,height))
            if "tintindex" in face:
                color = "#48b518" if item in ("grass_block", "grass", "tall_grass", "fern", "large_fern", "sugar_cane") else "#80a755" if item.endswith("_leaves") or item == "vine" else "#ffffff"
                content = tint_image(content,color,"face" + str(len(result)))
            if shade < 1:
                a,b,c = points
                d = (b[0]+c[0]-a[0], b[1]+c[1]-a[1])
                polygon = " ".join(f"{p[0]},{p[1]}" for p in [a,b,d,c])
                content += f'<polygon points="{polygon}" fill="black" opacity="{1-shade}"/>'
            result.append((sum(p[2] for p in points), content))
    if not result:
        raise ValueError("Item has no renderable model")
    return "".join(content for _, content in sorted(result, reverse=True))


def entity_item_icon(archive, item):
    """Project the bed/shield geometry with the original entity UV textures."""
    if item == "shield":
        texture = archive.read("assets/minecraft/textures/entity/shield_base_nopattern.png")
        # Vanilla shield plate: 12 x 22 x 1, UV origin (0, 0).
        return quad_image([(4,1,0),(12,3,0),(3,14,0)], texture, (1,1,12,22), (64,64))
    texture = archive.read("assets/minecraft/textures/entity/bed/" + item.removesuffix("_bed") + ".png")
    parts = []
    # Two vanilla 16 x 16 mattress halves, UV origin (0, 0).
    for z0, z1, top_v in [(-16,0,6), (0,16,28)]:
        for vertices, crop, shade in [
            ([(-8,6,z0),(8,6,z0),(-8,6,z1)], (6,top_v,16,16), 1),
            ([(8,6,z1),(8,6,z0),(8,0,z1)], (0,top_v,6,16), .7),
            ([(8,6,z0),(-8,6,z0),(8,0,z0)], (6,top_v-6,16,6), .8),
        ]:
            points = [project(p, math.radians(225), math.radians(30), .38, (8,7)) for p in vertices]
            parts.append((sum(p[2] for p in points), quad_image(points,texture,crop,(64,64),shade)))
    return "".join(content for _,content in sorted(parts, reverse=True))


def entity_block_icon(archive, item):
    # Entity-rendered blocks have no JSON elements. Use the actual entity UVs.
    if item.endswith("_shulker_box") or item == "shulker_box":
        color = item.removesuffix("_shulker_box")
        suffix = "" if item == "shulker_box" else "_" + color
        path = "entity/shulker/shulker" + suffix
        pieces = [((-8,0,-8,8,8,8),(16,44,16,16),(0,44,16,16),(16,28,16,16)),
                  ((-8,8,-8,8,16,8),(16,16,16,12),(0,16,16,12),(16,0,16,16))]
    elif item in ("chest", "trapped_chest", "ender_chest"):
        kind = {"chest":"normal", "trapped_chest":"trapped", "ender_chest":"ender"}[item]
        path = "entity/chest/" + kind
        pieces = [((-7,0,-7,7,10,7),(14,33,14,10),(0,33,14,10),(14,19,14,14)),
                  ((-7,10,-7,7,15,7),(14,14,14,5),(0,14,14,5),(14,0,14,14)),
                  ((-1,7,-8,1,11,-7),(1,1,2,4),(0,1,1,4),(1,0,2,1))]
    elif item == "conduit":
        path = "entity/conduit/base"
        pieces = [((-4,4,-4,4,12,4),(0,0,8,8),(0,0,8,8),(0,0,8,8))]
    else:
        path = {"skeleton_skull":"entity/skeleton/skeleton", "wither_skeleton_skull":"entity/skeleton/wither_skeleton",
                "creeper_head":"entity/creeper/creeper", "zombie_head":"entity/zombie/zombie",
                "player_head":"entity/steve", "dragon_head":"entity/enderdragon/dragon"}[item]
        pieces = [((-4,4,-4,4,12,4),(8,8,8,8),(0,8,8,8),(8,0,8,8))]
        if item == "dragon_head":
            pieces = [((-8,0,-8,8,16,8),(144,16,16,16),(128,16,16,16),(144,0,16,16)),
                      ((-6,0,-18,6,5,-8),(188,54,12,5),(176,54,12,5),(188,44,12,10))]
    texture = archive.read("assets/minecraft/textures/" + path + ".png")
    width,height = struct.unpack(">II",texture[16:24])
    parts = []
    for bounds, front, side, top in pieces:
        x0,y0,z0,x1,y1,z1 = bounds
        for vertices,crop,shade in [
            ([(x1,y1,z0),(x0,y1,z0),(x1,y0,z0)],front,.8),
            ([(x1,y1,z1),(x1,y1,z0),(x1,y0,z1)],side,.6),
            ([(x0,y1,z0),(x1,y1,z0),(x0,y1,z1)],top,1),
        ]:
            points = [project(p,math.radians(225),math.radians(30),.625 if item != "dragon_head" else .4,(8,13)) for p in vertices]
            parts.append((sum(p[2] for p in points),quad_image(points,texture,crop,(width,height),shade)))
    return "".join(content for _,content in sorted(parts,reverse=True))


DYE_COLORS = {"white":"f9fffe", "orange":"f9801d", "magenta":"c74ebd", "light_blue":"3ab3da", "yellow":"fed83d", "lime":"80c71f", "pink":"f38baa", "gray":"474f52", "light_gray":"9d9d97", "cyan":"169c9c", "purple":"8932b8", "blue":"3c44aa", "brown":"835432", "green":"5e7c16", "red":"b02e26", "black":"1d1d21"}

def banner_icon(archive, item):
    texture = archive.read("assets/minecraft/textures/entity/banner/base.png")
    color = DYE_COLORS[item.removesuffix("_banner")]
    image = quad_image([(5,2,0),(12,3,0),(4,14,0)],texture,(1,1,20,40),(64,64))
    return f'<defs><filter id="dye"><feFlood flood-color="#{color}" result="color"/><feComposite in="color" in2="SourceGraphic" operator="in"/><feBlend in2="SourceGraphic" mode="multiply"/></filter></defs><path d="M5 1 L12 2 M8 2 L7 15" stroke="#806346" stroke-width="1"/><g filter="url(#dye)">{image}</g>'


with zipfile.ZipFile(JAR) as archive:
    prefix = "assets/minecraft/"
    for source, target in [("textures/gui/container/inventory.png", "inventory.png"),
                           ("textures/gui/container/generic_54.png", "chest.png"),
                           ("textures/gui/recipe_button.png", "recipe_button.png"),
                           ("textures/font/ascii.png", "ascii.png"),
                           ("textures/entity/steve.png", "steve.png")]:
        (OUTPUT / target).write_bytes(archive.read(prefix + source))
    providers = json.loads(archive.read(prefix + "font/default.json"))["providers"]
    chars = next(p["chars"] for p in providers if p.get("file") == "minecraft:font/ascii.png")
    (OUTPUT / "font.json").write_text(json.dumps(font_metrics(archive.read(prefix + "textures/font/ascii.png"), chars)))
    names = json.loads(archive.read(prefix + "lang/en_us.json"))
    for slot in ["helmet", "chestplate", "leggings", "boots", "shield"]:
        name = f"empty_armor_slot_{slot}.png"
        (OUTPUT / name).write_bytes(archive.read(prefix + f"textures/item/{name}"))
    manifest = {}
    flat = ["stick", "raw_iron", "iron_ingot", "coal", "charcoal", "wooden_pickaxe", "stone_pickaxe", "iron_pickaxe"]
    for item in flat:
        (OUTPUT / f"{item}.png").write_bytes(archive.read(prefix + f"textures/item/{item}.png"))
        manifest[f"minecraft:{item}"] = {"name": names[f"item.minecraft.{item}"], "icon": f"/minecraft/inventory/{item}.png"}
    blocks = {
        "oak_log": ("oak_log_top", "oak_log", "oak_log"),
        "oak_planks": ("oak_planks", "oak_planks", "oak_planks"),
        "cobblestone": ("cobblestone", "cobblestone", "cobblestone"),
        "crafting_table": ("crafting_table_top", "crafting_table_front", "crafting_table_side"),
        "furnace": ("furnace_top", "furnace_front", "furnace_side"),
    }
    # Vanilla block-item GUI transform: x=30, y=225 degrees, scale=.625.
    for item, textures in blocks.items():
        faces = [
            ([(-8,8,-8), (8,8,-8), (-8,8,8)], textures[0], 1),
            ([(8,8,-8), (-8,8,-8), (8,-8,-8)], textures[1], .8),
            ([(8,8,8), (8,8,-8), (8,-8,8)], textures[2], .6),
        ]
        content = []
        for vertices, texture, shade in faces:
            points = [project(p, math.radians(225), math.radians(30), .625, (8,8)) for p in vertices]
            content.append(quad_image(points, archive.read(prefix + f"textures/block/{texture}.png"), (0,0,16,16), (16,16)))
            if shade != 1:
                a,b,c = points
                d = (b[0]+c[0]-a[0], b[1]+c[1]-a[1])
                polygon = " ".join(f"{p[0]},{p[1]}" for p in [a,b,d,c])
                content.append(f'<polygon points="{polygon}" fill="black" opacity="{1-shade}"/>')
        (OUTPUT / f"{item}.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" style="image-rendering:pixelated">' + "".join(content) + '</svg>')
        manifest[f"minecraft:{item}"] = {"name": names[f"block.minecraft.{item}"], "icon": f"/minecraft/inventory/{item}.svg"}
    # Cover every item used by the full progression curriculum, rather than only
    # the original wood/stone/iron examples. Importing does not generate data.
    spec = importlib.util.spec_from_file_location("progression_assets", ROOT / "scripts/datasets/progression.py")
    curriculum = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(curriculum)
    failures = []
    for item in curriculum.ITEMS:
        if f"minecraft:{item}" in manifest:
            continue
        model = item_model(archive, f"item/{item}")
        try:
            if item.endswith("_bed") or item == "shield":
                content = entity_item_icon(archive,item)
            elif item.endswith("_banner"):
                content = banner_icon(archive,item)
            elif not model.get("elements") and not any(k.startswith("layer") for k in model.get("textures", {})):
                content = entity_block_icon(archive,item)
            else:
                content = model_icon(archive,model,item)
        except (ValueError, KeyError) as error:
            failures.append((item, str(error)))
            continue
        (OUTPUT / f"{item}.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" style="image-rendering:pixelated">' + content + '</svg>')
        manifest[f"minecraft:{item}"] = {
            "name": names.get(f"item.minecraft.{item}", names.get(f"block.minecraft.{item}", item)),
            "icon": f"/minecraft/inventory/{item}.svg",
        }
    if failures:
        raise ValueError(f"Items requiring special rendering: {failures}")
    (OUTPUT / "items.json").write_text(json.dumps(manifest, indent=2) + "\n")
    # Static default Steve model, built from vanilla skin UVs. It represents the
    # player viewport only, not agent appearance or a sampled data feature.
    skin = archive.read(prefix + "textures/entity/steve.png")
    model = []
    parts = [
        ((-4,24,-4,4,32,4), (8,8,8,8), (0,8,8,8), (8,0,8,8)),
        ((-4,12,-2,4,24,2), (20,20,8,12), (16,20,4,12), (20,16,8,4)),
        ((-8,12,-2,-4,24,2), (44,20,4,12), (40,20,4,12), (44,16,4,4)),
        ((4,12,-2,8,24,2), (36,52,4,12), (32,52,4,12), (36,48,4,4)),
        ((-4,0,-2,0,12,2), (4,20,4,12), (0,20,4,12), (4,16,4,4)),
        ((0,0,-2,4,12,2), (20,52,4,12), (16,52,4,12), (20,48,4,4)),
    ]
    for bounds, front, side, top in parts:
        x0,y0,z0,x1,y1,z1 = bounds
        for vertices, crop, shade in [
            ([(x0,y1,z1),(x1,y1,z1),(x0,y0,z1)],front,1),
            ([(x1,y1,z1),(x1,y1,z0),(x1,y0,z1)],side,.75),
            ([(x0,y1,z0),(x1,y1,z0),(x0,y1,z1)],top,.9),
        ]:
            points = [project(p, math.radians(-18), math.radians(8), 1.65, (26,63)) for p in vertices]
            model.append((sum(p[2] for p in points), quad_image(points,skin,crop,(64,64),shade)))
    (OUTPUT / "player.svg").write_text('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 52 70" style="image-rendering:pixelated">' + "".join(face for _,face in sorted(model)) + '</svg>')
print(f"Prepared vanilla inventory assets at {OUTPUT}")
