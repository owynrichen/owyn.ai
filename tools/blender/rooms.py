# Modelled rooms behind the head (owyn-wkk.2): builds a set, bakes its lighting into one atlas and exports it.
# Run on the art PC (copy to the share's scripts/):
#   g = {"SHARE": "<art:paths blender root>", "ROOM": "studio", "STEP": "build" | "bake" | "preview"}
#   exec(open(f"{g['SHARE']}/scripts/rooms.py").read(), g)
# Writes <SHARE>/rooms/<room>/{atlas.png, room.raw.glb, preview.png}. Then `npm run rooms:pack` on the dev machine.
# SCENE (default "owyn-rooms") names the scene used, when another agent is building in that one. Each run saves that
# scene alone to source/room-<room>.blend; the open file is not saved or renamed.
# Metres; the origin is between his eyes, +Y is away from the viewer, Z up. Only its own scene ("owyn-rooms") is
# touched and the scene that was open is put back, so others can work in the same Blender between runs. Poly Haven models are CC0, downloaded once into <SHARE>/rooms/polyhaven/.
import json
import math
import os
import urllib.request

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

SHARE = globals()["SHARE"]
ROOM = globals().get("ROOM", "studio")
STEP = globals().get("STEP", "build")
OUT = f"{SHARE}/rooms/{ROOM}"
SCENE = globals().get("SCENE", "owyn-rooms")
os.makedirs(OUT, exist_ok=True)
AGENT = {"User-Agent": "owyn.ai-hdri-fetch/1.0 (+https://owyn.ai)"}
FLOOR = -1.15  # he sits

# per room: HDRI (Poly Haven asset), its turn as the page turns it, strength as fill, exposure of the atlas
ROOMS = {
    "studio": {"hdri": "wooden_studio_01", "rotation": 0, "fill": 0.35, "exposure": 2.4},
    "study": {"hdri": "wooden_lounge", "rotation": 126, "fill": 0.25, "exposure": 1.7},
    "rembrandt": {"hdri": "christmas_photo_studio_01", "rotation": -90, "fill": 0.06, "exposure": 2.0},
    "royal": {"hdri": "music_hall_01", "rotation": -130, "fill": 0.12, "exposure": 1.4},
    "hangar": {"hdri": "small_hangar_02", "rotation": 104, "fill": 0.5, "exposure": 0.9, "glossy": True},
    "bridge": {"hdri": "night_bridge", "rotation": 0, "fill": 0.6, "exposure": 2.3, "glossy": True},
    "circus": {"hdri": "circus_arena", "rotation": 0, "fill": 0.12, "exposure": 1.5},
}

rng = np.random.default_rng(7)


def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=AGENT), timeout=120).read()


def fetch(url, path):
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "wb") as f:
            f.write(get(url))
    return path


def poly_model(asset):
    files = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))["gltf"]["1k"]["gltf"]
    base = f"{SHARE}/rooms/polyhaven/{asset}"
    for rel, f in files.get("include", {}).items():
        fetch(f["url"], f"{base}/{rel}")
    return fetch(files["url"], f"{base}/{asset}.gltf")


def hdri(asset):
    f = json.loads(get(f"https://api.polyhaven.com/files/{asset}"))["hdri"]["1k"]["hdr"]
    return fetch(f["url"], f"{SHARE}/rooms/polyhaven/{asset}_1k.hdr")


# ---- scene ----

def room_scene():
    sc = bpy.data.scenes.get(SCENE) or bpy.data.scenes.new(SCENE)
    bpy.context.window.scene = sc
    return sc


def clear(sc):
    """only what this scene's own objects used: other scenes' data, used or not, stays"""
    objects = list(sc.collection.all_objects)
    data = [o.data for o in objects if o.data]
    materials = {m for d in data for m in getattr(d, "materials", []) if m}
    for o in objects:
        bpy.data.objects.remove(o, do_unlink=True)
    for d in set(data):
        if d.users == 0:
            bpy.data.batch_remove([d])
    bpy.data.batch_remove([m for m in materials if m.users == 0])


def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


# ---- materials ----

