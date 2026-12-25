// Headless check of the debug wind visual (src/windviz.ts) against a running server (built client):
//   npx tsx scripts/check-wind.ts [http://127.0.0.1:3000] [--shot <prefix>]
// 1. Plain page: no wind visual or HUD. 2. ?debug=1&wind=fan&clay=1: the fan and streamlines are in the scene, the
// HUD reads the fan preset, and the blades and lines move between frames. 3. Moving a slider while Wind is Off
// switches it to Custom. 4. Wind and springs are fixed in the room: the real GLSL, run on the GPU (transform feedback)
// with the model turned and quantised, moves the same world points the same way; and ?clay=skin&wind=fan&orbit=1
// turned 90 degrees renders without shader errors (--shot saves before/after). Screenshots are clay only (privacy).
import { chromium } from 'playwright-core';
import * as THREE from 'three';
import { HAIR_SPRING_GLSL } from '../src/hair';
import { WIND_GLSL } from '../src/wind';

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('http')) ?? 'http://127.0.0.1:3000';
const shot = args.includes('--shot') ? args[args.indexOf('--shot') + 1] : null;
const fail = (msg: string) => {
  console.error('FAIL:', msg);
  process.exitCode = 1;
};
const ok = (msg: string) => console.log('ok:', msg);
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--use-gl=angle', '--enable-unsafe-swiftshader'],
});
type Probe = { visible: boolean; spin: number; gust: number; sample: number[]; blade: number[] };
const probe = (page: import('playwright-core').Page) => page.evaluate(() => (window as unknown as { __owynWind?: { probe(): Probe } }).__owynWind?.probe() ?? null);

