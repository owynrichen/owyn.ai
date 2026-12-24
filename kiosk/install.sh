#!/usr/bin/env bash
# Installs (or updates) the owyn.ai kiosk on Debian 13 / Ubuntu 24.04. Idempotent: run it again after a git pull.
#   sudo ./install.sh            full install (packages, user, files, policy, units)
#   sudo ./install.sh --apply    re-render the policy/timer from /etc/owyn-kiosk/kiosk.conf and restart
# docs/architecture/kiosk.md, kiosk/README.md.
set -euo pipefail

SRC=$(cd "$(dirname "$0")" && pwd)
PREFIX=/opt/owyn-kiosk
CONF_DIR=/etc/owyn-kiosk
CONFIG=$CONF_DIR/kiosk.conf
STATE_DIR=/var/lib/owyn-kiosk
USER_NAME=owyn-kiosk
POLICY_DIRS=(/etc/chromium/policies/managed /etc/chromium-browser/policies/managed /etc/opt/chrome/policies/managed)

[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo $0)" >&2; exit 1; }
APPLY_ONLY=0
[ "${1:-}" = "--apply" ] && APPLY_ONLY=1

log() { printf '==> %s\n' "$*"; }

install_packages() {
  # shellcheck disable=SC1091
  . /etc/os-release
  log "packages ($ID $VERSION_ID)"
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -q
  apt-get install -y -q --no-install-recommends cage wlr-randr python3 curl ca-certificates polkitd \
    pipewire pipewire-pulse wireplumber fonts-dejavu-core
  # wlopm (screen power) is packaged in Debian 13; elsewhere screen off falls back to the black closed page
  apt-get install -y -q --no-install-recommends wlopm || log "wlopm not available: set SCREEN_OFF_CMD (e.g. ddcutil)"
  if [ "$ID" = "debian" ]; then
    apt-get install -y -q --no-install-recommends chromium
  elif ! command -v chromium >/dev/null && ! command -v chromium-browser >/dev/null; then
    # Ubuntu ships Chromium only as a snap; it reads /etc/chromium-browser/policies/managed
    snap install chromium
  fi
}

create_user() {
  if ! id "$USER_NAME" >/dev/null 2>&1; then
    log "user $USER_NAME"
    useradd --create-home --shell /usr/sbin/nologin --comment "owyn.ai kiosk" "$USER_NAME"
  fi
  for g in video audio render input; do
    getent group "$g" >/dev/null && usermod -aG "$g" "$USER_NAME"
  done
  # keep the user manager (pipewire) running without an interactive login
  loginctl enable-linger "$USER_NAME" || true
}

install_files() {
  log "files -> $PREFIX"
  install -d -m 0755 "$PREFIX/bin" "$PREFIX/www" "$PREFIX/policies" "$CONF_DIR"
  install -m 0755 "$SRC"/bin/owyn-kiosk-agent "$SRC"/bin/owyn-kiosk-browser "$SRC"/bin/owyn-kiosk-ctl "$PREFIX/bin/"
  install -m 0644 "$SRC"/www/*.html "$PREFIX/www/"
  install -m 0644 "$SRC"/policies/owyn-kiosk.json "$PREFIX/policies/"
  install -m 0644 "$SRC"/README.md "$SRC"/kiosk.conf.example "$PREFIX/"
  install -m 0755 "$SRC"/install.sh "$SRC"/uninstall.sh "$PREFIX/"
  ln -sf "$PREFIX/bin/owyn-kiosk-ctl" /usr/local/bin/owyn-kiosk-ctl
  if [ ! -f "$CONFIG" ]; then
    log "config $CONFIG (edit it: URL params, hours, rotation)"
    install -m 0644 "$SRC"/kiosk.conf.example "$CONFIG"
  fi
  install -d -o "$USER_NAME" -g "$USER_NAME" -m 0755 "$STATE_DIR"
  install -D -m 0644 "$SRC"/polkit/50-owyn-kiosk.rules /etc/polkit-1/rules.d/50-owyn-kiosk.rules
  for u in owyn-kiosk.service owyn-kiosk-agent.service owyn-kiosk-nightly.service owyn-kiosk-nightly.timer; do
    install -m 0644 "$SRC/systemd/$u" "/etc/systemd/system/$u"
  done
}

render_config() {
  # shellcheck disable=SC1090
  . "$CONFIG"
  log "policy (origin of ${KIOSK_URL:-https://owyn.ai/})"
  for d in "${POLICY_DIRS[@]}"; do
    install -d -m 0755 "$d"
    KIOSK_URL=${KIOSK_URL:-https://owyn.ai/} AGENT_PORT=${AGENT_PORT:-9333} python3 - "$PREFIX/policies/owyn-kiosk.json" "$d/owyn-kiosk.json" <<'PY'
import json, os, sys, urllib.parse
src, dst = sys.argv[1], sys.argv[2]
p = json.load(open(src))
u = urllib.parse.urlsplit(os.environ["KIOSK_URL"])
origin = f"{u.scheme}://{u.netloc}"
agent = f"http://127.0.0.1:{os.environ['AGENT_PORT']}"
for key in ("VideoCaptureAllowedUrls", "AudioCaptureAllowedUrls", "AutoplayAllowlist", "LocalNetworkAccessAllowedForUrls", "URLAllowlist"):
    if origin not in p[key]:
        p[key].append(origin)
for key in ("AutoplayAllowlist", "URLAllowlist"):
    if agent not in p[key]:
        p[key].append(agent)
tmp = dst + ".tmp"
with open(tmp, "w") as f:
    json.dump(p, f, indent=2)
os.chmod(tmp, 0o644)
os.replace(tmp, dst)
PY
  done
  install -d /etc/systemd/system/owyn-kiosk-nightly.timer.d
  printf '[Timer]\nOnCalendar=\nOnCalendar=%s\n' "${NIGHTLY_RESTART:-*-*-* 04:00:00}" \
    >/etc/systemd/system/owyn-kiosk-nightly.timer.d/override.conf
}

system_settings() {
  log "no sleep, graphical boot"
  systemctl mask --quiet sleep.target suspend.target hibernate.target hybrid-sleep.target
  systemctl set-default graphical.target >/dev/null
}

if [ "$APPLY_ONLY" -eq 0 ]; then
  install_packages
  create_user
  install_files
  system_settings
fi
render_config
systemctl daemon-reload
systemctl enable --quiet owyn-kiosk-agent.service owyn-kiosk.service owyn-kiosk-nightly.timer
systemctl restart owyn-kiosk-agent.service owyn-kiosk-nightly.timer
systemctl restart owyn-kiosk.service
log "done. Status: owyn-kiosk-ctl status; logs: owyn-kiosk-ctl logs"
