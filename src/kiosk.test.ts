// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { kioskAgentFrom, parseAction, startKiosk } from './kiosk';

describe('kiosk hook', () => {
  it('is off without ?kiosk=1', () => {
    expect(kioskAgentFrom(new URLSearchParams(''))).toBeNull();
    expect(kioskAgentFrom(new URLSearchParams('kiosk=0'))).toBeNull();
  });
  it('only ever targets loopback', () => {
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1'))).toBe('http://127.0.0.1:9333');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=9400'))).toBe('http://127.0.0.1:9400');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=evil.example'))).toBe('http://127.0.0.1:9333');
    expect(kioskAgentFrom(new URLSearchParams('kiosk=1&kioskport=80'))).toBe('http://127.0.0.1:9333');
  });
  it('parses agent actions defensively', () => {
    expect(parseAction({ action: 'reload' })).toBe('reload');
    expect(parseAction({ action: 'closed' })).toBe('closed');
    expect(parseAction({ action: 'javascript:alert(1)' })).toBe('none');
    expect(parseAction(null)).toBe('none');
  });
});

describe('kiosk heartbeat', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('locks the page, reports frames and state, and follows the agent', async () => {
    vi.useFakeTimers();
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    let frame = () => {};
    vi.stubGlobal('requestAnimationFrame', (f: () => void) => (frame = f));
    let action = 'none';
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json({ action }));
    vi.stubGlobal('fetch', fetch);
    const loc = { reload: vi.fn(), href: '' };
    vi.stubGlobal('location', loc);
    let state: string | undefined;
    startKiosk('http://127.0.0.1:9333', () => state);

    expect(document.documentElement.classList.contains('kiosk')).toBe(true);
    const blocked = (e: Event) => (dispatchEvent(e), e.defaultPrevented);
    for (const t of ['contextmenu', 'gesturestart', 'gesturechange']) expect(blocked(new Event(t, { cancelable: true }))).toBe(true);
    expect(blocked(new WheelEvent('wheel', { cancelable: true, ctrlKey: true }))).toBe(true);
    expect(blocked(new WheelEvent('wheel', { cancelable: true }))).toBe(false);

    const beat = async () => {
      now += 5000;
      await vi.advanceTimersByTimeAsync(5000);
      return JSON.parse(fetch.mock.calls.at(-1)![1].body as string);
    };
    for (let i = 0; i < 100; i++) frame();
    expect(await beat()).toMatchObject({ page: 'app', fps: 0, state: 'not-started', visible: true });
    expect(fetch.mock.calls[0]![0]).toBe('http://127.0.0.1:9333/heartbeat');
    state = 'idle';
    for (let i = 0; i < 101; i++) frame();
    expect(await beat()).toMatchObject({ fps: 20.2, state: 'idle' });
    expect(loc.href).toBe('');
    action = 'reload';
    await beat();
    expect(loc.reload).toHaveBeenCalled();
    action = 'offline';
    await beat();
    expect(loc.href).toBe('http://127.0.0.1:9333/offline');
    fetch.mockRejectedValueOnce(new Error('agent down'));
    await beat();
    action = 'closed';
    await beat();
    expect(loc.href).toBe('http://127.0.0.1:9333/closed');
  });
});
