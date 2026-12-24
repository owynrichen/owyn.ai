/*
 * The procedural wind field shared by the hair cards (src/hair.ts) and the beard shells (src/beard.ts), owyn-9ah.46.
 * No state: a few travelling sines over mesh-space position and time. Gusts are coherent over ~5-20 cm and travel
 * with the wind, so neighbouring strands move together; `phase` (per card) adds a small flutter of its own.
 * hairWind.xyz is the displacement at full weight (mesh space, m), hairWind.w the gustiness; hairTime in seconds.
 */
export const WIND_GLSL = `
uniform vec4 hairWind;
uniform float hairTime;
// gust factor around 1 (0 = lull, up to ~2), and a sideways flutter in [-1, 1]
vec2 hairWindField(vec3 p, vec3 dir, float phase) {
  float t = hairTime;
  float s = dot(p, dir) * 14.0;                 // along the wind: gusts travel downwind
  float q = dot(p, vec3(9.0, 13.0, 7.0));       // across it: fronts are not flat
  float n = 0.5 * sin(s - 1.3 * t + 0.6 * sin(0.21 * t))
          + 0.3 * sin(2.1 * s - 2.9 * t + 0.8 * q)
          + 0.2 * sin(4.3 * s - 6.1 * t + 1.7 * q);
  float slow = 0.5 + 0.5 * sin(0.9 * t + 0.4 * q);   // 0.1-0.2 Hz swell under the gusts
  float g = max(0.0, 1.0 + hairWind.w * (1.2 * n + 0.6 * (slow - 0.5)));
  float fl = sin(7.0 * t + 6.2832 * phase + 3.0 * s) * (0.15 + 0.35 * hairWind.w);
  return vec2(g, fl);
}
`;
