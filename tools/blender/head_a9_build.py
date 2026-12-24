"""head-owyn-a9: head-owyn-a8b with even scalp coverage, no hair in the ears and long narrow scalp strips instead of
chips (owyn-9ah.40), full rebuild from source/head-owyn-a2.blend.

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_a9_build.py").read(), g)
Owyn's orbit review of a7/a8b: hair "patchy" and too glossy, beard and sideburns patchy, hair in the ears, flakes.
a8b -> a9 (head_a4_hair.py parameters):
- EAR_CLEAR 4 mm: no root, card point or shell density within 4 mm of the template's `ears` vertices (checked, the
  build fails otherwise; a8b had 396 scalp-card vertices within 3 mm);
- SCALP_CARD: strips about half as wide and 25-45 % longer (median aspect ~3 -> ~8), more segments, more layers
  (base 4.5 -> 6, mid 2 -> 2.5) so the strips overlap;
- SCALP_SHELL: the scalp also gets shell density/flow (`_shellscalp` = 1): a short fur undercoat drawn by the client
  under the cards, so the scalp reads thinning but continuous rather than bald between clumps;
- SIDEBURN_DENS 0.75 -> 1.0: sideburns as dense as the beard.
Longer or curly hair later: SCALP_CARD lengths/segments and CURL/LENGTH are the knobs.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
g = {"SHARE": SHARE, "ASSET": globals().get("ASSET", "head-owyn-a9"), "SAVE": globals().get("SAVE", True),
     "HAIR": {"NEUTRAL": True, "SHELLS": True, "EAR_CLEAR": 0.004, "SCALP_SHELL": 1.0, "SIDEBURN_DENS": 1.0,
              "BASE_LAYERS": 6.0, "MID_LAYERS": 2.5,
              "SCALP_CARD": {"base_w": (0.0028, 0.0038), "mid_w": (0.0018, 0.0026), "base_len": 1.25, "base_segs": 3,
                             "mid_len": (1.2, 1.45), "mid_segs": 4},
              **globals().get("HAIR", {})},
     "SKIN": globals().get("SKIN", {}), "HAIRTEX": globals().get("HAIRTEX", {}), "MOUTH": globals().get("MOUTH", {}),
     "ATTRS": True, **{k: globals()[k] for k in ("SRC", "FIT") if k in globals()}}
exec(open(f"{SHARE}/scripts/head_a7_build.py").read(), g)
result = g["result"]
