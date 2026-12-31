// How the expression library (src/expressions.json) looks on a head. Clay only, never photo textures.
// Usage: npx tsx tools/lipsync/exprs.ts read <head.glb>[,<head.glb>] <outDir>
//     MediaPipe's reading of clay renders of each expression at full measured strength, against Owyn's recipes
//     (<outDir>/mediapipe.json; needs the python env of tools/lipsync/reference.py).
//     --pulls <json>: with these changes to the keys (Face pulls); renders to expr-<head>-pulls.
//     --hair: keep the (synthetic) hair, so MediaPipe has brows to read; the plain clay head gives it none.
//   npx tsx tools/lipsync/exprs.ts shots <http://dev-server> <head,head> <outDir>
//     In the client with ?clay=skin (dev server, heads in public/models): one strip per expression (rest, rising,
//     held, leaving; a row per head) and one video per head playing them all, at the strength used in conversation.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { PNG } from 'pngjs';
import { EXPRESSIONS_LIBRARY } from '../../src/expressions.ts';
import { faceRig, smileOf } from '../../src/facerig.ts';
import { findChrome } from './audio.ts';
import { renderFaces } from './face.ts';
import { readPulls } from './geom.ts';
import { CACHE, PYTHON, type Row } from './response.ts';

/** as the client applies them: cheeks with the smile, correctives (a head without those keys ignores them) */
const rigged = (weights: Record<string, number>) => {
  const w = { ...weights };
  faceRig(w, smileOf(w), true);
  return w;
};

const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'read') {
  const [heads, out] = args as [string, string];
  const hair = args.includes('--hair');
  const pulls = args.includes('--pulls') ? args[args.indexOf('--pulls') + 1]! : null;
  mkdirSync(out, { recursive: true });
  const report: Record<string, unknown> = {};
  for (const head of heads.split(',')) {
    const id = basename(head, '.glb');
    const dir = `${CACHE}/expr-${id}${pulls ? '-pulls' : ''}${hair ? '-hair' : ''}`;
    await renderFaces(head, [{}, ...EXPRESSIONS_LIBRARY.map((e) => rigged(e.weights))], dir, 8574, hair, pulls ? readPulls(pulls) : {});
    execFileSync(PYTHON, ['tools/lipsync/reference.py', dir, `${dir}.json`], { stdio: ['ignore', 'inherit', 'ignore'] });
    const rows = JSON.parse(readFileSync(`${dir}.json`, 'utf8')) as Row[];
    const rest = rows[0]!.bs;
    const table = EXPRESSIONS_LIBRARY.map((e, i) => {
      // the keys MediaPipe can read (never cheekSquint: added, not measured)
      const keys = Object.keys(e.weights).filter((k) => !e.added?.includes(k) && k in rest);
      const read = Object.fromEntries(keys.map((k) => [k, +(rows[i + 1]!.bs[k]! - rest[k]!).toFixed(2)]));
      const err = keys.reduce((s, k) => s + Math.abs(read[k]! - e.weights[k]!), 0) / keys.length;
      return { id: e.id, source: e.source, meanAbsErr: +err.toFixed(2), keys: Object.fromEntries(keys.map((k) => [k, { owyn: e.weights[k], head: read[k] }])) };
    });
    report[id] = table;
    console.log(id);
    for (const t of table) console.log(`  ${t.id.padEnd(12)} err ${t.meanAbsErr}  ${Object.entries(t.keys).filter(([, v]) => v.owyn! >= 0.15).map(([k, v]) => `${k} ${v.owyn}/${v.head}`).join(', ')}`);
  }
  writeFileSync(`${out}/mediapipe${hair ? '-hair' : ''}.json`, JSON.stringify(report, null, 1) + '\n');
} else if (cmd === 'shots') {
  const [url, heads, out] = args as [string, string, string];
  mkdirSync(out, { recursive: true });
  const [W, H] = [420, 520];
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({ executablePath: findChrome(), args: ['--use-angle=metal', '--enable-gpu'] });
  const strips = new Map<string, PNG[][]>();
  try {
    for (const head of heads.split(',')) {
      const tmp = `${out}/video-tmp`;
      const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 1, recordVideo: { dir: tmp, size: { width: W, height: H } } });
      await context.addInitScript(() => localStorage.setItem('owyn:settings', JSON.stringify({ v: 1, values: {}, advanced: true })));
      const page = await context.newPage();
      const logged: string[] = [];
      page.on('console', (m) => logged.push(m.text()));
      await page.route('**/api/models', (r) => r.abort()); // the page's own server may not list a candidate head
      await page.goto(`${url}/?clay=skin&body=0&head=${head}&tier=high&renderer=webgl`);
      await page.waitForFunction(() => !!document.querySelector('[data-action="expr-warm"]'));
      await page.addStyleTag({ content: '#app > :not(:has(canvas.avatar-canvas)), .intro, .toast, .ai-label, .caption { visibility: hidden !important } #expr-label { position: fixed; left: 8px; top: 6px; font: 15px sans-serif; color: #fff; z-index: 99 }' });
      await page.evaluate(() => document.body.appendChild(Object.assign(document.createElement('div'), { id: 'expr-label' })));
      for (let i = 0; i < 100 && !logged.some((l) => l.includes('loaded:')); i++) await page.waitForTimeout(100);
      if (!logged.some((l) => l.includes(`${head}.glb loaded`))) throw new Error(`${head} not loaded: ${logged.join('\n')}`);
      await page.waitForTimeout(1500);
      for (const e of EXPRESSIONS_LIBRARY) {
        const label = `${e.label}${e.source === 'provisional' ? ' (provisional)' : ''} · ${head}`;
        await page.evaluate((t) => (document.getElementById('expr-label')!.textContent = t), label);
        const shot = async () => PNG.sync.read(await page.screenshot());
        const rest = await shot();
        const [onset, hold, release] = [Math.max(150, e.onsetMs), e.holdMs, Math.max(350, e.releaseMs)];
        await page.evaluate((id) => (document.querySelector(`[data-action="expr-${id}"]`) as HTMLButtonElement).click(), e.id);
        const t0 = Date.now();
        const at = async (ms: number) => {
          await page.waitForTimeout(Math.max(0, ms - (Date.now() - t0)));
          return shot();
        };
        const row = [rest, await at(onset * 0.5), await at(onset + hold * 0.5), await at(onset + hold + release * 0.6)];
        await at(onset + hold + release + 700);
        (strips.get(e.id) ?? strips.set(e.id, []).get(e.id)!).push(row);
      }
      const video = page.video()!;
      await context.close();
      renameSync(await video.path(), `${out}/all-${head}.webm`);
      rmSync(tmp, { recursive: true, force: true });
      console.log(`${out}/all-${head}.webm`);
    }
  } finally {
    await browser.close();
  }
  for (const [id, rows] of strips) {
    const sheet = new PNG({ width: 4 * W, height: rows.length * H });
    rows.forEach((row, y) => row.forEach((s, x) => PNG.bitblt(s, sheet, 0, 0, W, H, x * W, y * H)));
    writeFileSync(`${out}/${id}.png`, PNG.sync.write(sheet));
  }
  console.log(`${strips.size} strips in ${out}`);
} else {
  console.error('usage: exprs.ts read|shots (see the header)');
  process.exit(1);
}