{
  const page = await browser.newPage();
  await page.goto(`${base}/?clay=1&wind=fan`);
  await page.waitForTimeout(3000);
  if (await probe(page)) fail('wind visual created without debug/windviz');
  else ok('no wind visual by default');
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${base}/?debug=1&wind=fan&clay=1`);
  await page.waitForFunction(() => !!(window as unknown as { __owynWind?: unknown }).__owynWind, null, { timeout: 60000 });
  await page.waitForTimeout(2500);
  const a = await probe(page);
  await page.waitForTimeout(600);
  const b = await probe(page);
  if (!a?.visible) fail('wind visual not visible with ?debug=1');
  else ok('fan + streamlines in the scene');
  if (a && b && b.spin > a.spin && JSON.stringify(a.blade) !== JSON.stringify(b.blade)) ok(`fan spins (${a.spin.toFixed(2)} -> ${b.spin.toFixed(2)} rad)`);
  else fail('fan did not spin');
  if (a && b && JSON.stringify(a.sample) !== JSON.stringify(b.sample)) ok('streamlines move');
  else fail('streamlines did not move');
  const hud = await page.textContent('.windviz-hud');
  if (hud?.includes('wind 0.70') && hud.includes('from 0°')) ok(`HUD: ${hud}`);
  else fail(`HUD text: ${hud}`);
  const inScene = await page.evaluate(() => (window as unknown as { __owynWind: { object: { parent: unknown } } }).__owynWind.object.parent !== null);
  if (!inScene) fail('lines not in the scene');
  if (shot) {
    await page.screenshot({ path: `${shot}-wind.png` });
    await page.evaluate(() => (window as unknown as { __owynSettings: { set(k: string, v: unknown): void } }).__owynSettings.set('winddir', 90));
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${shot}-wind90.png` });
  }
  if (errors.length) fail(`page errors: ${errors.join('; ')}`);
  await page.close();
}
{
  const page = await browser.newPage();
  await page.goto(`${base}/?debug=1&clay=1`);
  await page.waitForFunction(() => !!(window as unknown as { __owynSettings?: unknown }).__owynSettings, null, { timeout: 30000 }).catch(() => null);
  const r = await page.evaluate(() => {
    const s = (window as unknown as { __owynSettings?: { set(k: string, v: unknown): void; str(k: string): string | null } }).__owynSettings;
    if (!s) return 'no __owynSettings';
    s.set('windstrength', 0.9);
    return s.str('wind');
  });
  if (r === 'custom') ok('a slider moved while Off switches Wind to Custom');
  else fail(`wind after slider: ${r}`);
  await page.close();
}
{
  const page = await browser.newPage();
  const turns = [0, 90, 180].map((deg) =>
    new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(deg ? 0.2 : 0, (deg * Math.PI) / 180, 0, 'YXZ')).scale(new THREE.Vector3(0.13, 0.13, 0.13)).setPosition(0.01, 0.02, -0.01),
  );
  // the same world points and normals, expressed in each turned model's object space
  const world = [[0, 0.25, 0.05], [0.09, 0.18, 0], [-0.07, 0.2, 0.08], [0.02, 0.1, -0.1]].map((p) => new THREE.Vector3(...p));
  const cases = turns.map((m) => {
    const inv = m.clone().invert();
    const rot = new THREE.Matrix3().setFromMatrix4(m).transpose();
    return { model: m.toArray(), verts: world.flatMap((w) => [...w.clone().applyMatrix4(inv).toArray(), ...w.clone().normalize().applyMatrix3(rot).normalize().toArray()]) };
  });
  const out = await page.evaluate(
    ({ glsl, cases, n }) => {
      const gl = document.createElement('canvas').getContext('webgl2')!;
      const prog = gl.createProgram()!;
      for (const [type, src] of [
        [gl.VERTEX_SHADER, `#version 300 es
in vec3 p;
in vec3 n;
uniform mat4 model;
${glsl}
out vec3 card;
out vec3 skin;
out vec3 spring;
void main() {
  HairWindFrame f = hairWindFrame(model, p, n);
  card = mat3(model) * hairCardWind(f, 1.0, 1.0, 0.3);
  skin = mat3(model) * hairSkinWind(f, 0.4, 0.003);
  spring = mat3(model) * hairSpringOffset(f, 1.0);
}`],
        [gl.FRAGMENT_SHADER, '#version 300 es\nprecision mediump float;\nout vec4 c;\nvoid main() { c = vec4(0.0); }'],
      ] as const) {
        const s = gl.createShader(type)!;
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return gl.getShaderInfoLog(s)!;
        gl.attachShader(prog, s);
      }
      gl.transformFeedbackVaryings(prog, ['card', 'skin', 'spring'], gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return gl.getProgramInfoLog(prog)!;
      gl.useProgram(prog);
      gl.uniform4f(gl.getUniformLocation(prog, 'hairWind'), -0.0056, 0, 0, 0.7);
      gl.uniform1f(gl.getUniformLocation(prog, 'hairTime'), 12.3);
      // springs: points around the world points, 3 mm of lag
      gl.uniform3fv(gl.getUniformLocation(prog, 'hairCentre'), [0, 0.27, 0.02, 0, 0.2, 0.1, 0.1, 0.18, 0, -0.1, 0.18, 0, 0, 0.18, -0.1, 0, 0.08, 0.08]);
      gl.uniform3fv(gl.getUniformLocation(prog, 'hairBend'), Array.from({ length: 6 }, () => [0.002, -0.001, 0.002]).flat());
      return cases.map((c) => {
        gl.uniformMatrix4fv(gl.getUniformLocation(prog, 'model'), false, c.model);
        gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(c.verts), gl.STATIC_DRAW);
        for (const [i, name] of ['p', 'n'].entries()) {
          const loc = gl.getAttribLocation(prog, name);
          gl.enableVertexAttribArray(loc);
          gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 24, 12 * i);
        }
        const res = new Float32Array(9 * n);
        const tf = gl.createBuffer();
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, tf);
        gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, res.byteLength, gl.STATIC_READ);
        gl.enable(gl.RASTERIZER_DISCARD);
        gl.beginTransformFeedback(gl.POINTS);
        gl.drawArrays(gl.POINTS, 0, n);
        gl.endTransformFeedback();
        gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, res);
        gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null);
        return Array.from(res);
      });
    },
    { glsl: WIND_GLSL + HAIR_SPRING_GLSL, cases, n: world.length },
  );
  if (typeof out === 'string') fail(`wind GLSL: ${out}`);
  else {
    const max = Math.max(...out[0]!.map(Math.abs));
    const diff = Math.max(...out.slice(1).flatMap((o) => o.map((v, i) => Math.abs(v - out[0]![i]!))));
    const mm = (v: number) => (v * 1000).toFixed(4);
    const sway = Math.max(...out[0]!.filter((_, i) => i % 9 >= 6).map(Math.abs));
    if (sway > 0.001 && sway < 0.005 && max > 0.001 && diff < 1e-6) ok(`GPU: turned 90/180 deg, same world displacement (up to ${mm(max)} mm, spring ${mm(sway)} mm, differs by ${mm(diff)} mm)`);
    else fail(`GPU wind moved with the head: max ${mm(max)} mm, differs by ${mm(diff)} mm`);
  }
  await page.close();
}
{
  const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && /shader|WebGL/i.test(m.text()) && errors.push(m.text()));
  await page.goto(`${base}/?debug=1&clay=skin&wind=fan&orbit=1`);
  await page.waitForFunction(() => !!(window as unknown as { __owynWind?: unknown }).__owynWind, null, { timeout: 60000 });
  await page.waitForTimeout(5000);
  const fanRing = async () => (await page.evaluate(() => Array.from((window as unknown as { __owynWind: { object: { geometry: { attributes: { position: { array: Float32Array } } } } } }).__owynWind.object.geometry.attributes.position.array.slice(0, 3))));
  const before = await fanRing();
  if (shot) await page.screenshot({ path: `${shot}-yaw0.png` });
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight'); // 6 x 15 deg
  await page.waitForTimeout(1500);
  if (shot) await page.screenshot({ path: `${shot}-yaw90.png` });
  const after = await fanRing();
  if (Math.hypot(...before.map((v, i) => v - after[i]!)) < 1e-6) ok('the fan stays put as the head turns 90 degrees');
  else fail(`fan moved with the head: ${before} -> ${after}`);
  if (errors.length) fail(`errors: ${errors.join('; ').slice(0, 600)}`);
  else ok('clay=skin hair renders turned 90 degrees without shader errors');
  await page.close();
}
await browser.close();
