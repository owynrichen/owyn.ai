// The nightly realism job on this Mac (launchd), and its on/off switch.
//   npm run realism:nightly -- install     its own checkout of main in ~/.cache/owyn-ai/nightly, and a launchd job at 03:30
//   npm run realism:nightly -- now         start it now, as launchd would
//   npm run realism:nightly -- status      installed? last output
//   npm run realism:nightly -- uninstall   removes both
//   npm run realism:nightly -- run         what launchd calls: update the checkout, then realism:full --if-changed --share-only
// It uses this Mac's graphics card, never the art PC. A separate checkout, because macOS keeps background jobs out of
// ~/Documents, and so that nobody's half-finished work is measured. It has no push rights and starts nothing else.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
// @ts-expect-error plain JavaScript without types
import { SHARE_ART } from '../artpc.mjs';

const LABEL = 'ai.owyn.realism';
const REPO = 'https://github.com/owynrichen/owyn.ai.git';
const cache = join(homedir(), '.cache/owyn-ai');
const checkout = join(cache, 'nightly');
const log = join(cache, 'nightly.log');
const plist = join(homedir(), 'Library/LaunchAgents', `${LABEL}.plist`);
const domain = `gui/${userInfo().uid}`;
const sh = (cmd: string, args: string[], cwd?: string) => execFileSync(cmd, args, { cwd, stdio: 'inherit' });

export const plistText = (node: string, port: string) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${node}</string><string>${checkout}/node_modules/.bin/tsx</string><string>tools/realism/nightly.ts</string><string>run</string></array>
  <key>WorkingDirectory</key><string>${checkout}</string>
  <key>EnvironmentVariables</key><dict><key>PATH</key><string>${dirname(node)}:/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string><key>OWYN_LIKENESS_PORT</key><string>${port}</string></dict>
  <key>StartCalendarInterval</key><dict><key>Hour</key><integer>3</integer><key>Minute</key><integer>30</integer></dict>
  <key>StandardOutPath</key><string>${log}</string>
  <key>StandardErrorPath</key><string>${log}</string>
</dict></plist>
`;

function update() {
  const lock = join(checkout, 'package-lock.json');
  const before = existsSync(lock) ? readFileSync(lock, 'utf8') : '';
  if (!existsSync(checkout)) sh('git', ['clone', '-q', '--depth', '1', REPO, checkout]);
  else {
    sh('git', ['fetch', '-q', '--depth', '1', 'origin', 'main'], checkout);
    sh('git', ['reset', '-q', '--hard', 'origin/main'], checkout);
  }
  if (readFileSync(lock, 'utf8') !== before || !existsSync(join(checkout, 'node_modules'))) sh('npm', ['ci', '--no-audit', '--no-fund', '--ignore-scripts', '--silent'], checkout);
}

const unload = () => {
  try {
    execFileSync('launchctl', ['bootout', `${domain}/${LABEL}`], { stdio: 'ignore' });
  } catch {
    // it wasn't loaded
  }
};

/** macOS holds a background job's first look at the share until Owyn has clicked "Allow" once; without that it would hang all night. */
function shareReachable(): boolean {
  try {
    execFileSync(process.execPath, ['-e', 'require("fs").readdirSync(process.argv[1])', SHARE_ART], { timeout: 5 * 60_000, killSignal: 'SIGKILL', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const [cmd = 'status'] = process.argv.slice(2);
if (process.platform !== 'darwin') throw new Error('launchd is macOS only; run npm run realism:full yourself');
if (cmd === 'install') {
  mkdirSync(cache, { recursive: true });
  update();
  mkdirSync(dirname(plist), { recursive: true });
  writeFileSync(plist, plistText(process.execPath, '5295'));
  unload();
  sh('launchctl', ['bootstrap', domain, plist]);
  console.log(`✓ every night at 03:30 (or when the Mac next wakes); output in ${log}\n  Once, at the Mac: npm run realism:nightly -- now, and click Allow when macOS asks if node may use files on a network volume.`);
} else if (cmd === 'uninstall') {
  unload();
  rmSync(plist, { force: true });
  rmSync(checkout, { recursive: true, force: true });
  console.log('✓ removed');
} else if (cmd === 'now') {
  sh('launchctl', ['kickstart', `${domain}/${LABEL}`]);
  console.log(`✓ started; output in ${log}`);
} else if (cmd === 'run') {
  console.log(`--- ${new Date().toISOString()}`);
  if (!shareReachable()) throw new Error(`can't read ${SHARE_ART}: mount it, or run "npm run realism:nightly -- now" at the Mac and click Allow`);
  update();
  sh('npx', ['tsx', 'tools/realism/full.ts', '--if-changed', '--share-only'], checkout);
} else {
  console.log(existsSync(plist) ? `installed: ${plist}` : 'not installed (npm run realism:nightly -- install)');
  if (existsSync(log)) console.log(readFileSync(log, 'utf8').split('\n').slice(-15).join('\n'));
}
