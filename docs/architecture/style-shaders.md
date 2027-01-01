# Style shaders: painterly and other looks

Last reviewed: 2026-12-31

A style is a look laid over the whole 3D picture, head and room, chosen by voice, menu or URL (owyn-wkk.76; it extends
the painterly shader, owyn-wkk.8). Today's picture stays the default, except in the Rembrandt corner and the royal
portrait, which are painted (Owyn, 2026-12-31: owyn-wkk.82). Rendering it rests on is in
[client.md](client.md#styles-srcstyle-controlts).

**Switched off for now** (owyn-7kb): the `styles` [setting](settings.md) is off by default, so the styles ship dark
while the WebGPU work (owyn-9ah.132, owyn-163) is under way and other changes can be promoted. Off: no pass runs and no
style chunk is fetched, every room is plain (no default style), the style phrases aren't heard or listed in the help
(spoken or on screen), and the menu has no style controls. `?styles=1` (or "Style shaders" under Advanced, then reload)
brings it all back; the page tells the server in `session.start` (`device.styles`). Switching it on for everyone is a
later decision, after owyn-163. Everything below describes the styles with the switch on.

**Built:** the [stack](#what-is-built) (owyn-wkk.77), [Rembrandt brushwork and old master](#rembrandt-oil-as-built)
(owyn-wkk.8), [silent film](#silent-film-as-built) (owyn-wkk.78) and a [second batch](#the-second-batch-as-built): comic,
charcoal, watercolour, Matrix, state portrait, ink and wash, pop art, VHS and pixel art. The rest of the
[catalogue](#catalogue) (owyn-wkk.90 to .96) is still a proposal, waiting for Owyn's picks.

## What is built

| Part | Where |
| --- | --- |
| Registry: names, lines, default rooms | [`config/styles.json`](../../config/styles.json), read by [`shared/styles.ts`](../../shared/styles.ts) |
| Which style is on, the fade, the frame-time guard | [`src/style-control.ts`](../../src/style-control.ts) |
| Copy of the canvas, backdrop, face mask, passes (a lazy chunk) | [`src/styles/`](../../src/styles/index.ts) |
| Voice, help, `scene` message | [voice-commands.md](voice-commands.md), [session-protocol.md](session-protocol.md#voice-commands) |
| Settings `style`, `stylestrength`, `oilbrush`, `styleguard` | [settings.md](settings.md) |

- **Order:** a style asked for by voice, else the `style` setting, else the room's default. "Normal style" holds `off`
  for the visit, in every room; "back to normal" goes back to the room's own.
- **Default rooms:** brushwork in the Rembrandt corner, old master in the royal portrait (Owyn liked both finishes,
  owyn-wkk.84; which room gets which is in review). The `portrait` style (below) can take the royal room over when built.
- **A new style** is an entry in the registry and a pass in `src/styles/`; the menu, voice, help and default rooms follow.
- **On both renderers.** WebGL runs the GLSL in `src/styles/`; on WebGPU, the default, each pass is drawn by its TSL twin
  ([below](#webgpu)). A change to a pass needs the same change in its twin.
- **Not built from the plan below:** per-style "he can't on this device" (every built style runs on every tier).

## Rules every style follows

1. **He stays recognisable.** Eyes, mouth and the face's outline get less of the effect than the rest (the
   [face mask](#the-face-mask)); lip-sync must read at phone size.
2. **Nothing crawls or flickers.** Paper and canvas are fixed to the screen, patterns are never re-randomised per frame
   unless the style is about that, and then slowly and faintly.
3. **Text is untouched.** Captions, the AI disclosure, the camera light, help and the panel are page elements above the
   canvas. A style never draws text of its own that says something.
4. **Off costs nothing** and leaves the picture pixel for pixel as today (so the realism checks don't move).
5. **A slow device loses the style, not the conversation** ([guard](#frame-time-guard)).

### Rembrandt oil, as built

[`src/styles/oil.ts`](../../src/styles/oil.ts), per frame: the canvas copied and reduced; a structure tensor (Sobel),
blurred; an anisotropic Kuwahara filter with polynomial sector weights, which also lays streaks of fixed noise along
each stroke (the paint's height); then at full size the relief from that height, canvas weave, a warm glaze and
varnish, and shadow falling off away from the face. No frame history.

- **Face:** strokes 60 % shorter on the face and half that again at the eyes and mouth, which keep 80 % of the rendered
  picture; relief and weave much fainter there; the shadow-side eye is never deepened.
- **Two styles, one pass:** `oil` (Rembrandt brushwork, brush 1: visible, directional strokes; "paint me like
  Rembrandt", "paint me with brush strokes") and `oldmaster` (brush 0: short filter, hardly any relief; "old master
  style"). The `oilbrush` setting overrides either's strokes.
- **Flat areas** get one slanted stroke direction, so direction can't flip from frame to frame.

| Tier | Filter size | Samples | Lite (the guard's first step) |
| --- | --- | --- | --- |
| high | 0.75x, at most 1.1 MP | 64, anisotropic | 0.56x, 16 |
| mid | 0.66x, at most 0.8 MP | 48, anisotropic | 0.5x, 16 |
| low | 0.5x, at most 0.4 MP | 24, round strokes | 0.38x, 16 |

**Measured** (2026-12-31, Chrome on the development Mac's GPU, ms added a frame: full / lite / colours only;
`npx tsx scripts/check-style.ts <server> <dir> cost`). No phone has been measured (owyn-55k).

| Picture | low | mid | high |
| --- | --- | --- | --- |
| 390x844 at 1.5x (phone size) | 0.9 / 0.9 / 0.5 | 2.6 / 1.1 / 0.5 | 3.3 / 1.2 / 0.5 |
| 1440x900 at 2x | 3.5 / 3.5 / 2.6 | 6.7 / 3.9 / 2.8 | 9.4 / 4.3 / 2.8 |

**Steadiness** (clay, slow orbit and moving mouth, mean change from frame to frame as a share of the plain picture's;
the target is at most 1.5): Rembrandt corner 0.53 (brushwork) and 0.51 (old master), royal portrait 0.41 and 0.37.

### Silent film, as built

[`src/styles/silent.ts`](../../src/styles/silent.ts), one full-size pass: black and white with a warm sepia cast and a
harder curve, strong grain (a fixed noise walked at 16 steps a second, fainter on the face), a heavy vignette, a slight
weave and a flicker of two waves (1.3 and 2.3 Hz, 2 % at most). Up to 3 vertical scratches, each lasting 1-2 s with a
fade in and out, and up to 7 specks of a few pixels lasting two film frames; both are thinner over the face and never
over the eyes or mouth, and too small to count as a flash (WCAG 2.3.1). With reduced motion nothing moves and there is
no dust. No iris-in: the ordinary fade. It has no default room; every tier runs it whole. Measured as above: 0.6-0.7 ms
a frame at phone size, 3 ms at 1440x900 at 2x; frame-to-frame change 0.89 (Rembrandt corner) and 0.70 (royal portrait)
of the plain picture's.

### The second batch, as built

Every one has a WebGPU twin ([`src/tsl/styles-drawn.ts`](../../src/tsl/styles-drawn.ts)). Those that look for lines or
flat colour first reduce and blur the picture ([`src/styles/soft.ts`](../../src/styles/soft.ts): 0.75x, 0.66x, 0.5x of
the canvas by tier, less when the guard steps to lite; on `grade` the blur is left out and only the colours change).
None keeps frame history. [Cost and parity](#cost-and-parity-of-the-second-batch) are below.

- **Comic** ([`comic.ts`](../../src/styles/comic.ts)): four soft-edged cel bands, black outlines from the blurred
  picture (a higher bar inside the face, weaker over eyes and mouth) and a dot screen at 45 degrees in the shadows,
  finer and fainter on the face.
- **Charcoal** ([`sketch.ts`](../../src/styles/sketch.ts)): lines from a difference of two blurs (after XDoG), tone as two
  layers of hatching stretched from fixed noise, on warm paper; hatching is sparse on the lit side and the eyes and lips
  keep their own tones. The rooms' darkness is lifted so it reads as a drawing.
- **Watercolour** ([`water.ts`](../../src/styles/water.ts)): the oil filter with a broad brush for washes, their borders
  wandering on screen-fixed noise (hardly on the face), darker edges, uneven pigment and granulation, paper, and bare
  paper at the borders of the picture.
- **The Matrix** ([`matrix.ts`](../../src/styles/matrix.ts), owyn-wkk.83; "enter the matrix", "take the red pill"): made-up
  5 x 7 glyphs from fixed noise on a screen-fixed grid, half the size on the face, lit by the picture under each cell, one
  falling drop a column, a faint green picture beneath and scanlines. Only small glyph heads are bright, so nothing
  flashes; with reduced motion the rain stands still.
- **State portrait** ([`portrait.ts`](../../src/styles/portrait.ts), owyn-wkk.85): the oil filter at a small radius (little on
  the face), deeper shadows, warm reds and gold, a vignette and craquelure from cells fixed to the screen, none on the face.
- **Ink and wash** ([`ink.ts`](../../src/styles/ink.ts), owyn-wkk.86): a dry-brush line from a difference of blurs, three
  soft washes by tone and much bare paper; thinner inside the face, eyes keeping their tones.
- **Pop art dots** ([`popart.ts`](../../src/styles/popart.ts), owyn-wkk.87): flat black, blue, red and yellow by brightness
  with big screen-fixed dots; skin in white with finer red dots; eyes and lips keeping some of their own shading under solid line.
- **VHS and CRT** ([`vhs.ts`](../../src/styles/vhs.ts), owyn-wkk.88): colour bleeding sideways with brightness left sharp,
  scanlines, a slight curve and tape noise at 12 steps a second, all fainter on the face; no tracking tear, no flicker,
  the noise still with reduced motion.
- **Pixel art** ([`pixel.ts`](../../src/styles/pixel.ts), owyn-wkk.89): blocks on a screen grid, half the size on the face and a
  quarter at the eyes and mouth, six levels a channel with ordered dithering.

### Cost and parity of the second batch

Measured 2026-12-31 in Chrome on the development Mac's GPU (`scripts/check-style.ts <server> <dir> cost flicker`,
`scripts/check-webgpu.ts <server> <dir> looks`). Cost: ms of a style's passes on low / mid / high; phone is 390x844 at
1.5x, desktop 1440x900 at 2x. No phone has been measured (owyn-55k). Parity: mean difference between WebGL and WebGPU
in levels (0-255), Rembrandt corner, high tier, clay. Steadiness: change from frame to frame as a share of the plain
picture's, Rembrandt corner / royal portrait (target at most 1.5), with reduced motion.

| Style | phone, WebGL | phone, WebGPU | desktop, WebGL | desktop, WebGPU | Parity | Steadiness |
| --- | --- | --- | --- | --- | --- | --- |
| `comic` | 0.4 / 0.5 / 0.5 | 2.0 / 2.3 / 2.9 | 2.2 / 2.4 / 2.4 | 2.3 / 2.8 / 2.3 | 0.48 | 0.34 / 0.31 |
| `sketch` | 0.4 / 0.5 / 0.6 | 2.7 / 2.6 / 3.4 | 1.9 / 2.3 / 2.5 | 2.4 / 2.2 / 2.3 | 0.60 | 0.27 / 0.42 |
| `watercolour` | 0.6 / 1.9 / 2.9 | 0.8 / 1.4 / 4.3 | 2.7 / 5.9 / 8.6 | 2.9 / 3.9 / 11.0 | 0.32 | 0.13 / 0.17 |
| `matrix` | 0.3 / 0.3 / 0.3 | 0.4 / 0.4 / 0.3 | 2.0 / 2.0 / 1.9 | 2.5 / 3.0 / 2.5 | 0.34 | 0.09 / 0.16 |
| `portrait` | 0.7 / 2.0 / 2.9 | 0.8 / 1.4 / 4.6 | 2.9 / 6.2 / 8.9 | 3.4 / 5.4 / 12.1 | 0.40 | 0.15 / 0.28 |
| `ink` | 0.5 / 0.6 / 0.7 | 0.9 / 0.9 / 1.1 | 2.2 / 2.6 / 3.4 | 2.7 / 4.7 / 3.4 | 0.43 | 0.19 / 0.24 |
| `popart` | 0.4 / 0.5 / 0.5 | 0.5 / 0.6 / 0.6 | 2.4 / 2.6 / 3.4 | 2.8 / 4.3 / 3.1 | 0.56 | 0.56 / 0.44 |
| `vhs` | 0.3 / 0.3 / 0.3 | 0.4 / 0.4 / 0.4 | 2.0 / 2.2 / 2.8 | 2.9 / 3.7 / 2.6 | 0.51 | 0.17 / 0.38 |
| `pixel` | 0.3 / 0.3 / 0.3 | 0.3 / 0.3 / 0.3 | 1.5 / 1.5 / 2.0 | 2.3 / 2.8 / 1.6 | 0.98 | 0.16 / 0.50 |

Watercolour and state portrait run the oil filter, so on a large screen's high tier they are over the 6 ms target, as
brushwork is; the guard's lite step brings them to 3-4 ms.

## Catalogue

**Where:** *post* = a screen-space pass over the finished picture; *material* = changes to the head's or scene's
shaders; *both*. **Cost** is an estimate of added GPU time per frame, not a measurement: **S** under 2 ms, **M** 2-5 ms,
**L** over 5 ms or needs the reduced version. Phone / mid / high are the [quality tiers](client.md#skin-shading-and-lighting)
low / mid / high (a phone usually starts on mid and may step down).

| # | Style (id) | Looks like | Technique | The face | Phone / mid / high | Rooms |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Rembrandt oil (`oil`) | Flat, directional brush strokes, canvas weave, warm glaze and varnish, deep shadows | Post: anisotropic Kuwahara, canvas normal map, glaze/varnish grade; the room's own lights give the chiaroscuro | Stroke radius about a third inside the face; eyes and lips nearly as rendered; the grade never crushes the shadow-side eye | M (isotropic, half size) / M / L | Rembrandt, royal, study |
| 2 | State portrait (`portrait`) | Smooth court painting: enamel skin, saturated crimson and gold, soft edges, craquelure | Post: small-radius Kuwahara, tone curve, vignette, faint fixed crack texture | Very little smoothing; no cracks across eyes or mouth | S / S / M | royal, Rembrandt, study |
| 3 | Watercolour (`watercolour`) | Soft washes, darkened edges, granulation, white paper at the borders | Post: abstraction (Kuwahara), edge darkening, paper texture, pigment density noise (after Bousseau et al.) | Washes don't bleed across the eye and lip lines; lighter pigment on skin | M / M / M | study, music studio, plain |
| 4 | Charcoal and graphite (`sketch`) | Grey drawing on warm paper: outlines, hatched shadow | Post: XDoG edges plus tonal hatching textures, paper | Iris and lip line always drawn; hatching sparse on the lit side | S / S / M | bridge, hangar, study |
| 5 | Ink and wash (`ink`) | Black brush line and a few grey washes, much empty paper | Post: flow-guided DoG edges, 3-4 soft tone steps, paper | Line weight thinner inside the face | M / M / M | plain, study, bridge |
| 6 | Comic (`comic`) | Cel bands, black outlines, halftone in shadow | Post: soft-posterised light, Sobel/DoG outlines, dot screen in darks. Material option later: a toon ramp in the skin shader | Bands soft-edged so the cheek doesn't jump; no outline inside teeth; thin lid line kept | S / S / S | circus, music studio, hangar |
| 7 | Pop art dots (`popart`) | Flat primaries and big dots, Lichtenstein-like | Post: palette mapping, screen-fixed dot grid | Dots much finer on the face; eyes and mouth solid line and fill | S / S / S | circus, music studio |
| 8 | Van Gogh strokes (`impasto`) | Thick swirling strokes with lit ridges, strong complementary colour | Post: structure-tensor flow, strokes by line integral convolution over fixed noise, fake relief | Short strokes following the face's form, low relief; the riskiest for likeness | L (not offered) / L / L | study, Rembrandt, bridge |
| 9 | Pointillism (`points`) | Separate dabs of broken colour | Post: jittered screen-fixed dot cells coloured from below | Dots small on the face, smallest at eyes and lips | M / M / M | study, royal, plain |
| 10 | 1920s silent film (`silent`) | Black and white or sepia, grain, soft vignette, faint weave and flicker, iris-in | Post: one pass | Untouched apart from tone; reads perfectly | S / S / S | music studio, hangar, circus, any |
| 11 | VHS and CRT (`vhs`) | Scanlines, colour bleed, slight curve, tape noise | Post: one pass | Bleed kept to chroma so features stay sharp; no tracking tear over the face | S / S / S | music studio, study |
| 12 | Pixel art (`pixel`) | 8-bit blocks, small palette, ordered dither | Post: downsample, palette, Bayer dither | About 2-3 times finer blocks around eyes and mouth, or lip-sync is lost | S / S / S | circus, any |
| 13 | Risograph (`riso`) | Two or three spot inks, offset layers, paper grain | Post: ink separation, fixed offset, fixed dither | Offset near zero over eyes and mouth | S / S / S | circus, music studio |
| 14 | Stained glass (`glass`) | Coloured panes with lead lines, lit from behind | Post: Voronoi cells fixed to the screen (room) and seeded by face regions; material option: the room as glass | Face panes small and mostly undistorted; eyes and mouth kept whole inside their own panes | M / M / M | royal, Rembrandt |
| 15 | Blueprint / hologram (`blueprint`) | White line drawing on blue with a grid, or a cyan projection with scan bands | Post: depth/luminance edges; the hologram also a rim glow | Face keeps soft shading under the lines | S / S / M | hangar (the plane reads well), bridge |
| 16 | Ukiyo-e woodblock (`ukiyoe`) | Flat muted colour, firm line, wood grain, gradated sky | Post: palette mapping, DoG line, grain, bokashi gradient | Skin one flat tone with a soft second; features in line | M / M / M | plain, study |
| 18 | Matrix (`matrix`, owyn-wkk.83) | Green falling code; the face and room rebuilt from glyph brightness, scanlines | Post: screen-fixed glyph grid, luminance, a slow fall | Glyphs much finer on the face | not measured | any |
| 17 | Claymation (`clay`) | Plasticine surfaces, animated on twos | Material: a clay shader (the `?clay=1` mode is a start) with thumb-print normals; motion held to 12 fps | Keeps lip and eye colours; holding frames makes lip-sync coarser, so the mouth may stay at full rate | S / S / S | circus, plain |

Unlike the others, `clay` is mostly material work and needs its own design; `clay=1` today is a privacy tool for agents
and keeps its meaning.

### Risks and references per style

Common to all post styles: a stroke or dot pattern fixed to the screen makes him slide under it as he moves (the
"shower door" effect). It is accepted here, as the pattern is faint and he moves little.

| Style | Main risk | References (read; [licences below](#references-and-licences)) |
| --- | --- | --- |
| `oil`, `portrait` | Filter flicker on beard and hair; muddy dark side; cost at high resolution | Kyprianidis, Kang, Döllner 2009; Kyprianidis et al. 2010; Heckel 2024 |
| `watercolour` | Paper showing through as sliding noise; washed-out skin | Bousseau et al. 2006 |
| `sketch`, `ink`, `ukiyoe` | Lines popping on and off; beard turning into noise | Winnemöller et al. 2012 (XDoG); Praun et al. 2001 (hatching) |
| `comic`, `popart` | Bands jumping as light or the camera-lit environment drifts; moiré of dots | Lake et al. 2000; three.js `DotScreenShader`, `HalftoneShader` |
| `impasto` | Strokes boiling; likeness lost | Hertzmann 1998 |
| `points` | Sparkle as dots change colour | Haeberli 1990; Secord 2002 |
| `silent`, `vhs` | Flashing: keep flicker under 3 a second and a few percent of brightness (WCAG 2.3.1); grain costs video-like calm | three.js `FilmNode`, `CRT`; own shader |
| `pixel`, `riso` | Crawling blocks under head motion (snap to the grid, soft palette edges) | Bayer 1973; three.js `PixelationPassNode`, `RetroPassNode` |
| `glass`, `blueprint` | Outlines of hair and beard becoming clutter | Worley 1996 |
| `clay` | Looks like a fault rather than a style | none yet |

## Architecture

### One stack, one registry

```mermaid
flowchart LR
  S[scene render, as today:<br/>MSAA, tone mapping, room background] --> C{style on?}
  C -->|no| O[canvas]
  C -->|yes| K[copy the canvas to a texture]
  K --> P[style passes<br/>full or lite, some at half size]
  M[face mask from the head's<br/>projected eyes and mouth] --> P
  P --> F[mix with the original by fade k]
  F --> O
  O --> D[page elements: captions, disclosure, help]
```

- **A new styles.json in config**, the registry, read like `rooms.json`: id, label, spoken names, his line, params with
  defaults and ranges, the reduced version for each tier, the rooms it is the default of, and whether it moves (for
  reduced motion). The menu, the voice matcher, the help card and the docs all come from it; a new style that reuses
  existing passes needs no other list.
- **A new style folder in src**, a lazy chunk fetched the first time a style is asked for: the pass runner, one file per pass, and
  shared textures (paper, canvas, hatching), each versioned through `asset()` and made for this site or CC0.
- **The picture is copied back from the canvas** (`copyFramebufferToTexture`) and redrawn, rather than rendering the
  scene into a render target. This keeps today's MSAA, the hair's alpha-to-coverage, the see-through blending in sRGB and
  the room background outside tone mapping, all of which a render target plus `OutputPass` would change (the same traps
  as in the [WebGPU port](client.md#webgpu-port-srctsl)). Cost: one copy a frame; to be measured on a phone first.
- **Alpha:** without a room the backdrop is CSS behind a transparent canvas, so the pass draws the same gradient under
  him before styling, or the backdrop would stay unstyled.
- **No new library** is proposed:

| Option | For | Against |
| --- | --- | --- |
| Own small pass runner on three.js `FullScreenQuad` (**recommended**) | Small, copy-back fits, no dependency | We write ping-pong and sizing |
| three.js `EffectComposer` and passes (MIT) | Ready passes (dots, film, pixel) | Wants the scene in a render target; WebGL only |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) (Zlib) | Merges effects, has a Kuwahara nearby in react-postprocessing (MIT) | A dependency; WebGL only, pins three versions |
| TSL `RenderPipeline` | Three's own way on WebGPU | WebGPU only, and wants the scene in a render target; our runner works on both |

- **WebGPU / TSL port:** every pass is a fragment shader over one or two textures with a few uniforms, so each has a TSL
  twin ([below](#webgpu)). three already has TSL nodes to
  start from for dots, film, CRT, pixelation, retro, sepia, outlines and transitions. Hash noise must come from textures,
  not `fract(sin(n))`, which differs on WebGPU. Claymation's material twin is the only larger item.

### WebGPU

[`src/tsl/styles.ts`](../../src/tsl/styles.ts) has a twin of every pass (owyn-163), chosen by the name given to `pass()`.
The runner, order, sizes and uniforms in `src/styles/` are shared, so the fade, the face mask and the guard are the same.
Places count from the bottom left as in GLSL; `drawn()` turns over textures that were drawn into, whose first row is the
top on WebGPU. The Kuwahara filter's sample directions and sector weights are worked out when the shader is built and
empty ones left out. `TwinRenderer` copies the canvas between frames, which three itself doesn't do.

Without half-float render targets (some old phones on WebGL) the painted styles keep their colours and canvas and leave
out the strokes.

WebGL against WebGPU at rest (`npx tsx scripts/check-webgpu.ts <url> <dir> looks`, clay, 2026-12-31), mean difference
in levels (0-255): brushwork 0.5 / 0.6 / 0.2 (high / mid / low), old master 0.7, silent film 0.3 with a room or without.
Frame times are in [client.md](client.md#webgpu-port-srctsl).

**One source for both?** three can run TSL on `WebGLRenderer` too (`WebGLNodesHandler`), and brushwork and the film drawn
that way match the GLSL exactly. The GLSL stays on WebGL all the same: TSL needs three's WebGPU code, 187 KB gzipped,
against 6 KB for the styles today, and every visitor to a painted room would download it. Brushwork on the high tier also
took 29 ms a frame that way against 25 (mid and low were the same). WebGPU being the default since 2026-12-31 doesn't
change that yet: those left on WebGL are the older phones and in-app browsers, which the download and the slower strokes
would hurt most. So both sources stay, and a change to a pass is made twice. Drop the GLSL when few visitors are left on
WebGL (problem reports name the renderer), or when keeping the two in step costs more than it saves.

### The face mask

Two or three soft ellipses (face, eyes, mouth) from points the page already projects (`avatar.eyesInPage()` and the
mouth's equivalent), passed as uniforms; no extra render pass. Passes scale radius, dot size and line weight by it. It
follows orbit, framing and gaze, and fades out when the head is turned away (orbit) where an ellipse means nothing.

### Temporal stability

- Screen-fixed paper, canvas and dot grids; noise from textures with fixed seeds.
- Smooth the structure tensor before using it, and blend flat areas to round strokes (low anisotropy), so direction
  can't flip from frame to frame.
- Soft steps (a ramp, not a threshold) for bands, lines and palettes.
- No frame history in the first version (it ghosts on lips and blinks). If `oil` still shimmers on the beard, add a
  clamped blend with the last frame outside the face mask.
- Measure each style with the flicker number used for hair ([likeness tests](../art/likeness-tests.md)) on a clay head, a
  slow orbit and speech: no more than about 1.5 times the unstyled picture.

### Tiers and resolution

The filter runs at a fraction of the canvas size and is scaled up, with the face mask sharpening it back from the
original: high 1x (cheap styles) or 0.75x, mid 0.66x, low 0.5x. Targets for added GPU time: 3 ms on phones, 4 ms mid,
6 ms high. A style may declare a tier unsupported (`impasto` on low): asked for there, he says he can't on this device.

### Frame-time guard

Like [cloth's](../art/cloth.md#the-frame-time-guard). Note the frame rate before the style; if the 120-frame average
after it falls below 45 fps and more than 15 % below that, step down: full, then the lite version (fewer samples, half
size), then colour grade only, then off with a short note. The automatic quality tier waits while the style steps, so the
style is given up before shadows or skin. Choosing the style again retries. A 30 fps power saver keeps it, as with the
tier rule. To be tested on a real phone (owyn-55k).

### Transitions

Fade `k` from 0 to 1 mixes original and styled picture; style to style goes through the original (out, then in), so only
one style runs at a time. Shaders are compiled (`compileAsync`) before the fade starts. Duration and easing are those of
the room and outfit fades (owyn-dp4). Room changes keep the fade's order: room out, room in, then the new default style.

### With the lighting and the rooms

- Styles work on the finished picture, so the [camera-lit environment](client.md#camera-look-at-srccamera) still lights
  him; grades keep its colour (monochrome styles naturally drop it), and soft bands stop its slow drift from popping.
- **Per-room default:** a room may name a style (`oil` for the Rembrandt corner, `portrait` for the royal portrait), as
  it names its clothes. Rooms stay plain until Owyn approves a style as their default. A style asked for by voice or set
  in the menu wins over the room's and stays across room changes.
- Lighting is not changed by a style at first; if `oil` needs more chiaroscuro, it goes into the room's scene preset.
- Not affected: the camera picture sent for "what do you see?" (taken from the video, not the canvas), icons and link
  previews, and the realism and likeness checks (style off).

## Voice commands and settings

Matched on the whole utterance by the server, as in [voice-commands.md](voice-commands.md). `rembrandt` alone stays the
room.

| Say (examples; the whole list is `config/styles.json`) | Does |
| --- | --- |
| "paint me like Rembrandt", "oil painting" | `oil` |
| "old master style" | `oldmaster` |
| "black and white film", "silent movie" | `silent` |
| "make it a comic", "cartoon style" | `comic` |
| "sketch me", "charcoal drawing" | `sketch` |
| "paint me in watercolour" | `watercolour` |
| "enter the matrix", "take the red pill" | `matrix` |
| "state portrait", "court painting" | `portrait` |
| "ink and wash" | `ink` |
| "pop art" | `popart` |
| "make it vhs", "old tv" | `vhs` |
| "pixel art" | `pixel` |
| "next style", "another style" | the next in the registry |
| "normal style", "no style", "take the blue pill" | style off, for the room too |
| "back to normal" | as today, and back to the room's default style |

- The change is `{style: id}` in `ui.command scene`; the page reports the style in the `scene` message (both additive, so
  no protocol bump), and the server takes "next" and "already like that" from it. Names come from the style registry,
  as room names do from `rooms.json`.
- **Help:** styles join the "my look" group with two examples, from the same registry as the rest of the list.
- **Lasts** for the page view, like the other looks. **Kiosk:** by voice only with `?kioskscenes=1`, and `?style=` in the
  kiosk address works as any setting.
- **Settings** (`src/settings/registry.ts`, when built): `style` (auto, off or an id; `?style=`; live; public, View
  group), `stylestrength` (0-1, the mix; live), and the style's own params under Advanced only where tuning needs them.
  "Auto" is the room's default.
- **Reduced motion:** grain, flicker, weave, tape noise, iris transitions and held frames are off; still styles are
  unchanged; the plain cross-fade stays.
- His lines are short and fixed ("Hold still, I'm painting."); the model decides nothing.

## Plan

Effort is an agent's working time, roughly, with headless checks but without Owyn's review or a phone test.

| Phase | What | Effort | Why here |
| --- | --- | --- | --- |
| 0 | Stack, registry, face mask, guard, fade, voice and settings, with a grade-only test style | 2-3 h | Everything else needs it; measures the copy-back cost on a phone |
| 1 | **Rembrandt oil** (owyn-wkk.8) | 3-5 h plus tuning rounds | Owyn's first wish |
| 2a | 1920s silent film | 1 h | Cheapest, safe for likeness, proves switching |
| 2b | Comic | 2 h | Most different from oil; outlines reused later |
| 2c | Charcoal sketch | 2-3 h | Shares edges and paper with 2b and 2d |
| 2d | Watercolour | 2-3 h | Reuses the oil filter and paper |
| Later | `portrait`, then by Owyn's picks; `impasto` and `clay` last | 1-4 h each | |

Each style is done when: clay stills and a talking clip per tier for Owyn's review, flicker and frame time measured, the
reduced version tried, credits added and this page updated. Textured pictures are Owyn's to look at, never an agent's.

## Questions put to Owyn

Answered 2026-12-31 (owyn-wkk.82): the catalogue and the order of the plan are right; add a Matrix view; paint the
Rembrandt corner and the royal portrait by default. Question 1 is not answered: it is a setting, and the review shows
both. The others stand.


1. Is Rembrandt "brushy and dramatic" (visible strokes) or "old master smooth" (glaze and light, strokes barely seen)?
2. Which three or four after Rembrandt? Proposed: silent film, comic, charcoal, watercolour.
3. Should the Rembrandt corner and royal portrait use a style by default for visitors, or only when asked?
4. How far may likeness bend for the fun styles (pixel art, stained glass)?
5. Should the kiosk or installation drift between styles when nobody is there?
6. Claymation: worth its own effort?

## References and licences

Methods are to be implemented here from the descriptions; **no code from these is copied** unless its row allows it and
[CREDITS](../CREDITS.md) says so. Links are also in CREDITS under "Reference only".

| Source | By | Licence / terms |
| --- | --- | --- |
| [Image and Video Abstraction by Anisotropic Kuwahara Filtering](https://www.kyprianidis.com/p/pg2009/) (2009) | Kyprianidis, Kang, Döllner | Paper; the authors' [code](https://github.com/jkyprian/gpuakf) is GPL-3.0: not to be copied |
| [Anisotropic Kuwahara Filtering with Polynomial Weighting Functions](https://www.kyprianidis.com/p/tpcg2010/) (2010) | Kyprianidis, Semmo, Kang, Döllner | Paper; [code](https://github.com/jkyprian/polyakf) GPL-3.0: not to be copied |
| [On Crafting Painterly Shaders](https://blog.maximeheckel.com/posts/on-crafting-painterly-shaders/) (2024) | Maxime Heckel | Article; no licence stated for its code: read only |
| [Kuwahara effect](https://github.com/pmndrs/react-postprocessing/blob/master/src/effects/Kuwahara.tsx) | pmndrs contributors | MIT; may be adapted with notice |
| [Interactive watercolor rendering](https://artis.inrialpes.fr/Publications/2006/BKTS06/watercolor.pdf) (2006) | Bousseau, Kaplan, Thollot, Sillion | Paper |
| [XDoG](https://www.kyprianidis.com/p/cag2012/) (2012) | Winnemöller, Kyprianidis, Olsen | Paper |
| [Real-time hatching](https://hhoppe.com/proj/hatching/) (2001) | Praun, Hoppe, Webb, Finkelstein | Paper |
| [Stylized rendering techniques for scalable real-time 3D animation](https://doi.org/10.1145/340916.340918) (2000) | Lake, Marshall, Harris, Blackstein | Paper |
| [Painterly rendering with curved brush strokes](https://mrl.cs.nyu.edu/publications/painterly98/) (1998) | Aaron Hertzmann | Paper |
| [Paint by numbers](https://doi.org/10.1145/97879.97902) (1990) | Paul Haeberli | Paper |
| [Weighted Voronoi stippling](https://doi.org/10.1145/508530.508537) (2002) | Adrian Secord | Paper |
| [A cellular texture basis function](https://doi.org/10.1145/237170.237267) (1996) | Steven Worley | Paper |
| Ordered dithering (1973) | B. E. Bayer | Published method |
| [three.js](https://threejs.org) passes, shaders and TSL nodes | three.js authors | MIT |
| [pmndrs/postprocessing](https://github.com/pmndrs/postprocessing) | Raoul van Rüschen and contributors | Zlib; compared, not proposed |

Shadertoy code is by default CC BY-NC-SA: don't copy from it. Painting references for review are public-domain works
from [The Met's Open Access](https://www.metmuseum.org/about-the-met/policies-and-documents/open-access) (CC0), kept on the
share, not in git.
