"""head-owyn-a7: a6 with darker hair and a denser moustache, and new lashes (owyn-9ah.36/.35), full rebuild from
source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a7_build.py").read(), g)
Same steps as head_a6_build.py (a5 steps + head_a6_mouth). Owyn's review of a6 (2026-12-23) overrides the suite's
photo medians: hair, beard and moustache too light, moustache too faint, a hard line at the eyes from the lashes,
lower lashes floating ~2 mm low. a6 -> a7 colours (linear vertex colours): scalp [0.32, 0.185, 0.095] -> x0.7, beard
[0.72, 0.52, 0.33] -> x0.52, moustache [0.95, 0.75, 0.52] -> a6 beard x0.62 (denser, so it reads like the beard); grey chin patches unchanged. Moustache
layers 2 -> 4.5, MU_SOFT 6 -> 3 mm. Lashes: LASH_MARGIN roots on the lid-margin vertices, thin separate strands
(LASH_TEX), sparser lower lashes. Any parameter can be overridden through g["HAIR"], g["SKIN"], g["HAIRTEX"].
Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a7")
BEARD = [round(c * 0.52, 3) for c in (0.72, 0.52, 0.33)]
MOUSTACHE = [round(c * 0.62, 3) for c in (0.72, 0.52, 0.33)]   # denser than the beard: a touch lighter reads the same
HAIR = {"SCALP": [round(c * 0.7, 3) for c in (0.32, 0.185, 0.095)], "BEARD": BEARD, "MOUSTACHE": MOUSTACHE,
        "BEARD_LAYERS": 4.0, "MOUSTACHE_LAYERS": 4.5, "CHIN_KEEP": 0.12, "EDGE_SOFT": 1.5, "MU_SOFT": 0.003,
        "KEY_REGIONS": True, "LASH_MARGIN": True, "MU_CLEAR": 0.0013, **globals().get("HAIR", {})}
HAIRTEX = {"LASH_TEX": (2, 10.0, 2.5), "BEARD_T_SCALE": 0.62, **globals().get("HAIRTEX", {})}
SKIN = {"SCALP_HAIR_MIX": 0.95, "STUBBLE": 0.1, "SCALP_HAIR": (0.075, 0.045, 0.026), **globals().get("SKIN", {})}
STEPS = [
    ("head_a4_init", {}),
    ("head_a3_eyes", {}),
    ("head_a4_hairtex", HAIRTEX),
    ("head_a4_hair", HAIR),
    ("head_a3_skin", SKIN),
    ("head_a6_mouth", globals().get("MOUTH", {})),
    ("head_a3_export", {"SAVE": globals().get("SAVE", True), "ATTRS": globals().get("ATTRS", False)}),
]
steps = {}
for name, params in STEPS:
    g = {"SHARE": SHARE, "ASSET": ASSET, **{k: globals()[k] for k in ("SRC", "FIT") if k in globals()}, **params}
    exec(open(f"{SHARE}/scripts/{name}.py").read(), g)
    steps[name] = g.get("result")
result = {"steps": steps}
