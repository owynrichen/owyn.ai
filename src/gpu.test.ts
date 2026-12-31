// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const adapter = (info = {}) => ({ info });
let failure: (why: string, fatal: boolean) => void;
const gpu = { onFailure: (fn: typeof failure) => void (failure = fn) };
const load = async () => ({ createGpu: async () => gpu }) as never;
const browser = (gpu: unknown) => vi.stubGlobal('navigator', { gpu });

describe('openGpu', () => {
  let openGpu: typeof import('./gpu').openGpu;
  const replace = vi.fn();
  beforeEach(async () => {
    vi.resetModules();
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.stubGlobal('location', { href: 'https://owyn.test/?scene=study', replace });
    replace.mockClear();
    ({ openGpu } = await import('./gpu'));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is null, so WebGL, where WebGPU is missing, refused, emulated or stuck', async () => {
    browser(undefined);
    const fetched = vi.fn(load);
    expect(await openGpu(fetched)).toBe(null);
    expect(fetched).not.toHaveBeenCalled();
    browser({ requestAdapter: async () => null });
    expect(await openGpu(load)).toBe(null);
    browser({ requestAdapter: async () => adapter({ isFallbackAdapter: true }) });
    expect(await openGpu(load)).toBe(null);
    browser({ requestAdapter: async () => adapter() });
    expect(await openGpu(async () => { throw new Error('chunk'); })).toBe(null);
    browser({ requestAdapter: () => new Promise(() => {}) });
    expect(await openGpu(load, 5)).toBe(null);
    expect(await openGpu(load, 5000, 5)).toBe(null);
  });

  it('starts the page again on WebGL, once, when the device is lost', async () => {
    browser({ requestAdapter: async () => adapter() });
    expect(await openGpu(load)).toBe(gpu);
    failure('device lost', true);
    failure('device lost', true);
    expect(replace).toHaveBeenCalledTimes(1);
    expect(String(replace.mock.calls[0]![0])).toBe('https://owyn.test/?scene=study&renderer=webgl');
  });

  it('puts up with a few complaints but not with one a frame', async () => {
    browser({ requestAdapter: async () => adapter() });
    await openGpu(load);
    for (let i = 0; i < 29; i++) failure('pipeline', false);
    expect(replace).not.toHaveBeenCalled();
    failure('pipeline', false);
    expect(replace).toHaveBeenCalled();
  });
});
