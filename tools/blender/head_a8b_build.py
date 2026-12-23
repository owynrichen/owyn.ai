"""head-owyn-a8b: head-owyn-a8a with the beard as client-side fur shells (owyn-9ah.29), full rebuild from
source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a8b_build.py").read(), g)
Runs head_a7_build.py with ASSET head-owyn-a8b, HAIR NEUTRAL + SHELLS: the head mesh gets `_beard`, `_beardgrey` and
`_beardflow` vertex attributes (exported with export_attributes) that src/hair.ts turns into beard shells; beard
cards stay only on the jaw-line silhouette, the moustache stays cards.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
g = {"SHARE": SHARE, "ASSET": globals().get("ASSET", "head-owyn-a8b"), "SAVE": globals().get("SAVE", True),
     "HAIR": {"NEUTRAL": True, "SHELLS": True, **globals().get("HAIR", {})}, "SKIN": globals().get("SKIN", {}),
     "HAIRTEX": globals().get("HAIRTEX", {}), "MOUTH": globals().get("MOUTH", {}), "ATTRS": True}
exec(open(f"{SHARE}/scripts/head_a7_build.py").read(), g)
result = g["result"]
