// Orbit review shots of a head in the client (?orbit=1): one PNG per view (yaw/pitch in degrees, set by dragging),
// automatically framed around the whole head. Use clay=skin (procedural eyes and hair on an untextured head) or clay=1 for shots an AI
// will look at; never photo- or scan-textured views.
// Usage: node tools/likeness/orbit.mjs --base http://localhost:5391 --out <dir> --head head-owyn-b1 [--q clay=skin]
//        [--zoom 1.6] [--views front:0:0,side:90:0,below:20:-35,...]
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf('--' + k);
  return i < 0 ? d : args[i + 1];
};
const base = opt('base', 'http://localhost:5391');
const out = opt('out', '.');
const head = opt('head', 'head');
const q = opt('q', 'clay=skin');
const zoom = Number(opt('zoom', '1'));
if (!(zoom > 0) || !Number.isFinite(zoom)) throw new Error('--zoom must be a positive number');
const views = opt('views', 'front:0:0,q34:35:0,side:90:0,back34:145:0,below:20:-35,below-side:70:-30')
  .split(',').map((v) => v.split(':')).map(([n, y, p]) => ({ n, yaw: Number(y), pitch: Number(p) }));
const [vw, vh] = opt('viewport', '900x900').split('x').map(Number);
const chrome = process.env.OWYN_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  executablePath: chrome,
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--use-angle=metal'],
});
const page = await browser.newPage({ viewport: { width: vw, height: vh } });
await page.goto(`${base}/?head=${encodeURIComponent(head)}&orbit=1&renderer=webgl&body=0&${q}&scenedebug=1`);
await page.waitForTimeout(Number(opt('settle', '12000')));
await page.waitForFunction(() => window.__owynView?.().head && window.__owynScene, null, { timeout: 30000 });
await page.evaluate(() => window.__owynScene.setPanel(false)); // use its scene/camera, never its visible gizmos
await page.addStyleTag({ content: '* { visibility: hidden !important } canvas { visibility: visible !important }' });
const s = (Math.PI * 1.5) / Math.max(320, vw); // radians per px (src/avatar.ts orbit drag)
const canvas = await page.$('canvas');
const box = await canvas.boundingBox();
const cx = box.x + box.width / 2;
const cy = box.y + box.height / 2;
for (const v of views) {
  await page.keyboard.press('0'); // reset eases; dragging sooner would cancel it and accumulate poses
  await page.waitForFunction(() => {
    const v = window.__owynView();
    return !v.spin && Math.abs(v.yaw) < 0.001 && Math.abs(v.pitch) < 0.001 && Math.abs(v.zoom - 1) < 0.001;
  }, null, { timeout: 15000 });
  const dx = (v.yaw * Math.PI) / 180 / s;
  const dy = (v.pitch * Math.PI) / 180 / s; // negative pitch looks up from below
  await page.mouse.move(cx - dx / 2, cy - dy / 2);
  await page.mouse.down();
  await page.mouse.move(cx + dx / 2, cy + dy / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(1500);
  await page.evaluate((requested) => {
    const actual = window.__owynView();
    const yaw = requested.yaw * Math.PI / 180;
    const pitch = Math.max(-60, Math.min(60, requested.pitch)) * Math.PI / 180;
    if (Math.abs(actual.yaw - yaw) > 0.01 || Math.abs(actual.pitch - pitch) > 0.01) {
      throw new Error(`Orbit drag failed for ${requested.n}: yaw=${actual.yaw}, pitch=${actual.pitch}`);
    }
  }, v);
  await page.evaluate(async (zoom) => {
    const { scene, camera } = window.__owynScene.runtime.host;
    const head = scene.getObjectByName('head');
    if (!head) throw new Error('Loaded model has no head mesh');
    // The holder is the child of the neck pivot; include its visible hair, eyes and other meshes.
    let holder = head;
    while (holder.parent && holder.parent.parent !== scene) holder = holder.parent;
    if (!holder.parent) throw new Error('Cannot find head holder');
    scene.updateMatrixWorld(true);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    const vertex = camera.position.clone();
    const visit = (node) => {
      if (!node.visible) return;
      if (node.isMesh && node.geometry.attributes.position) {
        for (let i = 0; i < node.geometry.attributes.position.count; i++) {
          node.getVertexPosition(i, vertex).applyMatrix4(node.matrixWorld);
          for (let j = 0; j < 3; j++) {
            min[j] = Math.min(min[j], vertex.getComponent(j));
            max[j] = Math.max(max[j], vertex.getComponent(j));
          }
        }
      }
      node.children.forEach(visit);
    };
    visit(holder);
    if (!min.every(Number.isFinite) || !max.every(Number.isFinite)) throw new Error('Empty head bounds');
    const { orbitFrame } = await import('/tools/likeness/orbit-frame.mjs');
    const frame = orbitFrame(min, max, camera.fov, camera.aspect, zoom);
    camera.position.set(frame.centre[0], frame.centre[1], frame.z);
    camera.lookAt(...frame.centre);
    camera.updateProjectionMatrix();
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, zoom);
  await page.screenshot({ path: path.join(out, `${head}_${v.n}.png`) });
}
await browser.close();
console.log(views.map((v) => `${head}_${v.n}.png`).join(' '));