def lin(hexcolour):
    c = [int(hexcolour[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1]


def material(name, colour, rough=0.6, metal=0.0, emit=None, strength=0.0, grain=None, weave=0.0):
    """grain: (second colour, stretch xyz, scale) for wood; weave: fine noise for fabric"""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(colour)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = lin(emit)
        b.inputs["Emission Strength"].default_value = strength
    if grain or weave:
        geo = nt.nodes.new("ShaderNodeNewGeometry")
        mapping = nt.nodes.new("ShaderNodeMapping")
        nt.links.new(geo.outputs["Position"], mapping.inputs["Vector"])
        noise = nt.nodes.new("ShaderNodeTexNoise")
        nt.links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        ramp = nt.nodes.new("ShaderNodeValToRGB")
        nt.links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
        e = ramp.color_ramp.elements
        e[0].position, e[1].position = 0.35, 0.65
        if grain:
            second, stretch, scale = grain
            mapping.inputs["Scale"].default_value = stretch
            noise.inputs["Scale"].default_value = scale
            noise.inputs["Detail"].default_value = 6
            e[0].color, e[1].color = lin(colour), lin(second)
        else:
            noise.inputs["Scale"].default_value = 220
            c = lin(colour)
            e[0].color = [v * (1 - weave) for v in c[:3]] + [1]
            e[1].color = [min(1, v * (1 + weave)) for v in c[:3]] + [1]
    return m


# ---- shapes ----

def mesh_object(name, bm, mat, loc=(0, 0, 0), rot=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    o = link(bpy.data.objects.new(name, me))
    o.location = loc
    o.rotation_euler = [math.radians(a) for a in rot]
    return o


def box(name, size, loc, mat, rot=(0, 0, 0), bevel=0.0, segments=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    bmesh.ops.scale(bm, vec=size, verts=bm.verts)
    if bevel:
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=segments, affect="EDGES", profile=0.5)
    return mesh_object(name, bm, mat, loc, rot)


def cyl(name, r, depth, loc, mat, rot=(0, 0, 0), sides=20, r2=None, caps=True):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=caps, segments=sides, radius1=r, radius2=r if r2 is None else r2, depth=depth)
    return mesh_object(name, bm, mat, loc, rot)


def rod(name, a, b, r, mat, sides=8):
    a, b = Vector(a), Vector(b)
    o = cyl(name, r, (b - a).length, (a + b) / 2, mat, sides=sides)
    o.rotation_mode = "QUATERNION"
    o.rotation_quaternion = (b - a).to_track_quat("Z", "Y")
    return o


def slab(name, outline, depth, loc, mat, rot=(0, 0, 0), bevel=0.006):
    """outline: (x, z) points; extruded along Y"""
    bm = bmesh.new()
    face = bm.faces.new([bm.verts.new((x, -depth / 2, z)) for x, z in outline])
    top = bmesh.ops.extrude_face_region(bm, geom=[face])["geom"]
    bmesh.ops.translate(bm, vec=(0, depth, 0), verts=[v for v in top if isinstance(v, bmesh.types.BMVert)])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        edges = [e for e in bm.edges if abs(e.verts[0].co.y - e.verts[1].co.y) < 1e-6]
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", profile=0.5)
    return mesh_object(name, bm, mat, loc, rot)


def place(asset, loc, height=None, turn=0, tris=6000, name=None):
    """a Poly Haven model standing on loc, turned about Z, scaled to `height`"""
    before = set(bpy.context.scene.collection.all_objects)
    bpy.ops.import_scene.gltf(filepath=poly_model(asset))
    new = [o for o in bpy.context.scene.collection.all_objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    others = [o for o in new if o.type != "MESH"]
    bpy.ops.object.select_all(action="DESELECT")
    for o in meshes:
        world = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = world
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    if len(meshes) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for x in others:
        bpy.data.objects.remove(x, do_unlink=True)
    count = sum(len(p.vertices) - 2 for p in o.data.polygons)
    if count > tris:
        mod = o.modifiers.new("dec", "DECIMATE")
        mod.ratio = tris / count
        bpy.ops.object.modifier_apply(modifier="dec")
    co = [v.co for v in o.data.vertices]
    lo = Vector([min(c[i] for c in co) for i in range(3)])
    hi = Vector([max(c[i] for c in co) for i in range(3)])
    o.data.transform(__import__("mathutils").Matrix.Translation((-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z)))
    s = height / (hi.z - lo.z) if height else 1
    o.scale = (s, s, s)
    o.location = loc
    o.rotation_euler = (0, 0, math.radians(turn))
    o.name = name or asset
    return o


def light(name, kind, loc, power, colour, size=0.3, aim=None):
    l = bpy.data.lights.new(name, kind)
    l.energy = power
    l.color = lin(colour)[:3]
    if kind == "AREA":
        l.size = size
    else:
        l.shadow_soft_size = size
    o = link(bpy.data.objects.new(name, l))
    o.location = loc
    if aim:
        o.rotation_euler = (Vector(aim) - Vector(loc)).to_track_quat("-Z", "Y").to_euler()
    return o


# ---- the music studio ----

def guitar(name, x, y, base, tilt, body_mat, neck_mat, acoustic=True):
    """hanging on the wall, its lower edge at height `base`, leaning `tilt` degrees"""
    parts = []
    dark = material(f"{name}-dark", "151210", 0.4)
    steel = material(f"{name}-steel", "c9c5bc", 0.25, 1.0)
    if acoustic:
        half = [(0, 0), (0.12, 0.012), (0.185, 0.085), (0.19, 0.16), (0.155, 0.235), (0.118, 0.28), (0.135, 0.345), (0.14, 0.40), (0.11, 0.465), (0, 0.49)]
        depth = 0.095
    else:
        half = [(0, 0), (0.11, 0.01), (0.165, 0.08), (0.16, 0.16), (0.11, 0.21), (0.12, 0.27), (0.15, 0.36), (0.09, 0.38), (0.035, 0.34), (0, 0.34)]
        depth = 0.045
    outline = half + [(-px * (1 if acoustic or pz < 0.3 else 0.75), pz) for px, pz in reversed(half[1:-1])]
    n = len(outline)
    smooth = []
    for i in range(n):
        p0, p1, p2, p3 = (np.array(outline[(i + k - 1) % n]) for k in range(4))
        for t in (0, 0.25, 0.5, 0.75):
            q = 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3)
            smooth.append((float(q[0]), float(q[1])))
    outline = smooth
    parts.append(slab(f"{name}-body", outline, depth, (0, 0, base), body_mat, bevel=0.012))
    top = base + (0.49 if acoustic else 0.34)
    front = -depth / 2 - 0.002
    if acoustic:
        parts.append(cyl(f"{name}-rosette", 0.056, 0.003, (0, front, base + 0.31), material(f"{name}-ros", "8a6a42", 0.4), rot=(90, 0, 0), sides=32))
        parts.append(cyl(f"{name}-hole", 0.046, 0.003, (0, front - 0.002, base + 0.31), dark, rot=(90, 0, 0), sides=32))
        parts.append(box(f"{name}-bridge", (0.14, 0.012, 0.025), (0, front - 0.004, base + 0.14), dark, bevel=0.004))
    else:
        parts.append(slab(f"{name}-guard", [(-0.09, 0.07), (0.05, 0.08), (0.09, 0.2), (0.06, 0.3), (-0.05, 0.28)], 0.004, (0, front, base), dark, bevel=0))
        for i, z in enumerate((0.13, 0.21)):
            parts.append(box(f"{name}-pickup{i}", (0.09, 0.012, 0.028), (0, front - 0.006, base + z), material(f"{name}-pu{i}", "e8e2d0", 0.4), bevel=0.004))
    neck = 0.36
    parts.append(box(f"{name}-neck", (0.052, 0.026, neck), (0, front, top + neck / 2 - 0.03), neck_mat, bevel=0.01))
    parts.append(box(f"{name}-board", (0.048, 0.006, neck + 0.12), (0, front - 0.015, top + neck / 2 - 0.09), dark))
    for i in range(16):
        z = top - 0.12 + i * 0.028
        parts.append(box(f"{name}-fret{i}", (0.048, 0.003, 0.002), (0, front - 0.019, z), steel))
    head_z = top + neck - 0.03
    parts.append(slab(f"{name}-head", [(-0.028, 0), (0.028, 0), (0.044, 0.15), (0, 0.165), (-0.044, 0.15)], 0.022, (0, front, head_z), neck_mat, bevel=0.005))
    for i in range(3):
        for s in (-1, 1):
            parts.append(cyl(f"{name}-peg{i}{s}", 0.008, 0.03, (s * 0.05, front, head_z + 0.035 + i * 0.038), steel, rot=(0, 90, 0), sides=8))
    for i in range(6):
        sx = -0.018 + i * 0.0072
        parts.append(rod(f"{name}-s{i}", (sx, front - 0.022, base + 0.14), (sx, front - 0.022, head_z + 0.02), 0.0009, steel, sides=4))
    parts.append(box(f"{name}-hanger", (0.07, 0.09, 0.03), (0, 0.02, head_z - 0.01), dark, bevel=0.008))
    pivot = link(bpy.data.objects.new(name, None))
    for p in parts:
        p.parent = pivot
    pivot.location = (x, y, 0)
    for p in parts:
        p.location.z -= base
    pivot.location.z = base
    pivot.rotation_euler = (0, math.radians(tilt), 0)


def amp(x, y, turn):
    tolex = material("tolex", "17130f", 0.55, weave=0.25)
    cloth = material("grille", "8d7a58", 0.85, weave=0.45)
    panel = material("amp-panel", "b9a878", 0.35, 0.8)
    knob = material("knob", "0c0b0a", 0.3)
    z = FLOOR + 0.06
    parts = [
        box("amp-cab", (0.62, 0.28, 0.56), (0, 0, z + 0.28), tolex, bevel=0.025, segments=3),
        box("amp-grille", (0.54, 0.02, 0.36), (0, -0.14, z + 0.22), cloth, bevel=0.006),
        box("amp-face", (0.54, 0.02, 0.075), (0, -0.14, z + 0.47), panel, bevel=0.004),
        box("amp-badge", (0.13, 0.008, 0.035), (-0.14, -0.154, z + 0.33), panel, bevel=0.003),
        box("amp-handle", (0.2, 0.05, 0.022), (0, 0, z + 0.575), knob, bevel=0.008),
    ]
    for i in range(6):
        parts.append(cyl(f"amp-knob{i}", 0.018, 0.022, (-0.2 + i * 0.066, -0.16, z + 0.47), knob, rot=(90, 0, 0), sides=14))
    parts.append(cyl("amp-lamp", 0.008, 0.008, (0.235, -0.155, z + 0.47), material("pilot", "ff5a20", 0.3, emit="ff4010", strength=6), rot=(90, 0, 0), sides=10))
    for sx in (-0.27, 0.27):
        for sy in (-0.1, 0.1):
            parts.append(cyl(f"amp-foot{sx}{sy}", 0.022, 0.06, (sx, sy, FLOOR + 0.03), knob, sides=10))
    pivot = link(bpy.data.objects.new("amp", None))
    for p in parts:
        p.parent = pivot
    pivot.location = (x, y, 0)
    pivot.rotation_euler = (0, 0, math.radians(turn))


def keyboard(x, y, z, turn):
    body = material("synth", "111216", 0.4)
    white = material("key-white", "e9e4d8", 0.35)
    black = material("key-black", "0a0a0b", 0.3)
    wood = material("synth-ends", "5a3018", 0.4, grain=("2c150a", (1, 8, 8), 6))
    stand = material("kb-stand", "101012", 0.35, 0.6)
    parts = [box("kb-body", (0.98, 0.3, 0.07), (0, 0, z), body, bevel=0.012)]
    for s in (-1, 1):
        parts.append(box(f"kb-end{s}", (0.03, 0.31, 0.095), (s * 0.505, 0, z + 0.008), wood, bevel=0.008))
    n = 36
    w = 0.92 / n
    for i in range(n):
        parts.append(box(f"kb-w{i}", (w - 0.002, 0.14, 0.016), (-0.46 + (i + 0.5) * w, -0.065, z + 0.042), white, bevel=0.002, segments=1))
        if i % 7 in (0, 1, 3, 4, 5) and i < n - 1:
            parts.append(box(f"kb-b{i}", (w * 0.55, 0.085, 0.018), (-0.46 + (i + 1) * w, -0.038, z + 0.058), black, bevel=0.002, segments=1))
    for i in range(12):
        parts.append(cyl(f"kb-knob{i}", 0.014, 0.02, (-0.34 + i * 0.062, 0.085, z + 0.045), black, sides=10))
    parts.append(box("kb-screen", (0.09, 0.05, 0.004), (-0.42, 0.085, z + 0.037), material("lcd", "2a5a70", 0.2, emit="50b0d0", strength=1.2)))
    for s in (-1, 1):
        parts.append(rod(f"kb-x{s}", (-0.3 * s, 0, FLOOR), (0.3 * s, 0, z - 0.04), 0.014, stand))
        parts.append(rod(f"kb-foot{s}", (0.3 * s, -0.17, FLOOR + 0.015), (0.3 * s, 0.17, FLOOR + 0.015), 0.015, stand))
    pivot = link(bpy.data.objects.new("keyboard", None))
    for p in parts:
        p.parent = pivot
    pivot.location = (x, y, 0)
    pivot.rotation_euler = (0, 0, math.radians(turn))


def mic(x, y, top, reach):
    stand = material("mic-stand", "0e0e10", 0.3, 0.7)
    silver = material("mic-body", "8c8882", 0.45, 0.8)
    mesh = material("mic-mesh", "4a4844", 0.6, 0.6, weave=0.6)
    for a in (90, 210, 330):
        rod(f"mic-foot{a}", (x, y, FLOOR + 0.18), (x + 0.26 * math.cos(math.radians(a)), y + 0.26 * math.sin(math.radians(a)), FLOOR + 0.012), 0.011, stand)
    rod("mic-pole", (x, y, FLOOR + 0.15), (x, y, top), 0.012, stand)
    tip = (x + reach, y - 0.05, top + 0.12)
    rod("mic-boom", (x - reach * 0.45, y + 0.02, top - 0.06), tip, 0.009, stand)
    cyl("mic-clutch", 0.022, 0.05, (x, y, top), stand, rot=(90, 0, 0))
    cyl("mic-weight", 0.03, 0.07, (x - reach * 0.45, y + 0.02, top - 0.06), stand, rot=(0, 60, 0))
    cyl("mic-capsule", 0.036, 0.13, (tip[0], tip[1], tip[2] - 0.085), silver, sides=20)
    cyl("mic-grille", 0.037, 0.06, (tip[0], tip[1], tip[2] - 0.185), mesh, sides=20)
    cyl("mic-cap", 0.038, 0.012, (tip[0], tip[1], tip[2] - 0.22), silver, sides=20)


def lamp(x, y, z, shade_r, warm="ffb060", power=14, floor_stand=True):
    brass = material(f"lamp-brass{x}", "8a6a34", 0.3, 1.0)
    shade = material(f"lamp-shade{x}", "d8b680", 0.9, emit="ffaa55", strength=1.6, weave=0.12)
    cyl(f"shade{x}", shade_r, shade_r * 1.25, (x, y, z), shade, sides=28, r2=shade_r * 0.72, caps=False)
    if floor_stand:
        rod(f"lamp-pole{x}", (x, y, FLOOR), (x, y, z), 0.012, brass)
        cyl(f"lamp-base{x}", 0.16, 0.03, (x, y, FLOOR + 0.015), brass, sides=28)
    light(f"lamp-light{x}", "POINT", (x, y, z), power, warm, size=0.07)


def unseen(o):
    o["unseen"] = True


def quad(name, points, mat):
    """one face, wound so that its front is the side it is seen and lit from"""
    bm = bmesh.new()
    bm.faces.new([bm.verts.new(p) for p in points])
    return mesh_object(name, bm, mat)


def share_of(mat, k):
    """the same material with its own share of the atlas"""
    m = mat.copy()
    m.name = f"{mat.name}-{k}"
    return texel(m, k)


# head to foot the page's camera stands about 3.9 m in front of him and sees the floor from just in front of his feet
FRONT = -1.8


def walls_and_floor(back, wall, floor, ceiling):
    """the floor and side walls he is seen standing in; the ceiling only bounces light"""
    quad("floor", [(-2.7, FRONT, FLOOR), (2.7, FRONT, FLOOR), (2.7, back, FLOOR), (-2.7, back, FLOOR)], share_of(floor, 0.7))
    side = share_of(wall, 0.4)
    top = FLOOR + 3.0
    quad("side-left", [(-2.7, FRONT, FLOOR), (-2.7, back, FLOOR), (-2.7, back, top), (-2.7, FRONT, top)], side)
    quad("side-right", [(2.7, back, FLOOR), (2.7, FRONT, FLOOR), (2.7, FRONT, top), (2.7, back, top)], side)
    unseen(box("ceiling", (5.4, 4.9, 0.04), (0, 0.6, FLOOR + 2.9), ceiling))


def studio():
    wall = material("wall", "2b2a2e", 0.92, weave=0.12)
    wood = material("floor", "6b4426", 0.35, grain=("3b2414", (0.6, 9, 1), 3.2))
    slat = material("slat", "7a5030", 0.5, grain=("52341c", (14, 1, 0.8), 2.5))
    trim = material("trim", "1a1512", 0.5)
    charcoal = material("felt-charcoal", "3a3b40", 0.95, weave=0.35)
    rust = material("felt-rust", "7a3e28", 0.95, weave=0.35)
    oat = material("felt-oat", "8a7a62", 0.95, weave=0.3)
    rug = material("rug", "5a2a24", 0.98, weave=0.5)
    back = 3.0
    walls_and_floor(back, wall, wood, trim)
    box("rug", (2.4, 1.6, 0.012), (0.1, 1.2, FLOOR + 0.006), share_of(rug, 0.6), bevel=0.004)
    box("back", (5.4, 0.06, 3.0), (0, back + 0.03, FLOOR + 1.5), wall)
    box("skirting", (5.2, 0.03, 0.09), (0, back - 0.015, FLOOR + 0.045), trim, bevel=0.006)
    # wooden slat diffuser behind him: calm, warm, nothing busy next to the head
    for i in range(11):
        x = -0.3 + i * 0.06
        d = 0.025 + 0.02 * ((i * 7) % 3)
        box(f"slat{i}", (0.036, d, 2.1), (x, back - d / 2, 0.05), slat, bevel=0.004, segments=1)
    # acoustic panels, staggered, each side
    cols = [(charcoal, rust, charcoal), (oat, charcoal, rust), (charcoal, oat, charcoal)]
    for s in (-1, 1):
        for i in range(3):
            for j in range(3):
                x = s * (0.57 + i * 0.44)
                z = -0.42 + j * 0.44 + (0.11 if i == 1 else 0)
                mat = cols[(i + (s > 0)) % 3][j]
                box(f"panel{s}{i}{j}", (0.4, 0.07, 0.4), (x, back - 0.035, z), mat, bevel=0.022, segments=3)
        for k in range(3):
            box(f"bass{s}{k}", (0.1, 1.0, 0.5), (s * 2.62, 2.0, -0.5 + k * 0.6), charcoal if k != 1 else rust, bevel=0.035, segments=3)
    # guitars on the wall to the left, a shelf and its things on the right
    guitar("acoustic", -0.82, back - 0.14, -0.4, -4, material("spruce", "c08a45", 0.25, grain=("96612a", (24, 1, 0.6), 3)), material("mahogany", "4a2414", 0.35, grain=("2a120a", (20, 1, 1), 3)))
    guitar("electric", -1.26, back - 0.12, -0.26, 5, material("sunburst", "9a2418", 0.18, grain=("4a0c08", (3, 3, 3), 2)), material("maple", "c49a5c", 0.3, grain=("a87c40", (20, 1, 1), 3)), acoustic=False)
    box("shelf", (0.9, 0.24, 0.035), (1.22, back - 0.19, 0.3), slat, bevel=0.006)
    place("boombox", (1.07, back - 0.2, 0.32), height=0.24, turn=-8)
    place("potted_plant_04", (1.52, back - 0.2, 0.32), height=0.26, tris=5000)
    amp(1.38, 2.2, -18)
    keyboard(0.86, 2.15, -0.47, -14)
    mic(-0.62, 1.9, -0.2, 0.1)
    lamp(-1.8, 2.65, 0.28, 0.17, power=26)
    place("side_table_tall_01", (1.85, 2.45, FLOOR), height=0.72, tris=3000)
    lamp(1.85, 2.45, FLOOR + 0.93, 0.12, power=14, floor_stand=False)
    cyl("lamp-foot", 0.05, 0.14, (1.85, 2.45, FLOOR + 0.78), material("ceramic", "2f4a46", 0.2))
    place("potted_plant_02", (-1.95, 2.2, FLOOR), height=1.05, tris=7000)
    # soft warm wash down the back wall from above, a dim cool fill from the front left, and a strip behind the slats
    light("wash", "AREA", (0.0, 2.2, 1.45), 22, "ffd2a0", size=1.2, aim=(0, back, 0.0))
    light("front", "AREA", (-1.2, -0.4, 1.0), 30, "ffe0c0", size=1.4, aim=(0, 2.5, -0.4))
    light("cool", "AREA", (1.8, 0.6, 1.2), 9, "a8c0ff", size=1.0, aim=(0, 2.8, -0.3))
    light("panel-left", "AREA", (-1.5, 2.3, 1.2), 9, "ff9a55", size=0.4, aim=(-1.1, back, 0.0))
    light("panel-right", "AREA", (1.4, 2.4, 1.3), 8, "ffb878", size=0.4, aim=(1.2, back, 0.1))


# ---- the study ----

def picture(name, x, z, w, h, back, frame, canvas):
    box(f"{name}-canvas", (w, 0.02, h), (x, back - 0.015, z), canvas)
    t = 0.035
    for dx, dz, sx, sz in ((0, h / 2, w + t * 2, t), (0, -h / 2, w + t * 2, t), (-w / 2 - t / 2, 0, t, h), (w / 2 + t / 2, 0, t, h)):
        box(f"{name}-frame{dx}{dz}", (sx, 0.045, sz), (x + dx, back - 0.035, z + dz), frame, bevel=0.01)


def books(name, x0, x1, y, z, tall=0.27):
    """a row of books standing on z, some leaning, with gaps"""
    colours = ["5a1e18", "1f3a34", "2a2f4a", "7a5a30", "3a2418", "8a7a5c", "4a1a2a", "24201c", "6a3a1c"]
    mats = [bpy.data.materials.get(f"book{c}") or material(f"book{c}", c, 0.55, weave=0.15) for c in colours]
    gold = bpy.data.materials.get("book-gilt") or material("book-gilt", "b8903c", 0.35, 0.8)
    x, i = x0, 0
    while x < x1 - 0.03:
        w = float(rng.uniform(0.022, 0.052))
        h = tall * float(rng.uniform(0.72, 1.0))
        if rng.random() < 0.07:
            x += 0.05
            continue
        box(f"{name}{i}", (w - 0.003, 0.17, h), (x + w / 2, y, z + h / 2), mats[int(rng.integers(len(mats)))], bevel=0.004, segments=1)
        if rng.random() < 0.5:
            box(f"{name}g{i}", (w - 0.006, 0.002, 0.014), (x + w / 2, y - 0.087, z + h * 0.78), gold)
        x += w
        i += 1


def bookcase(name, x0, x1, back, wood, shelves):
    mid, width = (x0 + x1) / 2, x1 - x0
    top = FLOOR + 2.35
    box(f"{name}-back", (width, 0.02, top - FLOOR), (mid, back - 0.02, (top + FLOOR) / 2), wood)
    for x in (x0, x1):
        box(f"{name}-side{x}", (0.045, 0.28, top - FLOOR), (x, back - 0.15, (top + FLOOR) / 2), wood, bevel=0.008)
    box(f"{name}-cornice", (width + 0.1, 0.32, 0.07), (mid, back - 0.16, top), wood, bevel=0.015)
    for i, z in enumerate(shelves):
        box(f"{name}-shelf{i}", (width, 0.26, 0.032), (mid, back - 0.15, z), wood, bevel=0.005)


def study():
    panel = material("panelling", "7a5230", 0.45, grain=("4e3018", (9, 1, 0.7), 2.6))
    wood = material("case", "4a2a16", 0.35, grain=("2a160a", (7, 7, 0.8), 3))
    trim = material("trim", "3a2212", 0.35)
    floor = material("floor", "6b4426", 0.35, grain=("3b2414", (0.6, 9, 1), 3.2))
    rug = material("rug", "4a1e1c", 0.98, weave=0.5)
    brass = material("brass", "a8823c", 0.28, 1.0)
    back = 3.0
    walls_and_floor(back, panel, floor, trim)
    box("rug", (2.4, 1.6, 0.012), (0.1, 1.2, FLOOR + 0.006), share_of(rug, 0.6), bevel=0.004)
    box("skirting", (5.2, 0.03, 0.09), (0, back - 0.015, FLOOR + 0.045), trim, bevel=0.006)
    box("back", (5.4, 0.06, 3.0), (0, back + 0.03, FLOOR + 1.5), panel)
    # panel mouldings and a chair rail, so the plain wall behind him has depth
    for i in range(-2, 3):
        box(f"stile{i}", (0.05, 0.025, 1.9), (i * 0.34, back - 0.012, 0.45), trim, bevel=0.01)
    box("rail", (5.2, 0.05, 0.07), (0, back - 0.025, -0.5), trim, bevel=0.015)
    picture("landscape", 0.0, 0.74, 0.62, 0.4, back - 0.02, brass, material("oils", "4a5a48", 0.5, grain=("b08a50", (1.5, 1, 3), 2.2)))
    # the bookcase to the left
    bookcase("case", -1.72, -0.56, back, wood, (-1.02, -0.66, -0.3, 0.06, 0.42, 0.78))
    books("base", -1.68, -0.6, back - 0.15, -1.004, 0.3)
    books("low", -1.68, -0.6, back - 0.15, -0.644, 0.3)
    books("mid", -1.68, -0.86, back - 0.15, -0.284, 0.29)
    books("eye", -1.0, -0.6, back - 0.15, 0.076, 0.3)
    books("top", -1.68, -0.9, back - 0.15, 0.436, 0.29)
    books("over", -1.5, -0.6, back - 0.15, 0.796, 0.28)
    place("mantel_clock_01", (-1.2, back - 0.17, 0.076), height=0.26, tris=3000)
    place("brass_vase_01", (-0.72, back - 0.17, -0.284), height=0.24, tris=1500)
    place("brass_vase_01", (-0.72, back - 0.17, 0.436), height=0.18, tris=1200)
    # the window to the right, afternoon light through it
    sky = material("sky", "ffe6c0", 1, emit="ffdcae", strength=1.5)
    wx, wz, ww, wh = 1.02, 0.2, 0.66, 1.05
    box("pane", (ww, 0.01, wh), (wx, back - 0.012, wz), sky)
    frame = material("frame", "d8cdb8", 0.4)
    for dx in (-ww / 2, 0, ww / 2):
        box(f"mullion{dx}", (0.035 if dx == 0 else 0.06, 0.06, wh), (wx + dx, back - 0.04, wz), frame, bevel=0.008)
    for dz in (-wh / 2, -wh / 6, wh / 6, wh / 2):
        box(f"transom{dz}", (ww, 0.055, 0.03 if abs(dz) < wh / 2 else 0.07), (wx, back - 0.04, wz + dz), frame, bevel=0.006)
    box("sill", (ww + 0.16, 0.16, 0.035), (wx, back - 0.09, wz - wh / 2 - 0.035), frame, bevel=0.01)
    drape("curtain", 1.32, 1.66, FLOOR, 1.15, back - 0.14, 4, 0.045, material("velvet-green", "23382c", 0.95, weave=0.25), gather=0.35, waist=-0.25)
    cyl("pole", 0.016, 1.2, (1.15, back - 0.14, 1.16), brass, rot=(0, 90, 0), sides=10)
    # a reading chair and a side table with the lamp
    place("mid_century_lounge_chair", (1.12, 2.3, FLOOR), height=0.9, turn=-28, tris=7000)
    place("side_table_tall_01", (-1.0, 2.25, FLOOR), height=0.66, tris=2500)
    lamp(-1.0, 2.25, -0.2, 0.13, power=12, floor_stand=False)
    cyl("lamp-foot", 0.035, 0.22, (-1.0, 2.25, -0.38), brass)
    lamp(1.85, 2.6, 0.45, 0.16, power=20)
    place("potted_plant_02", (-2.0, 2.3, FLOOR), height=1.2, tris=6000)
    light("window", "AREA", (wx, back - 0.2, wz + 0.1), 26, "ffd8a8", size=0.7, aim=(-0.4, 1.0, -0.5))
    light("front", "AREA", (-1.2, -0.4, 1.0), 26, "ffdcb8", size=1.4, aim=(0, 2.5, -0.4))
    light("down", "AREA", (-1.1, 2.3, 1.4), 10, "ffc888", size=0.4, aim=(-1.15, back, -0.1))
    light("centre", "AREA", (0.0, 2.3, 1.4), 7, "ffd0a0", size=0.4, aim=(0, back, 0.5))


def drape(name, x0, x1, z0, z1, y, folds, depth, mat, gather=0.0, waist=0.0):
    """a hanging cloth in folds, facing the camera; `gather` narrows it at height `waist` (a tie-back)"""
    nx, nz = folds * 12, 40
    bm = bmesh.new()
    grid = []
    mid = (x0 + x1) / 2
    for j in range(nz + 1):
        z = z0 + (z1 - z0) * j / nz
        g = 1 - gather * math.exp(-((z - waist) / 0.22) ** 2)
        row = []
        for i in range(nx + 1):
            t = i / nx
            phase = t * folds * 2 * math.pi + 0.6 * math.sin(z * 2.3 + t * 5)
            row.append(bm.verts.new((mid + (x0 + (x1 - x0) * t - mid) * g, y + depth * math.sin(phase) + depth * 0.3 * math.sin(phase * 2.3), z)))
        grid.append(row)
    for j in range(nz):
        for i in range(nx):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    return mesh_object(name, bm, mat)


# ---- the painting rooms ----

def shell(back, wall, floor, ceiling):
    """the room around the view: only the back wall is seen, the rest bounces light"""
    walls_and_floor(back, wall, floor, ceiling)
    box("back", (5.4, 0.06, 3.0), (0, back + 0.03, FLOOR + 1.5), wall)


def lathe(name, profile, loc, mat, sides=32, flutes=0, depth=0.0):
    """a turned shape: (radius, z) from the bottom up, optionally fluted"""
    bm = bmesh.new()
    rings = []
    for r, z in profile:
        ring = []
        for i in range(sides):
            a = 2 * math.pi * i / sides
            k = r * (1 - depth * (0.5 + 0.5 * math.cos(a * flutes)) if flutes else 1)
            ring.append(bm.verts.new((k * math.cos(a), k * math.sin(a), z)))
        rings.append(ring)
    for a, b in zip(rings, rings[1:]):
        for i in range(sides):
            bm.faces.new((a[i], a[(i + 1) % sides], b[(i + 1) % sides], b[i]))
    bm.faces.new(rings[-1])
    return mesh_object(name, bm, mat, loc)


def swag(name, x0, x1, z, drop, y, mat, fringe=None):
    """cloth slung between two points, falling in curved folds"""
    nu, nv = 48, 24
    bm = bmesh.new()
    grid = []
    for j in range(nv + 1):
        v = j / nv
        row = []
        for i in range(nu + 1):
            u = i / nu
            sag = math.sin(math.pi * u) ** 0.8
            row.append(bm.verts.new((x0 + (x1 - x0) * u, y - 0.055 * math.sin(v * 5 * math.pi) * sag - 0.05 * sag * v, z - v * (0.05 + drop * sag) - 0.02 * math.sin(v * 5 * math.pi) * sag)))
        grid.append(row)
    for j in range(nv):
        for i in range(nu):
            bm.faces.new((grid[j][i], grid[j + 1][i], grid[j + 1][i + 1], grid[j][i + 1]))
    edge = [v.co.copy() for v in grid[nv]]
    mesh_object(name, bm, mat)
    if fringe:
        for i, (a, b) in enumerate(zip(edge, edge[1:])):
            rod(f"{name}-braid{i}", a, b, 0.012, fringe, sides=6)
            cyl(f"{name}-tassel{i}", 0.009, 0.06, (a.x, a.y - 0.01, a.z - 0.035), fringe, sides=6, r2=0.004)


def candle(x, y, z, wax, flame, power=4):
    cyl("candle", 0.018, 0.17, (x, y, z + 0.085), wax, sides=12)
    lathe("flame", [(0.001, 0), (0.014, 0.018), (0.009, 0.04), (0.001, 0.065)], (x, y, z + 0.175), flame, sides=10)
    light("candle-light", "POINT", (x, y - 0.03, z + 0.22), power, "ff9a40", size=0.02)


def rembrandt():
    plaster = material("plaster", "3a2a1c", 0.95, grain=("21170f", (1.3, 1, 1), 2.1))
    boards = material("boards", "33200f", 0.5, grain=("1c1108", (0.7, 8, 1), 3))
    stone = material("reveal", "6a5438", 0.9, weave=0.3)
    lead = material("lead", "1c1812", 0.5, 0.6)
    oak = material("oak", "4a2a12", 0.35, grain=("281406", (1, 9, 9), 3))
    velvet = material("velvet-russet", "4a130c", 0.9, weave=0.3)
    cloth = material("carpet-cloth", "5a2410", 0.95, grain=("2a1c10", (9, 9, 9), 3))
    brass = material("brass-old", "8a6828", 0.3, 1.0)
    back = 3.0
    shell(back, plaster, boards, boards)
    # a leaded window high on the left, in a deep stone reveal
    wx, wz, ww, wh = -0.98, 0.42, 0.52, 0.72
    glass = material("glass", "ffe2b0", 1, emit="ffd9a0", strength=2.2)
    box("pane", (ww, 0.01, wh), (wx, back - 0.012, wz), glass)
    for i in range(-7, 8):
        for slope in (-1.6, 1.6):
            # the part of the line z = slope * (x - x0) inside the pane
            x0 = i * 0.11
            lo, hi = sorted((x0 - wh / 2 / slope, x0 + wh / 2 / slope))
            lo, hi = max(lo, -ww / 2), min(hi, ww / 2)
            if hi - lo > 0.02:
                rod(f"came{i}{slope}", (wx + lo, back - 0.03, wz + slope * (lo - x0)), (wx + hi, back - 0.03, wz + slope * (hi - x0)), 0.005, lead, sides=4)
    for dx in (-ww / 2 - 0.04, ww / 2 + 0.04):
        box(f"jamb{dx}", (0.09, 0.16, wh + 0.16), (wx + dx, back - 0.08, wz), stone, bevel=0.012)
    box("lintel", (ww + 0.2, 0.17, 0.09), (wx, back - 0.085, wz + wh / 2 + 0.04), stone, bevel=0.012)
    box("ledge", (ww + 0.24, 0.22, 0.08), (wx, back - 0.11, wz - wh / 2 - 0.04), stone, bevel=0.015)
    box("mullion", (0.035, 0.05, wh), (wx, back - 0.04, wz), oak, bevel=0.006)
    # the table's edge, lower right, with a candle and a still life
    box("table-top", (1.15, 0.6, 0.05), (1.08, 2.4, -0.46), oak, bevel=0.012)
    for x in (0.57, 1.6):
        lathe(f"table-leg{x}", [(0.045, 0), (0.06, 0.08), (0.035, 0.16), (0.055, 0.45), (0.035, 0.6), (0.05, 0.66)], (x, 2.2, FLOOR), oak, sides=14)
    drape("table-cloth", 0.95, 1.5, -0.92, -0.43, 2.07, 3, 0.022, cloth)
    place("wooden_candlestick", (0.72, 2.3, -0.435), height=0.22, tris=2000)
    candle(0.72, 2.3, -0.26, material("wax", "e8d9b0", 0.6), material("fire", "ffb050", 1, emit="ff9a30", strength=12), power=3)
    place("book_encyclopedia_set_01", (1.05, 2.45, -0.435), height=0.2, turn=-12, tris=2500)
    place("brass_goblets", (0.92, 2.22, -0.435), height=0.16, tris=3000)
    drape("curtain", 0.92, 1.7, FLOOR, 1.2, back - 0.18, 5, 0.07, velvet, gather=0.3, waist=0.12)
    swag("valance", 0.55, 1.75, 0.86, 0.22, back - 0.26, velvet)
    rod("tie", (1.1, back - 0.27, 0.15), (1.5, back - 0.27, 0.07), 0.014, brass)
    picture("leaning", -0.42, -0.62, 0.42, 0.5, back - 0.1, brass, material("varnish", "2a1c0c", 0.3, grain=("5a3c14", (2, 1, 3), 3)))
    light("window", "AREA", (wx + 0.05, back - 0.2, wz), 9, "ffd49a", size=0.4, aim=(0.1, 2.6, -0.5))
    light("shaft", "AREA", (-1.5, 2.1, 1.25), 32, "ffc888", size=0.35, aim=(0.1, back, -0.05))
    light("fill", "AREA", (-1.0, -0.4, 0.8), 5, "c89060", size=1.5, aim=(0.3, 2.5, -0.4))


def royal():
    damask = material("damask", "3a0d10", 0.7, grain=("58181a", (6, 1, 3.5), 2.4))
    gilt = material("gilt", "c09338", 0.3, 1.0)
    crimson = material("crimson", "7a0c14", 0.75, weave=0.22)
    deep = material("crimson-deep", "4a060c", 0.85, weave=0.25)
    marble = material("marble", "d8d0c0", 0.2, grain=("8a7e70", (3, 3, 0.7), 2.2))
    gildwood = material("gildwood", "a87c2a", 0.35, 0.85, weave=0.2)
    parquet = material("parquet", "5a3416", 0.65, grain=("321a0a", (6, 6, 1), 3))
    dark = material("ceiling-dark", "2a1a10", 0.8)
    back = 3.0
    shell(back, damask, parquet, dark)
    for x0, x1 in ((-0.52, 0.52), (-1.7, -0.62), (0.62, 1.7)):
        mid, w = (x0 + x1) / 2, x1 - x0
        for dz in (-0.45, 0.95):
            box(f"mould{x0}{dz}", (w, 0.035, 0.028), (mid, back - 0.018, dz), gilt, bevel=0.008)
        for x in (x0, x1):
            box(f"mouldv{x}", (0.028, 0.035, 1.4), (x, back - 0.018, 0.25), gilt, bevel=0.008)
    box("dado", (5.2, 0.06, 0.09), (0, back - 0.03, -0.55), gilt, bevel=0.02)
    # the column on its pedestal, left
    cx, cy = -0.98, 2.55
    box("plinth", (0.46, 0.46, 0.62), (cx, cy, FLOOR + 0.31), marble, bevel=0.015)
    box("plinth-cap", (0.52, 0.52, 0.07), (cx, cy, FLOOR + 0.655), marble, bevel=0.015)
    base = FLOOR + 0.69
    lathe("column-base", [(0.21, 0), (0.22, 0.035), (0.19, 0.07), (0.165, 0.09), (0.185, 0.125), (0.155, 0.16)], (cx, cy, base), marble)
    lathe("column", [(0.145, 0), (0.142, 0.9), (0.132, 1.8)], (cx, cy, base + 0.16), marble, sides=80, flutes=20, depth=0.08)
    lathe("collar", [(0.155, 0), (0.168, 0.02), (0.155, 0.04)], (cx, cy, base + 0.15), gilt)
    # the chair's carved back, right: a gilt frame round crimson velvet, finials and a crest
    hx, hy, tilt = 0.8, 2.3, -12
    back_outline = [(-0.23, -0.35), (0.23, -0.35), (0.24, 0.12), (0.2, 0.25), (0.11, 0.3), (0, 0.36), (-0.11, 0.3), (-0.2, 0.25), (-0.24, 0.12)]
    slab("throne-frame", back_outline, 0.07, (hx, hy, -0.17), gildwood, rot=(0, 0, tilt), bevel=0.018)
    slab("throne-velvet", [(x * 0.74, z * 0.76) for x, z in back_outline], 0.035, (hx - 0.01, hy - 0.04, -0.17), crimson, rot=(0, 0, tilt), bevel=0.016)
    c, sn = math.cos(math.radians(tilt)), math.sin(math.radians(tilt))
    for s in (-1, 1):
        px, py = hx + s * 0.26 * c, hy + s * 0.26 * sn
        lathe(f"post{s}", [(0.035, -0.75), (0.028, -0.3), (0.04, 0.0), (0.026, 0.08), (0.03, 0.26), (0.045, 0.29), (0.02, 0.32), (0.04, 0.36), (0.03, 0.39), (0.004, 0.43)], (px, py, -0.17), gildwood, sides=14)
    for i, (x, z, r) in enumerate(((0, 0.385, 0.042), (-0.055, 0.355, 0.028), (0.055, 0.355, 0.028), (-0.1, 0.325, 0.02), (0.1, 0.325, 0.02))):
        cyl(f"crest{i}", r, 0.04, (hx + x * c, hy + x * sn - 0.03, -0.17 + z), gilt, rot=(90, 0, 0), sides=16)
    for i in range(22):
        u = i / 21
        x = -0.165 + 0.33 * u
        cyl(f"stud{i}", 0.008, 0.012, (hx + x * c, hy + x * sn - 0.062, -0.17 + 0.2 + 0.05 * math.sin(math.pi * u)), gilt, rot=(90, 0, 0), sides=8)
    box("throne-seat", (0.56, 0.46, 0.09), (hx - 0.03, hy - 0.2, -0.6), crimson, rot=(0, 0, tilt), bevel=0.03, segments=3)
    box("throne-apron", (0.58, 0.48, 0.07), (hx - 0.03, hy - 0.2, -0.675), gildwood, rot=(0, 0, tilt), bevel=0.015)
    for dx, dy in ((-0.25, -0.4), (0.25, -0.4), (-0.25, -0.0), (0.25, -0.0)):
        lathe(f"throne-leg{dx}{dy}", [(0.022, 0), (0.038, 0.04), (0.024, 0.12), (0.045, 0.36), (0.035, -0.69 - FLOOR)], (hx - 0.03 + dx * c - dy * sn, hy + dx * sn + dy * c, FLOOR), gildwood, sides=10)
    # heavy drapery: a curtain tied back on the right, swags across the top
    drape("curtain", 1.05, 1.85, FLOOR, 1.35, back - 0.2, 6, 0.08, crimson, gather=0.45, waist=0.0)
    drape("curtain-left", -1.95, -1.3, FLOOR, 1.35, back - 0.2, 5, 0.07, deep)
    swag("swag-left", -1.6, -0.15, 0.93, 0.34, 2.62, crimson, fringe=gilt)
    swag("swag-right", -0.15, 1.6, 0.95, 0.3, 2.66, deep, fringe=gilt)
    for x in (-0.15,):
        cyl("boss", 0.07, 0.05, (x, 2.55, 0.9), gilt, rot=(90, 0, 0), sides=20)
        drape("tail", x - 0.09, x + 0.09, 0.56, 0.9, 2.56, 3, 0.02, crimson)
    light("key", "AREA", (-1.5, 0.9, 1.3), 34, "ffdcb0", size=0.8, aim=(0.1, 2.8, -0.3))
    light("front", "AREA", (1.2, -0.3, 0.8), 14, "ffe4c8", size=1.4, aim=(0.3, 2.5, -0.3))
    light("top", "AREA", (0.6, 2.0, 1.55), 10, "ffc880", size=0.5, aim=(0.7, 2.7, -0.1))


# ---- the hangar, with N563VW (owyn-wkk.24) ----

def aircraft(loc, heading):
    """his Cherokee Six as tools/blender/plane_pa32.py built it, copied in; its painted-on shadow is left out"""
    with bpy.data.libraries.load(f"{SHARE}/source/plane-pa32-scene.blend") as (have, want):
        want.objects = [n for n in have.objects if n.startswith("plane-") and n != "plane-cam"]
    pivot = link(bpy.data.objects.new("n563vw", None))
    pivot.location = loc
    pivot.rotation_euler = (0, 0, math.radians(-heading))
    for o in want.objects:
        link(o)
        if not o.parent:
            o.parent = pivot
        if o.type == "MESH":
            for m in o.data.materials:
                # many of its faces are wound either way: the bake turns them to the camera
                m["texel"], m["face_camera"] = 3.0, True


def texel(m, k):
    """how much of the atlas a material's surfaces get, against their size"""
    m["texel"] = k
    return m


def hangar():
    floor_z = -1.6  # standing
    concrete = texel(material("concrete", "8a8880", 0.42, grain=("7a7870", (0.6, 0.6, 1), 1.1)), 0.7)
    sheet = texel(material("sheet", "9aa0a2", 0.45, 0.4, weave=0.08), 0.7)
    block = texel(material("block", "b9b4a6", 0.9, weave=0.2), 0.7)
    steel = material("steel", "6a2a20", 0.45, 0.5)
    roof = texel(material("roof", "565a5c", 0.7), 0.5)
    paint = material("line", "d0a018", 0.5)
    red = material("chest-red", "8a1a14", 0.3, 0.3)
    dark = material("rubber", "101012", 0.6)
    lamp_glass = material("highbay", "fff4e0", 1, emit="fff0d8", strength=14)
    sky = texel(material("outside", "cfe0f0", 1, emit="d6e6fa", strength=3.2), 0.3)
    tarmac = texel(material("apron", "8a8880", 0.8, emit="9a9890", strength=0.7), 0.3)
    far = texel(material("treeline", "2c4030", 1, emit="34483a", strength=0.6), 0.3)
    back = 26.0
    def slab_floor(name, x0, x1, y0, y1, k):
        quad(name, [(x0, y0, floor_z), (x1, y0, floor_z), (x1, y1, floor_z), (x0, y1, floor_z)], share_of(concrete, k))

    # one floor, baked all the way to in front of him; more of the atlas where he stands
    slab_floor("floor-near", -3.5, 3.5, -2.0, 6.0, 1.2)
    slab_floor("floor-left", -12, -3.5, -2.0, 6.0, 0.35)
    slab_floor("floor-right", 3.5, 12, -2.0, 6.0, 0.35)
    slab_floor("floor-far", -12, 12, 6.0, 27.0, 0.6)
    box("line", (0.14, 28, 0.012), (-1.6, 12, floor_z + 0.006), paint)
    box("line-cross", (9, 0.14, 0.012), (2.6, 9.5, floor_z + 0.006), paint)
    unseen(box("roof", (24, 31, 0.1), (0, 11, floor_z + 8.2), roof))
    for side in (-1, 1):
        unseen(box(f"side{side}", (0.2, 31, 8.2), (side * 12, 11, floor_z + 4.1), sheet))
    # the far end: block to head height, sheet above, the big door open to the apron on the right
    door0, door1, head = -1.0, 9.0, floor_z + 4.6
    for x0, x1 in ((-12, door0), (door1, 12)):
        mid, w = (x0 + x1) / 2, x1 - x0
        box(f"blockwall{x0}", (w, 0.3, 2.4), (mid, back, floor_z + 1.2), block)
        box(f"sheetwall{x0}", (w, 0.2, 4.6), (mid, back, floor_z + 4.7), sheet)
        for i in range(int(w / 0.6)):
            box(f"rib{x0}{i}", (0.09, 0.08, 4.6), (x0 + 0.3 + i * 0.6, back - 0.14, floor_z + 4.7), sheet)
    box("over-door", (door1 - door0, 0.2, 2.4), ((door0 + door1) / 2, back, head + 1.2), sheet)
    for x in (door0, door1):
        box(f"jamb{x}", (0.3, 0.4, 4.6), (x, back - 0.1, floor_z + 2.3), steel)
    box("door-rail", (door1 - door0 + 0.6, 0.4, 0.25), ((door0 + door1) / 2, back - 0.1, head), steel)
    box("sky", (16, 0.1, 8), (4, back + 6, floor_z + 4.5), sky)
    box("apron", (16, 6, 0.05), (4, back + 3, floor_z - 0.06), tarmac)
    for i in range(16):
        r = 0.7 + 0.5 * float(rng.random())
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)
        mesh_object(f"tree{i}", bm, far, (-3 + i * 1.0, back + 5.6, floor_z + r * 0.4))
    # a row of high windows along the far wall, left
    for i in range(4):
        x = -10.2 + i * 2.3
        box(f"win{i}", (1.6, 0.05, 0.9), (x, back - 0.22, floor_z + 3.6), sky)
        for dx in (-0.8, 0, 0.8):
            box(f"winbar{i}{dx}", (0.07, 0.08, 0.95), (x + dx, back - 0.26, floor_z + 3.6), steel)
    # roof trusses, bay after bay
    for y in (11.0, 16.0, 21.0, 25.4):
        z = floor_z + 5.0
        n = 14
        low = [(-12 + 24 * i / n, y, z + 0.5 * math.sin(math.pi * i / n)) for i in range(n + 1)]
        high = [(x, y, zz + 0.55 + 0.6 * math.sin(math.pi * i / n)) for i, (x, _, zz) in enumerate(low)]
        for i in range(n):
            rod(f"tl{y}{i}", low[i], low[i + 1], 0.07, steel, sides=6)
            rod(f"th{y}{i}", high[i], high[i + 1], 0.07, steel, sides=6)
            rod(f"tv{y}{i}", low[i], high[i], 0.045, steel, sides=5)
            rod(f"td{y}{i}", low[i], high[i + 1], 0.04, steel, sides=5)
    for y in (13.5, 18.5, 23):
        for x in (-6, 0, 6):
            cyl(f"highbay{x}{y}", 0.32, 0.22, (x, y, floor_z + 5.0), lamp_glass, sides=16, r2=0.14)
            light(f"bay{x}{y}", "AREA", (x, y, floor_z + 4.8), 110, "fff0d8", size=0.6, aim=(x, y, floor_z))
    for x in (-11.0, 11.0):
        for y in (14.0, 21.0):
            box(f"column{x}{y}", (0.35, 0.35, 7), (x, y, floor_z + 3.5), steel)
    # the bench end of the hangar, left
    chest_at = (-4.3, 13.0, floor_z)
    place("metal_tool_chest", chest_at, height=1.35, turn=14, tris=3000)
    place("barrel_03", (-5.6, 14.2, floor_z), height=0.95, tris=1500)
    place("barrel_03", (-6.3, 13.6, floor_z), height=0.95, turn=70, tris=1500)
    place("ladder_sectioned_01", (-7.4, 17.0, floor_z), height=2.9, turn=8, tris=2500)
    place("wooden_crate_02", (-4.9, 18.0, floor_z), height=0.8, turn=20, tris=800)
    box("bench", (2.6, 0.8, 0.09), (-6.2, 19.5, floor_z + 0.9), material("bench-top", "5a3a20", 0.5))
    for x in (-7.4, -5.0):
        for y in (19.2, 19.8):
            box(f"bench-leg{x}{y}", (0.08, 0.08, 0.9), (x, y, floor_z + 0.45), dark)
    box("locker", (1.5, 0.5, 1.9), (-8.6, 24.0, floor_z + 0.95), red, bevel=0.03)
    for i in range(3):
        place("old_tyre", (-3.2 - i * 0.08, 20.0, floor_z + i * 0.19), height=0.2, turn=i * 47, tris=900)
    aircraft((3.5, 18.0, floor_z), 72)
    light("door", "AREA", (4, back - 0.6, floor_z + 2.8), 900, "e4eeff", size=6, aim=(2, 8, floor_z))
    light("key", "AREA", (-5, 7, floor_z + 4.6), 420, "ffe6c8", size=2.5, aim=(3, 15, floor_z + 1))
    light("plane-fill", "AREA", (1.5, 10.5, 1.2), 110, "fff6ec", size=3, aim=(4, 18, floor_z + 1.3))
    light("fill-front", "AREA", (3, 3, 2.0), 90, "f0f0ff", size=3, aim=(1, 16, -0.5))
    # where he stands, head to foot
    light("stand", "AREA", (1.5, 1.5, floor_z + 4.6), 80, "fff0d8", size=2.5, aim=(0, 1.0, floor_z))


# ---- under a bridge at night (owyn-wkk.26) ----

FIRE = (0.5, 1.5, -0.22)  # the top of the drum; config/rooms.json "fire" is the same point, y up


def carton(name, x, y, z, w, d, h, mat, tape, turn=0.0, tilt=0.0):
    """a taped cardboard box standing on z"""
    box(name, (w, d, h), (x, y, z + h / 2), mat, rot=(0, tilt, turn), bevel=0.008, segments=1)
    c, s = math.cos(math.radians(turn)), math.sin(math.radians(turn))
    front = -d / 2 - 0.002
    box(f"{name}-tape", (w * 0.16, 0.003, h * 0.98), (x - front * s, y + front * c, z + h / 2), tape, rot=(0, tilt, turn))
    box(f"{name}-seam", (w * 0.96, 0.003, 0.006), (x - front * s, y + front * c, z + h * 0.82), tape, rot=(0, tilt, turn))


def bridge():
    board = [material(f"cardboard{i}", c, 0.9, grain=(g, (40, 40, 2), 1.6)) for i, (c, g) in enumerate((("8c6a42", "7a5a36"), ("9c7a50", "8a683f"), ("75573a", "66492e")))]
    tape = material("tape", "a88a5a", 0.35)
    tarp = material("tarp", "27455c", 0.45, weave=0.2)
    wool = material("blanket", "5a2e24", 0.98, weave=0.45)
    roll = material("bedroll", "3c4230", 0.95, weave=0.35)
    strap = material("strap", "1c1a16", 0.7)
    concrete = texel(material("concrete", "6e6c66", 0.85, grain=("4c4a45", (1.2, 1.2, 0.5), 2.0)), 0.8)
    wet = texel(material("wet-ground", "1c1b1a", 0.32, grain=("262422", (1.5, 1.5, 1), 3)), 0.6)
    puddle = texel(material("puddle", "0c0d10", 0.04, 0.6), 0.6)
    rust = material("drum-rust", "4a2616", 0.6, 0.55, grain=("1c1410", (5, 5, 2), 3))
    ember = material("ember", "ff6a18", 1, emit="ff5a10", strength=9)
    hole = material("drum-hole", "200602", 1, emit="ff4206", strength=0.5)
    sky = texel(material("night", "101a30", 1, emit="16223e", strength=0.55), 0.15)
    tower = texel(material("tower", "0b0e16", 1, emit="0d111c", strength=0.5), 0.3)
    panes = [material(f"pane{i}", c, 1, emit=c, strength=k) for i, (c, k) in enumerate((("ffc878", 2.6), ("a8c8ff", 1.8), ("ff9a50", 3.0)))]
    sodium = material("sodium", "ffa850", 1, emit="ff9c40", strength=22)
    white = material("streetlamp", "d8e4ff", 1, emit="d8e4ff", strength=14)

    # ground: wet asphalt with puddles
    box("ground", (40, 34, 0.1), (0, 13, FLOOR - 0.05), wet)
    for i, (x, y, rx, ry) in enumerate(((-0.6, 4.2, 0.6, 0.45), (0.75, 5.2, 0.8, 0.7), (-1.6, 6.8, 1.0, 0.8), (1.9, 3.7, 0.5, 0.4), (0.1, 8.6, 1.4, 1.1))):
        o = cyl(f"puddle{i}", 1, 0.004, (x, y, FLOOR + 0.003), puddle, sides=28)
        o.scale = (rx, ry, 1)
    # the bridge: deck overhead with its girders, two piers
    box("deck", (14, 7.0, 0.3), (0, 1.0, 1.22), concrete)
    for y in (1.7, 2.7, 3.55, 4.35):
        box(f"girder{y}", (14, 0.22, 0.24), (0, y, 0.95), concrete, bevel=0.012, segments=1)
    for x in (-1.75, 2.25):
        box(f"pier{x}", (0.75, 0.6, 2.4), (x, 3.7, FLOOR + 1.2), concrete, bevel=0.06)
        box(f"pier-cap{x}", (1.05, 0.75, 0.2), (x, 3.7, 0.74), concrete, bevel=0.03, segments=1)
    # his house: cartons stacked into a wall on the left, a flattened one and a tarp leaning over as the roof
    carton("c0", -1.02, 2.25, FLOOR, 0.62, 0.5, 0.52, board[0], tape, turn=8)
    carton("c1", -0.42, 2.38, FLOOR, 0.56, 0.45, 0.46, board[2], tape, turn=-4)
    carton("c2", -0.98, 2.3, FLOOR + 0.52, 0.55, 0.46, 0.44, board[1], tape, turn=-6)
    carton("c3", -0.43, 2.4, FLOOR + 0.46, 0.46, 0.4, 0.4, board[0], tape, turn=10)
    carton("c4", -0.92, 2.34, FLOOR + 0.96, 0.5, 0.42, 0.38, board[2], tape, turn=5)
    carton("c5", -0.45, 2.42, FLOOR + 0.86, 0.4, 0.36, 0.3, board[1], tape, turn=-12, tilt=3)
    carton("c6", -1.55, 2.0, FLOOR, 0.45, 0.5, 0.9, board[1], tape, turn=22)
    box("lean-card", (0.85, 0.55, 0.018), (-0.55, 2.22, 0.3), board[1], rot=(8, 17, -3), bevel=0.004)
    # the tarp: from the stack down behind him, sagging
    bm = bmesh.new()
    n, m = 26, 10
    grid = []
    for j in range(m + 1):
        v = j / m
        grid.append([bm.verts.new((-1.35 + 1.75 * (i / n), 2.02 + 0.55 * v + 0.012 * math.sin(i * 1.7 + j), 0.5 - 0.3 * (i / n) - 0.09 * math.sin(math.pi * i / n) + 0.1 * v + 0.018 * math.sin(i * 1.3) * math.sin(j * 0.9 + 1))) for i in range(n + 1)])
    for j in range(m):
        for i in range(n):
            bm.faces.new((grid[j][i], grid[j][i + 1], grid[j + 1][i + 1], grid[j + 1][i]))
    mesh_object("tarp", bm, tarp)
    drape("tarp-fall", 0.22, 0.52, FLOOR, 0.22, 2.5, 3, 0.035, tarp)
    rod("pole", (0.4, 2.3, FLOOR), (0.38, 2.45, 0.28), 0.018, strap)
    # the bed: flattened cardboard on pallets' height, a rolled sleeping bag and a folded blanket
    for i in range(3):
        box(f"mat{i}", (0.95, 0.6, 0.03), (-0.3 + 0.04 * i, 2.02, -0.93 + i * 0.032), board[(i + 1) % 3], rot=(0, 0, (-3, 2, -1)[i]))
    carton("bed-base", -0.3, 2.02, FLOOR, 0.8, 0.5, 0.2, board[2], tape)
    cyl("bedroll", 0.11, 0.52, (-0.42, 1.98, -0.73), roll, rot=(0, 90, 6), sides=24)
    for dx in (-0.13, 0.13):
        cyl(f"strap{dx}", 0.114, 0.035, (-0.42 + dx, 1.98 + dx * 0.1, -0.73), strap, rot=(0, 90, 6), sides=24)
    box("blanket", (0.34, 0.4, 0.09), (0.06, 1.98, -0.795), wool, rot=(0, 0, -7), bevel=0.035, segments=3)
    place("wooden_crate_02", (0.95, 2.25, FLOOR), height=0.42, turn=-18, tris=800)
    # the oil drum, ribbed, holed, glowing inside
    fx, fy, fz = FIRE
    lathe("drum", [(0.2, FLOOR - fz), (0.215, FLOOR - fz + 0.03), (0.2, FLOOR - fz + 0.05), (0.2, -0.64), (0.213, -0.62), (0.2, -0.6), (0.2, -0.33), (0.213, -0.31), (0.2, -0.29), (0.2, -0.02), (0.214, -0.005), (0.205, 0.012)], (fx, fy, fz), rust, sides=36)
    me = bpy.context.scene.collection.objects["drum"].data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[-1]], context="FACES_ONLY")  # open at the top
    bm.to_mesh(me)
    bm.free()
    cyl("coals", 0.195, 0.02, (fx, fy, fz - 0.06), ember, sides=24)
    for i, a in enumerate((-128, -104, -80, -55)):
        r = math.radians(a)
        z = fz - 0.42 - 0.05 * (i % 2)
        box(f"hole{i}", (0.05, 0.006, 0.075), (fx + 0.202 * math.cos(r), fy + 0.202 * math.sin(r), z), hole, rot=(0, 0, a + 90), bevel=0.002, segments=1)
    for i in range(4):
        rod(f"stick{i}", (fx + (i - 1.5) * 0.06, fy + 0.04, fz - 0.07), (fx + (1.5 - i) * 0.07, fy - 0.02 + 0.03 * i, fz + 0.05 + 0.015 * i), 0.014, material(f"char{i}", "0c0806", 0.95))
    # beyond the bridge: the night, the city across, street lamps
    box("sky", (60, 0.1, 26), (0, 30, 6), sky)
    for i in range(34):
        x = -13 + i * 0.8 + float(rng.random()) * 0.3
        h = 0.8 + float(rng.random()) * 3.2
        y = 21 + float(rng.random()) * 5
        box(f"tower{i}", (0.75, 0.5, h), (x, y, FLOOR + h / 2), tower)
        for k in range(int(h * 4)):
            if rng.random() < 0.55:
                box(f"w{i}-{k}", (0.11, 0.01, 0.1), (x + float(rng.random() - 0.5) * 0.55, y - 0.26, FLOOR + 0.25 + float(rng.random()) * (h - 0.35)), panes[int(rng.integers(3))])
    for i, (x, y, z) in enumerate(((-3.4, 11, 0.55), (-0.75, 14, 0.3), (1.05, 9.5, 0.5), (3.2, 13, 0.6), (5.5, 16, 0.5), (-6.5, 17, 0.7), (0.45, 18, 0.05), (2.0, 19, -0.2))):
        rod(f"lamp-post{i}", (x, y, FLOOR), (x, y, z), 0.025, strap, sides=5)
        bm = bmesh.new()
        bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.065)
        mesh_object(f"lamp{i}", bm, white if i % 3 == 2 else sodium, (x, y, z))
        light(f"street{i}", "POINT", (x, y - 0.1, z - 0.08), 45, "d8e4ff" if i % 3 == 2 else "ff9c40", size=0.1)
    light("fire", "POINT", (fx, fy, fz + 0.24), 30, "ff7a28", size=0.09)
    light("city", "AREA", (1.2, 6.5, 0.2), 60, "ffb070", size=3, aim=(-0.6, 2.5, -0.3))
    light("fire-low", "POINT", (fx - 0.05, fy - 0.38, fz - 0.45), 2, "ff5a14", size=0.05)
    light("moon", "AREA", (-2.5, 5.5, 1.0), 85, "7f9cd8", size=1.5, aim=(0.2, 2.5, -0.6))
    light("front", "AREA", (-1.4, -0.2, 0.6), 13, "8090c0", size=1.5, aim=(0, 2.5, -0.4))


