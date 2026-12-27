"""head-owyn-b15 = head-owyn-b14 with smaller nostril openings (head_b15_nose.py) and the skin and normal map of head_b15_texture.py
(owyn-9ah.119). Built from b13 like b14, because the cavities can't be taken back.

g = {"SHARE": ...}
exec(open(f"{SHARE}/scripts/head_b15_build.py").read(), g)
Run in an empty Blender file, with head_b14_build.py, head_b14_nose.py and head_b15_nose.py in scripts/ and both images in source/<ASSET>/.
"""
SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
shape = {}
exec(open(f"{SHARE}/scripts/head_b15_nose.py").read(), shape)
b14 = {"SHARE": SHARE, "ASSET": "head-owyn-b15", "OPEN": shape["OPEN"]}
exec(open(f"{SHARE}/scripts/head_b14_build.py").read(), b14)
result = b14["result"]
