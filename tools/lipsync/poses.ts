// Clay sheet of single keys or mixes in the client (?clay=skin: the hair and eye textures are synthetic; never photo
// textures), one row per head, framed on the face. Weights go through src/facerig.ts as in use.
// Usage: npx tsx tools/lipsync/poses.ts <http://dev-server> <head,head> <out.png> "browInnerUp" "browInnerUp=.6 browDownLeft=.6" ...
//   a pose may also be an expression's id at a strength, as in "warm*0.7"; --yaw <deg>, --query <extra url query>, --zoom <n>,
//   --pulls <json>: one more row, the last head with these changes to its keys (Face pulls)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { PNG } from 'pngjs';
import { findExpression } from '../../src/expressions.ts';
import { findChrome } from './audio.ts';

const argv = process.argv.slice(2);
const opt = (k: string, d: string) => {
  const i = argv.indexOf(k);
  return i < 0 ? d : argv.splice(i, 2)[1]!;
};
const [yaw, query, zoom] = [Number(opt('--yaw', '0')), opt('--query', ''), Number(opt('--zoom', '1'))];
const pulls = opt('--pulls', '');
const [url, heads, out, ...specs] = argv as [string, string, string, ...string[]];

function poseOf(spec: string): Record<string, number> {
  const [id, k] = spec.split('*');
  const e = findExpression(id!);
  if (e) return Object.fromEntries(Object.entries(e.weights).map(([key, w]) => [key, w * Number(k ?? 1)]));
  return Object.fromEntries(spec.split(/\s+/).filter(Boolean).flatMap((p) => {
    const [key, v] = p.split('=') as [string, string?];
    // "browDown" = both sides
    return (/^(brow(Down|OuterUp)|eye\w+|cheekSquint|mouth(Smile|Frown|Press|Dimple|Stretch|UpperUp|LowerDown)|noseSneer)$/.test(key) ? [`${key}Left`, `${key}Right`] : [key]).map((x) => [x, Number(v ?? 1)]);
  }));
}

const [W, H] = [420, 520];
const PER = 6;
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: findChrome(), args: ['--use-angle=metal', '--enable-gpu'] });
const rows: PNG[][] = [];
try {
  const list = heads.split(',').map((head) => ({ head, changed: false }));
  if (pulls) list.push({ head: list.at(-1)!.head, changed: true });
  for (const { head, changed } of list) {
    const context = await browser.newContext({ viewport: { width: W, height: H } });
    if (changed) await context.addInitScript((s) => localStorage.setItem('owyn:facepulls', s), JSON.stringify({ v: 1, heads: { [head]: JSON.parse(readFileSync(pulls, 'utf8')).pulls } }));
    const page = await context.newPage();
    const logged: string[] = [];
    page.on('console', (m) => logged.push(m.text()));
    page.on('pageerror', (e) => logged.push(String(e)));
    await page.route('**/api/models', (r) => r.abort()); // the page's own server may not list a candidate head
    await page.goto(`${url}/?clay=skin&body=0&renderer=webgl&debug=1&expr=off&windviz=0&tier=high&head=${head}&${query}`);
    await page.addStyleTag({ content: 'body * { visibility: hidden !important } canvas.avatar-canvas, #pose-label { visibility: visible !important } #pose-label { position: fixed; left: 8px; top: 6px; font: 13px sans-serif; color: #fff; z-index: 99 }' });
    for (let i = 0; i < 200 && !logged.some((l) => l.includes(`${head}.glb loaded`)); i++) await page.waitForTimeout(100);
    if (!logged.some((l) => l.includes(`${head}.glb loaded`))) throw new Error(`${head} not loaded: ${logged.join('\n')}`);
    await page.evaluate(() => document.body.appendChild(Object.assign(document.createElement('div'), { id: 'pose-label' })));
    await page.waitForTimeout(1200);
    const row: PNG[] = [];
    for (const spec of ['', ...specs]) {
      await page.evaluate(([w, t, y, z]) => {
        const win = window as never as { __owynPose(w: Record<string, number>, view?: { yaw: number; zoom: number }): void };
        win.__owynPose(w, { yaw: y, zoom: z });
        document.getElementById('pose-label')!.textContent = t;
      }, [poseOf(spec), `${spec || 'rest'} · ${head}${changed ? ' + pulls' : ''}`, yaw, zoom] as const);
      await page.waitForTimeout(150);
      row.push(PNG.sync.read(await page.screenshot()));
    }
    rows.push(row);
    for (const l of logged) if (/error|warn/i.test(l) && !/api\/|WebSocket|404|500|502/.test(l)) console.log(l.slice(0, 300));
    await context.close();
  }
} finally {
  await browser.close();
}
const n = rows[0]!.length, lines = Math.ceil(n / PER);
const sheet = new PNG({ width: Math.min(n, PER) * W, height: lines * rows.length * H });
rows.forEach((row, r) => row.forEach((s, i) => PNG.bitblt(s, sheet, 0, 0, W, H, (i % PER) * W, (Math.floor(i / PER) * rows.length + r) * H)));
mkdirSync(dirname(out) || '.', { recursive: true });
writeFileSync(out, PNG.sync.write(sheet));
console.log(out);
