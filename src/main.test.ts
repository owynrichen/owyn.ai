// The page's entry point: the kiosk watchdog starts before the app, then the app and the public guards.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const calls: string[] = [];
let kioskState: () => string | undefined;

vi.mock('./styles.css', () => ({}));
vi.mock('./App', () => ({ initApp: vi.fn((el: HTMLElement) => calls.push(`app:${el.id}`)) }));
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

  it('mounts the app into #app and then the guards', async () => {
    await load('');
    expect(calls).toEqual(['app:app', 'guard']);
  });

  it('starts on WebGL when WebGPU is asked for and missing', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    await load('?renderer=webgpu');
    await vi.waitFor(() => expect(calls).toEqual(['app:app', 'guard']));
  });

  it('starts the kiosk watchdog first, reporting the app state once there is one', async () => {
    await load('?kiosk=1');
    expect(calls).toEqual(['kiosk:http://127.0.0.1:9333', 'app:app', 'guard']);
    expect(kioskState()).toBeUndefined();
    window.__owyn = { state: 'idle' } as never;
    expect(kioskState()).toBe('idle');
  });
});
