# Client: the page

A voice-first, fullscreen head. One tap starts it (browsers need a gesture for audio and the mic), then the visitor
just talks. Everything else is hidden. The client speaks only the session protocol
([session-protocol.md](session-protocol.md)); the public-site guards (AI disclosure, Turnstile, service status) live in
`src/guard/` ([security.md](security.md)).

## Modules (`src/`)

| File | Role |
| --- | --- |
| `App.ts` | Wiring: session, player, voice input, avatar, UI, state machine, debug overlay. |
| `ui.ts` | DOM shell, first-run moment, hidden panel, reveal gestures, settings (localStorage `owyn.settings`). |
| `avatar.ts` | three.js renderer, lighting, framing, morph targets, clay mode. |
| `life.ts` | Blinks, breathing, head micro-motion, idle eye wander, per-state expressions. |
| `gaze.ts` | `Gaze.lookAt(target)`: eyes (saccades) + head. |
| `state.ts` | Conversation state machine (pure). |
| `mic.ts`, `mic-worklet.js` | getUserMedia -> AudioWorklet -> 16 kHz PCM16 20 ms frames. |
| `vad.ts`, `voice.ts` | Energy VAD; utterances, pre-roll, caps, push-to-talk, barge-in (pure, unit-tested). |
| `player.ts`, `session.ts`, `head.ts` | PCM playback + lip-sync clock, WebSocket client, GLB parsing. |

## State machine

```mermaid
stateDiagram-v2
  [*] --> intro
  intro --> idle: tap
  idle --> hearing: speech starts (VAD / push-to-talk)
  hearing --> thinking: audio.end sent
  hearing --> idle: too short (audio.cancel)
  idle --> thinking: text.input
  thinking --> speaking: audio.start
  thinking --> idle: turn.end without audio (command, empty, text-only)
  speaking --> idle: turn.end received and playback finished
  speaking --> hearing: visitor talks (barge-in: interrupt)
  thinking --> hearing: visitor talks (barge-in: interrupt)
```

The state shows only on the face (`life.ts`): **idle** a slight smile, glances around; **hearing** brows up, eyes a
little wider, holds eye contact, leans in and tilts the head; **thinking** brows draw in, lips press, eyes look up
and away, fewer blinks; **speaking** emphasis nods and brow raises from the mouth openness, more head motion. Blinks
come every 2-6 s (160 ms, sometimes doubled) and on attention shifts and large saccades. Breathing is ~14/min.

After a barge-in the client ignores everything from the interrupted turn until its `turn.end`, so late audio can't
restart playback.

## Voice input

- `getUserMedia` with `echoCancellation`, `noiseSuppression`, `autoGainControl`; the worklet averages input samples
  down to 16 kHz and posts 320-sample frames. It is a real file (`vite.config.ts` keeps it out of data: URLs).
- `EnergyVad`: adaptive noise floor; speech when RMS > max(0.012, 3 x noise) for 120 ms; ends after 700 ms below.
  While Owyn talks it is stricter (2.2x threshold, 240 ms onset) so speaker bleed that survives echo cancellation
  doesn't interrupt him. A neural VAD (Silero VAD, MIT, via onnxruntime-web, self-hosted; several MB of wasm) can replace it
  behind the same `push(rms)` shape if rooms prove too noisy; it wasn't worth the bundle to start.
- `VoiceInput`: 300 ms pre-roll so first syllables survive; at most 12 s per utterance (server cap 15 s); utterances
  under 250 ms of speech are cancelled. `sentSeconds` and `onUtterance(seconds)` count audio sent to STT; the server
  meters it into the spend cap (`stt` usage) and caps it per session.
- Modes: hands-free (default), push-to-talk (hold the panel button or Space), off. No mic (refused or absent) turns
  voice off and opens the panel with the text box.
- Voice turns pause with the session: if the server closed it for idleness, starting to talk reconnects
  (`SessionClient.wake()`), and the visitor repeats themselves.

## Hidden UI

By default only the head and the guard module's AI-disclosure label (bottom right, always visible, above everything)
are on screen. First run: a breathing ring, "Tap to talk to Owyn", fades out after the tap; Turnstile's
interaction-only widget, when Cloudflare needs one, appears in `#turnstile-host` inside it.

