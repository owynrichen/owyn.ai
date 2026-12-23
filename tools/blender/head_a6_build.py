"""head-owyn-a6: head-owyn-a5 + an enclosed mouth bag (owyn-9ah.22), full rebuild from source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a6_build.py").read(), g)
Runs head_a5_build.py's steps with ASSET head-owyn-a6, then head_a6_mouth (after the skin step: it paints its
gradient patch into the final skin texture) before the export. Optional g["MOUTH"] overrides head_a6_mouth's
parameters. Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a6")
g = {"SHARE": SHARE, "ASSET": ASSET, "SAVE": globals().get("SAVE", True), "HAIR": globals().get("HAIR", {}),
     "SKIN": globals().get("SKIN", {}), "MOUTH": globals().get("MOUTH", {}), "INSERT": "head_a6_mouth"}
exec(open(f"{SHARE}/scripts/head_a5_build.py").read(), g)
result = g["result"]
