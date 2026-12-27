"""Last step of a head build (owyn-wkk.14): no face key moves the neck's cut edge, so a body can join it.

g = {"SHARE": ..., "SRC": "head-owyn-b14", "ASSET": "head-owyn-b14n"}
exec(open(f"{SHARE}/scripts/neck_ring.py").read(), g)      # in an empty Blender file: loads SRC, fades the keys, exports, saves
Or inside a build, before its export: g = {"SHARE": ..., "ASSET": <its collection>}, without SRC.
Every key's motion fades to nothing over FADE face mm toward the 54-point edge; jawLeft, jawRight and jawForward moved it 6-7 mm. The hair
cards follow the skin under them. src/body.ts (stillRing) does the same at load for heads built before this.
"""
import bpy
import numpy as np

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
SRC, ASSET = globals().get("SRC"), globals().get("ASSET", "head-owyn-b14n")
FADE = 25.
if SRC:
    assert not bpy.data.objects, "run in an empty Blender file"
    with bpy.data.libraries.load(f"{SHARE}/source/{SRC}.blend", link=False) as (src, dst):
        dst.collections = [SRC]
    bpy.context.scene.collection.children.link(bpy.data.collections[SRC])
    for kind in ("collections", "meshes", "materials", "images", "textures", "node_groups", "shape_keys"):
        for d in list(getattr(bpy.data, kind)):    # a list: renaming re-sorts them
            if d.name.startswith(SRC):
                d.name = ASSET + d.name[len(SRC):]
    bpy.context.view_layer.update()
obj = {o.name.split(".")[0]: o for o in bpy.data.collections[ASSET].objects if o.type == "MESH"}
c3 = {}
exec(open(f"{SHARE}/scripts/head_a3_common.py").read(), c3)


def co(data):
    c = np.zeros(len(data) * 3)
    data.foreach_get("co", c)
    return c.reshape(-1, 3)


head = obj["head"]
me = head.data
keys = me.shape_keys.key_blocks
base = co(keys[0].data)
eyes = [np.mean([(head.matrix_world.inverted() @ obj[n].matrix_world @ v.co)[:] for v in obj[n].data.vertices], axis=0) for n in ("eye-L", "eye-R")]
unit = np.linalg.norm(eyes[0] - eyes[1]) / 60

ring = min((r for r in c3["boundary_loops"](me) if len(r) == 54), key=lambda r: base[r][:, 2].mean())
d = np.linalg.norm(base[:, None] - base[ring][None], axis=2).min(1) / unit
t = np.clip(d / FADE, 0, 1)
fade = (t * t * (3 - 2 * t))[:, None]

_, tris = c3["tri_data"](me, base)
cards = {}
for part in ("facial-hair", "hair"):
    o = obj.get(part)
    if o and o.data.shape_keys:
        cards[part] = (o.data, c3["bind"](co(o.data.shape_keys.key_blocks[0].data), base, tris))
moved = {}
for kb in list(keys)[1:]:
    old = co(kb.data)
    new = base + (old - base) * fade
    was = float(np.linalg.norm((old - base)[ring], axis=1).max() / unit)
    if np.abs(new - old).max() < 1e-9:
        continue
    kb.data.foreach_set("co", new.ravel())
    if was > .05:
        moved[kb.name] = round(was, 2)
    for data, bound in cards.values():
        ck = data.shape_keys.key_blocks.get(kb.name)
        if ck:
            by = c3["pose"](bound, new, tris) - c3["pose"](bound, old, tris)
            ck.data.foreach_set("co", (co(ck.data) + by).ravel())
me.update()
left = max(float(np.linalg.norm((co(k.data) - base)[ring], axis=1).max() / unit) for k in keys)
result = {"ring": len(ring), "moved_mm_before": moved, "moved_mm_after": round(left, 4)}
if SRC:
    x = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "ATTRS": True, "PREVIEW_GLB": False}
    exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), x)
    result["export"] = x["result"]
