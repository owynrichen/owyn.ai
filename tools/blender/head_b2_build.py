"""head-owyn-b2: head-owyn-b1 with the under-eye colour fixed and the beard as volume instead of paint (owyn-9ah.56).

g = {"SHARE": ...}; exec(open(f"{SHARE}/scripts/head_b2_build.py").read(), g)
Run in an empty Blender file. Needs source/head-owyn-b2-base.blend: source/head-owyn-b1-base.blend with
head_b2_texture.py run on it (eye-socket fill matched per band, occlusion-aware de-light, periocular photo
fallback, beard taken out of the skin), datablocks renamed head-owyn-b1-base-* -> head-owyn-b2-base-*.
The geometry is b1's, so b1's fit2 landmarks are reused. b1 -> b2 parameters:
- HAIR SHELL_LEN: `_beardlen` per vertex, 8 mm on the full beard (about 6 mm of loft after the comb), tapering to
  35 % at the cheek-line / neck edges, 25 % at the lips, 75 % on the sideburns; the client scales the shell count
  with the length (src/beard.ts);
- SKIN STUBBLE 0.1 -> 0.12: a light stubble shadow on the de-bearded skin (0.2 put the beard zone back at L* -14 vs
  the cheek; the beard colour comes from the hair).
Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check (owyn-export).
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
HAIR = {"SHELL_LEN": {"beard": 0.008, "edge": 0.35, "lip": 0.007, "sideburn": 0.75}, **globals().get("HAIR", {})}
SKIN = {"STUBBLE": 0.12, **globals().get("SKIN", {})}
g = {"SHARE": SHARE, "ASSET": globals().get("ASSET", "head-owyn-b2"), "SRC": globals().get("SRC", "head-owyn-b2-base"),
     "FIT": globals().get("FIT", "source/head-owyn-b1/fit2.json"), "HAIR": HAIR, "SKIN": SKIN,
     "SAVE": globals().get("SAVE", True)}
exec(open(f"{SHARE}/scripts/head_b1_build.py").read(), g)
result = g["result"]
