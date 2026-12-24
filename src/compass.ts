// A small top-view wind compass (the View > Wind from dial and the wind HUD, src/windviz.ts).
/** Top-view compass SVG: the viewer at the bottom, the arrow blowing from `fromDeg` toward the centre. */
export function compassSvg(fromDeg: number, size = 28) {
  return `<svg viewBox="-10 -10 20 20" width="${size}" height="${size}" aria-hidden="true"><circle r="9" fill="none" stroke="currentColor" stroke-opacity="0.5"/><g transform="rotate(${-fromDeg})"><path d="M0 8 L0 -5 M-3 -2 L0 -6 L3 -2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></g><circle cy="8" r="1" fill="currentColor" opacity="0.5"/></svg>`;
}
