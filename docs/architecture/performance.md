# Performance

Last reviewed: 2027-01-01

What the 3D page costs per quality tier and renderer, the budgets, how to measure, and what is left to do (owyn-9ah.149).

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
- No real phone is measured here: see [On a phone](#on-a-phone).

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
- **Graphics memory** 175-200 MB of textures at phone size, 320-430 MB on a desktop WebGPU page, of which the
  multisampled canvas (colour and depth) is 166 MB at 2880x1800 and the face's morph textures 170 MB (64 MB for the head,
  held twice, owyn-9ah.180).
- **Changes** of room hold one long frame of 200-450 ms on a desktop, behind the fade
  ([client](client.md#changes-of-clothes-and-room-srccurtaints)).
- **Download** at a first visit: 3.9 MB (WebGL), 4.1 MB (WebGPU).
- Voice styles cost what [style shaders](style-shaders.md#cost-and-parity-of-the-second-batch) says per pass; on a
  large screen's high tier the filter styles (brushwork, watercolour, state portrait) are over budget and the
  frame-time guard steps them down.

### Start

Building the hair's flow field took 3.3 s of the 5 s the page was frozen at start. It now takes 0.5 s (same result to
1e-4: plain arrays, each pair of points met once). Measured back to back, no cache, localhost:

| | first drawn, s (before → after) | longest frozen, s (before → after) |
| --- | --- | --- |
| WebGPU, high / mid / low | 7.0 / 6.8 / 6.4 → 4.3 / 4.3 / 3.5 | 5.0 / 4.8 / 4.7 → 2.3 / 2.3 / 1.8 |
| WebGL, high / mid / low | 6.5 / 6.2 / 5.8 → 3.7 / 3.5 / 3.1 | 4.9 / 4.7 / 4.4 → 2.2 / 2.0 / 1.7 |
| processor at a quarter, 20 Mbit: WebGPU mid / low | 27.6 / 25.9 → 16.1 / 14.1 | 19.6 / 18.7 → 8.1 / 6.9 |
| the same, WebGL mid / low | 24.7 / 22.8 → 12.7 / 11.3 | 19.4 / 18.2 → 7.8 / 6.7 |

## Left to do

| Cost | Where it goes | Bead |
| --- | --- | --- |
| Long hair with a full beard: 20 to 80 ms a frame | overdraw of 18,000 blended strands at 4 samples | owyn-9ah.181 |
| Painted styles on large screens: 25-55 ms | the oil filter at 2880x1800 | owyn-9ah.182 |
| The head's morph textures held twice (32 MB extra), 170 MB in all | the shadow under the beard shares the head's shapes in a geometry of its own | owyn-9ah.180 |
| Still 2 s frozen at start, and half the WebGPU pipelines built inside a frame | beard strands, wrinkle map, body, AO bake, shaders | owyn-9ah.183 |

## On a phone

`?perf=1` (also settings, "Performance readout") shows frames per second, frame time (mean, 95th percentile, worst) over
the last ten seconds, draws, the renderer and tier, when he was first drawn, and the device, with a **Copy** button.
Nothing is sent anywhere. The steps for Owyn are on the review bead owyn-9ah.184.
