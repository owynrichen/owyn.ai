#!/usr/bin/env bash
# Removes the owyn.ai kiosk. Keeps /etc/owyn-kiosk and the kiosk user unless --purge. Packages are left installed.
set -euo pipefail
[ "$(id -u)" -eq 0 ] || { echo "run as root" >&2; exit 1; }

systemctl disable --now owyn-kiosk.service owyn-kiosk-agent.service owyn-kiosk-nightly.timer 2>/dev/null || true
rm -f /etc/systemd/system/owyn-kiosk.service /etc/systemd/system/owyn-kiosk-agent.service \
  /etc/systemd/system/owyn-kiosk-nightly.service /etc/systemd/system/owyn-kiosk-nightly.timer
rm -rf /etc/systemd/system/owyn-kiosk-nightly.timer.d
rm -f /etc/chromium/policies/managed/owyn-kiosk.json /etc/chromium-browser/policies/managed/owyn-kiosk.json \
  /etc/opt/chrome/policies/managed/owyn-kiosk.json /etc/polkit-1/rules.d/50-owyn-kiosk.rules /usr/local/bin/owyn-kiosk-ctl
rm -rf /opt/owyn-kiosk /var/lib/owyn-kiosk
systemctl unmask --quiet sleep.target suspend.target hibernate.target hybrid-sleep.target
systemctl daemon-reload

if [ "${1:-}" = "--purge" ]; then
  rm -rf /etc/owyn-kiosk
  loginctl disable-linger owyn-kiosk 2>/dev/null || true
  userdel --remove owyn-kiosk 2>/dev/null || true
fi
echo "removed (getty@tty1 comes back after a reboot)"
