"""head-owyn-b1: the a9 build (eyes, hair atlas, cards + beard/scalp shells, skin, mouth bag, export) on the scan-wrapped
base, with the chin beard filled and real sideburns (owyn-9ah.5, .54).

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_b1_build.py").read(), g)
Needs source/head-owyn-b1-base.blend (head_b1_base.py) and source/head-owyn-b1/fit2.json (scan_landmarks.py fit2 on
the base's clay front view). a9 -> b1 hair parameters (head_a4_hair.py):
- SIDEBURN: a band from TOP above the eye line down to the jaw beard, WIDTH of arc in front of the ear's front edge
  (scan: dark hair 13-22 mm in front of the ear at eye level), 4.5 mm gap to the ear, 3 mm soft front edge with
  +-1.5 mm waviness, flow blending scalp -> beard over 15 mm; ears stay excluded (EAR_CLEAR 4 mm);
- CHIN_FILL 0.9: beard shell density floor on the chin and under the jaw + a hole-filling pass; GREY_MAX 0.35: grey
  chin patches are a share of individual strands, not light patches.
Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check (owyn-export).
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
HAIR = {"SIDEBURN": {"width": 0.016, "top": 0.014}, "SIDEBURN_DENS": 1.0, "CHIN_FILL": 0.9, "GREY_MAX": 0.35,
        **globals().get("HAIR", {})}
g = {"SHARE": SHARE, "ASSET": globals().get("ASSET", "head-owyn-b1"), "SRC": globals().get("SRC", "head-owyn-b1-base"),
     "FIT": globals().get("FIT", "source/head-owyn-b1/fit2.json"), "HAIR": HAIR, "SAVE": globals().get("SAVE", True),
     **{k: globals()[k] for k in ("SKIN", "HAIRTEX", "MOUTH") if k in globals()}}
exec(open(f"{SHARE}/scripts/head_a9_build.py").read(), g)
result = g["result"]
