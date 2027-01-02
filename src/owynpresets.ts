// Debug presets: the held expressions of Owyn's mirror-capture take (owynpresets.json, written by
// tools/mirror/presets.py; docs/art/mirror-capture.md). Played by hand from the Settings menu's Debug group only: they are
// not in the expression library, so no trigger or voice command can use them.
import data from './owynpresets.json';
import type { Expression, ExpressionDirector } from './expressions';

const ONSET_MS = 300;
const RELEASE_MS = 400;

const preset = (id: string, label: string, weights: Record<string, number>, holdMs: number): Expression => ({
  id: `owyn-${id}`,
  label: `Owyn: ${label}`,
  source: 'measured',
  level: 1,
  weights,
  onsetMs: ONSET_MS,
  holdMs,
  releaseMs: RELEASE_MS,
  head: { yaw: 0, pitch: 0, roll: 0 },
});

export const OWYN_PRESETS: Expression[] = data.presets.map((p) => preset(p.id, p.label, p.weights as unknown as Record<string, number>, 1600));
/** the take's holds in order, quick repeats included: preset id, and seconds from and to */
export const OWYN_TAKE = data.take as Array<[string, number, number]>;

/** Plays single presets, or the whole take at its own pace; either ends what the other was doing. */
export function owynPresetPlayer(director: Pick<ExpressionDirector, 'fire' | 'player'>) {
  let timers: ReturnType<typeof setTimeout>[] = [];
  const cancel = () => {
    timers.forEach(clearTimeout);
    timers = [];
  };
  const byId = new Map(data.presets.map((p, i) => [p.id, OWYN_PRESETS[i]!]));
  return {
    play(e: Expression) {
      cancel();
      director.fire(e);
    },
    playTake() {
      cancel();
      const first = OWYN_TAKE[0]![1];
      timers = OWYN_TAKE.map(([id, from, to]) => {
        const e = byId.get(id)!;
        return setTimeout(() => director.fire({ ...e, holdMs: Math.max(0, (to - from) * 1000 - ONSET_MS) }), (from - first) * 1000);
      });
    },
    stop() {
      cancel();
      director.player.stop();
    },
  };
}
