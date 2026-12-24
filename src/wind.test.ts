import { describe, expect, it } from 'vitest';
import { WIND_FIELD_GLSL, WIND_GLSL, windDirWorld, windField } from './wind';

type V = { x: number; y: number; z: number };
// Runs the GLSL hairWindField body as JS (a literal transliteration of its few constructs), so the CPU copy can't drift
function glslField(p: V, dir: V, phase: number, t: number, w: number): [number, number] {
  const body = WIND_FIELD_GLSL.slice(WIND_FIELD_GLSL.indexOf('{', WIND_FIELD_GLSL.indexOf('hairWindField')) + 1, WIND_FIELD_GLSL.lastIndexOf('}'))
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\bfloat\b/g, 'const')
    .replace(/vec3\(([^)]*)\)/g, '[$1]')
    .replace(/return vec2\(([^)]*)\)/, 'return [$1]')
    .replace(/\b(sin|max)\(/g, 'Math.$1(')
    .replace(/hairWind\.w/g, 'w');
  const dot = (a: V | number[], b: V | number[]) => {
    const A = Array.isArray(a) ? a : [a.x, a.y, a.z];
    const B = Array.isArray(b) ? b : [b.x, b.y, b.z];
    return A[0]! * B[0]! + A[1]! * B[1]! + A[2]! * B[2]!;
  };
  return new Function('p', 'dir', 'phase', 'hairTime', 'w', 'dot', body)(p, dir, phase, t, w, dot);
}

describe('wind field', () => {
  it('the CPU copy matches the shader function', () => {
    let n = 0;
    for (const t of [0, 1.7, 42.3, 599.9])
      for (const gust of [0, 0.1, 0.7, 1])
        for (const p of [{ x: 0, y: 0, z: 0 }, { x: 0.05, y: 0.1, z: -0.03 }, { x: -0.12, y: 0.02, z: 0.2 }])
          for (const dirDeg of [0, 35, -120]) {
            const d = windDirWorld(dirDeg);
            const a = windField(p, d, 0.3, t, gust);
            const b = glslField(p, d, 0.3, t, gust);
            expect(a[0]).toBeCloseTo(b[0], 10);
            expect(a[1]).toBeCloseTo(b[1], 10);
            n++;
          }
    expect(n).toBe(144);
  });
  it('the shaders sample the field at the world position, along the world wind', () => {
    // the GLSL helper is run on a GPU with the head turned by scripts/check-wind.ts
    expect(WIND_GLSL).toContain('f.pos = (model * vec4(p, 1.0)).xyz;');
    expect(WIND_GLSL).toContain('f.dir = hairWind.xyz / max(f.amp, 1e-9);');
    expect(WIND_GLSL.match(/hairWindField\(f\.pos, f\.dir,/g)).toHaveLength(2);
  });
  it('gust 0 is a steady push; direction 0 blows away from the viewer (-z)', () => {
    expect(windField({ x: 0.1, y: 0, z: 0 }, windDirWorld(0), 0, 12, 0)[0]).toBe(1);
    const d = windDirWorld(0);
    expect([d.x, d.z]).toEqual([-0, -1]);
    expect(windDirWorld(90).x).toBeCloseTo(-1);
  });
});
