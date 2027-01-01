"""Head v2 on the art PC: renders the test person, finds the cameras (COLMAP) and the surface (COLMAP's depth, OpenMVS's mesh). Runs in the
background, one step after another, so Blender stays free. docs/art/head-v2-dryrun.md has the install and the reasons for the settings.

exec in Blender (blendermcp), with everything of tools/capture and the photos in <SHARE>/<DIR>:
  g = {"SHARE": ..., "DIR": "source/head-v2-dryrun", "DO": "render", "SETS": ["cap-a"]}; exec(open(f"{SHARE}/{DIR}/artpc.py").read(), g)
DO: render   SETS are jobs of synth.py's jobs.json; photos go to <DIR>/img/<set>/
    solve    <DIR>/img/<set>/*.jpg -> <DIR>/rec/<set>/{sparse/*.bin, fused.ply, m.ply}
    status   what has run: [step, seconds, exit code, most graphics memory in MB], and the end of the running log
    stop     ends this job's programs (only those)
    clean    stop, then delete the working folder on the art PC
Uses the graphics card: npm run art:check-pc first, one job at a time. Working files are likeness: clean when done.
"""
import glob, json, os, shutil, subprocess

SHARE, DIR = globals().get("SHARE", "Y:/owyn.ai-assets"), globals().get("DIR", "source/head-v2-dryrun")
DO, SETS = globals().get("DO", "status"), globals().get("SETS", [])
SIZE, SOURCES, STEP, TURNS = globals().get("SIZE", 1600), globals().get("SOURCES", 8), globals().get("STEP", 2), globals().get("TURNS", 3)
W = globals().get("WORK", os.environ["TEMP"] + "/owyn-head-v2").replace("\\", "/")
TOOLS = globals().get("TOOLS", os.path.expanduser("~") + "/owyn-tools").replace("\\", "/")
PYTHON = globals().get("PYTHON", "C:/Python310/python.exe")         # with numpy, scipy and OpenCV
COLMAP, MVS = TOOLS + "/colmap/bin/colmap.exe", TOOLS + "/openmvs/"
HIDDEN, S = 0x08000000, f"{SHARE}/{DIR}"

DRIVER = r'''
import json, os, subprocess, sys, time
W = sys.argv[1]
out = []
def note():
    json.dump(out, open(W + "/log/steps.json", "w"))
open(W + "/log/pid", "w").write(str(os.getpid()))
for i, (label, c) in enumerate(json.load(open(W + "/log/job.json"))):
    t = time.time()
    with open(f"{W}/log/{i:03d}-{label}.log", "w") as f:
        smi = subprocess.Popen(["nvidia-smi", "--query-gpu=memory.used", "--format=csv,noheader,nounits", "-l", "2"], stdout=subprocess.PIPE, text=True, creationflags=0x08000000)
        rc = subprocess.run(c, stdout=f, stderr=subprocess.STDOUT, cwd=W, creationflags=0x08000000).returncode
        smi.kill()
        gpu = [int(x) for x in smi.stdout.read().split() if x.isdigit()]
    out.append([label, round(time.time() - t, 1), rc, max(gpu or [0])])
    note()
    if rc:
        break
out.append(["END", 0, 0, 0])
note()
'''


def py(label, code):
    return [label, [PYTHON, "-c", code]]


