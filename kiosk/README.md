# owyn.ai kiosk shell

Turns a small Linux box (Debian 13 recommended, or Ubuntu 24.04; x86_64) with a portrait screen, a USB webcam, a mic
and speakers into the owyn.ai installation: Chromium in kiosk mode under cage, auto-login, a watchdog, an offline
screen, opening hours and a nightly restart. Design and rationale: [docs/architecture/kiosk.md](../docs/architecture/kiosk.md).

| File | Installed to | What |
| --- | --- | --- |
| `install.sh` / `uninstall.sh` | `/opt/owyn-kiosk/` | idempotent install / removal |
| `kiosk.conf.example` | `/etc/owyn-kiosk/kiosk.conf` (first install only) | URL, calibration params, rotation, hours, alerts |
| `bin/owyn-kiosk-browser` | `/opt/owyn-kiosk/bin/` | runs inside cage: rotate, clean profile, exec Chromium |
| `bin/owyn-kiosk-agent` | `/opt/owyn-kiosk/bin/` | loopback agent: start URL, heartbeats, health, hours, alerts |
| `bin/owyn-kiosk-ctl` | `/usr/local/bin/owyn-kiosk-ctl` | operator commands |
| `www/offline.html`, `www/closed.html` | `/opt/owyn-kiosk/www/` | "Owyn is resting" and the closed (black) screen |
| `policies/owyn-kiosk.json` | `/etc/chromium/policies/managed/` (+ snap and Chrome paths) | Chromium managed policy |
| `systemd/*` | `/etc/systemd/system/` | browser session, agent, nightly timer |
| `polkit/50-owyn-kiosk.rules` | `/etc/polkit-1/rules.d/` | lets the agent restart the browser unit only |
| `test/` | - | agent unit tests, container smoke test |

## Install

1. Install Debian 13 (minimal, no desktop; SSH server optional) or Ubuntu Server 24.04. Plug in the screen, webcam,
   mic and speakers. Set the time zone (`timedatectl set-timezone ...`): opening hours use local time.
2. Get this directory onto the box (`git clone https://github.com/owynrichen/owyn.ai` or copy `kiosk/`), then:

   ```bash
   sudo ./kiosk/install.sh
   sudoedit /etc/owyn-kiosk/kiosk.conf     # URL params, rotation, hours, ntfy
   sudo owyn-kiosk-ctl apply
   ```

   It installs `cage wlr-randr wlopm chromium python3 curl polkitd pipewire...` (Ubuntu: the Chromium snap), creates
   the user `owyn-kiosk` (groups video, audio, render, input), copies the files, renders the policy for `KIOSK_URL`,
   masks sleep, sets the graphical target, and enables and starts the units. Run it again after updating the repo.
3. Calibrate the camera once: temporarily put `debug=1&camdebug=1` in `KIOSK_PARAMS` with a keyboard and mouse
   attached, use the camera debug window's calibration and **copy URL params**, paste them into `KIOSK_PARAMS`
   (keep `camera=1&attract=1`, add `tier=` / `scene=` if wanted), drop the debug params, `sudo owyn-kiosk-ctl apply`.
4. Optional: an Owyn-approved image for the offline screen at `/etc/owyn-kiosk/resting.jpg` (not in git).
5. Remote access: `curl -fsSL https://tailscale.com/install.sh | sh && sudo tailscale up --ssh`. Open no ports.

The `?kiosk=1` hook the agent relies on is in the client from this change on; until the site is promoted with it,
the agent sees no heartbeats from owyn.ai and restarts the browser every couple of minutes.

## Operate

```bash
owyn-kiosk-ctl status          # online, open, page, last fps/state, heartbeat age, restarts
sudo owyn-kiosk-ctl closed     # screen off now (until 'auto'); 'open' forces on
sudo owyn-kiosk-ctl auto       # follow OPEN_HOURS again
sudo owyn-kiosk-ctl reload     # reload the page
sudo owyn-kiosk-ctl restart    # restart cage + Chromium
sudo owyn-kiosk-ctl logs       # journal of both services
```

With a keyboard attached, Ctrl+Alt+F2 switches to a text console (cage runs with `-s`).

## Local mode

When the session server runs on this box, set `KIOSK_URL="http://localhost:3000/"` and run the server as its own
systemd unit; see [local-engines.md](../docs/architecture/local-engines.md).

## Uninstall

`sudo /opt/owyn-kiosk/uninstall.sh` removes the units, policy, polkit rule and files and unmasks sleep; it keeps
`/etc/owyn-kiosk` and the user unless `--purge`. Packages stay installed (`apt remove cage wlr-randr wlopm chromium`
if wanted). Reboot to get the normal console login back on tty1.

## Test

```bash
npx shellcheck -x kiosk/bin/owyn-kiosk-browser kiosk/bin/owyn-kiosk-ctl kiosk/install.sh kiosk/uninstall.sh kiosk/test/smoke.sh
python3 -m json.tool kiosk/policies/owyn-kiosk.json >/dev/null
python3 -m unittest discover -s kiosk/test
npm run build && kiosk/test/smoke.sh       # podman, or ENGINE=docker
```

What only real hardware can check is listed in [kiosk.md](../docs/architecture/kiosk.md#testing).
