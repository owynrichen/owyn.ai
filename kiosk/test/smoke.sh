#!/usr/bin/env bash
# Runs the smoke image twice: offline (health check fails -> offline screen heartbeats) and online (a local build of
# the client served on :3000 -> the ?kiosk=1 hook heartbeats with fps). Run from the repo root after `npm run build`.
set -euo pipefail
IMAGE=${IMAGE:-owyn-kiosk-smoke}
ENGINE=${ENGINE:-podman}

# staged context: the repo's .dockerignore drops dist/
ctx=$(mktemp -d)
trap 'rm -rf "$ctx"' EXIT
mkdir -p "$ctx/kiosk"
cp -R kiosk/bin kiosk/www kiosk/policies "$ctx/kiosk/"
cp -R dist "$ctx/dist"
"$ENGINE" build -q -t "$IMAGE" -f kiosk/test/Containerfile "$ctx"

run() { # $1 = name, $2 = kiosk.conf contents
  "$ENGINE" run --rm --shm-size=512m -e OWYN_KIOSK_DEBUG=1 "$IMAGE" bash -c "
    printf '%s\n' '$2' > /tmp/kiosk.conf
    (cd /srv/dist && python3 -m http.server 3000 --bind 127.0.0.1 >/dev/null 2>&1 &)
    python3 /opt/owyn-kiosk/bin/owyn-kiosk-agent 2>/tmp/agent.log &
    cage -d -- /opt/owyn-kiosk/bin/owyn-kiosk-browser >/tmp/cage.log 2>&1 &
    sleep 45
    echo '--- $1 status'; curl -fsS http://127.0.0.1:9333/status; echo
    echo '--- agent log'; cat /tmp/agent.log
    echo '--- cage/chromium log (tail)'; tail -n ${LOGLINES:-8} /tmp/cage.log
  "
}

run offline 'KIOSK_URL="http://localhost:3000/"
KIOSK_PARAMS="camera=1&attract=1"
HEALTH_URL="http://127.0.0.1:9/unreachable"
DISPLAY_TRANSFORM="90"
STARTUP_GRACE_S="600"
EXTRA_CHROMIUM_FLAGS="--no-sandbox"'

run online 'KIOSK_URL="http://localhost:3000/"
KIOSK_PARAMS="tier=low"
HEALTH_URL="http://127.0.0.1:3000/"
DISPLAY_TRANSFORM="90"
STARTUP_GRACE_S="600"
EXTRA_CHROMIUM_FLAGS="--no-sandbox --use-angle=swiftshader --enable-unsafe-swiftshader"'