def solve(n):
    d, i = f"{W}/rec/{n}", f"{W}/img/{n}"
    shutil.rmtree(d, ignore_errors=True)
    os.makedirs(d + "/sparse")
    shutil.rmtree(i, ignore_errors=True)
    shutil.copytree(f"{S}/img/{n}", i)
    e = d + "/dense"
    cfg = e + "/stereo/patch-match.cfg"
    best = f"import os,shutil;s='{d}/sparse/';b=max(os.listdir(s),key=lambda m:os.path.getsize(s+m+'/images.bin'));print('pieces',len(os.listdir(s)));shutil.copytree(s+b,'{d}/best')"
    return [[f"{n}-{a}", c] for a, c in (
        ["features", [COLMAP, "feature_extractor", "--database_path", d + "/db.db", "--image_path", i, "--ImageReader.single_camera", "1", "--ImageReader.camera_model", "SIMPLE_RADIAL", "--SiftExtraction.peak_threshold", "0.002",
                      "--SiftExtraction.max_num_features", "10000", "--SiftExtraction.estimate_affine_shape", "1", "--SiftExtraction.domain_size_pooling", "1"]],
        ["match", [COLMAP, "exhaustive_matcher", "--database_path", d + "/db.db", "--FeatureMatching.guided_matching", "1"]],
        ["cameras", [COLMAP, "mapper", "--database_path", d + "/db.db", "--image_path", i, "--output_path", d + "/sparse"]],
        py("largest", best),
        ["placed", [COLMAP, "model_analyzer", "--path", d + "/best"]],
        ["undistort", [COLMAP, "image_undistorter", "--image_path", i, "--input_path", d + "/best", "--output_path", e, "--output_type", "COLMAP"]],
        py("sources", f"import re;s=open('{cfg}').read();open('{cfg}','w').write(re.sub('__auto__, [0-9]+','__auto__, {SOURCES}',s))"),
        ["depth", [COLMAP, "patch_match_stereo", "--workspace_path", e, "--PatchMatchStereo.max_image_size", str(SIZE), "--PatchMatchStereo.window_step", str(STEP), "--PatchMatchStereo.num_iterations", str(TURNS)]],
        ["fuse", [COLMAP, "stereo_fusion", "--workspace_path", e, "--output_path", e + "/fused.ply"]],
        ["mesh-import", [MVS + "InterfaceCOLMAP.exe", "-w", e, "-i", e, "-p", "fused.ply", "-o", "s.mvs"]],
        ["mesh", [MVS + "ReconstructMesh.exe", "-w", e, "-i", "s.mvs", "-o", "m.ply"]],
        py("to-share", f"import shutil;r='{S}/rec/{n}';shutil.copytree('{d}/best',r+'/sparse',dirs_exist_ok=True);[shutil.copy('{e}/'+f,r) for f in ('fused.ply','m.ply')];shutil.rmtree('{e}')"))]


def stop():
    try:
        subprocess.run(["taskkill", "/PID", open(W + "/log/pid").read(), "/T", "/F"], capture_output=True, creationflags=HIDDEN)
    except OSError:
        pass


def start(steps):
    os.makedirs(W + "/src", exist_ok=True)
    for f in glob.glob(S + "/*.py") + glob.glob(S + "/*.npz") + glob.glob(S + "/jobs.json"):
        shutil.copy(f, W + "/src")
    if os.path.isdir(S + "/markers"):
        shutil.copytree(S + "/markers", W + "/src/markers", dirs_exist_ok=True)
    shutil.rmtree(W + "/log", ignore_errors=True)
    os.makedirs(W + "/log")
    open(W + "/log/driver.py", "w").write(DRIVER)
    json.dump(steps, open(W + "/log/job.json", "w"))
    return subprocess.Popen([PYTHON, W + "/log/driver.py", W], creationflags=HIDDEN | 0x200, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).pid


if DO in ("render", "solve"):
    done = json.load(open(W + "/log/steps.json")) if os.path.exists(W + "/log/steps.json") else None
    assert not os.path.exists(W + "/log/job.json") or (done and done[-1][0] == "END"), "the last job is still running: status, or stop"
if DO == "render":
    import bpy
    steps = [[f"render-{n}", [bpy.app.binary_path, "--background", "--factory-startup", "--python", W + "/src/render.py", "--", W + "/src", W + "/img", n]] for n in SETS]
    steps += [py("to-share", f"import shutil;[shutil.copytree('{W}/img/'+n,'{S}/img/'+n,dirs_exist_ok=True) for n in {SETS!r}]")]
    result = {"pid": start(steps)}
elif DO == "solve":
    result = {"pid": start([x for n in SETS for x in solve(n)])}
elif DO == "stop":
    stop()
    json.dump([["END", 0, 1, 0]], open(W + "/log/steps.json", "w"))
    result = {"stopped": True}
elif DO == "clean":
    stop()
    shutil.rmtree(W, ignore_errors=True)
    result = {"left": os.path.exists(W)}
else:
    logs = sorted(glob.glob(W + "/log/*.log"), key=os.path.getmtime)
    result = {"steps": json.load(open(W + "/log/steps.json")) if os.path.exists(W + "/log/steps.json") else [], "now": os.path.basename(logs[-1]) if logs else "", "log": open(logs[-1], errors="replace").read()[-900:] if logs else ""}
