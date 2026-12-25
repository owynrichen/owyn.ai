import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ local: null as object | null, user: null as object | null }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const isUser = (f: unknown) => String(f).endsWith('owyn-ai/artpc.json');
  const isLocal = (f: unknown) => String(f).endsWith('artpc.local.json') || isUser(f);
  const value = (f: unknown) => (isUser(f) ? h.user : h.local);
  const api = {
    ...real,
    existsSync: (f: any) => (isLocal(f) ? value(f) !== null : real.existsSync(f)),
    readFileSync: ((f: any, o: any) => (isLocal(f) ? JSON.stringify(value(f)) : real.readFileSync(f, o))) as typeof real.readFileSync,
  };
  return { ...api, default: api };
});

const load = async () => {
  vi.resetModules();
  return import('./artpc.mjs' as string);
};
const VARS = ['OWYN_COMFY_URL', 'OWYN_BLENDER_HOST', 'OWYN_BLENDER_PORT', 'OWYN_SHARE_URL', 'OWYN_ART_SHARE_DEV'];
afterEach(() => vi.unstubAllEnvs());

describe('art PC addresses', () => {
  it('has no real address of its own', async () => {
    VARS.forEach((v) => vi.stubEnv(v, undefined));
    h.local = h.user = null;
    const m = await load();
    expect(m.COMFY_URL).toBe('http://artpc.invalid:8188');
    expect([m.BLENDER_HOST, m.BLENDER_PORT]).toEqual(['artpc.invalid', 9876]);
    expect(m.SHARE_MOUNT).toBe('/Volumes/Shared_Drive');
    expect(m.SHARE_ART).toBe('/Volumes/Shared_Drive/owyn.ai-assets');
  });

  it("reads the user's file, which the checkout's file overrides", async () => {
    VARS.forEach((v) => vi.stubEnv(v, undefined));
    h.user = { comfyUrl: 'http://user:1', shareUrl: 'smb://user' };
    h.local = { comfyUrl: 'http://local:1' };
    const m = await load();
    expect([m.COMFY_URL, m.SHARE_URL]).toEqual(['http://local:1', 'smb://user']);
    h.user = null;
  });

  it('prefers env over the local file over the defaults', async () => {
    VARS.forEach((v) => vi.stubEnv(v, undefined));
    h.local = { comfyUrl: 'http://local:1/', blenderHost: 'bl', shareUrl: 'smb://local', shareMount: '/mnt/x/' };
    vi.stubEnv('OWYN_BLENDER_PORT', '1234');
    let m = await load();
    expect([m.COMFY_URL, m.BLENDER_HOST, m.BLENDER_PORT, m.SHARE_URL, m.SHARE_MOUNT]).toEqual(['http://local:1', 'bl', 1234, 'smb://local', '/mnt/x']);
    vi.stubEnv('OWYN_COMFY_URL', 'http://env:2');
    vi.stubEnv('OWYN_BLENDER_HOST', 'other:99');
    m = await load();
    expect([m.COMFY_URL, m.BLENDER_HOST, m.BLENDER_PORT]).toEqual(['http://env:2', 'other', 99]);
  });
});