# ---- the big top (owyn-wkk.43) ----

# the marquee arch and the ring the page hangs its running bulbs on (src/scenedebug/show.ts has the same numbers, y up)
ARCH = {"y": 2.2, "z": -0.35, "r": 0.98}
RING = {"y": 3.0, "r": 2.9, "top": -0.98}
POLE = (1.9, 7.5)


def star(name, x, y, z, r, mat):
    pts = [((r if i % 2 == 0 else r * 0.45) * math.sin(i * math.pi / 5), (r if i % 2 == 0 else r * 0.45) * math.cos(i * math.pi / 5)) for i in range(10)]
    slab(name, pts, 0.012, (x, y, z), mat, bevel=0)


def band(name, profile, a0, a1, steps, centre, mat):
    """a (radius, z) profile swept round `centre` from angle a0 to a1 (degrees, 90 = away from the viewer)"""
    bm = bmesh.new()
    rings = []
    for i in range(steps + 1):
        a = math.radians(a0 + (a1 - a0) * i / steps)
        rings.append([bm.verts.new((centre[0] + r * math.cos(a), centre[1] + r * math.sin(a), z)) for r, z in profile])
    for a, b in zip(rings, rings[1:]):
        for j in range(len(profile) - 1):
            bm.faces.new((a[j], b[j], b[j + 1], a[j + 1]))
    return mesh_object(name, bm, mat)