Reveal the panel with any of:
- triple-tap or long-press (700 ms) on the face,
- the invisible 56 px top-right corner hotspot (also keyboard-focusable, labelled "Show controls"),
- the <kbd>`</kbd> key,
- saying "show controls" / "show the controls" / "open the menu" (server-matched; `UI_REVEAL_PHRASES`, and
  `UI_HIDE_PHRASES` for "hide controls"). Up to two leading words are tolerated, because Whisper hears "Owyn, ..." as
  "How in, ...".

Hide with the close button, <kbd>Esc</kbd>, the corner, <kbd>`</kbd>, or "hide controls". The panel holds the text
input, push-to-talk button, stop, mic mode, captions toggle (off by default; captions show the visitor's transcript
and the reply), volume, and About.

## Scene and performance

- Renderer: WebGL, alpha (the background is a CSS radial gradient + vignette, warm near-black for an installation),
  sRGB output, AgX tone mapping, pixel ratio capped at 2 (1.5 on touch devices). `RoomEnvironment` (procedural, no
  download) at 0.35 intensity for speculars, plus key (warm, high camera-left), fill (cool, camera-right) and two rims.
- Framing (`avatar.ts onResize`) is in units of the distance between the eyes (the mesh includes neck and crown, so
  its bounding box is no guide): landscape fits from just under the chin to the upper forehead; portrait fits cheek
  to cheek, edge to edge. A 28° lens keeps the face undistorted. The camera sits at eye height.
- The head hangs from a neck pivot; eye nodes (`eye-L`, `eye-R`) rotate for gaze alongside the eyeLook* keys.
- Budget: 6 draw calls, ~12.6k triangles, 67 morph targets; 60 fps in Chrome on the dev Mac at 1280x800; not yet measured on phones (owyn-cfg.1 follow-up). JS bundle
  ~172 KB gzip (three.js), GLB 0.6 MB. Rendering stops while the tab is hidden (`setAnimationLoop`).

## Gaze API

`avatar.lookAt(target: {x, y, z} | null)` takes a world point in the head's space (metres, +z toward the viewer;
`null` = the viewer, i.e. the camera). `gaze.ts` splits the angle: the head takes 40% (max 25° yaw, 15° pitch,
eased), the eyes the rest (max 30° / 22°) in saccades: they hold until the error passes 1.5°, then jump. Today the
pointer drives it through `avatar.screenToWorld(ndcX, ndcY)` (a point on the viewer's plane), returning to eye contact
after 2.5 s. The camera face tracker (owyn-cfg.4) should call the same `lookAt` with the detected face's position.

## Debug and privacy

- `?debug=1`: overlay with state, FPS, draw calls, camera, mic level/threshold/noise, last voice-turn latency, STT
  seconds sent. `window.__owyn` exposes the same metrics for tests.
- `?clay=1`: replaces every material with untextured clay (dark eyes). Use it for any screenshot an AI will see: the
  head's texture is derived from Owyn's photos.
- `?clay=skin`: clay only on the `head` mesh; eyes and hair keep their procedural (not photo-derived) materials.
- `?head=<name>` (dev builds only, `import.meta.env.DEV`): loads `/models/<name>.glb` instead of `/models/head.glb` to
  try a candidate head, e.g. `?head=head-owyn-a3`. Only plain names are accepted (`headUrl()` in `src/head.ts`,
  unit-tested); production builds ignore it.

## Materials

`parseHeadGlb()` (`src/head.ts`) turns on `alphaToCoverage` for alpha-tested materials (glTF `alphaMode: MASK`,
i.e. the hair cards): with the renderer's MSAA this gives soft strand edges without sorted blending, so
overlapping cards have no order artefacts. Eyes use `KHR_materials_clearcoat` (MeshPhysicalMaterial) as the
cornea for catchlights.

## Testing

- `npm test`: `src/test/voice.test.ts` (VAD, voice controller, state machine, command matcher, gaze).
- `npx tsx scripts/check-page.ts http://127.0.0.1:<port> [--voice q.wav] [--shot out.png]` (needs a running server
  and Google Chrome, or `CHROME_PATH`): loads `?debug=1&clay=1`, checks the panel, captions and text input are
  hidden and the AI label visible, taps start, checks the intro is gone and the mic is hands-free, toggles the panel
  with <kbd>`</kbd>/<kbd>Esc</kbd>. getUserMedia is stubbed with a stream playing a WAV (silence by default; Chrome's
  fake capture device hangs on macOS without a mic grant). With `--voice` it runs a real voice turn and prints
  latency; screenshots are clay at 1280x800, 390x844 and 844x390.
