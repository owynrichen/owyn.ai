"""head-owyn-a8a: head-owyn-a7 with neutral hair vertex colours for the client's melanin-based Marschner shading
(owyn-9ah.28), full rebuild from source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a8a_build.py").read(), g)
Runs head_a7_build.py with ASSET head-owyn-a8a and HAIR NEUTRAL: every card's vertex colour is grey (per-strand
brightness jitter and root darkening only) and the moustache uses atlas column 12 alone (beard 10-11, grey patches
13), so src/hair.ts colours each region from its melanin knobs (HAIR_MELANIN). Same geometry rules as a7.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
g = {"SHARE": SHARE, "ASSET": globals().get("ASSET", "head-owyn-a8a"), "SAVE": globals().get("SAVE", True),
     "HAIR": {"NEUTRAL": True, **globals().get("HAIR", {})}, "SKIN": globals().get("SKIN", {}),
     "HAIRTEX": globals().get("HAIRTEX", {}), "MOUTH": globals().get("MOUTH", {})}
exec(open(f"{SHARE}/scripts/head_a7_build.py").read(), g)
result = g["result"]
