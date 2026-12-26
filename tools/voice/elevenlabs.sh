#!/usr/bin/env bash
# the key stays in this process's memory; output is redacted
set -euo pipefail
cd "$(dirname "$0")/../.."
set -a
eval "$(sops -d --extract '["stringData"]' --output-type dotenv deploy/k8s/overlays/prod/secret.enc.yaml | grep '^ELEVENLABS_API_KEY=')"
set +a
exec node_modules/.bin/tsx scripts/redact.ts ~/.cache/owyn-voice/.venv/bin/python tools/voice/render_el.py
