# Performance

Last reviewed: 2027-01-02

What the 3D page costs per quality tier and renderer, the budgets, how to measure, and what is left to do (owyn-9ah.149,
round 2: .180-.184; round 3: .191, .181; pacing: .196; hidden hair: .198, .199). Everything done so far for speed, memory, download and smoothness is in
[History, step by step](#history-step-by-step).

## Measuring

```bash
npm run perf                      # everything, over an hour
npm run perf -- load              # or: frames, change, profile
CASES='phone webgpu mid' OUT=/tmp/x npm run perf -- frames
```

`scripts/check-perf.ts` builds the page, serves it with code defaults on :4160 and drives Chrome (`OWYN_CHROME`) with a
stand-in server, so that he also talks (audio and mouth shapes). It writes `perf.json` and `summary.md` to `OUT` (the
temp folder by default), in clay skin, without pictures. Sizes: "phone" 390x844 at 3x with touch (the page caps its
pixel ratio at 1.5), "desktop" 1440x900 at 2x. `tools/perf/probe.js` counts buffers, textures, pipelines and times
WebGPU's render passes; `tools/perf/lib.ts` splits CPU samples by part of the page.

- **Frame time** is with the frame rate uncapped, so it shows cost, not what a visitor sees. Uncapped WebGPU queues
  frames and then stalls, which shows up as p99 spikes and "> 50 ms" that are not there with the frame rate capped
  (0 long frames, p95 19-26 ms). Read `capped` for hitches.
- **GPU pass ms** (WebGPU only) is the time between each pass's start and end; on Apple's chips passes can overlap.
- **Memory** is what the page asked the graphics chip for: no driver overhead and not the canvas WebGL itself holds.
- The Mac is shared: check `loadavg` in the output. Timings move by about 10 % at a load of 3-6.
- One real phone is measured, by its owner: see [On a phone](#on-a-phone).

## Budgets

Per tier, checked by `npm run perf` (`tools/perf/budgets.json`). The low tier is meant for old phones, the mid tier for
touch devices, the high tier for desktops and fast phones.

| Per tier | low | mid | high |
| --- | --- | --- | --- |
| frame p95, ms | 33 | 22 | 16.7 |
| page's CPU per frame, ms | 12 | 8 | 7 |
| draw calls | 80 | 120 | 160 |
| triangles | 250,000 | 700,000 | 1,500,000 |
| buffers and textures, MB | 250 | 400 | 600 |
| JS heap, MB | 250 | 300 | 350 |
| downloaded at first visit, MB | 12 | 12 | 14 |
| first drawn, no cache, s | 8 | 6 | 5 |

## Where it stands

Measured 2027-01-01, head b20, Chrome on the development Mac (Apple GPU), load 3-6.

**Per frame** (WebGPU / WebGL, mean ms uncapped, phone size then desktop):

| Picture | phone high | phone mid | phone low | desktop high | desktop mid | desktop low |
| --- | --- | --- | --- | --- | --- | --- |
| default, talking | 7.1 / 7.4 | 6.7 / 6.3 | 4.7 / 5.1 | 16.3 / 18.2 | 15.9 / 16.8 | 12.8 / 13.1 |
| long hair and beard | **22** / **21** | 14 / 13 | 9 / 8 | **83** / **61** | **39** / **39** | 22 / 25 |
| royal, cloth, full length | 5.2 / 5.4 | 3.8 / 4.1 | 2.6 / 2.8 | 9.5 / 10.5 | 6.8 / 8.3 | 4.8 / 6.2 |
| bridge with fire | 3.6 / 4.1 | 3.7 / 3.5 | 2.4 / 2.9 | 5.6 / 7.6 | 4.8 / 6.7 | 4.0 / 5.8 |
| circus | 4.0 / 4.1 | 3.5 / 3.4 | 2.4 / 2.6 | 6.1 / 7.2 | 5.3 / 5.9 | 4.2 / 5.0 |
| brushwork, Rembrandt corner | 9.5 / 9.1 | 5.6 / 7.2 | 4.6 / 4.9 | **25** / **24** | 16.5 / 20 | 14 / 15 |
| state portrait, royal | 16 / 15 | 8 / 9 | 5 / 5 | **54** / **48** | **27** / **31** | 24 / 24 |

- The close-up head is **fill-bound**: a full-length room is cheaper than the bust, because his face covers fewer
  pixels. The main pass is almost all of the GPU time (12 ms phone size, 18 ms desktop high); the shadow pass is 0.3-0.4 ms.
- **CPU** is 2-6 ms a frame: three.js 1.3-2.8, cloth 0.25-0.7, hair and strands 0.35, animation 0.3, lip-sync 0.15.
- **Draw calls** 19-36 for the head, 40-122 with rooms and full length. **Heap** 17-27 MB.
- **Graphics memory**, buffers and textures: 155-170 MB at phone size, 240-310 MB on a desktop (170-200 and 300-430
  before round 2). The face's morph textures were held twice; the beard's undercoat now has a small copy of the keys
  (owyn-9ah.180), and the picture is the same (mean difference 0.01-0.04 of 255, no pixel off by more than 8, both
  renderers, mouth wide open too).
- **Changes** of room hold one long frame of 200-450 ms on a desktop, behind the fade
  ([client](client.md#changes-of-clothes-and-room-srccurtaints)).
- **Download** at a first visit: 3.9 MB (WebGL), 4.1 MB (WebGPU).
- Voice styles cost what [style shaders](style-shaders.md#cost-and-parity-of-the-second-batch) says per pass. The painted
  ones add about 9 ms a frame on a 2880x1800 canvas (brushwork, watercolour, state portrait alike). The rest of the
  "state portrait: 54 ms" is the royal scene itself, 39 ms unstyled on desktop high against 16 ms in the Rembrandt
  corner: its white wig is 800,000 triangles of long-hair strands.

### Long hair and painted styles (owyn-9ah.181, .182)

Tried on desktop WebGL high, long hair with a full beard (62 ms); none shipped, as each changes the picture:

| Change | Frame, ms |
| --- | --- |
| no lighting at all (what lighting costs) | 39 |
| half the long hair's segments (curls get facets) | 43 |
| half the strands | 45 |
| no shadow on the strands | 61 |
| not lighting the ribbons' empty margin (`discard`) | 62, no gain |

This first round read it as vertex work and lighting in equal parts; the second round below found large screens are mostly limited by filling pixels. Shells are not drawn on heads with strands. Phones on the mid tier
draw it in 13-14 ms, inside the budget; a large screen relies on the lower resolution (below) and the frame-time guard, which
steps down to mid, and to low only under 27 fps. For the painted styles, the oil filter already works at a reduced size (three quarters, at most 1.1
million pixels); the mid tier's smaller filter on the high tier saves 2-3 ms of 48 and moves 1-2 % of pixels by more than 8.

### Options that keep the strands (owyn-9ah.181, second round)

Owyn doesn't want the strands halved. Measured 2027-01-01, high tier, long hair with a full beard, load 4-6. WebGPU
times have the frame rate capped to the display (uncapped they were too uneven to compare); WebGL times are uncapped.
"Changed" is the share of pixels off by more than 8 of 255 against today, phone / desktop size, in deterministic stills.

| Change | WebGPU phone / desktop, ms | WebGL phone / desktop, ms | Changed | Verdict |
| --- | --- | --- | --- | --- |
| today | 25 / 68 | 23 / 64 | | |
| A. no edge smoothing (MSAA off) | 18 / 51 | 15 / 53 | 0.8 / 0.4 % | stair steps on collar, ears and lips; every look. Not chosen |
| B. pixel ratio 2 → 1.5 (phone 1.5 → 1.25) | 21 / 49 | 18 / 43 | 2.5 / 7 % | softer picture. **Shipped** ([step 22](#22-round-3-why-the-tier-was-low-lower-resolution-with-long-hair)) |
| C. 25 % fewer long strands, wider | 23 / 63 | 20 / 55 | 3.6 / 7.5 % | small gain. Not chosen |
| alpha-to-coverage instead of blending | not compared | 2-19 % faster (busier Mac) | 20 / 13 % | beard turns lighter and rougher: rejected |
| depth pre-pass of the strands' cores | not timed | not timed | 35 % (WebGL desktop) | grainy hair: rejected |
| skip the second environment lookup (strands are fully rough, so it returns the same) | no gain, slower uncapped | 3 % faster on desktop | 0 | pixel-identical but within noise: not shipped |
| ribbon margin 2 → 1.8 pixels | not timed | no gain | 0.01 % | not shipped |
| no specular on strands (ceiling for cheaper shading) | not timed | not timed | 1 % | not pursued |
| three quarters of the segments | not compared | 24 → 24 / 78 → 74 (busier Mac) | not compared | curls depend on them, little to gain: not pursued |

The A, B and C stills and clips are on the review bead owyn-9ah.188; he chose B. Hiding the long
hair altogether takes desktop WebGL from about 76 to 37 ms, so that is the most any long-hair change could save there.
Not prototyped: drawing the hair alone at a lower resolution and compositing it, shells or cards for the inner volume,
and culling strands in a WebGPU compute pass.

## Frame pacing

`src/pacer.ts` decides at each of the browser's calls whether to draw, and what time the picture shows (owyn-9ah.196). Average
frames a second say nothing about it: a screen shows a picture for whole refreshes, so one that takes 1.4 of them is up for one,
then two, then one, and steady movement looks jerky.

- **Beat:** the screen's refresh rate is read from the calls. When pictures come late by more than 15 % of a refresh on average, two
  seconds running, they are drawn at every second refresh (at 120 Hz up to every fourth), evenly. Never under 30 a second: what can't
  do that is drawn as often as it manages. The faster beat is tried again after 10 s, doubling up to about 5 min while it fails, and as
  soon as hair, clothes, room or tier have changed. Nothing is judged while something loads or builds.
- **Pictures waiting:** at most six (three on a beat) are with the graphics chip at once, WebGPU only. WebKit sets no limit itself.
- **One clock:** all movement (head, face, cloth, hair springs, wind, rooms) goes by `frameTime()`, which advances by whole refreshes, not
  by when the work began. The hair's springs count the part step left over. The mouth goes by the audio clock, led evenly from frame
  to frame (`SpeechPlayer.tick`), as that clock moves a buffer at a time.
- **Guards:** the tier, style and cloth guards go by the rate he would have without the beat (`free`), so 30 on purpose is not "slow".
- `?pacing=0` turns the beat off, to compare; the clock and the limit stay.

Measure it with a built `dist/`: `npx tsx scripts/check-pacing.ts` (Playwright's WebKit at the iPhone's size, clay, numbers only; its head
says how to change size, browser and load). When a picture shows is worked out from when the chip was done, not seen on a screen.

## Left to do

In this order. Gains marked "about" are estimates.

| Cost | Where it goes, what could be gained | Bead |
| --- | --- | --- |
| Two long frames at the start on an iPhone, 279 and 434 ms | not reproduced on the Mac; the readout now names what held them | owyn-9ah.200 |
| Long hair at 60 on a phone | about 1.0 pixel ratio in place of 1.25: softer, so Owyn's choice | owyn-9ah.197 |
| The wig's resolution | as his own long hair's: about a third of its frame | owyn-9ah.194 |
| A tier step holds the picture for about half a second | draw on with the old materials until the new are built; rare | owyn-9ah.193 |
| Long hair with a full beard, and the royal wig: 40-80 ms a frame on a large screen | mostly filling pixels on large screens; lower resolution shipped for his own long hair, not for wigs | owyn-9ah.181 |
| Painted styles on large screens: 25 ms (55 in the royal scene) | the oil filter (9 ms) over a scene that is slow by itself | owyn-9ah.182 |

## On a phone

`?perf=1` (also settings, "Performance readout") shows frames per second, frame time (mean, 95th percentile, worst) over
the last ten seconds, draws, the renderer and tier, when he was first drawn, the last frames over 100 ms with when they were,
why the tier is what it is, and the device, with a **Copy** button and,
where [problem reports](problem-reports.md) are offered, a **Send** button that puts the numbers in the report form to
read and post. The readout itself sends nothing.

Three lines are about [pacing](#frame-pacing):

```text
pace: display 60 Hz, 1 in 2 (alone 23.6 ms)  gpu done 27 ms  held 0
up for 1/2/3/4+ refreshes: 1% 98% 1% 0%  uneven 3%  jitter 1.2 ms
cpu 4.1 ms  p95 6  worst 9; mean/worst: draw 2.9/5, pose 0.6/3, page 0.3/2, hair 0.2/1
```

`alone`: ms a picture takes without the beat. `gpu done`: from starting a picture to the chip being done with it. `held`: calls passed over
because too many were waiting. `uneven`: pictures up for another number of refreshes than the one before; this, not fps, is stutter.
`jitter`: mean change from one gap to the next. The parts: `page` (voice, lip-sync, camera), `pose` (face and body), `cloth`, `hair`, `room`,
`draw` (three.js), `style`. Safari's clock has steps of 1 ms, so only means and large values say much. A long frame names the part that held it, or
"between frames" for what ran outside them (the page's other work, or the browser). The history also has when start was tapped and
the microphone came on.

The tier's history is one line for the first choice and one for each change since (`TierLog` in `src/tier-guard.ts`), times in
seconds since the page opened, e.g.:

```text
long frames: 447 ms at 19.8 s
tier:
0.9 s mid: first choice, touch, dpr 1.5 of 3
21.7 s long hair on
57.1 s mid -> low: 26 fps, 37.0/39.0/44.0 ms; long hair, bust, idle
62.9 s low -> mid: the hair is short again; short hair, bust, idle
guard: 37 fps, 16.0/31.0/34.0 ms
```

The three times are the gaps between frames at the 5th, 50th and 95th percentile of the 3 s judged. All three near 33 ms
point to a capped rate (Low Power Mode, which a page can't ask about) rather than a slow picture. Time the page was hidden is
listed too. iOS doesn't say how much memory there is, and the page doesn't use it: the first choice goes by the touch screen alone.

| Device | Build | fps | frame, ms (mean / p95 / worst) | tier | head drawn |
| --- | --- | --- | --- | --- | --- |
| iPhone 17 Pro Max, iOS Safari 27, WebGPU, study (issue #11) | 4019b4c | 52 | 19.3 / 17.0 / 636, 4 over 50 | low (auto), every extra off, cloth off | 2.2 s |
| the same, default room, T-shirt (issue #12) | 4019b4c | 60 | 16.7 / 17.0 / 50, none over 50 | mid (auto), dpr 1.5; the report's details said low | |
| the same, after growing his hair twice by voice (issue #13) | b940a3e | 45 | 22.3 / 25.0 / 505, 2 over 50 | low (auto), every extra off, dpr 1.25 | 2.2 s |
| the same, long hair (issue #14) | c51fb41 | 42 | 23.6 / 26.0 / 28, none over 50; "the character himself stuttered" | mid (auto), dpr 1.25 | 2.4 s |

Issue #15 (build 672ce7b, with [pacing](#frame-pacing); owyn-9ah.201, which Owyn approved as much smoother): mid, long
hair, an even 30 fps on a 60 Hz screen, CPU 5.3 ms, GPU done in 25 ms (a picture alone 19.9), 729,000 triangles. Long
frames at the start: 111 ms at 2.8 s and 165 ms at 6.8 s (start tapped, microphone asked); one of 887 ms at 9.0 s was the
microphone permission prompt, which holds the page, not a render hitch. 60 fps needs a picture in under 16.7 ms.

The first two runs differ in when the guard stepped: the same tier is behind the readout and a report's details, each read
at its own moment. The tier was the frame-time guard's doing, not the device's: it judged the first seconds, with the body, clothes and
shaders still coming, stepped down, and never stepped back. Each step also rebuilt the shaders inside a frame, the likely
636 ms. Reproduced in Chrome with the processor at a quarter and a sixth ("avg 4 fps: quality tier -> low"); the same
runs now stay on mid with every extra. The guard now waits for a settled picture
([client](client.md#skin-shading-and-lighting)) and builds the new shaders with the picture held. The re-check
(issue #13) was low again, for another reason: [step 22](#22-round-3-why-the-tier-was-low-lower-resolution-with-long-hair).

## History, step by step

Oldest first. Timings come from the machine and conditions named in each step, so compare before with after within a
step, not one step with another.

| # | Date | Step | Headline | Commits | Beads |
| --- | --- | --- | --- | --- | --- |
| 1 | 2026-12-22 | [Filler clips while he thinks](#1-filler-clips-while-he-thinks) | 14 clips, 67 KB; wait itself unchanged | [`ec8b61b`](https://github.com/owynrichen/owyn.ai/commit/ec8b61b) | owyn-cfg.5 |
| 2 | 2026-12-22 | [Voice latency phase 1](#2-voice-latency-phase-1) | server first audio p50 4282 → 1660 ms | [`9164ebe`](https://github.com/owynrichen/owyn.ai/commit/9164ebe), [`1466256`](https://github.com/owynrichen/owyn.ai/commit/1466256), [`cff8651`](https://github.com/owynrichen/owyn.ai/commit/cff8651), [`a367826`](https://github.com/owynrichen/owyn.ai/commit/a367826) | owyn-5uy.9 to .12 |
| 3 | 2026-12-22 | [Quality tiers and the first frame guard](#3-quality-tiers-and-the-first-frame-guard) | not measured | [`16af69e`](https://github.com/owynrichen/owyn.ai/commit/16af69e) | owyn-9ah.20 |
| 4 | 2026-12-23 | [LLM first-token timeout and fallback](#4-llm-first-token-timeout-and-fallback) | removes 16-29 s waits | [`db9bd36`](https://github.com/owynrichen/owyn.ai/commit/db9bd36) | owyn-5uy.19 |
| 5 | 2026-12-23 | [Voice latency phase 2](#5-voice-latency-phase-2) | first audio p50 4582 → 1474 ms from end of speech | [`749b63a`](https://github.com/owynrichen/owyn.ai/commit/749b63a), [`0e7f8d6`](https://github.com/owynrichen/owyn.ai/commit/0e7f8d6), [`30e9231`](https://github.com/owynrichen/owyn.ai/commit/30e9231) | owyn-5uy.14 to .16 |
| 6 | 2026-12-23 | [Neural voice detector, quicker thinking reaction](#6-neural-voice-detector-quicker-thinking-reaction) | end of speech p90 910 → 716 ms | [`48e6de3`](https://github.com/owynrichen/owyn.ai/commit/48e6de3), [`7bb4f2e`](https://github.com/owynrichen/owyn.ai/commit/7bb4f2e) | owyn-5uy.5, owyn-cfg.10 |
| 7 | 2026-12-25 | [Long hair, with its cost and tiers](#7-long-hair-with-its-cost-and-tiers) | a cost: 147 → 30 fps at length 8, high tier | [`5d29514`](https://github.com/owynrichen/owyn.ai/commit/5d29514) | owyn-9ah.100 |
| 8 | 2026-12-25 | [Cheap strands just past the card limit](#8-cheap-strands-just-past-the-card-limit) | triangles 1.66 M → 566 k at length 1.55 | [`27d3d4a`](https://github.com/owynrichen/owyn.ai/commit/27d3d4a), [`73b061f`](https://github.com/owynrichen/owyn.ai/commit/73b061f), [`fc491cc`](https://github.com/owynrichen/owyn.ai/commit/fc491cc) | owyn-9ah.105, owyn-9ah.108 |
| 9 | 2026-12-27 | [Versioned, cached assets](#9-versioned-cached-assets) | second visit 4.5 MB → 0 | [`939bdb5`](https://github.com/owynrichen/owyn.ai/commit/939bdb5) | owyn-cfg.15 |
| 10 | 2026-12-27 | [Low tier: strands instead of shells; capped frame rates](#10-low-tier-strands-instead-of-shells-capped-frame-rates) | frame time unchanged; flicker 30.6 → 4.5 | [`cef2965`](https://github.com/owynrichen/owyn.ai/commit/cef2965) | owyn-9ah.124 |
| 11 | 2026-12-27 | [Strands blended by pixel coverage](#11-strands-blended-by-pixel-coverage) | beard flicker 10.1 → 2.5; frame time about the same | [`92d81b0`](https://github.com/owynrichen/owyn.ai/commit/92d81b0) | owyn-ne1 |
| 12 | 2026-12-28 | [Levels of detail for the body; shadows fitted to the frame](#12-levels-of-detail-for-the-body-shadows-fitted-to-the-frame) | body and T-shirt 7,450 → 3,800 triangles (low) | [`2fa6eb4`](https://github.com/owynrichen/owyn.ai/commit/2fa6eb4) | owyn-v1z |
| 13 | 2026-12-28 | [Thinner long strands](#13-thinner-long-strands) | flicker 5.3 → 1.6; frame time unchanged | [`2df336e`](https://github.com/owynrichen/owyn.ai/commit/2df336e) | owyn-9ah.109 |
| 14 | 2026-12-29 | [Face covering in three workers](#14-face-covering-in-three-workers) | over 6 s → about 1.5 s at 4x slower | [`6369459`](https://github.com/owynrichen/owyn.ai/commit/6369459) | owyn-5v7.50 |
| 15 | 2026-12-29 | [Cloth with a frame-time guard](#15-cloth-with-a-frame-time-guard) | guard: over 4 ms a frame | [`3f56d3a`](https://github.com/owynrichen/owyn.ai/commit/3f56d3a) | owyn-0y7, owyn-3j6, owyn-55k |
| 16 | 2026-12-29 | [Face covering loads on iPhones](#16-face-covering-loads-on-iphones) | 4 GB → 256 MB set aside per worker | [`86b5d67`](https://github.com/owynrichen/owyn.ai/commit/86b5d67) | owyn-5v7.55 |
| 17 | 2026-12-31 | [Faded changes; hair eases on the GPU](#17-faded-changes-hair-eases-on-the-gpu) | no frame over 34 ms while fading | [`e4fa317`](https://github.com/owynrichen/owyn.ai/commit/e4fa317) | owyn-dp4 |
| 18 | 2026-12-31 | [Style frame guard](#18-style-frame-guard) | steps a style down below 45 fps | [`70614d7`](https://github.com/owynrichen/owyn.ai/commit/70614d7) | owyn-wkk.77 |
| 19 | 2026-12-31 | [WebGPU by default; no long frame when hair grows; fades wait](#19-webgpu-by-default-no-long-frame-when-hair-grows-fades-wait) | first hair growth 510 → 81 ms; half the graphics memory | [`9ec3f5c`](https://github.com/owynrichen/owyn.ai/commit/9ec3f5c), [`88d21c8`](https://github.com/owynrichen/owyn.ai/commit/88d21c8) | owyn-9ah.132, owyn-eb2, owyn-vqv, owyn-59p |
| 20 | 2027-01-01 | [Measurement, budgets and the hair flow field](#20-measurement-budgets-and-the-hair-flow-field) | first drawn 7.0 → 4.3 s; frozen 5.0 → 2.3 s | [`4019b4c`](https://github.com/owynrichen/owyn.ai/commit/4019b4c) | owyn-9ah.149 |
| 21 | 2027-01-01 | [Round 2: auto tier, less frozen start, less memory](#21-round-2-auto-tier-less-frozen-start-less-memory) | frozen 2.1-3.3 → 0.6-0.8 s (phone size, WebGPU) | [`05c0670`](https://github.com/owynrichen/owyn.ai/commit/05c0670) | owyn-9ah.180-.184 |
| 22 | 2027-01-02 | [Round 3: why the tier was low; lower resolution with long hair](#22-round-3-why-the-tier-was-low-lower-resolution-with-long-hair) | page frozen at a tier step 410 → 124 ms (WebKit); long hair 16 → 12 ms (phone size), 103 → 53 (desktop) | this commit | owyn-9ah.191, .181, .188 |
| 23 | 2027-01-02 | [Steady pictures: why he stuttered at 42 fps](#23-steady-pictures-why-he-stuttered-at-42-fps) | pictures up unevenly 26-34 → 0-10 % (WebKit, graphics chip slow); 4.5 s of waiting pictures → 0.04 s | this commit | owyn-9ah.196, .195 |
| 24 | 2027-01-02 | [Hair drawn but never seen](#24-hair-drawn-but-never-seen) | long hair, mid: 729,000 → about 570,000 triangles; main pass time unchanged on the Mac | this commit | owyn-9ah.198, .199 |

### 1. Filler clips while he thinks

**Changed:** thinking sub-phases (heard, thinking, considering) and 14 filler clips recorded ahead in Owyn's voice,
scheduled on the client. **Why:** about 3.7 s passed between the end of a question and the answer
([latency budget](latency.md#1-measured-budget-2026-12-22)); this gives a reaction meanwhile. It does not shorten the wait.
**Numbers:** 67 KB of clips; no before/after timing measured. The same day added per-stage timings
([`7f96eb1`](https://github.com/owynrichen/owyn.ai/commit/7f96eb1), owyn-5uy.8) so the next steps could be measured.

### 2. Voice latency phase 1

**Changed, in this order:** speech-to-text from Whisper to Nova-3; the first piece of speech cut at a clause, not a
sentence; silence before an utterance ends 700 → 500 ms and player lead 120 → 80 ms; kept-alive, pre-warmed provider
connections and a 1.5 s limit on the guard check. **Why:** speech-to-text was about 45 % of the wait, the first sentence
about 25 % and the silence timer about 20 %.
**Numbers:** server first audio p50 4282 → 2095 (Nova-3) → 1803 (clause) → 1660 ms; perceived about 5.1 → 2.2 s
(Mac on the home network, n=6 a row). Per-stage table: [latency, phase 1](latency.md#4-phase-1-results). A faster LLM
was tried and rejected because it failed the guardrail eval (owyn-5uy.13).

### 3. Quality tiers and the first frame guard

**Changed:** the new skin and lighting came with three quality tiers (high, mid, low), a lower pixel ratio on touch
devices and low tier, and a guard that stepped down a tier after each 3 s window under 45 fps. **Why:** so that the
richer picture still runs on phones. **Numbers:** no before/after; headless Chrome's software renderer was limited by the
processor and could not tell the variants apart.

### 4. LLM first-token timeout and fallback

**Changed:** no first token from the primary model within 2.5 s, and the request goes to a second model.
**Why:** two of about 30 local turns waited 16 s and 29 s for the first token.
**Numbers:** in a 3-run eval the timeout fired on 2 of 60 turns and the fallback answered both
([latency, phase 1](latency.md#4-phase-1-results)). No production numbers yet.

### 5. Voice latency phase 2

**Changed:** streaming speech-to-text (Flux) that also decides the end of turn; the LLM starts on its early guess of the
end; an optional WebSocket to the voice service (left off in production). **Why:** the transcript was only ready well
after speech stopped, and the silence timer was fixed.
**Numbers:** from end of speech, first audio p50 4582 → 1642-1722 ms (streaming) → 1474 ms (early start), p90 7445 →
2107-3096 → 1888 ms (n=6 x2, same-day baseline; not comparable with phase 1's day). The WebSocket made no difference
beyond noise. Details: [latency, phase 2](latency.md#5-phase-2-results).

### 6. Neural voice detector, quicker thinking reaction

**Changed:** Silero tells speech from noise, so music no longer holds an utterance open; he reacts on a provisional
pause, and fillers are timed from the true end of speech. **Why:** noise delayed the end of a turn, and reactions and
fillers came late. **Numbers:** on synthetic scenes, end of speech p50 / p90 560 / 910 → 599 / 716 ms
([latency, neural VAD](latency.md#neural-vad-and-the-end-of-speech-owyn-5uy5)); the reaction shows after about 155 ms
(no earlier figure). It adds a 2.3 MB model to the download.

### 7. Long hair, with its cost and tiers

**Changed:** strands grow past the cards' length, with fewer strands and segments on mid (6,500 x 28) and a card
fallback on low, and nothing drawn at short lengths (high: 14,000 x 40). **Why:** a new feature, not a speed-up; recorded
because it set the largest frame cost left. **Numbers:** today's length → length 8: high 147 → 30 fps, mid 173 → 52, low
269 → 148 (dev Mac, headless Chrome, uncapped, 390x844 at 2x). Re-laying the guides took about 90 ms.

### 8. Cheap strands just past the card limit

**Changed:** just past length 1.5 only 15 % of the strands are drawn, wider, with 6 segments. **Why:** the default of
1.55 tripled the triangles and failed a CI check, so it had been lowered to 1.5
([`27d3d4a`](https://github.com/owynrichen/owyn.ai/commit/27d3d4a)).
**Numbers:** high tier at 1.55: 25,000 strand triangles instead of 1.1 million; the scene 1.66 M → 566 k triangles.
Owyn then found the wider strands too thick, and the default went back to cards only (1.5,
[`fc491cc`](https://github.com/owynrichen/owyn.ai/commit/fc491cc)); longer hair still uses the cheap strands.

### 9. Versioned, cached assets

**Changed:** file URLs carry a content hash and are served as immutable and brotli-compressed, with a service worker that
keeps large files. **Why:** returning visitors downloaded models again.
**Numbers:** headless Chrome over 20 Mbit/s with the camera on: first visit 15.7 → 6.1 MB, head loaded 3.9 → 2.6 s;
second visit 4.5 MB → 0, head loaded 2.3 → 0.4-0.7 s ([client, asset caching](client.md#asset-caching)).

### 10. Low tier: strands instead of shells; capped frame rates

**Changed:** the low tier draws beard strands instead of fur shells, and the guard goes back up if stepping down made
nothing faster (a 30 fps power saver). **Why:** the shells read as noise, and power saving lowered the quality for nothing.
**Numbers:** beard flicker 30.6 → 4.5, hairline 13.1 → 3.4; frame time unchanged (low 12 ms, high 16 ms uncapped,
loaded Mac).

### 11. Strands blended by pixel coverage

**Changed:** hairs thinner than a pixel are blended by how much of it they cover, in one unsorted pass; low keeps the
hairs already on screen. **Why:** they shimmered.
**Numbers:** desktop, beard flicker / frame ms: high 10.1 / 16.2 → 2.5 / 16.1; mid 7.3 / 14.8 → 2.3 / 15.0; low (shells,
before the step above) 35.3 / 12.0 → 1.4 / 11.7 (1440x900 at 2x, Apple GPU, uncapped). Full table:
[hair and beard spec](../art/hair-and-beard-spec.md).

### 12. Levels of detail for the body; shadows fitted to the frame

**Changed:** mid and low draw fewer triangles of body and garments, made in the browser with meshoptimizer, so nothing
extra is downloaded (the library is about 20 KB gzipped). The shadow map covers what is framed. **Why:** the body had no
cheaper version, and the head-only shadow left a hard edge on the shoulder.
**Numbers:** body and T-shirt 7,450 (high) → 6,100 (mid) → 3,800 (low)
([body spec](../art/body-spec.md#levels-of-detail)). Frame time: not measured.

### 13. Thinner long strands

**Changed:** long strands went from 0.32 / 0.5 mm to 0.22 / 0.34 mm (high / mid), with more strands (18,000 and 7,800)
in fewer segments, blended by coverage. **Why:** they looked too thick and flickered. **Numbers:** at length 7, flicker
high 5.3 → 1.6, mid 4.5 → 1.5; frame time unchanged within noise; 2,700 strands and 32,000 triangles just past 3.5
instead of 1.15 million.

### 14. Face covering in three workers

**Changed:** up to three workers share the searches for faces and people, and painting the covers is faster.
**Why:** covering a camera picture would not fit its 2 s limit on a mid-range phone.
**Numbers:** two people at 1280x720 on a 2019 laptop slowed 4 times: over 6 s → about 1.5 s with painting (partly
calculated, as Chrome cannot slow workers down); painting 2.8 s → under 0.4 s. What is covered is unchanged
([vision spec](vision-spec.md)). Not timed on a real phone.

### 15. Cloth with a frame-time guard

**Changed:** cloth on by default on high and mid, switched off for the visit if it takes over 4 ms a frame, or over
1.5 ms while under 45 fps. **Why:** no phone had been timed, and a slow one should get the plain garments.
**Numbers:** no before/after; later measured at 0.25-0.7 ms a frame (above). [Cloth](../art/cloth.md#the-frame-time-guard).

### 16. Face covering loads on iPhones

**Changed:** onnxruntime may reserve 256 MB per worker, not 4 GB; iPhones and iPads use one worker.
**Why:** on an iPhone 17 Pro Max it failed with "Out of memory" (the voice detector's worker adds to it).
**Numbers:** in WebKit on the laptop, one worker 0.86 s a picture and about 550 MB, three 0.57 s and 1,250 MB; the
largest picture needs 96 MB. A later change to what is covered
([`b9d09c4`](https://github.com/owynrichen/owyn.ai/commit/b9d09c4), owyn-5v7.49) kept the time the same (1.26 s with
three searches at once, 4 times slower).

### 17. Faded changes; hair eases on the GPU

**Changed:** clothes and rooms swap while the canvas is faded out; hair and beard grow and trim by a blend in the vertex
shader, not a rebuild each frame. **Why:** swaps were visible, and rebuilding 20-42k hairs a frame is far over budget.
**Numbers:** Intel UHD 630: no frame over 34 ms while anything visibly fades; the hidden swap 0.2-0.7 s. The start of a
change still cost one frame of 40-60 ms, up to 0.4 s for first long hair (fixed two steps on).

### 18. Style frame guard

**Changed:** painted and film styles step down (full, reduced, colours only, off) when a 120-frame average is under
45 fps, and step back if that made nothing faster. **Why:** the passes cost frame time on slow devices.
**Numbers:** no before/after; per-style cost is in [style shaders](style-shaders.md#cost-and-parity-of-the-second-batch).

### 19. WebGPU by default; no long frame when hair grows; fades wait

**Changed:** WebGPU (first on trial, then the default, WebGL as fallback); a new hair look is worked out 4 ms a frame
and its shader built hidden; a fade ends only when the new picture is drawn. **Why:** Owyn saw 54-60 fps on his iPhone,
hair growth stuttered, and the old room came back during a fade.
**Numbers:**
- Start, 390x844, a dev server: page blocked 8.6 s on WebGL, 7.2 s on WebGPU. Graphics process 523 / 436 / 459 MB →
  196 / 296 / 270 MB (mid, high, high with brushwork). Frame time about the same ([client, WebGPU](client.md#webgpu-port-srctsl)).
  The WebGPU code is a separate 187 KB (gzipped), fetched only where it is used.
- Longest frame, processor 4x slower, WebGPU: first hair growth 510 then 404 → 81 ms, regrowth 495 → 23 ms, first beard
  step 150 → 51 ms ([hair and beard spec](../art/hair-and-beard-spec.md)). Not measured on a phone.
- The old room showed for 447 → 0 ms after the fade-in began.

### 20. Measurement, budgets and the hair flow field

**Changed:** `npm run perf`, budgets per tier and the `?perf=1` readout (above); the hair's flow field is computed with
plain arrays, each pair of points once. **Why:** nothing measured the page as a whole, and the flow field took 3.3 s of
the 5 s the page was frozen at start (now 0.5 s, same result to 1e-4).
**Numbers**, back to back, no cache, localhost:

| | first drawn, s (before → after) | longest frozen, s (before → after) |
| --- | --- | --- |
| WebGPU, high / mid / low | 7.0 / 6.8 / 6.4 → 4.3 / 4.3 / 3.5 | 5.0 / 4.8 / 4.7 → 2.3 / 2.3 / 1.8 |
| WebGL, high / mid / low | 6.5 / 6.2 / 5.8 → 3.7 / 3.5 / 3.1 | 4.9 / 4.7 / 4.4 → 2.2 / 2.0 / 1.7 |
| processor at a quarter, 20 Mbit: WebGPU mid / low | 27.6 / 25.9 → 16.1 / 14.1 | 19.6 / 18.7 → 8.1 / 6.9 |
| the same, WebGL mid / low | 24.7 / 22.8 → 12.7 / 11.3 | 19.4 / 18.2 → 7.8 / 6.7 |

### 21. Round 2: auto tier, less frozen start, less memory

**Changed and why:**
- **Auto tier** (owyn-9ah.184): the guard judges only the settled picture. It had judged the start and put an iPhone 17
  Pro Max on low for the whole visit ([On a phone](#on-a-phone)). Reproduced with the processor at a quarter and a sixth;
  those runs now stay on mid.
- **Start** (owyn-9ah.183): the flow field is worked out in a worker, and the head's bake, wrinkle map, beard and shading
  each run in a task of their own.
- **Memory** (owyn-9ah.180): the beard's undercoat has a small copy of the shape keys instead of a second full one.
  Phone size 199 → 172 MB (WebGPU) and 212 → 164 MB (WebGL); same picture.
- Long hair and painted styles (owyn-9ah.181, .182) were measured and left as they look
  ([above](#long-hair-and-painted-styles-owyn-9ah181-182)).

**Start numbers:** old and new build alternated, two rounds, no cache, busy Mac (load 6-14), so read the ranges. Not
comparable with the step above.

| Longest frozen, s | before | after |
| --- | --- | --- |
| phone size, WebGPU mid | 2.1-3.3 | 0.6-0.8 |
| phone size, WebGL mid | 2.1-2.4 | 1.1-1.2 |
| processor at a quarter, 20 Mbit: WebGPU / WebGL mid | 8.4-11.9 / 10.2-10.7 | 2.2-2.3 / 2.7-2.9 |
| desktop size, WebGPU high | 2.6-3.1 | 0.8-1.1 |

First drawn is unchanged within that noise (4 to 7 s). About half the WebGPU pipelines are still built synchronously
(shadow, style and mipmap passes among them); none of them is now a long freeze.

### 22. Round 3: why the tier was low; lower resolution with long hair

**Why it was low (issue #13):** the hair, not the start. Owyn had said "grow your hair" twice. The readout's 20 draws and
208,594 triangles are exactly the low tier with long hair (with short hair it is 19 and 184,594), and WebKit 27.2 on the Mac,
at a size where the picture is as slow as on his phone, does the same: mid, hair grows, 40-42 fps, low, for good. His frames of
25 ms are 40 fps, under the guard's 45. So the guard worked as written, and cost more than it gave: the strands turned into
ribbons, every extra went, and the step itself froze the page (his 505 ms). Not seen by a log on his phone, so the readout now
has one.

**Changed:**
- **Resolution** (Owyn's choice, owyn-9ah.188): with long hair the pixel ratio is at most 1.5 (1.25 on touch devices),
  reached in steps of 1/8. It starts as the hair is asked for, before it grows, and only in a frame that is drawn, as a
  canvas is blank from a new size on (the guard's own change of resolution had that flaw: he was gone while the shaders were built).
- **Guard**: with long hair, low only under 27 fps; the tier comes back with short hair.
- **"Capped" verdict**: only the same hair is compared. Long hair on low could be as slow as short hair before, and the guard took
  that for a power saver, went back up and stopped watching (seen in WebKit).
- **The step itself**: shaders were built ahead for the old lights, then all again in one frame (a stale key in three,
  [client](client.md#webgpu-port-srctsl)); long hair for the new tier was grown in one frame, now a few ms a frame.
- **Readout**: the tier's history and the long frames, above. It also counts freezes over a second, which it used to take for a hidden page.

**Numbers:**

| | before | after |
| --- | --- | --- |
| Long hair and full beard, phone size, mid: WebGPU / WebGL | 16.3 / 15.7 ms | 11.9 / 11.7 ms |
| The same, desktop size, high: WebGPU / WebGL | 103 / 78 ms | 53 / 54 ms |
| Its textures, desktop size, WebGPU | 302 MB | 230 MB |
| A tier step with long hair, page frozen: WebKit / Chrome | 365-410 / 180-280 ms | 124 / 124 ms |
| The same, picture held: WebKit / Chrome | 700-780 / 450-620 ms | 655-695 / 480-490 ms |
| WebKit, 1000x1300, hair grown by voice | low 2-3 s later, ribbons at 1.25 | stays mid, strands at 1.25, 40 fps |

Frame times are uncapped means, Chrome, the Mac busy (load 11-15) with other work on its graphics chip, so read them against each
other only. Tier steps at loads from 5 to 33, the quieter runs of three; about 42 ms of each is the busy loop that made the page slow.
On the busiest runs the 1000x1300 page also fell to 26 fps with the hair at its longest, and went to low.

Growing the hair has no long frame in WebKit at the iPhone's size, before or after; the changes of resolution add none. With
Chrome's processor at a quarter the first growth still has one of about 100 ms (113-119 before). WebKit has no processor
throttling in Playwright, so the slow picture there came from a larger window or a busy loop in each frame.
**Left:** a tier step still holds the picture for about half a second while the new shaders are built. None of this is measured on a
phone yet: review owyn-9ah.192.

### 23. Steady pictures: why he stuttered at 42 fps

**Why (issue #14):** his frames took 21 to 25 ms on a screen that changes every 16.7 (or 8.3). Each was up for one refresh or two in
turn, while his movement was worked out for when the work began. Three causes, all seen in WebKit on the Mac with the same picture (mid, long
hair, 729,157 triangles, ratio 1.25):
- **No beat.** Safari calls for the next picture as soon as a late one is done, not on a refresh, so every gap is near 23 ms and
  none looks like a miss.
- **Movement by the wrong clock**, `performance.now()` inside the frame, so also jittery at a full 60. Hair and wind read it again later.
- **No limit on waiting pictures.** With a slow graphics chip WebKit had each done 4.5 s after it was started. Whether his
  phone does that too is not known.

Ruled out on the Mac: processor spikes (2-4 ms a frame, none long after the start).

**Changed:** [the pacer, one clock, a smoothed audio clock](#frame-pacing); pacing, parts and causes in the readout.

**Numbers** (WebKit, WebGPU, 12-15 s each, load 4-12, several runs):

| | before | after |
| --- | --- | --- |
| Chip slow (800x1100): frames a second | 33 | 30 |
| ... standard deviation of the gaps | 6.4-6.9 ms | 0.8-1.3 ms |
| ... of his movement per picture | 6.4-6.9 ms | 0.01-0.9 ms |
| ... pictures up unevenly, 60 Hz | 26-34 % | 0-10 %, once 39 % |
| ... start to done | 4,400-4,500 ms | 36-38 ms |
| Page's own work slow (22 ms added), as on his phone: gaps | 22-25 ms | 33 ms, 22-36 |
| ... pictures up unevenly, 60 Hz | 84 % | 17-27 % |
| Full 60 (440x796): movement per picture, standard deviation | 0.7-1.0 ms | 0.02 ms |
| ... pictures up unevenly | 4-12 % | 0-2 % |

The 39 % is a chip done right at a refresh, which the calculation counts either way. WebGL: 46 → 14 %. Chrome at 1000x1300, where a picture takes
32 ms: as before, 26-32 frames a second. **The price:** long hair on his phone should run at 30, not 42. Not measured on a phone yet: review owyn-9ah.201.

### 24. Hair drawn but never seen

**Why:** at mid with long hair the 45,000-triangle scalp cards were drawn four times (solid, shadow, and the see-through
edges back faces then front), and strands behind his head were transformed for nothing. The aim: 60 fps with long hair on
Owyn's phone.

**Changed** (same picture):
- The see-through edges are one draw for both faces (short hair too).
- With long hair in all its strands, the scalp cards cast no shadow.
- [Strands his head hides](client.md#hair-srchairts-head-owyn-a4) are tested on the CPU and left out while the view stays
  near where it was tested. No culling from the side, behind, or in a strong wind.

**Numbers** (phone size, mid, long hair): 37 → 34 draws; 729,000 → 555,000-575,000 triangles from the front (6,300-6,500
of 7,800 strands), 639,000 when he has turned out of the tested range. In 40 s of idle his strands were left out 81 % of
the time (91 % at length 3); full length hardly hides any. The test is about 0.2 s of CPU work, about 2 ms a frame.

Parity against the build before, clay, still pictures, WebGPU and WebGL, mid and high, head turned 0 to 180 degrees:
turned up to 20 degrees, mean difference 0.02-0.05 of 255 and at most 0.01 % of pixels off by more than 8. Orbited to 45
degrees or to the back, up to 0.4 % off by more than 8: strands drawn in the order left by the front test blend a little
differently.

Time, Chrome on the development Mac, WebGPU main pass, four runs each, alternated, load 6-10:

| | before | after |
| --- | --- | --- |
| 390x844 | 10.3-11.4 ms | 9.6-11.2 ms |
| 700x1000 | 17.2-17.9 ms | 17.0-17.8 ms |
| shadow pass | 0.12-0.14 ms | 0.08-0.09 ms |

**No gain worth the name on this Mac:** the close-up is limited by filling pixels, and what was removed is triangles that
covered none or few. The estimate of 5-15 % was wrong here. His phone's chip may weigh vertex work differently: not
measured (review owyn-9ah.198). If it stays at 30, what is left for 60 is a lower resolution (owyn-9ah.197, his choice).