def circus():
    floor_z = -1.3
    red = material("canvas-red", "8a1018", 0.75, weave=0.12)
    cream = material("canvas-cream", "d8c8a8", 0.75, weave=0.1)
    sawdust = texel(material("sawdust", "a5793f", 0.95, grain=("6a4a24", (3, 3, 1), 9)), 0.8)
    earth = texel(material("earth", "1c140e", 0.95), 0.3)
    curb_red = material("curb-red", "a0141a", 0.35)
    gold = material("gold", "c89838", 0.3, 0.9)
    wood = material("tier-wood", "3a2414", 0.7)
    pole = material("pole", "b01c20", 0.35, 0.2)
    white = material("pole-white", "d8d0c0", 0.4)
    steel = material("rigging", "8a8680", 0.35, 0.8)
    rope = material("rope", "a8906a", 0.9)
    blue = material("podium-blue", "14306a", 0.35)
    velvet = material("velvet", "6a0a12", 0.95, weave=0.3)
    dim = [texel(material(f"crowd{i}", c, 0.95), 0.25) for i, c in enumerate(("1c1820", "281a14", "141e22", "24221e", "2e1416", "161628"))]
    face = texel(material("crowd-face", "4e3428", 0.9), 0.25)

    quad("ground", [(-10, -3, floor_z - 0.02), (10, -3, floor_z - 0.02), (10, 15, floor_z - 0.02), (-10, 15, floor_z - 0.02)], texel(earth, 0.15))
    # the ring, and the sawdust in front of him
    r = RING["r"]
    edge = [(r * math.cos(math.pi * i / 40), RING["y"] + r * math.sin(math.pi * i / 40), floor_z) for i in range(41)]
    quad("sawdust", edge + [(-r, FRONT, floor_z), (r, FRONT, floor_z)], sawdust)
    # the ring curb: the far half and the sides
    r, top = RING["r"], RING["top"]
    band("curb", [(r, floor_z), (r, top - 0.03), (r + 0.04, top), (r + 0.22, top), (r + 0.26, top - 0.03), (r + 0.26, floor_z)], -20, 200, 72, (0, RING["y"]), curb_red)
    for z in (top - 0.05, floor_z + 0.08):
        band(f"curb-line{z}", [(r - 0.006, z - 0.015), (r - 0.006, z + 0.015)], -20, 200, 72, (0, RING["y"]), gold)
    for i in range(1, 16):
        a = math.radians(-20 + 220 * i / 16)
        star(f"curb-star{i}", (r - 0.012) * math.cos(a), RING["y"] + (r - 0.012) * math.sin(a), (floor_z + top) / 2, 0.07, gold)
    # the arch behind him: a red board with gold edges, its bulbs are the page's
    ax, ay, az, ar = 0, ARCH["y"], ARCH["z"], ARCH["r"]
    for name, r0, r1, depth, y, mat in (("arch", ar - 0.07, ar + 0.07, 0.08, ay, curb_red), ("arch-out", ar + 0.07, ar + 0.095, 0.1, ay, gold), ("arch-in", ar - 0.095, ar - 0.07, 0.1, ay, gold)):
        outline = [(r1, floor_z - az)] + [(r1 * math.cos(math.pi * i / 40), r1 * math.sin(math.pi * i / 40)) for i in range(41)] + [(-r1, floor_z - az), (-r0, floor_z - az)] + [(r0 * math.cos(math.pi * i / 40), r0 * math.sin(math.pi * i / 40)) for i in range(40, -1, -1)] + [(r0, floor_z - az)]
        slab(name, outline, depth, (ax, y, az), mat, bevel=0)
    star("arch-crest", 0, ay - 0.07, az + ar + 0.03, 0.09, gold)
    # tiers of seats and the people on them, in the dark
    for t in range(6):
        rad = r + 0.9 + t * 0.55
        z = floor_z + 0.28 + t * 0.27
        band(f"tier{t}", [(rad, z - 0.32), (rad, z), (rad + 0.55, z)], 8, 172, 40, (0, RING["y"]), wood)
        n = int(rad * 6)
        for i in range(n):
            if rng.random() < 0.18:
                continue
            a = math.radians(30 + 120 * (i + float(rng.random()) * 0.4) / n)
            x, y = (rad + 0.25) * math.cos(a), RING["y"] + (rad + 0.25) * math.sin(a)
            cyl(f"body{t}-{i}", 0.16, 0.34, (x, y, z + 0.17), dim[int(rng.integers(len(dim)))], sides=7, r2=0.09, caps=False)
            bm = bmesh.new()
            bmesh.ops.create_icosphere(bm, subdivisions=1, radius=0.085)
            mesh_object(f"head{t}-{i}", bm, face, (x, y, z + 0.41 + float(rng.random()) * 0.03))
    # the canvas: striped wall, a scalloped valance and the roof sloping up to the king pole (only the far side)
    canvas = [texel(red, 0.45), texel(cream, 0.45)]
    px, py = POLE
    wall_r, eave, apex = 6.6, 0.95, 4.6
    n = 64
    a0, a1 = -35.0, 215.0

    def at(rad, a, z):
        a = math.radians(a)
        return (px + rad * math.cos(a), py + rad * math.sin(a), z)

    for i in range(n):
        lo, hi = a0 + (a1 - a0) * i / n, a0 + (a1 - a0) * (i + 1) / n
        mid = (lo + hi) / 2
        mat = canvas[i % 2]
        for name, verts in (
            ("wall", [at(wall_r, lo, floor_z), at(wall_r, mid, floor_z), at(wall_r + 0.14, mid, -0.2), at(wall_r, mid, eave), at(wall_r, lo, eave)]),
            ("wall2", [at(wall_r, mid, floor_z), at(wall_r, hi, floor_z), at(wall_r, hi, eave), at(wall_r, mid, eave), at(wall_r + 0.14, mid, -0.2)]),
        ):
            bm = bmesh.new()
            bm.faces.new([bm.verts.new(v) for v in verts])
            mesh_object(f"{name}{i}", bm, mat)
        # roof gore: sags between its seams
        bm = bmesh.new()
        rows = []
        for j in range(9):
            u = j / 8
            rad = wall_r * (1 - u) + 0.15 * u
            z = eave + (apex - eave) * u ** 1.25
            rows.append([bm.verts.new(at(rad, lo, z)), bm.verts.new(at(rad, mid, z - 0.14 * math.sin(math.pi * u))), bm.verts.new(at(rad, hi, z))])
        for a, b in zip(rows, rows[1:]):
            for k in range(2):
                bm.faces.new((a[k], a[k + 1], b[k + 1], b[k]))
        mesh_object(f"roof{i}", bm, mat)
        # the valance under the eave
        bm = bmesh.new()
        pts = [at(wall_r - 0.12, lo, eave + 0.08), at(wall_r - 0.12, hi, eave + 0.08)] + [at(wall_r - 0.12, hi - (hi - lo) * k / 6, eave - 0.14 - 0.16 * math.sin(math.pi * k / 6)) for k in range(7)]
        bm.faces.new([bm.verts.new(v) for v in pts])
        mesh_object(f"valance{i}", bm, canvas[(i + 1) % 2])
    band("eave-rope", [(wall_r - 0.14, eave + 0.07), (wall_r - 0.14, eave + 0.11)], a0, a1, 64, POLE, gold)
    # the king pole in its bands, a rigging ring and stays
    cyl("king-pole", 0.09, apex - floor_z, (px, py, (apex + floor_z) / 2), pole, sides=14)
    for i in range(9):
        cyl(f"pole-band{i}", 0.094, 0.14, (px, py, floor_z + 0.4 + i * 0.5), white, sides=14, caps=False)
    for i in range(20):
        a, b = math.radians(i * 18), math.radians(i * 18 + 18)
        rod(f"ring-truss{i}", (px + 0.9 * math.cos(a), py + 0.9 * math.sin(a), 2.0), (px + 0.9 * math.cos(b), py + 0.9 * math.sin(b), 2.0), 0.035, steel, sides=6)
    for x, y in ((-4.5, 6.5), (4.8, 6.0), (-3.0, 11.0), (4.0, 11.5)):
        rod(f"stay{x}", (px, py, 3.2), (x, y, floor_z), 0.012, rope, sides=4)
    # a trapeze, a pair of aerial rings and a high-wire platform
    for x in (-1.45, -0.7):
        rod(f"trapeze-rope{x}", (x, 4.8, 0.62), (x * 0.92 - 0.08, 4.8, 3.4), 0.014, rope, sides=5)
    rod("trapeze-bar", (-1.52, 4.8, 0.62), (-0.63, 4.8, 0.62), 0.03, white, sides=10)
    for s in (-1, 1):
        x = 1.0 + s * 0.14
        rod(f"hoop-rope{s}", (x, 5.6, 1.0), (x, 5.6, 3.6), 0.01, rope, sides=4)
        for i in range(12):
            a, b = math.radians(i * 30), math.radians(i * 30 + 30)
            rod(f"hoop{s}-{i}", (x + 0.11 * math.cos(a), 5.6, 0.9 + 0.11 * math.sin(a)), (x + 0.11 * math.cos(b), 5.6, 0.9 + 0.11 * math.sin(b)), 0.018, gold, sides=5)
    rod("wire", (-4.5, 7.4, 1.25), (POLE[0], 7.45, 1.25), 0.008, steel, sides=4)
    # the pedestal with its drum top, a ball, a second tub; velvet drapes framing the back entrance
    lathe("podium", [(0.34, 0), (0.33, 0.06), (0.25, 0.1), (0.2, 0.62), (0.3, 0.68), (0.31, 0.76)], (1.3, 3.1, floor_z), blue, sides=36)
    for z in (0.05, 0.69, 0.75):
        lathe(f"podium-trim{z}", [(0.34 if z < 0.1 else 0.315, 0), (0.34 if z < 0.1 else 0.315, 0.025)], (1.3, 3.1, floor_z + z), gold, sides=36)
    for k, dx in enumerate((-0.13, 0, 0.13)):
        star(f"podium-star{k}", 1.3 + dx, 3.1 - 0.245 - 0.012, floor_z + 0.4, 0.055, gold)
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=0.19)
    mesh_object("ball", bm, curb_red, (1.3, 3.1, floor_z + 0.95))
    band("ball-stripe", [(0.192, -0.035), (0.195, 0), (0.192, 0.035)], 0, 360, 32, (0, 0), cream).location = (1.3, 3.1, floor_z + 0.95)
    lathe("tub", [(0.3, 0), (0.24, 0.4), (0.26, 0.43)], (-1.45, 3.4, floor_z), curb_red, sides=30)
    lathe("tub-rim", [(0.265, 0), (0.265, 0.03)], (-1.45, 3.4, floor_z + 0.43), gold, sides=30)
    star("tub-star", -1.45, 3.4 - 0.285, floor_z + 0.2, 0.1, cream)
    # light: warm work light on the ring, the canvas lit from below, the seats left dim
    light("ring", "AREA", (0, 3.6, 2.2), 90, "ffdcb0", size=1.6, aim=(0, 4.0, floor_z))
    for x in (-3.2, 0.2, 3.6):
        light(f"canvas{x}", "AREA", (x, 10.2, 1.2), 70, "ffd8b0", size=1.2, aim=(x, 13.5, 2.0))
    light("roof", "AREA", (0, 7.0, 0.9), 45, "ffc890", size=2.5, aim=(1.5, 9.5, 4))
    light("arch-glow", "AREA", (0, 1.7, 0.5), 7, "ffc070", size=0.5, aim=(0, ARCH["y"], -0.1))
    light("pole-spot", "AREA", (0.4, 5.6, 1.8), 30, "fff0d8", size=0.4, aim=(POLE[0], POLE[1], 0.0))
    light("red-side", "AREA", (-3.5, 4.5, 1.4), 35, "ff5040", size=0.8, aim=(-1.0, 6.5, -0.5))
    light("blue-side", "AREA", (3.5, 4.5, 1.4), 35, "5070ff", size=0.8, aim=(1.0, 6.5, -0.5))
    light("front", "AREA", (-1.2, -0.4, 0.9), 14, "ffe0c0", size=1.4, aim=(0, 3, -0.6))


