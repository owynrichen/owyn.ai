// Frame strips of the clay mouth from the eval's per-frame CSVs (eval.ts --out <dir>): one 60 fps PNG sequence per
// clip and view, and a contact sheet (every --every'th frame) per clip.
// Usage: npx tsx tools/lipsync/strips.ts <evalDir> [--head public/models/head.glb] [--clips peter-piper] [--yaw 0,40]
//   [--every 4] [--port 5700] [--hair]
// --phones F,V,CH: instead, one labelled sheet per view with the middle frame of every such phone in the clips
// (<evalDir>/phones-<list>-y<yaw>.png).
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { createServer } from 'vite';
import { ALIGNMENTS, type Alignments } from './align.ts';
import { findChrome } from './audio.ts';
import { POSES } from './landmarks.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const dir = args[0]!;
const headFile = opt('--head', 'public/models/head.glb');
const clips = opt('--clips', 'peter-piper').split(',');
const yaws = opt('--yaw', '0,40').split(',').map(Number);
const every = Number(opt('--every', '4'));
const phones = opt('--phones', '').split(',').filter(Boolean);
const hair = args.includes('--hair');
const tmp = 'tools/lipsync/_render.glb';

copyFileSync(headFile, tmp);
const server = await createServer({ server: { port: Number(opt('--port', '5700')), strictPort: true }, logLevel: 'error' });
await server.listen();
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: findChrome() });
try {
  const [W, H] = [320, 240];
  const cols = 8;
  const saveSheet = (shots: PNG[], file: string) => {
    const sheet = new PNG({ width: cols * W, height: Math.ceil(shots.length / cols) * H });
    shots.forEach((s, i) => PNG.bitblt(s, sheet, 0, 0, W, H, (i % cols) * W, Math.floor(i / cols) * H));
    writeFileSync(file, PNG.sync.write(sheet));
  };
  for (const yaw of yaws) {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.goto(`${server.resolvedUrls!.local[0]}tools/lipsync/render.html`);
    await page.waitForFunction(() => 'lip' in window);
    await page.evaluate(([url, y, h]) => (window as never as { lip: { load(u: string, y: number, h: boolean): Promise<void> } }).lip.load(url, y, h), [`/${tmp}`, yaw, hair] as const);
    const shot = async (w: Record<string, number>, text = '') => {
      await page.evaluate(([x, t]) => (window as never as { lip: { render(w: Record<string, number>, t: string): void } }).lip.render(x, t), [w, text] as const);
      return page.screenshot();
    };
    const picked: PNG[] = [];
    for (const clip of clips) {
      const [head, ...lines] = readFileSync(`${dir}/${clip}.csv`, 'utf8').trim().split('\n');
      const keys = head!.split(',');
      const first = POSES.length + 1; // t, then the measurements, then the weights
      const weights = (line: string) => {
        const v = line.split(',').map(Number);
        return Object.fromEntries(keys.slice(first).map((k, j) => [k, v[j + first]!]));
      };
      if (phones.length) {
        const align = (JSON.parse(readFileSync(ALIGNMENTS, 'utf8')) as Alignments)[clip]!;
        const times = lines.map((l) => parseFloat(l));
        for (const [i, [ph, s, e]] of align.entries()) {
          if (!phones.includes(ph.replace(/\d$/, ''))) continue;
          const c = (s + e) / 2;
          const k = times.reduce((b, t, j) => (Math.abs(t - c) < Math.abs(times[b]! - c) ? j : b), 0);
          const near = `${align[i - 1]?.[0] ?? ''} [${ph}] ${align[i + 1]?.[0] ?? ''}`;
          picked.push(PNG.sync.read(await shot(weights(lines[k]!), `${clip} ${s.toFixed(2)} ${near}`)));
        }
        continue;
      }
      const out = `${dir}/frames/${clip}-y${yaw}`;
      mkdirSync(out, { recursive: true });
      const shots: PNG[] = [];
      for (let i = 0; i < lines.length; i++) {
        const png = await shot(weights(lines[i]!));
        writeFileSync(`${out}/${String(i).padStart(4, '0')}.png`, png);
        if (i % every === 0) shots.push(PNG.sync.read(png));
      }
      saveSheet(shots, `${dir}/${clip}-y${yaw}.png`);
      console.log(`${dir}/${clip}-y${yaw}.png (${lines.length} frames)`);
    }
    if (phones.length) {
      const file = `${dir}/phones-${phones.join('')}-y${yaw}.png`;
      saveSheet(picked, file);
      console.log(`${file} (${picked.length} phones)`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(tmp, { force: true });
}
