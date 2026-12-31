import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Curtain, FADE, LIMIT_MS } from './curtain';

const make = (reduced = false) => {
  const el = { style: { opacity: '', transition: '' } };
  return { el, curtain: new Curtain(el, () => reduced) };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('curtain', () => {
  it('fades out, swaps unseen, and fades back in', async () => {
    const { el, curtain } = make();
    const swap = vi.fn(() => el.style.opacity);
    const done = curtain.cover(swap);
    expect(el.style).toEqual({ opacity: '0', transition: `opacity ${FADE.out}ms ease-in-out` });
    await vi.advanceTimersByTimeAsync(FADE.out);
    expect(swap).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await done).toBe('0');
    expect(el.style).toEqual({ opacity: '1', transition: `opacity ${FADE.in}ms ease-in-out` });
  });

  it('stays down while changes nest or overlap', async () => {
    const { el, curtain } = make(true);
    let finish = () => {};
    const inner = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const outer = curtain.cover(async () => void curtain.cover(inner));
    await vi.advanceTimersByTimeAsync(1000);
    await outer;
    expect(inner).toHaveBeenCalled();
    expect(el.style.opacity).toBe('0');
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(el.style).toEqual({ opacity: '1', transition: `opacity ${FADE.reduced}ms ease-in-out` });
  });

  it('comes back after a swap that fails, or never ends', async () => {
    const { el, curtain } = make();
    const failed = expect(curtain.cover(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(el.style.opacity).toBe('1');
    void curtain.cover(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(LIMIT_MS + 100);
    expect(el.style.opacity).toBe('1');
  });

  it('stays down until the new picture is on screen, and draws nothing before the swap is done', async () => {
    let onScreen = () => {}, swapped = () => {};
    const el = { style: { opacity: '', transition: '' } };
    const curtain = new Curtain(el, () => false, () => new Promise<void>((resolve) => (onScreen = resolve)));
    void curtain.cover(() => new Promise<void>((resolve) => (swapped = resolve)));
    expect(curtain.dark).toBe(false);
    await vi.advanceTimersByTimeAsync(FADE.out + 100);
    expect(curtain.dark).toBe(true);
    swapped();
    await vi.advanceTimersByTimeAsync(3000);
    expect(curtain.dark).toBe(false);
    expect(el.style.opacity).toBe('0');
    onScreen();
    await vi.advanceTimersByTimeAsync(0);
    expect(el.style.opacity).toBe('1');
  });

  it('waits again for a change made while the one before was still being drawn', async () => {
    const el = { style: { opacity: '', transition: '' } }, onScreen: Array<() => void> = [];
    const curtain = new Curtain(el, () => false, () => new Promise<void>((resolve) => onScreen.push(resolve)));
    void curtain.cover(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    void curtain.cover(() => {});
    await vi.advanceTimersByTimeAsync(10);
    expect(curtain.dark).toBe(false);
    expect(onScreen).toHaveLength(2);
    onScreen[0]!();
    await vi.advanceTimersByTimeAsync(10);
    expect(el.style.opacity).toBe('0');
    onScreen[1]!();
    await vi.advanceTimersByTimeAsync(10);
    expect(el.style.opacity).toBe('1');
  });

  it('shows him again after the limit though the new picture never comes, and may be used again', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const el = { style: { opacity: '', transition: '' } };
    const shown = vi.fn<() => Promise<void>>(() => new Promise(() => {}));
    const curtain = new Curtain(el, () => false, shown);
    void curtain.cover(() => {});
    await vi.advanceTimersByTimeAsync(LIMIT_MS - 100);
    expect(el.style.opacity).toBe('0');
    await vi.advanceTimersByTimeAsync(200);
    expect(el.style.opacity).toBe('1');
    const other = new Curtain(el, () => false, () => Promise.reject(new Error('lost')));
    void other.cover(() => {});
    await vi.advanceTimersByTimeAsync(1000);
    expect(el.style.opacity).toBe('1');
    expect(info).toHaveBeenCalled();
  });

  it('counts the fade from when the page got round to it', async () => {
    const asked: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => asked.push(fn));
    const { curtain } = make();
    const swap = vi.fn();
    void curtain.cover(swap);
    await vi.advanceTimersByTimeAsync(200);
    asked.shift()!();
    asked.shift()!();
    await vi.advanceTimersByTimeAsync(FADE.out);
    expect(swap).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(swap).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
