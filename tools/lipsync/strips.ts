// Frame strips of the clay mouth from the eval's per-frame CSVs (eval.ts --out <dir>): one 60 fps PNG sequence per
// clip and view, and a contact sheet (every --every'th frame) per clip.
// Usage: npx tsx tools/lipsync/strips.ts <evalDir> [--head public/models/head.glb] [--clips peter-piper] [--yaw 0,40]
//   [--every 4] [--port 5700]
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { createServer } from 'vite';
import { findChrome } from './audio.ts';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => (args.includes(k) ? args[args.indexOf(k) + 1]! : d);
const dir = args[0]!;
const headFile = opt('--head', 'public/models/head.glb');
const clips = opt('--clips', 'peter-piper').split(',');
const yaws = opt('--yaw', '0,40').split(',').map(Number);
const every = Number(opt('--every', '4'));
const tmp = 'tools/lipsync/_render.glb';

copyFileSync(headFile, tmp);
const server = await createServer({ server: { port: Number(opt('--port', '5700')), strictPort: true }, logLevel: 'error' });
await server.listen();
const { chromium } = await import('playwright-core');
const browser = await chromium.launch({ executablePath: findChrome() });
try {
  const [W, H] = [320, 240];
  for (const yaw of yaws) {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.goto(`${server.resolvedUrls!.local[0]}tools/lipsync/render.html`);
    await page.waitForFunction(() => 'lip' in window);
    await page.evaluate(([url, y]) => (window as never as { lip: { load(u: string, y: number): Promise<void> } }).lip.load(url as string, y as number), [`/${tmp}`, yaw] as const);
    for (const clip of clips) {
      const [head, ...lines] = readFileSync(`${dir}/${clip}.csv`, 'utf8').trim().split('\n');
      const keys = head!.split(',');
      const out = `${dir}/frames/${clip}-y${yaw}`;
      mkdirSync(out, { recursive: true });
      const shots: PNG[] = [];
      for (let i = 0; i < lines.length; i++) {
        const v = lines[i]!.split(',').map(Number);
        const w = Object.fromEntries(keys.slice(8).map((k, j) => [k, v[j + 8]!]));
        await page.evaluate((x) => (window as never as { lip: { render(w: Record<string, number>): void } }).lip.render(x), w);
        const png = await page.screenshot();
        writeFileSync(`${out}/${String(i).padStart(4, '0')}.png`, png);
        if (i % every === 0) shots.push(PNG.sync.read(png));
      }
      const cols = 8;
      const sheet = new PNG({ width: cols * W, height: Math.ceil(shots.length / cols) * H });
      shots.forEach((s, i) => PNG.bitblt(s, sheet, 0, 0, W, H, (i % cols) * W, Math.floor(i / cols) * H));
      writeFileSync(`${dir}/${clip}-y${yaw}.png`, PNG.sync.write(sheet));
      console.log(`${dir}/${clip}-y${yaw}.png (${lines.length} frames)`);
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
  rmSync(tmp, { force: true });
}
