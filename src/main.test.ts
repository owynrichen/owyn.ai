// The page's entry point: the kiosk watchdog starts before the app, then the app and the public guards.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let kioskState: () => string | undefined;

vi.mock('./styles.css', () => ({}));
let given: unknown;
const openGpu = vi.hoisted(() => vi.fn(async (): Promise<unknown> => null));
vi.mock('./gpu', () => ({ openGpu }));
vi.mock('./App', () => ({ initApp: vi.fn((el: HTMLElement, gpu?: unknown) => ((given = gpu), calls.push(`app:${el.id}`))) }));
vi.mock('./guard', () => ({ initGuard: vi.fn(() => calls.push('guard')) }));
vi.mock('./kiosk', async (actual) => ({
  ...(await actual<typeof import('./kiosk')>()),
  startKiosk: vi.fn((agent: string, state: () => string | undefined) => {
    calls.push(`kiosk:${agent}`);
    kioskState = state;
  }),
}));

async function load(query: string) {
  vi.resetModules();
  calls.length = 0;
  history.replaceState(null, '', `/${query}`);
  document.body.innerHTML = '<div id="app"></div>';
  await import('./main');
}

describe('main', () => {
  afterEach(() => delete window.__owyn);

  it('mounts the app into #app and then the guards, on WebGL when that is asked for', async () => {
    await load('?renderer=webgl');
    expect(calls).toEqual(['app:app', 'guard']);
    expect(openGpu).not.toHaveBeenCalled();
    expect(given).toBeUndefined();
  });

  it('draws with WebGPU by default, and with WebGL where it is missing', async () => {
    const gpu = {};
    openGpu.mockResolvedValueOnce(gpu);
    await load('');
    await vi.waitFor(() => expect(calls).toEqual(['app:app', 'guard']));
    expect(given).toBe(gpu);
    await load('');
    await vi.waitFor(() => expect(calls).toEqual(['app:app', 'guard']));
    expect(given).toBeNull();
  });

  it('starts the kiosk watchdog first, reporting the app state once there is one', async () => {
    await load('?kiosk=1');
    expect(calls[0]).toBe('kiosk:http://127.0.0.1:9333');
    await vi.waitFor(() => expect(calls).toEqual(['kiosk:http://127.0.0.1:9333', 'app:app', 'guard']));
    expect(kioskState()).toBeUndefined();
    window.__owyn = { state: 'idle' } as never;
    expect(kioskState()).toBe('idle');
  });
});
