// Contact sheet of eye and brow close-ups with clay skin and the client's own hair, lashes and eyes (safe to view: the
// skin's photo texture is never drawn). Rows are views, columns poses.
// Usage: npx tsx tools/likeness/brow-shots.ts --glb public/models/<id>.glb --out <file.png> [--poses rest,blink]
//   [--views front,q34,side,close] [--tier high] [--shading v2|site] [--look browLength:1.2] [--size 520x300] [--port 7203]
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { PNG } from 'pngjs';
import { createServer } from 'vite';
import { findChrome } from '../lipsync/audio.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1]! : d);
const both = (k: string, v: number) => ({ [`${k}Left`]: v, [`${k}Right`]: v });
const POSES: Record<string, Record<string, number>> = {
  rest: {}, blink: both('eyeBlink', 1), half: both('eyeBlink', 0.5), squint: both('eyeSquint', 1), wide: both('eyeWide', 1),
  raise: { browInnerUp: 1, ...both('browOuterUp', 1) }, inner: { browInnerUp: 1 }, frown: both('browDown', 1),
  smile: { ...both('mouthSmile', 1), ...both('cheekSquint', 1) },
};
// target (m from the midpoint between the eyes: x to his left, y up), yaw and pitch (degrees), width of the frame (m)
const VIEWS: Record<string, { at: [number, number]; yaw: number; pitch: number; w: number }> = {
  front: { at: [0, 0.006], yaw: 0, pitch: 0, w: 0.13 }, q34: { at: [0.012, 0.006], yaw: 35, pitch: 0, w: 0.115 },
  side: { at: [0.03, 0.004], yaw: 80, pitch: 0, w: 0.075 }, close: { at: [0.031, 0.006], yaw: 0, pitch: 0, w: 0.06 },
  above: { at: [0.031, 0.004], yaw: 15, pitch: 35, w: 0.06 },
};
const poses = opt('poses', 'rest,raise,frown,blink').split(','), views = opt('views', 'front,q34,close').split(',');
const [w, h] = opt('size', '520x300').split('x').map(Number) as [number, number];
const glb = opt('glb', 'public/models/head.glb');

const server = await createServer({
  configFile: false, logLevel: 'error', server: { port: Number(opt('port', '7203')), strictPort: true, host: '127.0.0.1' },
  plugins: [{ name: 'glb', configureServer: (s) => void s.middlewares.use('/__glb', (_q, res) => res.end(fs.readFileSync(glb))) }],
});
await server.listen();
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'] });
try {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || /THREE/.test(m.text())) console.error(m.text().slice(0, 2000)); });
  page.on('pageerror', (e) => console.error(e.message));
  await page.goto(`http://127.0.0.1:${opt('port', '7203')}/tools/likeness/render.html?shading=${opt('shading', 'v2')}&tier=${opt('tier', 'high')}&look=${opt('look', '')}`);
  await page.waitForFunction(() => (window as any).likeness?.ready);
  await page.evaluate(() => (window as any).likeness.load('/__glb'));
  const eye: number[] = await page.evaluate(() => (window as any).likeness.eyes());
  const sheet = new PNG({ width: poses.length * w, height: views.length * h });
  for (const [j, name] of views.entries()) {
    const { at, yaw, pitch, w: wide } = VIEWS[name]!, d = 0.6;
    const a = (yaw * Math.PI) / 180, e = (pitch * Math.PI) / 180;
    const fwd = [-Math.sin(a) * Math.cos(e), -Math.sin(e), -Math.cos(a) * Math.cos(e)], right = [Math.cos(a), 0, -Math.sin(a)];
    const down = [fwd[1]! * right[2]! - fwd[2]! * right[1]!, fwd[2]! * right[0]! - fwd[0]! * right[2]!, fwd[0]! * right[1]! - fwd[1]! * right[0]!];
    const C = [eye[0]! + at[0], eye[1]! + at[1], eye[2]! + 0.012].map((x, i) => x - d * fwd[i]!);
    const R = [right, down, fwd], t = R.map((r) => -(r[0]! * C[0]! + r[1]! * C[1]! + r[2]! * C[2]!));
    for (const [i, p] of poses.entries()) {
      const url: string = await page.evaluate((v) => (window as any).likeness.render(v), { w, h, fullW: w, fullH: h, offX: 0, offY: 0, fy: (w * d) / wide, R, t, clayHair: true, morphs: POSES[p] });
      PNG.bitblt(PNG.sync.read(Buffer.from(url.split(',')[1]!, 'base64')), sheet, 0, 0, w, h, i * w, j * h);
    }
  }
  fs.writeFileSync(opt('out', 'brows.png'), PNG.sync.write(sheet));
  console.log(`${opt('out', 'brows.png')}: ${poses.join(' ')} x ${views.join(' ')}`);
} finally {
  await browser.close();
  await server.close();
}
