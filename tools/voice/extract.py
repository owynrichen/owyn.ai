# Audio of the two videos on the share, as mono WAV at the source rate.
import subprocess, imageio_ffmpeg
from common import SHARE, V
import os

os.makedirs(V, exist_ok=True)
for name in ['owyn-lip-sync-reading', 'owyn-facial-expressions']:
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), '-v', 'error', '-y', '-i', f'{SHARE}/videos/{name}.mp4', '-vn', '-ac', '1',
                    '-c:a', 'pcm_s16le', f'{V}/{name}.wav'], check=True)
