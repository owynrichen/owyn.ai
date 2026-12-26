#!/usr/bin/env bash
# Python 3.11 venv outside the repo. torch 2.2.2 is the last release for Intel Macs, so chatterbox-tts is installed
# without its (newer) pins. ffmpeg is the one bundled in imageio-ffmpeg 0.6.0 (7.1).
set -euo pipefail
mkdir -p ~/.cache/owyn-voice && cd ~/.cache/owyn-voice
uv venv -p 3.11 .venv
uv pip install -p .venv --only-binary llvmlite,numba,sentencepiece \
  llvmlite==0.43.0 numba==0.60.0 sentencepiece==0.2.0 torch==2.2.2 torchaudio==2.2.2 'numpy<2' imageio-ffmpeg==0.6.0 \
  soundfile scipy librosa==0.10.2.post1 silero-vad faster-whisper==1.1.1 transformers==4.46.3 speechbrain==1.0.3 \
  'huggingface_hub<0.30' diffusers==0.29.0 conformer==0.3.2 s3tokenizer resemble-perth safetensors pykakasi \
  pyloudnorm omegaconf 'setuptools<70'
uv pip install -p .venv --no-deps chatterbox-tts==0.1.7
