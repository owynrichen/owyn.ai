import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Curtain, FADE } from './curtain';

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
    await vi.advanceTimersByTimeAsync(7000);
    expect(el.style.opacity).toBe('1');
  });

  it('waits for two drawn frames where the page draws them', async () => {
    const drawn: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (fn: () => void) => drawn.push(fn));
    const { el, curtain } = make();
    void curtain.cover(() => {});
    await vi.advanceTimersByTimeAsync(FADE.out + 60);
    drawn.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(el.style.opacity).toBe('0');
    drawn.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    expect(el.style.opacity).toBe('1');
    vi.unstubAllGlobals();
  });
});
