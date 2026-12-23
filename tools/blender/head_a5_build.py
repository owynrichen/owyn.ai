"""head-owyn-a5: a4 with a lighter, sparser beard and moustache (owyn-9ah.23), full rebuild from source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a5_build.py").read(), g)
Same steps as head_a4_build.py with the a5 hair/skin parameters (any of them can be overridden through g, e.g.
g["HAIR"] = {"MOUSTACHE_LAYERS": 3.0}). a4 -> a5, from the likeness suite (render vs photo: beard L* 33 vs 38,
moustache 31 vs 53, chin coverage .61 vs .41): beard and moustache colours lighter, fewer brown chin cards (grey
patches unchanged), thinner moustache with density ramps toward the corners/nose, wider beard edge ramps, lighter
stubble; facial-hair keys per card region (KEY_REGIONS) for GLB size. Then on the Mac: art-glb.mjs fix ->
gltf-transform optimize -> art-glb.mjs check (docs/art/pipeline.md, owyn-export).
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a5")
HAIR = {"BEARD": [0.72, 0.52, 0.33], "MOUSTACHE": [0.95, 0.75, 0.52], "BEARD_LAYERS": 4.0, "MOUSTACHE_LAYERS": 2.0,
        "CHIN_KEEP": 0.12, "EDGE_SOFT": 1.5, "MU_SOFT": 0.006, "KEY_REGIONS": True, **globals().get("HAIR", {})}
SKIN = {"SCALP_HAIR_MIX": 0.95, "STUBBLE": 0.1, **globals().get("SKIN", {})}
STEPS = [
    ("head_a4_init", {}),
    ("head_a3_eyes", {}),
    ("head_a4_hairtex", {}),
    ("head_a4_hair", HAIR),
    ("head_a3_skin", SKIN),
    *([(globals()["INSERT"], globals().get("MOUTH", {}))] if globals().get("INSERT") else []),   # a6: mouth bag
    ("head_a3_export", {"SAVE": globals().get("SAVE", True)}),
]
steps = {}
for name, params in STEPS:
    g = {"SHARE": SHARE, "ASSET": ASSET, **params}
    exec(open(f"{SHARE}/scripts/{name}.py").read(), g)
    steps[name] = g.get("result")
result = {"steps": steps}