BUILDERS = {"circus": circus, "bridge": bridge, "studio": studio, "study": study, "rembrandt": rembrandt, "royal": royal, "hangar": hangar}


def world(sc, cfg):
    w = bpy.data.worlds.get(SCENE) or bpy.data.worlds.new(SCENE)
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    coord = nt.nodes.new("ShaderNodeTexCoord")
    mapping = nt.nodes.new("ShaderNodeMapping")
    env = nt.nodes.new("ShaderNodeTexEnvironment")
    bg = nt.nodes.new("ShaderNodeBackground")
    out = nt.nodes.new("ShaderNodeOutputWorld")
    env.image = bpy.data.images.load(hdri(cfg["hdri"]), check_existing=True)
    mapping.inputs["Rotation"].default_value = (0, 0, math.radians(-cfg["rotation"]))
    bg.inputs["Strength"].default_value = cfg["fill"]
    for a, b in ((coord.outputs["Generated"], mapping.inputs["Vector"]), (mapping.outputs["Vector"], env.inputs["Vector"]), (env.outputs["Color"], bg.inputs["Color"]), (bg.outputs["Background"], out.inputs["Surface"])):
        nt.links.new(a, b)


def cycles(sc, samples):
    sc.render.engine = "CYCLES"
    prefs = bpy.context.preferences.addons["cycles"].preferences
    prefs.compute_device_type = "OPTIX"
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type != "CPU"
    sc.cycles.device = "GPU"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    # set, not assumed: anyone may have rendered from this scene
    sc.view_settings.view_transform = "Khronos PBR Neutral"
    sc.view_settings.look = "None"
    sc.view_settings.exposure, sc.view_settings.gamma = 0, 1
    sc.render.film_transparent = sc.render.use_border = False
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = "PNG"
    sc.view_layers[0].material_override = None
    b = sc.render.bake
    b.use_pass_direct = b.use_pass_indirect = b.use_pass_color = b.use_pass_diffuse = b.use_pass_glossy = b.use_pass_emit = b.use_pass_transmission = True
    b.use_selected_to_active = False


