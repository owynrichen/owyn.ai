// The overlay page as files on the share: index.html, and player.js bundled as a plain script (browsers refuse modules from disk).
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { build } from 'vite';
import { root } from '../rating/share.ts';

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>Video overlay</title></head><body>
<script>window.OVERLAY = [];</script>
SCRIPTS
<script src="player.js"></script>
</body></html>
`;

/** `states`: with the States view (states-run.ts); `clips`: the folder of another player, seen from `out`, whose clips this page plays too */
export async function writePlayer(out: string, { states = false, clips = '' } = {}) {
  const dir = join(out, clips, 'media');
  const media = states && !clips ? [] : readdirSync(dir).filter((f) => f.endsWith('.js'));
  // the newest head first, the reading before the expressions
  const order = (f: string) => (f.startsWith('reading') ? 0 : 1);
  media.sort((a, b) => order(a) - order(b) || b.localeCompare(a, 'en', { numeric: true }));
  const r = (await build({ configFile: false, root, logLevel: 'error', build: { write: false, lib: { entry: join(root, 'tools/overlay/main.ts'), formats: ['iife'], name: 'overlayPlayer' } } })) as unknown as Array<{ output: Array<{ code: string }> }>;
  writeFileSync(join(out, 'player.js'), r[0]!.output[0]!.code);
  const from = clips ? `${clips}/` : '';
  writeFileSync(join(out, 'index.html'), PAGE.replace('SCRIPTS', [
    ...media.map((f) => `<script src="${encodeURI(from)}media/${encodeURIComponent(f)}"></script>`), ...(from && media.length ? [`<script>for (const c of OVERLAY) c.video = ${JSON.stringify(from)} + c.video;</script>`] : []),
    ...(states ? ['<script src="states/states.js"></script>'] : []),
  ].join('\n')));
}
