// The scene editor's "Expressions" section: mix the library's expressions by hand, play them, and tune their recipes
// (src/expressiontune.ts). See docs/architecture/client.md "Expressions panel".
import { EXPRESSIONS_LIBRARY, type Expression, type ExpressionDirector } from '../expressions';
import { expressionTuning, MAX_LEVEL, MAX_WEIGHT } from '../expressiontune';
import type { Settings } from '../settings/store';
import { btn, h, label, row, section, slider } from './dom';

/** kept while the panel redraws itself */
const open = new Set<string>();
let sectionOpen = true;

export function expressionSection(director: ExpressionDirector, settings: Settings | undefined, say: (msg: string, err?: boolean) => void): HTMLDetailsElement {
  const { player } = director;
  const tuning = expressionTuning();
  const box = h('div');
  const area = h('textarea', { rows: 3, placeholder: 'paste tuned values here, then Import' });

  const check = (text: string, checked: boolean, fn: (on: boolean) => void) => {
    const c = h('input', { type: 'checkbox', checked });
    c.addEventListener('change', () => fn(c.checked));
    return h('label', {}, c, ` ${text}`);
  };
  const remember = (el: HTMLDetailsElement, id: string) => {
    el.open = open.has(id);
    el.addEventListener('toggle', () => (el.open ? open.add(id) : open.delete(id)));
    return el;
  };

  const one = (e: Expression) => {
    const keys = remember(
      h(
        'details',
        {},
        h('summary', { textContent: 'keys (advanced)' }),
        ...Object.keys(e.weights).map((k) => label(k, slider(0, MAX_WEIGHT, 0.01, e.weights[k]!, (v) => tuning.setWeight(e.id, k, v)))),
        btn('reset this expression', () => {
          tuning.reset(e.id);
          draw();
        }),
      ),
      e.id,
    );
    return h(
      'div',
      { className: 'sd-expr', dataset: { expression: e.id } },
      row(h('b', { textContent: e.label }), btn('play', () => director.fire(e.id))),
      label('mix', slider(0, MAX_LEVEL, 0.01, player.held[e.id] ?? 0, (v) => (v ? (player.held[e.id] = v) : delete player.held[e.id]))),
      label('level', slider(0, MAX_LEVEL, 0.01, e.level, (v) => tuning.setLevel(e.id, v))),
      keys,
    );
  };

  const draw = () =>
    box.replaceChildren(
      row(
        check('hold at peak', player.freeze, (on) => (player.freeze = on)),
        check('loop', player.loop, (on) => (player.loop = on)),
        check('automatic expressions', settings?.bool('expressions') === true, (on) => settings?.set('expressions', on)),
        check('mirror me (camera)', settings?.bool('mirror') === true, (on) => settings?.set('mirror', on)),
      ),
      label('overall', slider(0, MAX_LEVEL, 0.01, player.strength, (v) => (player.strength = v))),
      row(
        btn('stop all', () => {
          player.stopAll();
          player.strength = 1;
          draw();
        }),
        btn('reset tuned values', () => {
          tuning.reset();
          draw();
          say('recipes are back to the defaults');
        }),
      ),
      ...EXPRESSIONS_LIBRARY.map(one),
      h('div', { className: 'sd-small', textContent: 'play, hold and loop work on one at a time; mix sliders add up. level and keys are saved on this device.' }),
      row(
        btn('Copy tuned values', async () => {
          area.value = tuning.export();
          try {
            await navigator.clipboard.writeText(area.value);
            say('tuned values copied');
          } catch {
            say('clipboard blocked: the JSON is in the box');
          }
        }),
        btn('Import values', () => {
          try {
            tuning.import(area.value);
            draw();
            say('tuned values imported');
          } catch (e) {
            say(`not imported: ${e instanceof Error ? e.message : e}`, true);
          }
        }),
      ),
      area,
    );
  draw();
  const el = section('Expressions', box);
  el.dataset.section = 'expressions';
  el.open = sectionOpen;
  el.addEventListener('toggle', () => (sectionOpen = el.open));
  return el;
}