def build():
    sc = room_scene()
    clear(sc)
    BUILDERS[ROOM]()
    world(sc, ROOMS[ROOM])
    bpy.context.view_layer.update()
    tris = sum(sum(len(p.vertices) - 2 for p in o.data.polygons) for o in sc.collection.all_objects if o.type == "MESH")
    return {"objects": len(sc.collection.all_objects), "triangles": tris}


def camera(sc):
    """the page's camera (landscape)"""
    cam = sc.camera
    if not cam:
        cam = link(bpy.data.objects.new("cam", bpy.data.cameras.new("cam")))
        sc.camera = cam
    cam.location = (0, -0.55, 0)
    cam.rotation_euler = (math.radians(88), 0, 0)
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(28)


def preview():
    """the view from the page's camera (landscape), sharp, head left out"""
    sc = room_scene()
    cycles(sc, 48)
    camera(sc)
    sc.render.resolution_x, sc.render.resolution_y = 960, 540
    sc.render.filepath = f"{OUT}/preview.png"
    bm = bmesh.new()
    bmesh.ops.create_icosphere(bm, subdivisions=3, radius=1)
    bmesh.ops.scale(bm, vec=(0.078, 0.095, 0.115), verts=bm.verts)
    head = mesh_object("head-standin", bm, material("standin", "808080", 0.6), (0, 0.04, -0.015))
    bpy.ops.render.render(write_still=True, scene=sc.name)
    bpy.data.objects.remove(head, do_unlink=True)
    return {"preview": sc.render.filepath}


