"""Headless Blender 4.0.2 hard-surface sculpting pipeline for CORE.

Generates beveled, smooth-shaded, UV-mapped high-poly GLB assets:
  - public/assets/models/ark_chassis.glb   (Sculpted monumental World-Ark megastructure hull)
  - public/assets/models/ark_modules.glb   (All 15 sculpted architectural Ark modules)
  - public/assets/models/fleet_ships.glb   (All 6 sculpted Strike Fleet warships + Smart Mine)
"""

from __future__ import annotations

import math
from pathlib import Path

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

OUT_DIR = Path(__file__).resolve().parent.parent / "public" / "assets" / "models"
OUT_DIR.mkdir(parents=True, exist_ok=True)


def clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name: str, rgba: tuple[float, float, float, float], metallic: float, roughness: float, emission: tuple[float, float, float] | None = None, emission_strength: float = 0.0):
    mat = bpy.data.materials.get(name)
    if mat:
        return mat
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = rgba
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if emission and emission_strength > 0:
        bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    return mat


def init_materials() -> dict[str, bpy.types.Material]:
    return {
        "armor": make_mat("Mat_HullArmor", (0.48, 0.54, 0.62, 1.0), 0.86, 0.34),
        "city": make_mat("Mat_HullCity", (0.58, 0.62, 0.68, 1.0), 0.80, 0.36),
        "dark": make_mat("Mat_DarkFrame", (0.18, 0.22, 0.28, 1.0), 0.90, 0.38),
        "glow": make_mat("Mat_AccentGlow", (0.96, 0.72, 0.28, 1.0), 0.20, 0.16, (0.96, 0.72, 0.28), 3.0),
        "cyan": make_mat("Mat_CyanGlow", (0.31, 0.82, 0.85, 1.0), 0.20, 0.16, (0.31, 0.82, 0.85), 3.0),
        "glass": make_mat("Mat_BioGlass", (0.24, 0.76, 0.54, 0.85), 0.15, 0.12, (0.14, 0.52, 0.36), 1.4),
    }


def apply_box_uv(mesh: bpy.types.Mesh, scale: float = 0.75) -> None:
    bm = bmesh.new()
    bm.from_mesh(mesh)
    uv_layer = bm.loops.layers.uv.verify()
    for face in bm.faces:
        n = face.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in face.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * scale, co.y * scale
            elif ax >= ay and ax >= az:
                u, v = co.y * scale, co.z * scale
            else:
                u, v = co.x * scale, co.z * scale
            loop[uv_layer].uv = (u, v)
    bm.to_mesh(mesh)
    bm.free()


def finalize_part(obj: bpy.types.Object, mat: bpy.types.Material, bevel_width: float = 0.02, bevel_segs: int = 2, mirror_x: bool = False) -> bpy.types.Object:
    obj.data.materials.clear()
    obj.data.materials.append(mat)

    bpy.context.view_layer.objects.active = obj
    obj.select_set(True)
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    if bevel_width > 0:
        bev = obj.modifiers.new(name="Bevel", type="BEVEL")
        bev.width = bevel_width
        bev.segments = bevel_segs
        bev.limit_method = "ANGLE"
        bev.angle_limit = math.radians(28)
        bev.harden_normals = False
        bpy.ops.object.modifier_apply(modifier=bev.name)

    if mirror_x:
        mir = obj.modifiers.new(name="Mirror", type="MIRROR")
        mir.use_axis[0] = True
        mir.use_bisect_axis[0] = False
        bpy.ops.object.modifier_apply(modifier=mir.name)

    # Smooth normals with auto-smooth angle
    for poly in obj.data.polygons:
        poly.use_smooth = True
    if hasattr(obj.data, "use_auto_smooth"):
        obj.data.use_auto_smooth = True
        obj.data.auto_smooth_angle = math.radians(38)

    apply_box_uv(obj.data, scale=0.8)
    obj.select_set(False)
    return obj


def join_parts(parts: list[bpy.types.Object], name: str, collection: bpy.types.Collection) -> bpy.types.Object:
    bpy.ops.object.select_all(action="DESELECT")
    for p in parts:
        p.select_set(True)
    bpy.context.view_layer.objects.active = parts[0]
    if len(parts) > 1:
        bpy.ops.object.join()
    res = bpy.context.view_layer.objects.active
    res.name = name
    # Ensure in target collection
    for col in list(res.users_collection):
        col.objects.unlink(res)
    collection.objects.link(res)
    bpy.ops.object.select_all(action="DESELECT")
    return res


