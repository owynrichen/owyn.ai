"""Photos of synth.py's made-up person, as the phone would take them. On the art PC, in its own Blender:

  blender.exe --background --factory-startup --python render.py -- <folder with truth.npz and jobs.json> <out folder> <job> [<job> ...]

Lens, sensor and aperture are the phone's (main camera at 2x), so depth of field is too. Writes <out>/<job>/000.jpg ... and <job>.txt (seconds).
"""
import json, os, sys, time
import bpy
import numpy as np
from mathutils import Matrix

SRC, OUT, *JOBS = sys.argv[sys.argv.index('--') + 1:]
T, jobs = np.load(f'{SRC}/truth.npz'), json.load(open(f'{SRC}/jobs.json'))
bl = lambda P: np.stack([P[..., 0], -P[..., 2], P[..., 1]], -1) / 1000
sc = bpy.context.scene
for o in list(bpy.data.objects):
    bpy.data.objects.remove(o)
pref = bpy.context.preferences.addons['cycles'].preferences
pref.compute_device_type = 'OPTIX'
pref.get_devices()
for d in pref.devices:
    d.use = d.type == 'OPTIX'
sc.render.engine, sc.cycles.device, sc.cycles.use_denoising, sc.cycles.max_bounces = 'CYCLES', 'GPU', False, 3
sc.render.use_persistent_data = True
sc.view_settings.view_transform = 'Standard'


def mesh(name, P, F):
    m = bpy.data.meshes.new(name)
    m.from_pydata(bl(P).tolist(), [], F.tolist())
    m.polygons.foreach_set('use_smooth', [True] * len(m.polygons))
    o = bpy.data.objects.new(name, m)
    sc.collection.objects.link(o)
    return o


def material(name, rough=.5):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Roughness'].default_value = rough
    return m, m.node_tree, b


