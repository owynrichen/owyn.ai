"""head-owyn-g1, head-owyn-g1-full and head-owyn-g2 = head-owyn-b20 laid on his GNM fit (owyn-9ah.179): tools/gnm/wrap.py worked out the face at rest and every key.

g = {"SHARE": ..., "ASSET": "head-owyn-g1"}                                   or "head-owyn-g1-full"; "head-owyn-g2" with "WRAP": tools/gnm/tidy.py's file
exec(open(f"{SHARE}/scripts/head_g1_build.py").read(), g)
Run in an empty Blender file, with source/head-owyn-g1/wrap.npz on the share and, if there is one, source/<ASSET>/skin-lines.png and normal.png (tools/gnm/skin.py).
Hair and beard cards follow the skin under them, at rest and in every key; eyeballs, teeth and tongue move as wrap.py says and keep their keys.
Exports and saves source/<ASSET>.blend; load an empty file afterwards (the skin image is Owyn's face). Then on the Mac as for b20.
"""
import os

import bpy
import numpy as np
from mathutils.kdtree import KDTree

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC = globals().get("SRC", "head-owyn-b20")
ASSET = globals().get("ASSET", "head-owyn-g1")
WHICH = ASSET.replace("head-owyn-", "")
EYES = 57.601                                                   # wrap.py's mm: this many between b20's eyeballs
assert not bpy.data.objects, "run in an empty Blender file"
with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
    dst.collections = [SRC]
bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
    for d in getattr(bpy.data, kind):
        if d.name.startswith(SRC):
            d.name = ASSET + d.name[len(SRC):]
bpy.context.view_layer.update()
obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
a3 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), a3)
WRAP = globals().get("WRAP", f"{SHARE}/source/head-owyn-g1/wrap.npz")
with np.load(WRAP) as f:                                         # closed again: a handle left open on the share goes stale
    W = {k: f[k] for k in f.files}


def co(data, n):
    a = np.empty(n * 3)
    data.foreach_get("co", a)
    return a.reshape(-1, 3)


def put(data, a):
    data.foreach_set("co", np.asarray(a).ravel())


head, me = obj["head"], obj["head"].data
assert np.abs(np.array(head.matrix_world) - np.eye(4)).max() < 1e-6, "head has a transform"
kb, n = me.shape_keys.key_blocks, len(me.vertices)
base = co(kb[0].data, n)
_, tris = a3["tri_data"](me, base)
middle = lambda o: (co(o.data.vertices, len(o.data.vertices)) @ np.array(o.matrix_world)[:3, :3].T + np.array(o.matrix_world)[:3, 3]).mean(0)
at = [middle(obj[k]) for k in ("eye-L", "eye-R")]
mid, mm = (at[0] + at[1]) / 2, np.linalg.norm(at[0] - at[1]) / EYES
face = lambda d: np.c_[d[:, 0], d[:, 2], -d[:, 1]] / mm
back = lambda d: np.c_[d[:, 0], -d[:, 2], d[:, 1]] * mm

# wrap.py counts vertices split at seams once
tree = KDTree(len(W["rest"]))
for i, p in enumerate(W["rest"]):
    tree.insert(p, i)
tree.balance()
hit = [tree.find(p) for p in face(base - mid)]
at_ = np.array([h[1] for h in hit])
off = max(h[2] for h in hit)
assert off < .01, f"wrap.npz was made on another head ({off:.3f} mm)"
add = back((W[WHICH] - W["rest"])[at_])
new = {k: back(v[at_].astype(float)) for k, v in zip(W["names"].tolist(), W[f"{WHICH}_K"])}
assert set(new) == {k.name for k in kb[1:]}, set(new) ^ {k.name for k in kb[1:]}
old = {k.name: co(k.data, n) - base for k in kb[1:]}

info = {"hair_mm": {}}
for part in ("facial-hair", "hair"):
    o = obj.get(part)
    if not o:
        continue
    m, ks = len(o.data.vertices), o.data.shape_keys
    P = co(ks.key_blocks[0].data if ks else o.data.vertices, m)
    bound = a3["bind"](P, base, tris)
    was, now = a3["pose"](bound, base, tris), a3["pose"](bound, base + add, tris)
    shift = now - was
    shift[np.linalg.norm(shift, axis=1) < 2e-5] = 0
    moves = {}
    for k in (ks.key_blocks[1:] if ks else []):
        d = co(k.data, m) - P
        d += (a3["pose"](bound, base + add + new[k.name], tris) - now) - (a3["pose"](bound, base + old[k.name], tris) - was)
        d[np.linalg.norm(d, axis=1) < 2e-5] = 0
        moves[k.name] = d
    for k, d in moves.items():
        put(ks.key_blocks[k].data, P + shift + d)
    if ks:
        put(ks.key_blocks[0].data, P + shift)
    put(o.data.vertices, P + shift)
    o.data.update()
    info["hair_mm"][part] = round(float(np.linalg.norm(shift, axis=1).max() / mm), 2)
for k, d in new.items():
    put(kb[k].data, base + add + d)
put(kb[0].data, base + add)
put(me.vertices, base + add)
me.update()
for name, d in zip(("eye-L", "eye-R"), back(W[f"{WHICH}_eyes"])):
    obj[name].location = [float(v) for v in np.array(obj[name].location) + d]
d = back(W[f"{WHICH}_teeth"][None])[0]
for part in ("teeth-upper", "teeth-lower", "tongue"):
    o = obj[part]
    m = len(o.data.vertices)
    for k in (o.data.shape_keys.key_blocks if o.data.shape_keys else []):
        put(k.data, co(k.data, m) + d)
    put(o.data.vertices, co(o.data.vertices, m) + d)
    o.data.update()

skin = {k: f"{SHARE}/source/{ASSET}/{k}.png" for k in ("skin-lines", "normal")}
for node in [q for q in head.active_material.node_tree.nodes if q.type == "TEX_IMAGE" and q.image]:
    kind, before = "normal" if "normal" in node.image.name else "skin-lines", node.image
    if os.path.exists(skin[kind]):                              # a new image: a re-packed one can export its old pixels
        img = bpy.data.images.load(skin[kind])
        img.colorspace_settings.name = before.colorspace_settings.name
        img.pack()
        node.image = img
        bpy.data.images.remove(before)
        img.name = f"{ASSET}-skin" + ("-normal" if kind == "normal" else "")
for kind in ("beard", "beardlen"):                               # where his beard and sideburns start (tools/gnm/tidy.py)
    if kind in W:
        me.attributes[f"_{kind}"].data.foreach_set("value", W[kind][at_].astype(np.float32))
me["gnm"] = str(np.load(f"{SHARE}/source/head-owyn-g1/marks-in.npz")["fit"])
bpy.context.view_layer.update()
x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
info |= {"rest_mm": round(float(np.linalg.norm(add, axis=1).max() / mm), 2), "keys": len(kb) - 1, "skin": [k for k, f in skin.items() if os.path.exists(f)], "match_mm": round(off, 4), "export": x["result"]}
result = info
