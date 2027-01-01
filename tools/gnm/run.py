"""Runs fits one after another on the art PC, each in its own process, and notes every connection they open (docs/art/research-google-gnm.md).

  python run.py <folder with fit.py and jobs/*.json> <work folder on this disk> <job> [<job> ...]

Results and logs go to <folder>/out and <folder>/log. Uses GNM's own Python (see PY); this script runs on any.
"""
import json, os, subprocess, sys, time

ROOT = 'C:/Users/Owner/owyn-tools/gnm'
PY = ROOT + '/venv/Scripts/python.exe'
QUIET = 0x08000000 | 0x4000                        # no window, below normal priority: Blender stays usable


def connections(pid):
    """what the process and its children have open, as the system sees it: native code too"""
    c = (f"$p=@({pid})+@(Get-CimInstance Win32_Process -Filter 'ParentProcessId={pid}' | % ProcessId); "
         "Get-NetTCPConnection -ErrorAction SilentlyContinue | ? {$p -contains $_.OwningProcess -and $_.RemoteAddress -notin '127.0.0.1','::1','0.0.0.0','::'} | % {$_.RemoteAddress+':'+$_.RemotePort}; "
         "Get-NetUDPEndpoint -ErrorAction SilentlyContinue | ? {$p -contains $_.OwningProcess} | % {'udp '+$_.LocalAddress+':'+$_.LocalPort}")
    r = subprocess.run(['powershell', '-NoProfile', '-Command', c], capture_output=True, text=True, creationflags=QUIET)
    return None if r.returncode and not r.stdout else set(r.stdout.split('\n')) - {''}


def main(src, work, *jobs):
    os.makedirs(work, exist_ok=True)
    env = {**os.environ, 'GNM_CACHE_DIR': ROOT + '/cache', 'HF_HUB_OFFLINE': '1', 'TRANSFORMERS_OFFLINE': '1', 'JAX_PLATFORMS': 'cpu', 'TF_CPP_MIN_LOG_LEVEL': '2', 'PYTHONUTF8': '1',
           'DRJIT_LIBLLVM_PATH': ROOT + '/llvm/Library/bin/LLVM-C.dll', 'http_proxy': 'http://127.0.0.1:9', 'https_proxy': 'http://127.0.0.1:9'}
    for j in jobs:
        t, log, seen, looks = time.time(), f'{src}/log/{j}.log', set(), 0
        with open(log, 'w', encoding='utf8') as f:
            p = subprocess.Popen([PY, f'{src}/fit.py', f'{src}/jobs/{j}.json', f'{src}/out/{j}.npz'], cwd=work, env=env, stdout=f, stderr=subprocess.STDOUT, creationflags=QUIET)
            while p.poll() is None:
                c = connections(p.pid)
                looks += c is not None
                seen |= c or set()
                time.sleep(2)
        json.dump({'job': j, 'rc': p.returncode, 'seconds': round(time.time() - t), 'looks': looks, 'connections': sorted(seen)}, open(f'{src}/log/{j}.json', 'w'))


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
