"""Fits Google's GNM head to photos or a video, offline, on the art PC (docs/art/research-google-gnm.md). Started by run.py, never by hand.

  python fit.py <job.json> <out.npz>

Job: kind "photos" (one person, one shape, a face and pose per photo), "rig" (the same face in all, camera places known) or "video";
  images: [path] or video: path + frames: [i]; guess_every: GNM's first guess on every n-th frame only; boxes: [[x0, y0, x1, y1]] round each face, px; focal: [px] or null; crop: [x, y, w, h];
  long: longest side to work at; lens: "known" (kept) or "free" (GNM's own guess first, then fitted); cams: [3x4] world (m) to camera for "rig";
  steps: optimiser steps; expression: weight of the pull to a relaxed face (null = GNM's); edge: true for the small landmark model.
Writes shapes and landmarks, no picture. PRIVACY: refuses every network connection (see `shut`), and its output is likeness: share only.
"""
import dataclasses, hashlib, json, os, sys, time, types


def shut():
    """no Python code in this process may open a connection or look up a name"""
    def hook(event, args):
        if event in ('socket.connect', 'socket.getaddrinfo', 'socket.sendto', 'socket.gethostbyname', 'urllib.Request'):
            raise PermissionError(f'network blocked: {event}')
    sys.addaudithook(hook)


shut()
import cv2
import numpy as np


def pictures(j):
    """(n, h, w, 3) RGB at working size, the scale they were shrunk by, where the cut starts"""
    if 'video' in j:
        cap, want, got, i = cv2.VideoCapture(j['video']), set(j['frames']), {}, 0
        while i <= max(want):
            ok, f = cap.read()
            if not ok:
                break
            if i in want:
                got[i] = cut(f, j)
            i += 1
        ims = [got[i] for i in j['frames']]
    else:
        ims = [cut(cv2.imread(p), j) for p in j['images']]
    return np.stack([cv2.cvtColor(i, cv2.COLOR_BGR2RGB) for i in ims])


def cut(im, j):
    x, y, w, h = j.get('crop') or (0, 0, im.shape[1], im.shape[0])
    im = im[y:y + h, x:x + w]
    s = j['long'] / max(im.shape[:2])
    return cv2.resize(im, None, fx=s, fy=s, interpolation=cv2.INTER_AREA if s < 1 else cv2.INTER_CUBIC) if s != 1 else im


