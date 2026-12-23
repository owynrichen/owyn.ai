"""head-owyn-a3 export: the asset's collection (selection) to export/models/<ASSET>.raw.glb, then save
source/<ASSET>.blend. Then on the Mac: art-glb.mjs fix -> gltf-transform optimize -> art-glb.mjs check (owyn-export).

g = {"SHARE": ..., "ASSET": "head-owyn-a3"}; exec(open(f"{SHARE}/scripts/head_a3_export.py").read(), g)
No temp_override(window=...): selection export from the current context.
"""
import bpy

SHARE = globals().get("SHARE", "Y:/owyn.ai-assets")
ASSET = globals().get("ASSET", "head-owyn-a3")
SAVE = globals().get("SAVE", True)
col = bpy.data.collections[ASSET]
vl = bpy.context.view_layer
for c in bpy.context.scene.collection.children:
    vl.layer_collection.children[c.name].exclude = c.name != ASSET
for o in vl.objects:
    o.select_set(False)
for o in col.objects:
    if o.type == "MESH":
        o.hide_set(False)
        o.select_set(True)
        if o.data.shape_keys:
            for kb in o.data.shape_keys.key_blocks:
                kb.value = 0.0
vl.objects.active = col.objects["head"]
opts = dict(export_format="GLB", use_selection=True, export_yup=True, export_apply=False, export_morph=True,
            export_morph_normal=False, export_morph_tangent=False, export_animations=False,
            export_draco_mesh_compression_enable=False, export_vertex_color="MATERIAL", export_cameras=False,
            export_lights=False, export_extras=False,
            export_attributes=globals().get("ATTRS", False))   # a8b: the head's _beard* shell attributes
bpy.ops.export_scene.gltf(filepath=f"{SHARE}/export/models/{ASSET}.raw.glb", **opts)
# no-photo preview GLB (skin = head_a3_skin's flat-skin preview with the same stubble/scalp layers) so agents can
# review hair/eyes in the web client without seeing Owyn's photo texture: review/<ASSET>/preview.raw.glb
prev = bpy.data.images.get(f"{ASSET}-skin-preview")
if globals().get("PREVIEW_GLB", True) and prev is not None:
    tex = [n for n in col.objects["head"].active_material.node_tree.nodes if n.type == "TEX_IMAGE"][0]
    real = tex.image
    tex.image = prev
    try:
        bpy.ops.export_scene.gltf(filepath=f"{SHARE}/review/{ASSET}/preview.raw.glb", **opts)
    finally:
        tex.image = real
if SAVE:
    bpy.ops.wm.save_as_mainfile(filepath=f"{SHARE}/source/{ASSET}.blend", compress=True, copy=False)
result = {"exported": [o.name for o in col.objects if o.type == "MESH"], "saved": SAVE}