def add_box(size: tuple[float, float, float], loc: tuple[float, float, float] = (0, 0, 0), rot: tuple[float, float, float] = (0, 0, 0), taper_top: float = 1.0, taper_front: float = 1.0) -> bpy.types.Object:
    mesh = bpy.data.meshes.new("box")
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    for v in bm.verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
        if v.co.z > 0:
            v.co.x *= taper_top
            v.co.y *= taper_top
        if v.co.y > 0:
            v.co.x *= taper_front
            v.co.z *= (0.5 + 0.5 * taper_front)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("part", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = Euler(rot, "XYZ")
    return obj


def add_cyl(r1: float, r2: float, depth: float, segs: int = 32, loc: tuple[float, float, float] = (0, 0, 0), rot: tuple[float, float, float] = (0, 0, 0)) -> bpy.types.Object:
    mesh = bpy.data.meshes.new("cyl")
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r1, radius2=r2, depth=depth)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("part", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = Euler(rot, "XYZ")
    return obj


def add_torus(major_r: float, minor_r: float, maj_seg: int = 40, min_seg: int = 16, loc: tuple[float, float, float] = (0, 0, 0), rot: tuple[float, float, float] = (0, 0, 0)) -> bpy.types.Object:
    bpy.ops.mesh.primitive_torus_add(
        major_radius=major_r,
        minor_radius=minor_r,
        major_segments=maj_seg,
        minor_segments=min_seg,
        location=loc,
        rotation=rot,
    )
    obj = bpy.context.active_object
    obj.select_set(False)
    return obj


def add_lathe(profile_rz: list[tuple[float, float]], segs: int = 36, loc: tuple[float, float, float] = (0, 0, 0), rot: tuple[float, float, float] = (0, 0, 0)) -> bpy.types.Object:
    mesh = bpy.data.meshes.new("lathe")
    bm = bmesh.new()
    rings: list[list[bmesh.types.BMVert]] = []
    for r, z in profile_rz:
        ring = []
        for i in range(segs):
            a = (i / segs) * math.pi * 2.0
            ring.append(bm.verts.new((math.cos(a) * r, math.sin(a) * r, z)))
        rings.append(ring)
    for k in range(len(rings) - 1):
        r0, r1 = rings[k], rings[k + 1]
        for i in range(segs):
            ni = (i + 1) % segs
            bm.faces.new((r0[i], r0[ni], r1[ni], r1[i]))
    # Cap ends if radius > 0.001
    if profile_rz[0][0] > 0.002:
        bm.faces.new(list(reversed(rings[0])))
    if profile_rz[-1][0] > 0.002:
        bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("part", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = Euler(rot, "XYZ")
    return obj


def add_extruded_polygon(pts_2d: list[tuple[float, float]], height: float, loc: tuple[float, float, float] = (0, 0, 0), rot: tuple[float, float, float] = (0, 0, 0)) -> bpy.types.Object:
    mesh = bpy.data.meshes.new("poly")
    bm = bmesh.new()
    bot = [bm.verts.new((x, y, -height * 0.5)) for x, y in pts_2d]
    top = [bm.verts.new((x, y, height * 0.5)) for x, y in pts_2d]
    bm.faces.new(list(reversed(bot)))
    bm.faces.new(top)
    n = len(pts_2d)
    for i in range(n):
        ni = (i + 1) % n
        bm.faces.new((bot[i], bot[ni], top[ni], top[i]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("part", mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = loc
    obj.rotation_euler = Euler(rot, "XYZ")
    return obj


def export_glb(path: Path) -> None:
    bpy.ops.export_scene.gltf(
        filepath=str(path),
        export_format="GLB",
        export_apply=True,
        export_normals=True,
        export_texcoords=True,
        export_materials="EXPORT",
        export_yup=True,
    )
    tri_count = 0
    for obj in bpy.data.objects:
        if obj.type == "MESH":
            tri_count += sum(len(p.vertices) - 2 for p in obj.data.polygons)
    print(f"Exported {path.name}: {path.stat().st_size / 1024:.1f} KB, {tri_count} triangles, {len(bpy.data.objects)} meshes")


# ==============================================================================
# 1. SCULPTED MONUMENTAL WORLD-ARK CHASSIS (ark_chassis.glb)
# ==============================================================================
def build_ark_chassis() -> None:
    clear_scene()
    mats = init_materials()
    col = bpy.context.scene.collection
    parts: list[bpy.types.Object] = []

    # Sweeping terraced circular-octagonal citadel hull (inspired by title_ark_hero.jpg)
    hull_profile = [
        (0.08, -2.15),
        (0.45, -1.65),
        (0.85, -1.10),
        (1.95, -0.78),
        (3.15, -0.52),
        (3.85, -0.26),
        (4.12, -0.06),
        (3.98, 0.02),
    ]
    parts.append(finalize_part(add_lathe(hull_profile, segs=32), mats["city"], 0.04, 2))

    # Heavy beveled armored outer rim flange
    rim = add_torus(4.06, 0.16, maj_seg=48, min_seg=14, loc=(0, 0, -0.14))
    parts.append(finalize_part(rim, mats["armor"], 0.0, 1))

    # Glowing perimeter city-belt ring
    glow_ring = add_torus(3.65, 0.055, maj_seg=48, min_seg=10, loc=(0, 0, -0.34))
    parts.append(finalize_part(glow_ring, mats["glow"], 0.0, 1))

    # 8 radial structural armored keel ribs & wing buttresses
    for i in range(8):
        ang = (i / 8) * math.pi * 2.0
        rib = add_box((0.34, 4.3, 0.36), loc=(math.cos(ang) * 2.15, math.sin(ang) * 2.15, -0.32), rot=(0, 0, ang - math.pi / 2), taper_top=0.82)
        parts.append(finalize_part(rib, mats["armor"], 0.03, 2))

    # Twin broad armored wing sponsons (port & starboard)
    wing_pts = [(1.8, -1.5), (4.65, -0.65), (4.85, 0.45), (3.4, 1.35), (1.8, 1.1)]
    wing = add_extruded_polygon(wing_pts, 0.34, loc=(0, 0, -0.18))
    parts.append(finalize_part(wing, mats["armor"], 0.04, 2, mirror_x=True))

    # Twin illuminated forward drydock prow arms (echoing the hero Ark!)
    for sx in (-1, 1):
        arm = add_box((0.78, 1.65, 0.42), loc=(sx * 1.15, 3.85, -0.24), taper_front=0.72)
        parts.append(finalize_part(arm, mats["armor"], 0.035, 2))
        bay_light = add_box((0.34, 1.2, 0.06), loc=(sx * 1.15, 3.9, -0.04))
        parts.append(finalize_part(bay_light, mats["glow"], 0.008, 1))

    # Sculpted ventral reactor spire & radiator fins
    for i in range(4):
        ang = (i / 4) * math.pi * 2.0 + math.pi / 4
        fin = add_box((0.16, 0.95, 1.75), loc=(math.cos(ang) * 0.45, math.sin(ang) * 0.45, -1.45), rot=(0, 0, ang - math.pi / 2), taper_top=0.7)
        parts.append(finalize_part(fin, mats["dark"], 0.025, 2))

    ventral_core = add_cyl(0.24, 0.32, 0.72, 24, loc=(0, 0, -1.35))
    parts.append(finalize_part(ventral_core, mats["glow"], 0.015, 2))

    join_parts(parts, "ArkChassis", col)
    export_glb(OUT_DIR / "ark_chassis.glb")


# ==============================================================================
# 2. ALL 15 SCULPTED ARCHITECTURAL ARK MODULES (ark_modules.glb)
# ==============================================================================
def build_ark_modules() -> None:
    clear_scene()
    mats = init_materials()
    col = bpy.context.scene.collection

    def make_plinth() -> list[bpy.types.Object]:
        base = finalize_part(add_box((0.96, 0.96, 0.16), loc=(0, 0, 0.08), taper_top=0.95), mats["dark"], 0.022, 2)
        deck = finalize_part(add_box((0.86, 0.86, 0.08), loc=(0, 0, 0.18)), mats["city"], 0.015, 2)
        return [base, deck]

    # 1. COMMAND CORE (cathedral twin-buttress molten spire)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.44, 0.2), (0.42, 0.48), (0.34, 0.62)], 24), mats["armor"], 0.018, 2))
    for i in range(4):
        a = i * math.pi / 2.0 + math.pi / 4.0
        buttress = add_box((0.15, 0.24, 1.48), loc=(math.cos(a) * 0.31, math.sin(a) * 0.31, 0.96), rot=(0, 0, a), taper_top=0.58)
        p.append(finalize_part(buttress, mats["armor"], 0.022, 2))
    p.append(finalize_part(add_cyl(0.2, 0.14, 1.22, 28, loc=(0, 0, 0.92)), mats["glow"], 0.012, 2))
    p.append(finalize_part(add_torus(0.42, 0.032, 32, 12, loc=(0, 0, 1.24)), mats["glow"], 0.0, 1))
    join_parts(p, "mod_core", col)

    # 2. GENESIS BEACON CORE (Precursor obelisk + 3 gyroscopic rings)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.46, 0.2), (0.36, 0.72), (0.22, 0.85)], 16), mats["dark"], 0.02, 2))
    p.append(finalize_part(add_cyl(0.22, 0.04, 1.65, 8, loc=(0, 0, 1.55)), mats["glow"], 0.015, 2))
    p.append(finalize_part(add_torus(0.48, 0.028, 36, 12, loc=(0, 0, 1.38), rot=(0.6, 0.2, 0)), mats["glow"], 0.0, 1))
    p.append(finalize_part(add_torus(0.38, 0.024, 32, 10, loc=(0, 0, 1.52), rot=(-0.5, 0.7, 0)), mats["cyan"], 0.0, 1))
    join_parts(p, "mod_genesis", col)

    # 3. FUSION REACTOR (magnetic torus + twin cooling stacks)
    p = make_plinth()
    p.append(finalize_part(add_torus(0.30, 0.095, 32, 16, loc=(0, 0, 0.56)), mats["glow"], 0.0, 1))
    for i in range(4):
        a = i * math.pi / 2.0
        clamp = add_box((0.12, 0.26, 0.44), loc=(math.cos(a) * 0.30, math.sin(a) * 0.30, 0.54), rot=(0, 0, a))
        p.append(finalize_part(clamp, mats["armor"], 0.016, 2))
    p.append(finalize_part(add_cyl(0.14, 0.16, 0.78, 24, loc=(0, 0, 0.58)), mats["dark"], 0.015, 2))
    join_parts(p, "mod_reactor", col)

    # 4. ORBITAL FOUNDRY (ribbed smelter hall + furnace glow vents)
    p = make_plinth()
    p.append(finalize_part(add_box((0.82, 0.82, 0.44), loc=(0, 0, 0.42), taper_top=0.88), mats["city"], 0.028, 2))
    for dy in (-0.24, 0.0, 0.24):
        rib = add_box((0.84, 0.1, 0.52), loc=(0, dy, 0.46), taper_top=0.82)
        p.append(finalize_part(rib, mats["armor"], 0.018, 2))
    p.append(finalize_part(add_box((0.56, 0.18, 0.12), loc=(0, 0, 0.68)), mats["glow"], 0.012, 1))
    join_parts(p, "mod_foundry", col)

    # 5. HABITAT TERRACE (sculpted 3-tier illuminated concentric city rings)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.46, 0.2), (0.44, 0.42), (0.36, 0.44), (0.35, 0.66), (0.24, 0.68), (0.20, 0.84)], 32), mats["city"], 0.016, 2))
    p.append(finalize_part(add_torus(0.45, 0.025, 32, 10, loc=(0, 0, 0.34)), mats["glow"], 0.0, 1))
    p.append(finalize_part(add_torus(0.355, 0.022, 32, 10, loc=(0, 0, 0.56)), mats["glow"], 0.0, 1))
    join_parts(p, "mod_habitat", col)

    # 6. SOLAR HYDROPONICS (ribbed geodesic bio-conservatory dome)
    p = make_plinth()
    p.append(finalize_part(add_cyl(0.44, 0.42, 0.16, 28, loc=(0, 0, 0.28)), mats["armor"], 0.016, 2))
    dome_prof = [(math.cos(t) * 0.39, 0.34 + math.sin(t) * 0.38) for t in [i * (math.pi / 2) / 10 for i in range(11)]]
    p.append(finalize_part(add_lathe(dome_prof, 28), mats["glass"], 0.0, 1))
    for i in range(4):
        arch = add_torus(0.40, 0.018, 24, 8, loc=(0, 0, 0.34), rot=(math.pi / 2, 0, i * math.pi / 4))
        p.append(finalize_part(arch, mats["dark"], 0.0, 1))
    join_parts(p, "mod_hydroponics", col)

    # 7. ARCHIVE LAB (stepped observatory + holographic prism + orbital ring)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.42, 0.2), (0.38, 0.44), (0.26, 0.62)], 16), mats["armor"], 0.018, 2))
    p.append(finalize_part(add_torus(0.34, 0.022, 32, 10, loc=(0, 0, 0.82), rot=(0.25, 0, 0)), mats["cyan"], 0.0, 1))
    p.append(finalize_part(add_lathe([(0.01, 0.64), (0.18, 0.88), (0.01, 1.18)], 8), mats["cyan"], 0.01, 1))
    join_parts(p, "mod_lab", col)

    # 8. ABLATIVE BULKHEAD ARMOR (sloped chamfered heavy reactive armor glacis)
    p = make_plinth()
    p.append(finalize_part(add_box((0.92, 0.92, 0.32), loc=(0, 0, 0.36), taper_top=0.84), mats["armor"], 0.04, 3))
    p.append(finalize_part(add_box((0.68, 0.68, 0.14), loc=(0, 0, 0.56), taper_top=0.82), mats["dark"], 0.028, 2))
    for dx in (-0.34, 0.34):
        p.append(finalize_part(add_box((0.12, 0.82, 0.22), loc=(dx, 0, 0.44)), mats["armor"], 0.02, 2))
    join_parts(p, "mod_armor", col)

    # 9. SMART-MINE SILO (armored hexagonal launcher with 6 recessed ordnance cells)
    p = make_plinth()
    p.append(finalize_part(add_cyl(0.46, 0.43, 0.36, 6, loc=(0, 0, 0.38)), mats["armor"], 0.028, 2))
    for i in range(6):
        a = (i / 6) * math.pi * 2.0
        rx, ry = math.cos(a) * 0.24, math.sin(a) * 0.24
        p.append(finalize_part(add_cyl(0.095, 0.095, 0.22, 16, loc=(rx, ry, 0.60)), mats["dark"], 0.012, 2))
        p.append(finalize_part(add_cyl(0.06, 0.03, 0.12, 14, loc=(rx, ry, 0.72)), mats["glow"], 0.008, 1))
    join_parts(p, "mod_mine_silo", col)

    # 10. FLEET DRYDOCK HANGAR (armored launch bay + overhead gantry arches + deck beacons)
    p = make_plinth()
    for sx in (-0.34, 0.34):
        p.append(finalize_part(add_box((0.24, 0.90, 0.54), loc=(sx, 0, 0.46), taper_top=0.88), mats["armor"], 0.025, 2))
    for dy in (-0.28, 0.0, 0.28):
        p.append(finalize_part(add_box((0.88, 0.10, 0.10), loc=(0, dy, 0.72)), mats["dark"], 0.015, 2))
    p.append(finalize_part(add_box((0.08, 0.84, 0.04), loc=(0, 0, 0.23)), mats["cyan"], 0.006, 1))
    join_parts(p, "mod_hangar", col)

    # 11. GRAV-THRUSTER BANK (triple lathe-turned bell nozzles + glowing ion rings)
    p = make_plinth()
    p.append(finalize_part(add_box((0.84, 0.54, 0.48), loc=(0, 0.12, 0.44), taper_top=0.88), mats["armor"], 0.03, 2))
    bell_prof = [(0.11, 0.0), (0.14, 0.12), (0.17, 0.28), (0.19, 0.42)]
    for dx in (-0.24, 0.0, 0.24):
        bell = add_lathe(bell_prof, 24, loc=(dx, -0.14, 0.44), rot=(math.pi / 2, 0, 0))
        p.append(finalize_part(bell, mats["dark"], 0.01, 2))
        glow = add_cyl(0.11, 0.02, 0.42, 18, loc=(dx, -0.58, 0.44), rot=(math.pi / 2, 0, 0))
        p.append(finalize_part(glow, mats["cyan"], 0.0, 1))
    join_parts(p, "mod_thruster", col)

    # 12. DEEP-SCAN SENSOR SPIRE (tapered comms mast + parabolic dish + telemetry rings)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.36, 0.2), (0.24, 0.56), (0.09, 1.25), (0.03, 1.62)], 16), mats["dark"], 0.015, 2))
    dish_prof = [(0.04, 0.0), (0.18, 0.04), (0.32, 0.14), (0.34, 0.17)]
    p.append(finalize_part(add_lathe(dish_prof, 28, loc=(0, 0.12, 1.15), rot=(1.1, 0, 0)), mats["armor"], 0.01, 1))
    p.append(finalize_part(add_torus(0.28, 0.02, 28, 10, loc=(0, 0, 0.92)), mats["cyan"], 0.0, 1))
    join_parts(p, "mod_sensor", col)

    # 13. AEGIS SHIELD NODE (3-prong armored barrier emitter + floating energy crown)
    p = make_plinth()
    p.append(finalize_part(add_cyl(0.34, 0.22, 0.62, 18, loc=(0, 0, 0.50)), mats["armor"], 0.02, 2))
    for i in range(3):
        a = (i / 3) * math.pi * 2.0
        prong = add_box((0.12, 0.18, 0.72), loc=(math.cos(a) * 0.24, math.sin(a) * 0.24, 0.76), rot=(0, 0, a), taper_top=0.6)
        p.append(finalize_part(prong, mats["dark"], 0.018, 2))
    p.append(finalize_part(add_torus(0.32, 0.032, 32, 12, loc=(0, 0, 1.12)), mats["cyan"], 0.0, 1))
    join_parts(p, "mod_shield", col)

    # 14. FLAK DEFENSE BATTERY (armored barbette + twin elevated rail barrels)
    p = make_plinth()
    p.append(finalize_part(add_lathe([(0.40, 0.2), (0.36, 0.44), (0.28, 0.56)], 20), mats["armor"], 0.02, 2))
    p.append(finalize_part(add_box((0.42, 0.48, 0.24), loc=(0, -0.02, 0.64), taper_top=0.8), mats["dark"], 0.025, 2))
    for dx in (-0.10, 0.10):
        barrel = add_cyl(0.038, 0.032, 0.68, 16, loc=(dx, 0.36, 0.68), rot=(math.pi / 2, 0, 0))
        p.append(finalize_part(barrel, mats["glow"], 0.006, 1))
    join_parts(p, "mod_turret", col)

    # 15. FLUX CONDUIT HUB (hex energy bus + 4 armored conduit arms)
    p = make_plinth()
    p.append(finalize_part(add_cyl(0.28, 0.22, 0.40, 6, loc=(0, 0, 0.38)), mats["glow"], 0.02, 2))
    for a in (0, math.pi / 2):
        arm = add_box((0.92, 0.16, 0.14), loc=(0, 0, 0.30), rot=(0, 0, a))
        p.append(finalize_part(arm, mats["armor"], 0.018, 2))
        core = add_box((0.94, 0.06, 0.16), loc=(0, 0, 0.32), rot=(0, 0, a))
        p.append(finalize_part(core, mats["glow"], 0.006, 1))
    join_parts(p, "mod_conduit", col)

    export_glb(OUT_DIR / "ark_modules.glb")


# ==============================================================================
# 3. ALL 6 HIGH-POLY STRIKE FLEET WARSHIPS + AUTONOMOUS SMART MINE (fleet_ships.glb)
#    All ships face +Y in Blender (which exports to -Z / +Z cleanly; we align +Z forward in Three.js)
# ==============================================================================
def build_fleet_ships() -> None:
    clear_scene()
    mats = init_materials()
    col = bpy.context.scene.collection

    # 1. VALKYRIE INTERCEPTOR (sleek swept-wing armored dart with twin nacelles)
    p: list[bpy.types.Object] = []
    fuse_pts = [(0.0, 0.88), (0.20, 0.25), (0.28, -0.45), (0.16, -0.72), (0.0, -0.68)]
    p.append(finalize_part(add_extruded_polygon(fuse_pts, 0.22), mats["armor"], 0.035, 3, mirror_x=True))
    wing_pts = [(0.16, 0.18), (0.78, -0.34), (0.82, -0.52), (0.24, -0.44)]
    p.append(finalize_part(add_extruded_polygon(wing_pts, 0.06, loc=(0, 0, -0.02)), mats["dark"], 0.014, 2, mirror_x=True))
    p.append(finalize_part(add_box((0.18, 0.42, 0.12), loc=(0, 0.14, 0.14), taper_top=0.6, taper_front=0.6), mats["cyan"], 0.02, 2))
    for sx in (-0.22, 0.22):
        p.append(finalize_part(add_cyl(0.08, 0.10, 0.56, 20, loc=(sx, -0.46, 0), rot=(math.pi / 2, 0, 0)), mats["dark"], 0.012, 2))
        p.append(finalize_part(add_cyl(0.065, 0.01, 0.34, 16, loc=(sx, -0.84, 0), rot=(math.pi / 2, 0, 0)), mats["glow"], 0.0, 1))
    join_parts(p, "ship_interceptor", col)

    # 2. BASTION FRIGATE (armored spearhead line warship with bridge tower & dual turrets)
    p = []
    hull_pts = [(0.0, 1.15), (0.34, 0.58), (0.44, -0.15), (0.38, -0.85), (0.18, -0.96), (0.0, -0.92)]
    p.append(finalize_part(add_extruded_polygon(hull_pts, 0.28), mats["armor"], 0.04, 3, mirror_x=True))
    sponson = add_box((0.22, 0.85, 0.20), loc=(0.44, -0.25, -0.02), taper_front=0.72)
    p.append(finalize_part(sponson, mats["dark"], 0.028, 2, mirror_x=True))
    # Terraced dorsal command bridge
    p.append(finalize_part(add_box((0.30, 0.56, 0.22), loc=(0, -0.22, 0.22), taper_top=0.75, taper_front=0.75), mats["city"], 0.026, 2))
    p.append(finalize_part(add_box((0.24, 0.14, 0.06), loc=(0, 0.04, 0.28)), mats["glow"], 0.008, 1))
    # Forward armored turret
    p.append(finalize_part(add_cyl(0.12, 0.10, 0.12, 16, loc=(0, 0.42, 0.18)), mats["dark"], 0.014, 2))
    for dx in (-0.04, 0.04):
        p.append(finalize_part(add_cyl(0.02, 0.018, 0.32, 12, loc=(dx, 0.58, 0.20), rot=(math.pi / 2, 0, 0)), mats["glow"], 0.0, 1))
    # Triple engine cluster
    for dx in (-0.22, 0.0, 0.22):
        p.append(finalize_part(add_cyl(0.09, 0.11, 0.24, 20, loc=(dx, -0.98, 0), rot=(math.pi / 2, 0, 0)), mats["dark"], 0.01, 2))
        p.append(finalize_part(add_cyl(0.075, 0.01, 0.36, 16, loc=(dx, -1.24, 0), rot=(math.pi / 2, 0, 0)), mats["glow"], 0.0, 1))
    join_parts(p, "ship_frigate", col)

    # 3. AEGIS SWEEPER (ECM anti-mine specialist with twin sensor booms & giant dish ring)
    p = []
    hull_pts = [(0.0, 0.65), (0.36, 0.30), (0.42, -0.52), (0.26, -0.82), (0.0, -0.80)]
    p.append(finalize_part(add_extruded_polygon(hull_pts, 0.28), mats["armor"], 0.038, 3, mirror_x=True))
    boom = add_box((0.10, 0.92, 0.12), loc=(0.30, 0.68, 0.02), taper_front=0.65)
    p.append(finalize_part(boom, mats["dark"], 0.018, 2, mirror_x=True))
    # Prominent glowing cyan ECM emitter ring & dish suspended between forward booms
    p.append(finalize_part(add_torus(0.32, 0.045, 36, 14, loc=(0, 0.88, 0.04), rot=(math.pi / 2, 0, 0)), mats["cyan"], 0.0, 1))
    p.append(finalize_part(add_cyl(0.14, 0.04, 0.22, 20, loc=(0, 0.86, 0.04), rot=(math.pi / 2, 0, 0)), mats["cyan"], 0.01, 1))
    p.append(finalize_part(add_box((0.28, 0.44, 0.22), loc=(0, -0.22, 0.22), taper_top=0.75), mats["city"], 0.024, 2))
    for dx in (-0.18, 0.18):
        p.append(finalize_part(add_cyl(0.09, 0.11, 0.22, 18, loc=(dx, -0.88, 0), rot=(math.pi / 2, 0, 0)), mats["dark"], 0.01, 2))
        p.append(finalize_part(add_cyl(0.07, 0.01, 0.34, 16, loc=(dx, -1.12, 0), rot=(math.pi / 2, 0, 0)), mats["cyan"], 0.0, 1))
    join_parts(p, "ship_sweeper", col)

    # 4. TRENCH SIEGE CRUISER (colossal twin spinal-railgun fortress-breaker dreadnought)
    p = []
    rear_pts = [(0.0, 0.35), (0.56, 0.10), (0.62, -0.85), (0.42, -1.18), (0.0, -1.12)]
    p.append(finalize_part(add_extruded_polygon(rear_pts, 0.38), mats["city"], 0.045, 3, mirror_x=True))
    # Twin colossal forward spinal railgun accelerator prongs
    rail = add_box((0.18, 1.55, 0.22), loc=(0.24, 0.92, 0.02), taper_front=0.76)
    p.append(finalize_part(rail, mats["armor"], 0.03, 3, mirror_x=True))
    # Glowing electromagnetic accelerator coils between the rails
    for dy in (0.35, 0.72, 1.08, 1.42):
        p.append(finalize_part(add_box((0.26, 0.10, 0.14), loc=(0, dy, 0.02)), mats["glow"], 0.012, 1))
    p.append(finalize_part(add_box((0.08, 1.52, 0.08), loc=(0, 0.88, 0.02)), mats["glow"], 0.008, 1))
    # Heavy rear armored citadel superstructure
    p.append(finalize_part(add_box((0.46, 0.72, 0.30), loc=(0, -0.45, 0.30), taper_top=0.76), mats["armor"], 0.032, 2))
    # Quad heavy stern thrusters
    for dx in (-0.34, -0.12, 0.12, 0.34):
        p.append(finalize_part(add_cyl(0.10, 0.12, 0.26, 20, loc=(dx, -1.24, 0), rot=(math.pi / 2, 0, 0)), mats["dark"], 0.012, 2))
        p.append(finalize_part(add_cyl(0.08, 0.01, 0.44, 16, loc=(dx, -1.55, 0), rot=(math.pi / 2, 0, 0)), mats["glow"], 0.0, 1))
    join_parts(p, "ship_siege", col)

    # 5. VANGUARD DRONE CARRIER (broad armored dual-flight-deck capital hull + offset island)
    p = []
    deck_pts = [(0.0, 1.25), (0.62, 1.05), (0.76, 0.25), (0.72, -0.95), (0.48, -1.20), (0.0, -1.16)]
    p.append(finalize_part(add_extruded_polygon(deck_pts, 0.32), mats["city"], 0.045, 3, mirror_x=True))
    # Twin recessed flight-deck launch rails
    for sx in (-0.32, 0.22):
        p.append(finalize_part(add_box((0.18, 1.92, 0.05), loc=(sx, 0.04, 0.17)), mats["dark"], 0.01, 1))
        p.append(finalize_part(add_box((0.04, 1.85, 0.06), loc=(sx, 0.04, 0.18)), mats["cyan"], 0.005, 1))
    # Offset starboard command island tower
    p.append(finalize_part(add_box((0.26, 0.85, 0.42), loc=(0.56, -0.20, 0.34), taper_top=0.76), mats["armor"], 0.03, 2))
    p.append(finalize_part(add_box((0.18, 0.32, 0.08), loc=(0.56, 0.12, 0.48)), mats["glow"], 0.008, 1))
    for dx in (-0.42, -0.14, 0.14, 0.42):
        p.append(finalize_part(add_cyl(0.11, 0.13, 0.26, 20, loc=(dx, -1.26, 0), rot=(math.pi / 2, 0, 0)), mats["dark"], 0.012, 2))
        p.append(finalize_part(add_cyl(0.085, 0.01, 0.42, 16, loc=(dx, -1.56, 0), rot=(math.pi / 2, 0, 0)), mats["glow"], 0.0, 1))
    join_parts(p, "ship_carrier", col)

    # 6. GHOST RUNNER (ultra-sleek stealth flying-wing recon corvette)
    p = []
    stealth_pts = [(0.0, 0.96), (0.88, -0.25), (0.64, -0.62), (0.28, -0.44), (0.0, -0.62)]
    p.append(finalize_part(add_extruded_polygon(stealth_pts, 0.14), mats["dark"], 0.025, 2, mirror_x=True))
    p.append(finalize_part(add_box((0.24, 0.72, 0.14), loc=(0, 0.06, 0.08), taper_top=0.52, taper_front=0.45), mats["armor"], 0.022, 2))
    p.append(finalize_part(add_box((0.22, 0.06, 0.04), loc=(0, 0.36, 0.13)), mats["cyan"], 0.005, 1))
    join_parts(p, "ship_ghost", col)

    # 7. AUTONOMOUS SMART MINE (high-poly armored orb + equatorial stabilizer ring + 6 emitter prongs)
    p = []
    # Smooth UV sphere core shell
    bpy.ops.mesh.primitive_uv_sphere_add(segments=28, ring_count=18, radius=0.34, location=(0, 0, 0))
    sphere = bpy.context.active_object
    sphere.select_set(False)
    p.append(finalize_part(sphere, mats["armor"], 0.0, 1))
    p.append(finalize_part(add_torus(0.46, 0.045, 36, 12, loc=(0, 0, 0)), mats["dark"], 0.0, 1))
    p.append(finalize_part(add_torus(0.38, 0.028, 36, 10, loc=(0, 0, 0)), mats["glow"], 0.0, 1))
    for i in range(6):
        a = (i / 6) * math.pi * 2.0
        prong = add_cyl(0.055, 0.025, 0.30, 12, loc=(math.cos(a) * 0.44, math.sin(a) * 0.44, 0), rot=(0, math.pi / 2, a))
        p.append(finalize_part(prong, mats["dark"], 0.008, 1))
        tip = add_cyl(0.032, 0.032, 0.06, 10, loc=(math.cos(a) * 0.58, math.sin(a) * 0.58, 0), rot=(0, math.pi / 2, a))
        p.append(finalize_part(tip, mats["glow"], 0.0, 1))
    # Top & bottom plasma lenses
    for sz in (-0.34, 0.34):
        p.append(finalize_part(add_cyl(0.14, 0.10, 0.08, 18, loc=(0, 0, sz)), mats["glow"], 0.006, 1))
    join_parts(p, "unit_mine", col)

    export_glb(OUT_DIR / "fleet_ships.glb")


if __name__ == "__main__":
    build_ark_chassis()
    build_ark_modules()
    build_fleet_ships()
    print("ALL BLENDER HIGH-POLY GLB ASSETS GENERATED SUCCESSFULLY!")