def main(job, out):
    from gnm.prediction import gnm_loader
    from gnm.prediction.fitter import camera as cam_, collection, first_order_fitter, forward, landmarks as landmarks_, parameter_container as pc, parameters
    from gnm.prediction.fitter.losses import face_losses
    from gnm.prediction.fitter.processors import box, gmr as gmr_p, image_io, landmark_weights, landmarks as lm_p, pipeline, pnp_initializer
    from gnm.prediction.fitter.scenarios import collection_builder, presets, scenario
    from gnm.prediction.models import catalog
    from gnm.prediction.predictors import gmr, landmarks
    from gnm.prediction.predictors.backends import tflite
    from gnm.shape import gnm_jax, gnm_numpy
    from gnm.shape.conversion.openxr import openxr_conversion
    t0 = time.time()
    say = lambda s: print(f'[{time.time() - t0:.0f} s] {s}', flush=True)
    j = json.load(open(job))
    V, H, Sh = gnm_numpy.GNMMajorVersion.V4, gnm_numpy.GNMVariant.HEAD, pc.ParameterSharing
    g = gnm_loader.load_gnm_from_remote(gnm_numpy.GNM, version=V, variant=H)
    gj = gnm_jax.GNM.from_gnm(g)
    cpu = tflite.TFLiteOptions(num_threads=6)             # two cores are left to Blender
    lms = landmarks.LandmarkModel.from_remote(version=V, variant=H, preset=catalog.LandmarkModelPreset.EDGE_XXS if j.get('edge') else catalog.LandmarkModelPreset.VIT_LARGE, backend_options=cpu)
    start = gmr.GMRModel.from_remote(version=V, variant=H, preset=catalog.GMRModelPreset.VIT_LARGE, signature='inference_with_camera_to_image', backend_options=cpu)
    real, parts = start.predict_from_rois, ('identity', 'expression', 'rotations', 'translation')

    def guess_(images, rois, camera_to_image=None, **k):
        """the first guess takes 17 s a picture: kept for other jobs, and in a video neighbours share one"""
        at, one = np.arange(0, len(images), j.get('guess_every', 1)), []
        for i in at:
            c = np.asarray(camera_to_image.camera_to_image)[i:i + 1]
            f = 'guess-' + hashlib.sha1(images[i].tobytes() + repr(rois[i]).encode() + c.round(1).tobytes()).hexdigest() + '.npz'
            if not os.path.exists(f):
                o = real([images[i]], [rois[i]], camera_to_image=c, **k)
                np.savez(f, **{a: getattr(o, a) for a in parts})
            one.append(dict(np.load(f)))
        near = np.abs(np.arange(len(images))[:, None] - at).argmin(1)
        return types.SimpleNamespace(**{a: np.concatenate([o[a] for o in one])[near] for a in parts})
    object.__setattr__(start, 'predict_from_rois', guess_)
    ims = pictures(j)
    n, h, w = ims.shape[:3]
    full = j.get('crop') or [0, 0, *(cv2.imread(j['images'][0]).shape[1::-1] if 'images' in j else (w, h))]
    s = w / full[2]
    say(f'{n} pictures of {w} x {h}')
    rig, video = j['kind'] == 'rig', j['kind'] == 'video'
    size = j.get('size') or [full[2], full[3]]                   # of the uncut picture: where its middle is
    mid = (np.array([size[0] / 2, size[1] / 2]) - full[:2]) * s
    known = j['lens'] == 'known'
    f = np.array(j['focal'], float) * s if known else np.full(n, float(max(w, h)))
    if video:
        f = f[:1]
    shape = (1, 1, len(f)) if rig else (1, len(f), 1)
    K = lambda v: np.broadcast_to(np.asarray(v, np.float32), (*shape, 2)).copy()
    intr = Sh.PER_VIEW if rig or video else Sh.PER_FRAME_VIEW
    sh = dict(sharing=Sh.PER_VIEW, intrinsics_sharing=intr, image_size=K([w, h]), principal_point=K(mid), focal_length=np.stack([f, f], -1).reshape(*shape, 2).astype(np.float32), optimize_focal_length=not known)
    if rig:
        C = np.array(j['cams'])
        sh.update(orientation=C[None, None, :, :, :3].astype(np.float32), position=np.stack([-c[:, :3].T @ c[:, 3] for c in C])[None, None].astype(np.float32))
    what = scenario.Scenario.SINGLE_PERSON_VIDEO if video else scenario.Scenario.SINGLE_PERSON_IMAGES
    rolls = tuple(image_io.ImageListSource.create((i,)) for i in ims) if rig else (image_io.ImageListSource.create(list(ims)),)
    first = image_io.ImageProcessor(views=rolls, stack_axis=image_io.StackAxis.FRAME)
    build = collection_builder.CollectionBuilder.from_scenario(what, gnm_np=g, image_processor=first, camera=cam_.Camera.create(**sh),
                                                               camera_sharing=parameters.CameraSharing(intrinsics=intr, extrinsics=Sh.PER_VIEW))
    b = (np.array(j['boxes'], np.float32) - [*full[:2], *full[:2]]) * s
    stages = presets.video_preset() if video else presets.same_person_preset()
    if j.get('steps'):
        r, k = presets.warmup_cosine_schedule(j['steps']), j['steps']
        stages = tuple(dataclasses.replace(x, num_steps=k, learning_rate=r, **({'sampler': dataclasses.replace(x.sampler, steps_per_chunk=k)} if hasattr(x.sampler, 'steps_per_chunk') else {})) for x in stages)
    if j.get('expression') is not None:
        stages = tuple(dataclasses.replace(x, overrides={**x.overrides, 'expression_prior.weight': j['expression']}) for x in stages)
    fitter = first_order_fitter.FirstOrderFitter(stages=stages, losses=face_losses.build_face_loss(gnm_np=g), verbose=False,
                                                 forward_fn=lambda parameters, collection: forward.landmark_fitting_forward(gnm_jnp=gj, parameters=parameters, collection=collection))
    look = lm_p.DenseLandmarksProcessor(model=lms, refinement_steps=j.get('refine', 2), batch_size=4)
    kept = [hashlib.sha1(json.dumps([j.get('video') or j['images'][i], j['frames'][i] if video else 0, j['boxes'][i], j.get('crop'), j['long'], bool(j.get('edge')), j.get('refine', 2)]).encode()).hexdigest() + '.npy' for i in range(n)]
    if all(map(os.path.exists, kept)):                          # seen before, in another job: 5 s each saved
        q = np.stack([np.load(k) for k in kept]).reshape(*((1, 1, n) if rig else (1, n, 1)), -1, 4).astype(np.float32)
        look = lm_p.ConstantLandmarksProcessor.create(landmarks_.Landmarks.create(points=q[..., :2], correspondences=look.correspondences, weights=q[..., 2], mask=q[..., 3] > 0, connectivity=look.connectivity))
    see = (build.processors[0], box.ConstantBoxProcessor.create(b.reshape(1, 1, n, 4) if rig else b.reshape(1, n, 1, 4)), look,
           *build.processors[1:], landmark_weights.OutOfFrameWeightsProcessor(), gmr_p.GMRProcessor(model=start, gnm_np=g, batch_size=4), pnp_initializer.GNMPnPInitializer(gnm_np=g))
    c, p = collection.Collection(), parameters.FittingParameters()
    for x in see:
        c, p = x.process(c, p)
        say(type(x).__name__)
        if x is look and isinstance(x, lm_p.DenseLandmarksProcessor):
            q = np.concatenate([np.asarray(c.landmarks.points).reshape(n, -1, 2), np.asarray(c.landmarks.weights).reshape(n, -1, 1), np.asarray(c.landmarks.mask).reshape(n, -1, 1)], -1)
            for k, v in zip(kept, q):
                np.save(k, v)
    guess = p
    c, p = fitter.process(c, p)
    say('fitted')
    o = forward.landmark_fitting_forward(gnm_jnp=gj, parameters=p, collection=c)
    off = np.linalg.norm(np.asarray(o.landmarks_2d) - np.asarray(c.landmarks.points), axis=-1)
    q = p.gnm.broadcast_to((1, 1 if rig else n, 1))
    a = lambda v: np.asarray(v.value)[0, :, 0]
    ids = a(q.identity)[:1]
    still = np.asarray(g.vertex_positions_bind_pose(ids, np.zeros((1, g.expression_dim), np.float32)))[0]
    xr = np.asarray(openxr_conversion.OpenXRConversion.from_remote(V).pca_to_openxr(a(q.expression)))
    raw = guess.gnm.broadcast_to((1, 1 if rig else n, 1))
    cam = p.camera.broadcast_to((1, 1 if rig else n, n if rig else 1))
    E, M = (np.asarray(v)[0].reshape(n, *v.shape[-2:]) for v in cam.get_opencv_matrices())
    M = M.copy()
    M[:, :2] /= s
    M[:, :2, 2] += np.array(full[:2])
    np.savez_compressed(out, identity=ids[0], expression=a(q.expression), rotations=a(q.rotations), translation=a(q.translation), still=still, posed=np.asarray(o.vertices)[0, :, 0].astype(np.float32),
                        unposed=np.asarray(o.just_expression_vertices)[0, :, 0].astype(np.float32), E=E, K=M, landmarks=np.asarray(c.landmarks.points).reshape(n, -1, 2) / s + full[:2],
                        weights=np.asarray(c.landmarks.weights).reshape(n, -1), off=off.reshape(n, -1) / s, xr=xr, first_identity=a(raw.identity), seconds=time.time() - t0)
    say(f'landmarks left {np.median(off) / s:.2f} px off (median), shape {np.sqrt((ids ** 2).mean()):.2f} rms, lens {M[:, 0, 0].round(0).tolist()[:12]}')
    m = os.path.join(os.path.dirname(os.path.abspath(out)), 'model.npz')
    if not os.path.exists(m):
        groups = {f'group_{k}': np.asarray(g.vertex_groups[i]) for i, k in enumerate(g.vertex_group_names)}
        np.savez_compressed(m, faces=np.asarray(g.triangles), mean=np.asarray(g.vertex_positions_bind_pose(np.zeros((1, g.identity_dim), np.float32), np.zeros((1, g.expression_dim), np.float32)))[0],
                            lm_index=np.asarray(lms.decoder.metadata.landmark_indices), xr_names=np.array(gnm_numpy.GNM.from_remote(version=V, variant=gnm_numpy.GNMVariant.OPENXR_HEAD).expression_names), **groups)


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
