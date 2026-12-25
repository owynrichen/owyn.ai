#!/usr/bin/env node
// Checks the art PC and the NAS share are reachable from this machine (docs/art/pipeline.md):
// ComfyUI /system_stats and /queue, a TCP connect to the Blender MCP port, the share mounted (mounting it with
// osascript if not), and a temp file written to and read back from the share. Exits non-zero if anything fails.
//
//   node tools/check-artpc.mjs        (npm run art:check-pc)
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { BLENDER_HOST, BLENDER_PORT, COMFY_URL, SHARE_ART, SHARE_MOUNT, SHARE_URL } from './artpc.mjs';

const results = [];
const hints = new Set();
const ok = (name, detail) => results.push({ pass: true, name, detail });
const fail = (name, detail) => results.push({ pass: false, name, detail });
const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 }).trim();
  } catch (e) {
    return e.stdout?.toString().trim() || null;
  }
};

async function getJson(path) {
  const r = await fetch(`${COMFY_URL}${path}`, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Which interface carries traffic to `host`: WARP uses a utun device, home LAN or a leak uses en0/en1. */
function routeHint(host) {
  const out = sh('route', ['-n', 'get', host]);
  const iface = out?.match(/interface:\s*(\S+)/)?.[1];
  if (iface && !iface.startsWith('utun')) {
    hints.add(`${host} routes over ${iface}, not the WARP tunnel (utun*): check the split-tunnel settings (route -n get ${host}).`);
  }
  return iface;
}

// ComfyUI
const comfyHost = new URL(COMFY_URL).hostname;
try {
  const stats = await getJson('/system_stats');
  const dev = stats.devices?.[0];
  ok('ComfyUI /system_stats', `${COMFY_URL} · ComfyUI ${stats.system?.comfyui_version ?? '?'}${dev ? ` · ${dev.name}` : ''}`);
  try {
    const q = await getJson('/queue');
    const running = q.queue_running?.length ?? 0;
    const pending = q.queue_pending?.length ?? 0;
    ok('ComfyUI /queue', running + pending ? `busy: ${running} running, ${pending} pending` : 'idle');
  } catch (e) {
    fail('ComfyUI /queue', e.message);
  }
} catch (e) {
  fail('ComfyUI /system_stats', `${COMFY_URL}: ${e.cause?.code ?? e.message}`);
  routeHint(comfyHost);
}

// Blender MCP
const blender = await new Promise((resolve) => {
  const s = connect({ host: BLENDER_HOST, port: BLENDER_PORT, timeout: 5000 });
  s.on('connect', () => (s.destroy(), resolve(null)));
  s.on('timeout', () => (s.destroy(), resolve('timed out')));
  s.on('error', (e) => resolve(e.code ?? e.message));
});
if (blender) {
  fail('Blender MCP port', `${BLENDER_HOST}:${BLENDER_PORT}: ${blender} (is Blender open with the MCP add-on started?)`);
  routeHint(BLENDER_HOST);
} else ok('Blender MCP port', `${BLENDER_HOST}:${BLENDER_PORT} accepts connections`);

// Share
const shareHost = new URL(SHARE_URL).hostname;
let mounted = existsSync(SHARE_MOUNT);
if (!mounted && process.platform === 'darwin') {
  sh('osascript', ['-e', `mount volume "${SHARE_URL}"`]);
  mounted = existsSync(SHARE_MOUNT);
  if (mounted) ok('Share mount', `mounted ${SHARE_URL} at ${SHARE_MOUNT}`);
} else if (mounted) ok('Share mount', `${SHARE_MOUNT} is mounted`);
if (!mounted) {
  fail('Share mount', `${SHARE_MOUNT} not mounted and mounting ${SHARE_URL} failed`);
  routeHint(shareHost);
} else if (!existsSync(SHARE_ART)) {
  fail('Share read/write', `${SHARE_ART} does not exist`);
} else {
  const probe = join(SHARE_ART, `.artpc-check-${process.pid}-${Date.now()}.tmp`);
  const body = `owyn.ai check ${new Date().toISOString()}`;
  try {
    writeFileSync(probe, body);
    const back = readFileSync(probe, 'utf8');
    rmSync(probe);
    if (back === body) ok('Share read/write', `wrote and read back a temp file in ${SHARE_ART}`);
    else fail('Share read/write', 'read back different contents');
  } catch (e) {
    fail('Share read/write', e.message);
  }
}

// WARP status, as a hint when something failed
const failed = results.filter((r) => !r.pass).length;
if (failed) {
  if ([COMFY_URL, BLENDER_HOST, SHARE_URL].some((a) => a.includes('.invalid')))
    hints.add('No address configured: create ~/.config/owyn-ai/artpc.json (comfyUrl, blenderHost, shareUrl; a copy is on the share) or set OWYN_* (tools/artpc.mjs).');
  const warp = sh('warp-cli', ['status']);
  if (warp === null) hints.add('warp-cli not found: is Cloudflare WARP installed?');
  else if (!/Connected/i.test(warp) || /Disconnected/i.test(warp)) hints.add(`WARP is not connected (warp-cli status: ${warp.split('\n')[0]}). Run: warp-cli connect`);
  if (results.some((r) => !r.pass && r.name.startsWith('ComfyUI')) && !blender) hints.add('Blender answers but ComfyUI does not: start ComfyUI on the art PC (listen on 0.0.0.0:8188).');
  if (results.some((r) => !r.pass && r.name.startsWith('Share'))) hints.add('Share failing: check the NAS cloudflared route is up and the SMB credentials are in the Keychain.');
}

for (const r of results) console.log(`${r.pass ? '✓' : '✗'} ${r.name.padEnd(20)} ${r.detail}`);
for (const h of hints) console.log(`  hint: ${h}`);
console.log(failed ? `\n✗ ${failed} of ${results.length} checks failed` : `\n✓ all ${results.length} checks passed`);
process.exit(failed ? 1 : 0);
