import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runScript } from './test/run';

const h = vi.hoisted(() => ({
  mount: '', art: '', shareUrl: 'smb://nas.test/s', socket: 'connect' as string, mounts: false, route: 'interface: en0', warp: 'Status update: Connected' as string | null,
  exec: [] as string[], http: {} as Record<string, unknown>, readBack: null as string | null, writeFails: false,
}));
vi.mock('./artpc.mjs', () => ({
  BLENDER_HOST: 'blender.test', BLENDER_PORT: 9876, COMFY_URL: 'http://comfy.test:8188',
  get SHARE_URL() { return h.shareUrl; },
  get SHARE_ART() { return h.art; },
  get SHARE_MOUNT() { return h.mount; },
}));
vi.mock('node:child_process', async () => {
  const realFs = await vi.importActual<typeof import('node:fs')>('node:fs');
  return {
    execFileSync: (cmd: string, args: string[]) => {
      h.exec.push(cmd);
      if (cmd === 'route') return h.route;
      if (cmd === 'osascript') {
        if (h.mounts) realFs.mkdirSync(h.art, { recursive: true });
        else throw Object.assign(new Error('x'), { stdout: undefined });
        return '';
      }
      if (cmd === 'warp-cli') {
        if (h.warp === null) throw new Error('ENOENT');
        return h.warp;
      }
      throw new Error(`unexpected ${cmd} ${args}`);
    },
  };
});
vi.mock('node:net', () => ({
  connect: () => {
    const s = Object.assign(new EventEmitter(), { destroy: () => {} });
    queueMicrotask(() => (h.socket === 'error' ? s.emit('error', { code: 'ECONNREFUSED' }) : h.socket === 'odd' ? s.emit('error', new Error('odd')) : s.emit(h.socket)));
    return s;
  },
}));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = {
    ...real,
    writeFileSync: ((f: any, d: any) => {
      if (h.writeFails) throw new Error('read-only share');
      real.writeFileSync(f, d);
    }) as typeof real.writeFileSync,
    readFileSync: ((f: any, o: any) => (h.readBack !== null && String(f).includes('.artpc-check') ? h.readBack : real.readFileSync(f, o))) as typeof real.readFileSync,
  };
  return { ...api, default: api };
});

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owyn-artpc-'));
afterAll(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
  vi.unstubAllGlobals();
});
beforeEach(() => {
  Object.assign(h, {
    mount: tmp, art: path.join(tmp, 'art'), shareUrl: 'smb://nas.test/s', socket: 'connect', mounts: false, route: 'interface: utun4', warp: 'Status update: Connected', readBack: null, writeFails: false,
    http: { '/system_stats': { system: { comfyui_version: '1.0' }, devices: [{ name: 'RTX' }] }, '/queue': { queue_running: [], queue_pending: [] } },
  });
  h.exec.length = 0;
  fs.mkdirSync(h.art, { recursive: true });
  vi.stubGlobal('fetch', async (url: string) => {
    const v = h.http[new URL(url).pathname];
    if (v instanceof Error) throw v;
    if (v === undefined) return new Response('', { status: 503 });
    return Response.json(v);
  });
});
const run = () => runScript(() => import('./check-artpc.mjs' as string));

describe('art PC check', () => {
  it('passes when ComfyUI, Blender and the share all answer, and cleans up its probe file', async () => {
    const r = await run();
    expect(r.code).toBe(0);
    expect(r.out).toContain('ComfyUI 1.0 · RTX');
    expect(r.out).toContain('idle');
    expect(r.out).toContain('✓ all 5 checks passed');
    expect(r.out).toContain('is mounted');
    expect(fs.readdirSync(h.art)).toEqual([]);
  });

  it('reports a busy queue and an unknown version', async () => {
    h.http = { '/system_stats': {}, '/queue': { queue_running: [1], queue_pending: [2, 3] } };
    const r = await run();
    expect(r.out).toContain('ComfyUI ?');
    expect(r.out).toContain('busy: 1 running, 2 pending');
  });

  it('says how to configure the addresses when none are set', async () => {
    h.shareUrl = 'smb://nas.invalid/s';
    h.socket = 'error';
    expect((await run()).out).toContain('No address configured');
  });

  it('fails with hints when nothing is reachable and routes bypass WARP', async () => {
    h.http = { '/system_stats': Object.assign(new Error('fetch failed'), { cause: { code: 'ETIMEDOUT' } }) };
    h.socket = 'timeout';
    h.route = 'interface: en0';
    h.warp = 'Status update: Disconnected';
    fs.rmSync(h.art, { recursive: true });
    const r = await run();
    expect(r.code).toBe(1);
    expect(r.out).toContain('ETIMEDOUT');
    expect(r.out).toContain('timed out');
    expect(r.out).toContain('does not exist');
    expect(r.out).toContain('routes over en0');
    expect(r.out).toContain('WARP is not connected');
    expect(r.out).toContain('Share failing');
    expect(r.out).toContain('✗ 3 of 4 checks failed');
  });

  it('says to start ComfyUI when only Blender answers, and that warp-cli is missing', async () => {
    h.http = {};
    h.warp = null;
    const r = await run();
    expect(r.out).toContain('HTTP 503');
    expect(r.out).toContain('start ComfyUI on the art PC');
    expect(r.out).toContain('warp-cli not found');
  });

  it('reports a failing queue', async () => {
    h.http['/queue'] = new Error('boom');
    const r = await run();
    expect(r.out).toMatch(/✗ ComfyUI \/queue\s+boom/);
  });

  it.each(['error', 'odd'])('reports a Blender socket %s', async (kind) => {
    h.socket = kind;
    expect((await run()).out).toContain(kind === 'error' ? 'ECONNREFUSED' : 'odd');
  });

  it('mounts the share on macOS when it is missing', async () => {
    h.mount = path.join(tmp, 'vol');
    h.art = path.join(h.mount, 'art');
    h.mounts = true;
    const platform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'darwin' });
    try {
      const r = await run();
      expect(h.exec).toContain('osascript');
      expect(r.out).toContain('mounted smb://nas.test/s');
      expect(r.code).toBe(0);
      h.mounts = false;
      h.mount = path.join(tmp, 'vol2');
      expect((await run()).out).toContain('not mounted and mounting');
    } finally {
      Object.defineProperty(process, 'platform', { value: platform });
    }
  });

  it('fails when the share reads back wrong or cannot be written', async () => {
    h.readBack = 'other';
    expect((await run()).out).toContain('read back different contents');
    h.writeFails = true;
    expect((await run()).out).toContain('read-only share');
  });
});
