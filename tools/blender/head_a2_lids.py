"""head-owyn-a2 eyelid fix: lids rest on the eyeballs instead of cutting into them.

g = {"SHARE": ..., "ASSET": "head-owyn-a2"}; exec(open(f"{SHARE}/scripts/head_a2_lids.py").read(), g)
In head-owyn-a the procedural eye spheres (radius from the MPFB helper incl. its cornea bulge) sit up to ~3 mm
in front of the lid margins, so the eyeball pokes through the lids and the margins read as thin sharp flaps with a
dark slit. For every shape key (Basis included) this pushes head vertices that are inside an eye sphere out to
radius + GAP and spreads the push smoothly over FALLOFF so the lids get a rounded margin. Eyes don't move, so gaze
and the blink keys keep working (blinking lids are pushed the same way).
"""
import bpy
import numpy as np

ASSET = globals().get("ASSET", "head-owyn-a2")
GAP = globals().get("GAP", 0.0004)        # lid margin clearance over the eyeball (m)
FALLOFF = globals().get("FALLOFF", 0.0025)  # Gaussian sigma for spreading the push (m)

col = bpy.data.collections[ASSET]
head = [o for o in col.objects if o.type == "MESH" and o.name.startswith("head")][0]
eyes = []
for n in ("eye-L", "eye-R"):
    co = np.array([v.co[:] for v in col.objects[n].data.vertices])
    c = co.mean(0)
    eyes.append((c, float(np.linalg.norm(co - c, axis=1).mean())))


def fix(co):
    total = np.zeros_like(co)
    for c, r in eyes:
        rel = co - c
        d = np.linalg.norm(rel, axis=1)
        near = np.where(d < r + 0.012)[0]
        if not len(near):
            continue
        push = np.maximum(0, r + GAP - d[near])
        src = near[push > 0]
        if not len(src):
            continue
        vec = rel[src] / d[src, None] * push[push > 0, None]
        # smooth spread: each nearby vertex takes the Gaussian-weighted max-normalised push of its neighbours
        P = co[near]
        w = np.exp(-((P[:, None, :] - co[src][None, :, :]) ** 2).sum(-1) / (2 * FALLOFF ** 2))
        spread = (w @ vec) / np.maximum(w.sum(1, keepdims=True), 1.0)
        total[near] += spread
    co = co + total
    for c, r in eyes:  # hard clamp anything still inside
        rel = co - c
        d = np.linalg.norm(rel, axis=1)
        m = d < r + GAP
        co[m] = c + rel[m] / d[m, None] * (r + GAP)
    return co


me = head.data
stats = {}
if me.shape_keys:
    for kb in me.shape_keys.key_blocks:
        co = np.array([p.co[:] for p in kb.data])
        new = fix(co)
        kb.data.foreach_set("co", new.ravel())
        stats[kb.name] = round(float(np.linalg.norm(new - co, axis=1).max() * 1000), 2)
    me.vertices.foreach_set("co", np.array([p.co[:] for p in me.shape_keys.key_blocks[0].data]).ravel())
else:
    co = np.array([v.co[:] for v in me.vertices])
    me.vertices.foreach_set("co", fix(co).ravel())
me.update()
result = {"eyes": [[c.round(4).tolist(), round(r, 4)] for c, r in eyes], "max_push_mm": stats.get("Basis"),
          "max_push_any_key_mm": max(stats.values()) if stats else None}