def skin(bare, much):
    m, t, b = material('skin', .55)
    if bare:
        b.inputs['Base Color'].default_value = (.45, .45, .45, 1)
        return m
    N, L = t.nodes.new, t.links.new
    at, cap = N('ShaderNodeAttribute'), N('ShaderNodeAttribute')
    at.attribute_name, cap.attribute_name = 'at', 'cap'

    def tex(kind, scale, detail=2):
        n = N(kind)
        n.inputs['Scale'].default_value = scale
        if 'Detail' in n.inputs:
            n.inputs['Detail'].default_value = detail
        L(at.outputs['Vector'], n.inputs['Vector'])
        return n.outputs[0]

    def math(op, a, c, k=None):
        n = N('ShaderNodeMath')
        n.operation = op
        for i, v in enumerate((a, c, k)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[i].default_value = v
            else:
                L(v, n.inputs[i])
        return n.outputs[0]
    # pores 0.8 mm apart, blotches of 3 and 14 mm: about 5 % of the brightness together, as on skin
    pore = math('SMOOTH_MIN', math('MULTIPLY', tex('ShaderNodeTexVoronoi', 1.2, 0), 1.6), 1., .1)
    v = math('MULTIPLY_ADD', pore, .10 * much, 1 - .10 * much)
    v = math('MULTIPLY', v, math('MULTIPLY_ADD', tex('ShaderNodeTexNoise', .33), .28 * much, 1 - .14 * much))
    v = math('MULTIPLY', v, math('MULTIPLY_ADD', tex('ShaderNodeTexNoise', .07), .3 * much, 1 - .15 * much))
    near = None
    for d in T['dots']:
        n = N('ShaderNodeVectorMath')
        n.operation = 'DISTANCE'
        L(at.outputs['Vector'], n.inputs[0])
        n.inputs[1].default_value = d.tolist()
        near = n.outputs['Value'] if near is None else math('MINIMUM', near, n.outputs['Value'])
    v = math('MULTIPLY', v, math('MULTIPLY_ADD', math('GREATER_THAN', near, 1.0), .75, .25))
    cloth = math('MULTIPLY_ADD', tex('ShaderNodeTexNoise', 1.5), .06, .22)
    mix = N('ShaderNodeMix')
    L(cap.outputs['Fac'], mix.inputs[0])
    L(math('MULTIPLY', v, .5), mix.inputs[2])
    L(cloth, mix.inputs[3])
    rgb = N('ShaderNodeCombineColor')
    for i in range(3):
        L(mix.outputs[0], rgb.inputs[i])
    L(rgb.outputs[0], b.inputs['Base Color'])
    bump = N('ShaderNodeBump')
    bump.inputs['Distance'].default_value = .00005 * much
    L(pore, bump.inputs['Height'])
    L(bump.outputs[0], b.inputs['Normal'])
    return m


def build(shape, much):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o)
    bare, made = shape == 'template', {}
    for n in ('head', 'eye-L', 'eye-R', 'teeth-upper', 'teeth-lower', 'tongue'):
        P = T[f'{n}_P']
        made[n] = o = mesh(n, P if bare else T[f'{shape}/{n}'], T[f'{n}_F'])
        if n == 'head':
            a = o.data.attributes.new('at', 'FLOAT_VECTOR', 'POINT')
            a.data.foreach_set('vector', P.astype(np.float32).ravel())
            a = o.data.attributes.new('cap', 'FLOAT', 'POINT')
            a.data.foreach_set('value', T['cap'].astype(np.float32))
            o.data.materials.append(skin(bare, much))
        else:
            m, t, b = material(n, .08 if 'eye' in n else .3)
            c = .7 if 'eye' in n or 'teeth' in n else .25
            b.inputs['Base Color'].default_value = (c, c, c, 1)
            o.data.materials.append(m)
            if 'eye' in n:                        # a dark iris, 6 mm across the middle of the front
                m2, _, b2 = material(n + '-iris', .08)
                b2.inputs['Base Color'].default_value = (.06, .05, .04, 1)
                o.data.materials.append(m2)
                c0, F = P.mean(0), T[f'{n}_F']
                q = P[F].mean(1) - c0
                iris = (np.hypot(q[:, 0], q[:, 1]) < 6) & (q[:, 2] > 0)
                o.data.polygons.foreach_set('material_index', iris.astype(np.int32))
    if not bare:
        n = T['sheets'].shape[1]
        F = np.array([(i * n + j, (i + 1) * n + j, (i + 1) * n + j + 1, i * n + j + 1) for i in range(n - 1) for j in range(n - 1)])
        for i, G in zip(T['ids'], T['sheets']):
            o = mesh(f'marker-{i}', G.reshape(-1, 3), F)
            uv = o.data.uv_layers.new(name='uv')
            k = np.array([l.vertex_index for l in o.data.loops])
            uv.data.foreach_set('uv', np.stack([(k % n) / (n - 1), 1 - (k // n) / (n - 1)], 1).astype(np.float32).ravel())
            m, t, b = material(f'marker-{i}', .8)
            x = t.nodes.new('ShaderNodeTexImage')
            x.image = bpy.data.images.load(f'{SRC}/markers/{i}.png', check_existing=True)
            t.links.new(x.outputs[0], b.inputs['Base Color'])
            o.data.materials.append(m)
    for s in (1, -1):
        d = bpy.data.lights.new('soft', 'AREA')
        d.size, d.energy = .5, 9
        o = bpy.data.objects.new('soft', d)
        sc.collection.objects.link(o)
        o.location = (s * .9, -.95, .35)
        o.rotation_euler = (-o.location).to_track_quat('-Z', 'Y').to_euler()
    w = sc.world or bpy.data.worlds.new('w')
    sc.world = w
    w.use_nodes = True
    bg = next(n for n in w.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value, bg.inputs[1].default_value = (.5, .5, .5, 1), .55
    return made


for name in JOBS:
    j, t0 = jobs[name], time.time()
    made = build(j['shape'], j.get('speckle', 1))
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    sc.camera, c = cam, cam.data
    c.sensor_fit, c.sensor_height, c.sensor_width, c.lens = 'VERTICAL', j['sensor'], j['sensor'] * j['size'][0] / j['size'][1], j['lens']
    c.clip_start = .01
    c.dof.use_dof, c.dof.aperture_fstop = j['fstop'] > 0, j['fstop'] or 1.8
    sc.render.resolution_x, sc.render.resolution_y = j['size']
    sc.render.resolution_percentage = 100
    sc.cycles.samples = j['samples']
    sc.render.image_settings.file_format, sc.render.image_settings.quality = 'JPEG', j['quality']
    os.makedirs(f'{OUT}/{name}', exist_ok=True)
    H = T[f'{j["shape"]}/head'] if j['shape'] != 'template' else T['head_P']
    for i, M in enumerate(j['cams']):
        M = np.array(M)
        R, eye = M[:, :3], -M[:, :3].T @ M[:, 3]
        if j.get('wobble'):
            a = T['wobble'][i]
            made['head'].data.vertices.foreach_set('co', bl(H + a[0] * T['wobble_jaw'] + a[1] * T['wobble_smile'] + a[2] * T['wobble_press'] + a[3] * T['wobble_brow']).astype(np.float32).ravel())
            made['head'].data.update()
        A = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
        W = np.eye(4)
        W[:3, :3], W[:3, 3] = A @ R.T @ np.diag([1, -1, -1]), A @ eye / 1000
        cam.matrix_world = Matrix(W.tolist())
        z = (H @ R[2] + M[2, 3])                  # focus where the phone would: a little behind the nearest skin in the middle
        q = H @ R.T + M[:, 3]
        mid = np.hypot(q[:, 0], q[:, 1]) < 45
        c.dof.focus_distance = float(z[mid].min() + 15) / 1000
        sc.render.filepath = f'{OUT}/{name}/{i:03d}.jpg'
        if os.path.exists(sc.render.filepath) or i >= int(os.environ.get('ONLY', 999)):
            continue
        sc.cycles.seed = i
        bpy.ops.render.render(write_still=True)
    open(f'{OUT}/{name}.txt', 'w').write(f'{time.time() - t0:.1f}')
