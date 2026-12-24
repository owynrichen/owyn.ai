// Perspective fit of an already posed world-space box. Zoom 2 is the closest complete-head view.
export function orbitFrame(min, max, fovDegrees, aspect, zoom) {
  if (!(zoom > 0) || !Number.isFinite(zoom) || !(aspect > 0)) throw new Error('Invalid zoom or aspect');
  const centre = min.map((v, i) => (v + max[i]) / 2);
  const tanV = Math.tan(fovDegrees * Math.PI / 360);
  const halfH = (max[1] - min[1]) / 2;
  const halfW = (max[0] - min[0]) / 2;
  const fit = Math.max(halfH / tanV, halfW / (tanV * aspect));
  const padding = 1.12 * (1 + 0.4 * (2 / Math.min(zoom, 2) - 1));
  return { centre, z: max[2] + fit * padding };
}
