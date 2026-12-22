"""head-owyn-a4: full rebuild from source/head-owyn-a2.blend (owyn-9ah.19, realistic hair).

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a4_build.py").read(), g)
Runs every step in order with the a4 parameters; result["steps"] holds each step's result. Then on the Mac:
art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check (docs/art/pipeline.md, owyn-export).
Steps that take a long time over the MCP socket can be run one by one with the same globals instead.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = "head-owyn-a4"
STEPS = [
    ("head_a4_init", {}),
    ("head_a3_eyes", {}),
    ("head_a4_hairtex", {}),
    ("head_a4_hair", {}),
    # hair underpaint on the scalp (root colour where the hair is dense); stubble under the beard a bit stronger than
    # a3 (gaps between cards), but not darker: the photos' beard is light (likeness colour metrics)
    ("head_a3_skin", {"SCALP_HAIR_MIX": 0.95, "STUBBLE": 0.35}),
    ("head_a3_export", {}),
]
steps = {}
for name, params in STEPS:
    g = {"SHARE": SHARE, "ASSET": ASSET, **params}
    exec(open(f"{SHARE}/scripts/{name}.py").read(), g)
    steps[name] = g.get("result")
result = {"steps": steps}
