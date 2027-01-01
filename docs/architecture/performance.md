# Performance

Last reviewed: 2027-01-01

What the 3D page costs per quality tier and renderer, the budgets, how to measure, and what is left to do (owyn-9ah.149,
round 2: .180-.184).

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

So it is vertex work and lighting in equal parts. Shells are not drawn on heads with strands. Phones on the mid tier
draw it in 13-14 ms, inside the budget; a large screen relies on the frame-time guard, which steps down to mid (40 ms)
and low (22 ms). For the painted styles, the oil filter already works at a reduced size (three quarters, at most 1.1
million pixels); the mid tier's smaller filter on the high tier saves 2-3 ms of 48 and moves 1-2 % of pixels by more than 8.

### Start

Building the hair's flow field took 3.3 s of the 5 s the page was frozen at start. It now takes 0.5 s (same result to
1e-4: plain arrays, each pair of points met once). Measured back to back, no cache, localhost:

| | first drawn, s (before → after) | longest frozen, s (before → after) |
| --- | --- | --- |
| WebGPU, high / mid / low | 7.0 / 6.8 / 6.4 → 4.3 / 4.3 / 3.5 | 5.0 / 4.8 / 4.7 → 2.3 / 2.3 / 1.8 |
| WebGL, high / mid / low | 6.5 / 6.2 / 5.8 → 3.7 / 3.5 / 3.1 | 4.9 / 4.7 / 4.4 → 2.2 / 2.0 / 1.7 |
| processor at a quarter, 20 Mbit: WebGPU mid / low | 27.6 / 25.9 → 16.1 / 14.1 | 19.6 / 18.7 → 8.1 / 6.9 |
| the same, WebGL mid / low | 24.7 / 22.8 → 12.7 / 11.3 | 19.4 / 18.2 → 7.8 / 6.7 |

Round 2 (owyn-9ah.183) cut that freeze up: the hair's flow field is worked out in a worker, and the head's bake,
wrinkle map, beard and shading each run in a task of their own. Old and new build alternated, two rounds, no cache, on a
busy Mac (load 6-14), so read the ranges:

| Longest frozen, s | before | after |
| --- | --- | --- |
| phone size, WebGPU mid | 2.1-3.3 | 0.6-0.8 |
| phone size, WebGL mid | 2.1-2.4 | 1.1-1.2 |
| processor at a quarter, 20 Mbit: WebGPU / WebGL mid | 8.4-11.9 / 10.2-10.7 | 2.2-2.3 / 2.7-2.9 |
| desktop size, WebGPU high | 2.6-3.1 | 0.8-1.1 |

First drawn is unchanged within that noise (4 to 7 s). About half the WebGPU pipelines are still built synchronously
(shadow, style and mipmap passes among them); none of them is now a long freeze.

## Left to do

| Cost | Where it goes | Bead |
| --- | --- | --- |
| Long hair with a full beard, and the royal wig: 40-80 ms a frame on a large screen | strands' vertices and lighting; cheaper only with a change in the picture | owyn-9ah.181 |
| Painted styles on large screens: 25 ms (55 in the royal scene) | the oil filter (9 ms) over a scene that is slow by itself | owyn-9ah.182 |

## On a phone

`?perf=1` (also settings, "Performance readout") shows frames per second, frame time (mean, 95th percentile, worst) over
the last ten seconds, draws, the renderer and tier, when he was first drawn, and the device, with a **Copy** button and,
where [problem reports](problem-reports.md) are offered, a **Send** button that puts the numbers in the report form to
read and post. The readout itself sends nothing.

| Device | Build | fps | frame, ms (mean / p95 / worst) | tier | head drawn |
| --- | --- | --- | --- | --- | --- |
| iPhone 17 Pro Max, iOS Safari 27, WebGPU, study (issue #11) | 4019b4c | 52 | 19.3 / 17.0 / 636, 4 over 50 | low (auto), every extra off, cloth off | 2.2 s |
| the same, default room, T-shirt (issue #12) | 4019b4c | 60 | 16.7 / 17.0 / 50, none over 50 | mid (auto), dpr 1.5; the report's details said low | |

The two runs differ in when the guard stepped: the same tier is behind the readout and a report's details, each read
at its own moment. The tier was the frame-time guard's doing, not the device's: it judged the first seconds, with the body, clothes and
shaders still coming, stepped down, and never stepped back. Each step also rebuilt the shaders inside a frame, the likely
636 ms. Reproduced in Chrome with the processor at a quarter and a sixth ("avg 4 fps: quality tier -> low"); the same
runs now stay on mid with every extra. The guard now waits for a settled picture
([client](client.md#skin-shading-and-lighting)) and builds the new shaders with the picture held. The re-check is on the
review bead owyn-9ah.185.
