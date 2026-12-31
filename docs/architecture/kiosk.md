# Kiosk shell (installation)

Last reviewed: 2026-12-31

The installation runs the normal client in Chromium on a small Linux box with a portrait screen, a USB webcam, a mic
and speakers: no keyboard, no tap needed, recovers by itself. Code: `kiosk/` (install script, agent, units, policy;
operator guide in [kiosk/README.md](../../kiosk/README.md)) and the opt-in client hook `src/kiosk.ts` (`?kiosk=1`).
Bead `owyn-jbm.9`; the page side is attract mode (`?camera=1&attract=1`, [client.md](client.md#attract-mode-srcattract)).

## Shape

```mermaid
flowchart LR
  subgraph box[kiosk box: Debian 13 / Ubuntu 24.04]
    SD[systemd] -->|owyn-kiosk.service<br/>tty1, user owyn-kiosk| CAGE[cage<br/>Wayland kiosk compositor]
    CAGE --> CH[Chromium --kiosk<br/>managed policy]
    SD -->|owyn-kiosk-agent.service| AG[kiosk agent<br/>127.0.0.1:9333]
    SD -->|nightly timer| CAGE
    CH -->|GET /start: 302| AG
    CH -->|POST /heartbeat fps, state| AG
    AG -->|action: none / reload / offline / closed| CH
    AG -->|no heartbeat: systemctl restart<br/>polkit: this unit only| SD
    AG -->|screen on/off: wlopm or ddcutil| CAGE
  end
  CH -->|HTTPS + WSS| SITE[owyn.ai or a local server]
  AG -->|GET /api/health| SITE
  AG -.->|optional: alerts| NTFY[ntfy topic]
  AG -.->|optional: dead-man ping| HC[healthchecks-style URL]
  OPS[operator] -.->|Tailscale SSH / cloudflared access<br/>no public ports| box
```

## Choices

- **cage** (wlroots kiosk compositor) over X11 + openbox: one fullscreen app and nothing else (no window manager,
  panels, or desktop to escape into), Wayland-native Chromium (`--ozone-platform=wayland`), no screen blanking of its
  own, output rotation with `wlr-randr` and screen power with `wlopm` through standard wlroots protocols, and the
  cursor only appears once a pointer moves (the page also hides it under `?kiosk=1`). Packaged in Debian 13 and
  Ubuntu 24.04. Openbox would add an X server, `unclutter`, `xset -dpms` and a window manager to lock down.
- **Auto-login without a display manager**: `owyn-kiosk.service` runs cage on tty1 as the unprivileged user
  `owyn-kiosk` with `PAMName=login` (a real logind session, so the GPU, input, audio and PipeWire work), conflicts
  with `getty@tty1`, `Restart=always`. This is cage's documented systemd pattern.
- **Policies over flags**: a managed policy (`kiosk/policies/owyn-kiosk.json`, installed to
  `/etc/chromium/policies/managed/` and the Ubuntu snap and Google Chrome paths) limits camera and mic to the kiosk
  origin (`VideoCaptureAllowed`/`AudioCaptureAllowed` false plus the `*AllowedUrls` lists), allows autoplay only
  there, blocks every other URL (`URLBlocklist ["*"]` plus `URLAllowlist`), allows the page to call the loopback
  agent (`LocalNetworkAccessAllowedForUrls`), and turns off translate, sign-in, sync, password manager, autofill,
  notifications, downloads, printing, devtools and the unsupported-flag warning. The install script adds the
  origin of `KIOSK_URL` to the lists when it is not owyn.ai.
- **Flags only where there is no policy**: `--kiosk`, `--autoplay-policy=no-user-gesture-required`,
  `--use-fake-ui-for-media-stream` (auto-accepts the prompt; the policy keeps capture to the kiosk origin;
  `FAKE_MEDIA_UI=0` drops it), `--noerrdialogs`, `--hide-crash-restore-bubble` / `--disable-session-crashed-bubble`
  (plus the launcher marks the profile's last exit clean), `--disable-pinch`, `--overscroll-history-navigation=0`,
  `--disable-features=Translate,...`, `--no-first-run`, `--check-for-update-interval=31536000`. These cover the
  list attract mode needs ([client.md](client.md#attract-mode-srcattract)).
- **WebGL, not the page's default WebGPU** (`renderer=webgl` in `KIOSK_PARAMS`): it runs for days with nobody there to
  reload it, and Chromium on Linux often has WebGPU switched off or new. Take the parameter out to try WebGPU on the real
  box, over a full day; if it fails the page goes back to WebGL by itself ([client.md](client.md#webgpu-port-srctsl)).
- **A heartbeat agent instead of the DevTools protocol**: the CDP port would give anything local full control of the
  browser, and DevTools stays disabled by policy. The agent is ~400 lines of Python stdlib (no pip), bound to
  127.0.0.1 only.

## Screen and framing

The screen is a 65-inch panel on its side ([decision](../DECISIONS.md)). With `?kiosk=1` the page shows him
[life size](client.md#framing) on it. For another screen, or a picture that doesn't fill it, add `screenheight=<cm>` to
`KIOSK_PARAMS`; `framing=bust` gives the close-up back.

## Watchdog and recovery

The browser always starts on the agent's `/start`, which redirects to the app URL
(`KIOSK_URL` + `KIOSK_PARAMS` + `kiosk=1`), the offline screen or the closed screen. With `?kiosk=1` the page
(`src/kiosk.ts`, started before the app so a failed start is also reported) posts `{page, fps, state, visible}`
every 5 s to `http://127.0.0.1:9333/heartbeat`; it only ever contacts loopback (`?kioskport=` changes just the port)
and accepts only the four action words. The agent checks the `Origin` (the kiosk origin or itself), answers CORS
and Private Network Access preflights, and replies with an action:

| Condition | Action |
| --- | --- |
| 3 heartbeats in a row at 0 fps while visible (renderer stalled, or the app never started) | `reload` (ntfy after 5 reloads in 30 min) |
| `/api/health` failed 3 times in a row (10 s apart; at boot, once) | `offline`: the local "Owyn is resting" screen, which returns to `/start` when the site is back (ntfy after 10 min) |
| outside opening hours, or `owyn-kiosk-ctl closed` | `closed`: a black page (no camera, mic or audio) and `SCREEN_OFF_CMD`; at opening `SCREEN_ON_CMD` and back to the app |
| `owyn-kiosk-ctl reload` | `reload` |
| no heartbeat for 60 s (browser hung, crashed page, a load error page) after a 2 min grace | `systemctl restart owyn-kiosk.service` (allowed by a polkit rule for that unit and verb only; ntfy after 3 in 30 min) |

cage or Chromium exiting is handled by systemd (`Restart=always`); the agent itself restarts the same way. A timer
restarts the browser nightly (`NIGHTLY_RESTART`, default 04:00) to shed leaks. Sleep targets are masked; cage has
no idle blanking and the page holds no screen lock, so the screen only turns off by the agent's command.

Not covered: a hung GPU driver that also hangs cage (a hardware watchdog, `RuntimeWatchdogSec` in
`/etc/systemd/system.conf`, is the next step if that shows up), and the site loading but the voice session
failing (the client's own service-state handling and the cluster's alerts cover that).

## Remote ops

- **Alerts**: `NTFY_URL` (and `NTFY_TOKEN`) in `kiosk.conf`: the same ntfy pattern as the cluster alerts
  ([security.md](security.md#metrics-and-alerts-serversrcmetricsts-deployk8scomponentshomemonitoringyaml)), at most once
  an hour per kind. The cluster's `/metrics` is scraped, not pushed to, so the box doesn't report there.
- **Dead-man switch**: `PING_URL` is fetched every 5 minutes while healthy and `<PING_URL>/fail` otherwise
  (healthchecks.io or a self-hosted equivalent alerts when the pings stop, e.g. a power cut).
- **Access**: no inbound ports. Tailscale with Tailscale SSH (`tailscale up --ssh`, an ACL limited to Owyn's
  devices) or a cloudflared tunnel with Cloudflare Access for SSH. Plain `sshd` stays bound to the LAN or off.
  `owyn-kiosk-ctl status|open|closed|auto|reload|restart|apply|logs` covers day-to-day changes.

## Local mode

When the session server runs on the box (Phase 5, [local-engines.md](local-engines.md)), set
`KIOSK_URL=http://localhost:3000/`: `localhost` is a secure context, so camera and mic work over plain HTTP, and the
policy already lists it. A server elsewhere on the LAN needs HTTPS (camera and mic need a secure context). The
offline screen then means the local server is down; run it as its own systemd unit ahead of the kiosk.

## Privacy and venue signage

What runs where: face detection for presence and gaze runs on the box in the browser (no images stored or sent,
[security.md](security.md)); speech is sent to the session server only while the mic is open after a greeting, and
from there to the speech, language and voice providers (none of them when everything runs locally). The "AI
likeness" disclosure stays on screen in kiosk mode. Suggested sign beside the screen:

> **You are talking to an AI.** This is an AI likeness of Owyn Richen, not Owyn. It can be wrong and does not speak
> for him.
>
> **Camera**: the camera only notices that someone is in front of the screen and where, so the face can look at you.
> This happens on this device. No images are recorded, stored or sent anywhere.
>
> **Microphone**: after it says hello, it listens for your reply. Your speech is turned into text to answer you
> [online: by cloud services; local: on this device] and is not kept after the conversation. Nothing is used to
> identify you.
>
> Don't want to take part? Just walk past; it goes back to waiting. Questions: [contact].

Venues may need their own notice (e.g. GDPR transparency in the EU, two-party-consent recording rules elsewhere);
the sign is a starting point, not legal advice.

## Testing

- `npx shellcheck -x kiosk/bin/owyn-kiosk-browser kiosk/bin/owyn-kiosk-ctl kiosk/install.sh kiosk/uninstall.sh kiosk/test/smoke.sh`
- `python3 -m json.tool kiosk/policies/owyn-kiosk.json`; `python3 -m unittest discover -s kiosk/test` (config
  parsing, URL building, opening hours across midnight and day lists, heartbeat actions, CORS/origin checks,
  pages); `npx vitest run src/kiosk.test.ts`.
- `npm run build && kiosk/test/smoke.sh` (podman or `ENGINE=docker`): Debian 13 with cage on the headless wlroots
  backend, Chromium with the managed policy and the launcher's flags, rotated output, and the agent. It checks the
  offline path (the offline screen loads from the agent and heartbeats) and the app path (a local build served on
  :3000 heartbeats through the CORS preflight with fps > 0 and the app state).

Needs real hardware: GPU rendering and fps on the actual box, rotation on the real output name, `wlopm` (or
`ddcutil`) actually switching that monitor, USB webcam and mic access under the policy without a prompt, audio
through PipeWire in the cage session, the Ubuntu snap Chromium inside cage, systemd/polkit/logind behaviour (auto-
login on tty1, the restart permission), the nightly timer, and Tailscale access.

## Dev on macOS

There is no cage; run Chrome with the same flags against a profile directory, and the agent by hand:

```bash
cp kiosk/kiosk.conf.example /tmp/kiosk.conf
printf 'WWW_DIR=%s\nSTATE_DIR=/tmp\nSCREEN_OFF_CMD=\nSCREEN_ON_CMD=\n' "$PWD/kiosk/www" >> /tmp/kiosk.conf
OWYN_KIOSK_CONFIG=/tmp/kiosk.conf python3 kiosk/bin/owyn-kiosk-agent
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --user-data-dir=/tmp/owyn-kiosk --kiosk \
  --autoplay-policy=no-user-gesture-required --use-fake-ui-for-media-stream --no-first-run http://127.0.0.1:9333/start
```

Managed policies on macOS are configuration profiles (`com.google.Chrome`), not JSON files; skip them for dev.
Quit with Cmd+Q. The agent's browser restart (`systemctl`) only logs an error there.
