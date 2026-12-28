// The clown horn (docs/architecture/client.md, Clown horn): when to honk after a joke, and the sound.
import { asset } from './assets';

export const HONK_URL = '/sounds/honk.mp3';
/** turns from one honk to the next, at least */
export const HONK_GAP = 3;
/** and then not every joke */
export const HONK_CHANCE = 0.7;
/** silence between the end of his speech and the honk, seconds */
export const HONK_BEAT = 0.3;

export class Honker {
  private since = HONK_GAP;
  private due = false;
  private quietAt: number | null = null;
  private sound: Promise<AudioBuffer> | null = null;

  constructor(private random: () => number = Math.random) {}

  /** fetched once, when first wanted */
  load(ctx: AudioContext): Promise<AudioBuffer> {
    if (!this.sound) {
      this.sound = fetch(asset(HONK_URL)).then(async (r) => {
        if (!r.ok) throw new Error(`${HONK_URL}: HTTP ${r.status}`);
        return ctx.decodeAudioData(await r.arrayBuffer());
      });
      this.sound.catch(() => (this.sound = null));
    }
    return this.sound;
  }

  /** every finished turn; `joke`: the server marked it as one and honks are wanted */
  turnEnd(joke: boolean) {
    this.since++;
    this.quietAt = null;
    this.due = joke && this.since >= HONK_GAP && this.random() < HONK_CHANCE;
  }

  cancel() {
    this.due = false;
  }

  /**
   * Per frame, `t` in seconds. True once, when a honk is due and he has been quiet for a beat. `talking`: he is still
   * being heard. `dropped`: the visitor spoke or another turn began, so the moment has passed.
   */
  tick(t: number, talking: boolean, dropped: boolean): boolean {
    if (!this.due) return false;
    if (dropped) return (this.due = false);
    if (talking) return ((this.quietAt = null), false);
    this.quietAt ??= t;
    if (t - this.quietAt < HONK_BEAT) return false;
    this.due = false;
    this.since = 0;
    return true;
  }
}