def neutral(c, exposure):
    c = c * exposure
    low = c.min(axis=1)
    offset = np.where(low < 0.08, low - 6.25 * low * low, 0.04)[:, None]
    c = c - offset
    peak = c.max(axis=1)
    start, d = 0.76, 0.24
    new = 1 - d * d / (peak + d - start)
    over = peak >= start
    scaled = c[over] * (new[over] / peak[over])[:, None]
    g = 1 - 1 / (0.15 * (peak[over] - new[over]) + 1)
    c[over] = scaled * (1 - g[:, None]) + new[over][:, None] * g[:, None]
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, 12.92 * c, 1.055 * np.power(c, 1 / 2.4) - 0.055)


def bake(size=2048, samples=192):
    """joins the set into one mesh, unwraps an atlas, bakes what Cycles sees and exports mesh and atlas"""
    build()
    sc = room_scene()
    cycles(sc, samples)
    bpy.ops.object.select_all(action="DESELECT")
    # what the camera never sees (it looks along +Y, a narrow lens) only bounces light: it takes no atlas space
    meshes = [o for o in sc.collection.all_objects if o.type == "MESH" and not o.get("unseen")]
    for o in meshes:
        world_matrix = o.matrix_world.copy()
        o.parent = None
        o.matrix_world = world_matrix
        o.data = o.data.copy()
        if o.data.uv_layers:
            o.data.uv_layers[0].name = "UVMap"
        else:
            o.data.uv_layers.new(name="UVMap")
        while len(o.data.uv_layers) > 1:
            o.data.uv_layers.remove(o.data.uv_layers[1])
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    bpy.ops.object.join()
    room = bpy.context.view_layer.objects.active
    room.name = f"room-{ROOM}"
    me = room.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.normal_update()
    turn = [bool(m.get("face_camera")) for m in me.materials]
    eye = Vector((0, -0.55, 0))
    bm.faces.ensure_lookup_table()
    bm.verts.index_update()
    thin = [f for f in bm.faces if turn[f.material_index]]
    if thin:
        # the far skin of a thin part (a fin is millimetres thick) would flicker through: drop what the plane itself
        # hides, keeping the skin under its painted-on stripes and windows (another material, millimetres above)
        tree = BVHTree.FromPolygons([v.co for v in bm.verts], [[v.index for v in f.verts] for f in thin])
        hidden = []
        for f in thin:
            c = f.calc_center_median()
            d = (eye - c).normalized()
            start = c + d * 0.0005
            while True:
                at, _, i, _ = tree.ray_cast(start, d)
                if at is None:
                    break
                if thin[i] != f and (thin[i].material_index == f.material_index or (at - c).length > 0.015):
                    hidden.append(f)
                    break
                start = at + d * 0.0005
        bmesh.ops.delete(bm, geom=hidden, context="FACES")
    for f in bm.faces:
        if turn[f.material_index] and f.normal.dot(eye - f.calc_center_median()) < 0:
            f.normal_flip()
    bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.y > 0.7], context="FACES")
    bm.to_mesh(me)
    bm.free()
    atlas = me.uv_layers.new(name="atlas")
    me.uv_layers.active = atlas
    me.uv_layers["UVMap"].active_render = True
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=math.radians(66), island_margin=0.0015)
    bpy.ops.object.mode_set(mode="OBJECT")
    shares = [m.get("texel", 1.0) for m in me.materials]
    if any(k != 1.0 for k in shares):
        uv = me.uv_layers["atlas"].data
        for f in me.polygons:
            k = shares[f.material_index]
            for i in f.loop_indices:
                uv[i].uv = uv[i].uv * k
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.select_all(action="SELECT")
        bpy.ops.uv.pack_islands(margin=0.0015, rotate=True)
        bpy.ops.object.mode_set(mode="OBJECT")
    # shiny sets bake their reflections as the camera sees them, not as seen square on
    camera(sc)
    sc.render.bake.view_from = "ACTIVE_CAMERA" if ROOMS[ROOM].get("glossy") else "ABOVE_SURFACE"
    img = bpy.data.images.new(f"atlas-{ROOM}", size, size, alpha=True, float_buffer=True)
    for m in me.materials:
        node = m.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = img
        m.node_tree.nodes.active = node
    bpy.ops.object.bake(type="COMBINED", margin=6, use_clear=True)
    px = np.empty(size * size * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    px = px.reshape(-1, 4)
    out = bpy.data.images.new(f"atlas-{ROOM}-srgb", size, size, alpha=False)
    rgba = np.ones((size * size, 4), dtype=np.float32)
    rgba[:, :3] = neutral(px[:, :3].copy(), ROOMS[ROOM]["exposure"])
    out.pixels.foreach_set(rgba.ravel())
    out.filepath_raw = f"{OUT}/atlas.png"
    out.file_format = "PNG"
    out.save()
    me.uv_layers.remove(me.uv_layers["UVMap"])
    me.materials.clear()
    bpy.ops.object.select_all(action="DESELECT")
    room.select_set(True)
    bpy.ops.export_scene.gltf(filepath=f"{OUT}/room.raw.glb", use_selection=True, use_active_scene=True, export_materials="NONE", export_normals=False, export_texcoords=True, export_yup=True)
    return {"triangles": sum(len(p.vertices) - 2 for p in me.polygons), "atlas": f"{OUT}/atlas.png"}


was = bpy.context.window.scene
try:
    result = {"build": build, "preview": lambda: (build(), preview())[1], "bake": bake}[STEP]()
finally:
    bpy.context.window.scene = was
    # nothing here may live only in someone else's file
    own = f"{SHARE}/source/room-{ROOM}.blend"
    if os.path.normcase(os.path.normpath(bpy.data.filepath or ".")) == os.path.normcase(os.path.normpath(own)):
        bpy.ops.wm.save_mainfile()  # this room's own file is the open one
    else:
        bpy.data.libraries.write(own, {bpy.data.scenes[SCENE]})
