// Headless check that the built client runs under the server's security headers (server/src/guard/headers.ts):
//   npx tsx scripts/check-csp.ts [http://127.0.0.1:3000]
// Opens the page plain, with the camera, the kiosk hook, the settings panel and the scene editor, presses Start (mic,
// VAD worker and WASM) and fails on any Content-Security-Policy report or blocked resource. Run it after changing the
// headers or adding anything the client loads.
import { chromium } from 'playwright-core';

const base = process.argv[2] ?? 'http://127.0.0.1:3000';
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' }),
  args: ['--autoplay-policy=no-user-gesture-required', '--use-gl=angle', '--enable-unsafe-swiftshader', '--use-fake-ui-for-media-stream'],
});
let bad = 0;
for (const query of ['?clay=1', '?clay=1&camera=1&debug=1', '?clay=1&kiosk=1', '?clay=1&debug=1&scene=1&scenedebug=1&wind=1']) {
  const page = await browser.newPage({ viewport: { width: 960, height: 720 } });
  const reports: string[] = [];
  const loaded = new Set<string>();
  page.on('console', (m) => /content security policy|refused to|mime type/i.test(m.text()) && reports.push(m.text().slice(0, 300)));
  page.on('requestfinished', (r) => loaded.add(new URL(r.url()).pathname.split('.').at(-1)!));
  // silent mic and a flat camera: Chrome's own fake devices hang on macOS without a permission grant
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async (c) => {
      if (c?.video) {
        const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
        const g = canvas.getContext('2d')!;
        setInterval(() => ((g.fillStyle = '#a55'), g.fillRect(0, 0, 320, 240)), 100);
        return canvas.captureStream(10);
      }
      return new AudioContext().createMediaStreamDestination().stream;
    };
  });
  const res = await page.goto(base + '/' + query);
  if (!res?.headers()['content-security-policy']) reports.push('no Content-Security-Policy header');
  await page.waitForTimeout(3000);
  await page.mouse.click(480, 360);
  await page.waitForTimeout(6000);
  console.log(`${reports.length ? 'FAIL' : 'ok'} ${query} (loaded: ${[...loaded].sort().join(', ')})`);
  for (const r of new Set(reports)) console.log(`  ${r}`);
  bad += reports.length;
  await page.close();
}
await browser.close();
process.exitCode = bad ? 1 : 0;
