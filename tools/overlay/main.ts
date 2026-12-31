// Starts the page with what its other scripts have added (page.ts writes them): the clips of run.ts, the states of states-run.ts, or both.
import { player, type ClipData } from './player.ts';
import type { StatesData } from './states.ts';
import { stateView } from './stateview.ts';

const page = window as unknown as { OVERLAY: ClipData[]; STATES?: StatesData; overlay?: ReturnType<typeof player>; states?: ReturnType<typeof stateView> };
const clips = page.OVERLAY;
if (clips.length) page.overlay = player(clips);
if (page.STATES) {
  const video = [...document.body.querySelectorAll<HTMLElement>(':scope > main, :scope > aside')];
  const tabs = document.createElement('div');
  tabs.id = 'tabs';
  tabs.className = 'row';
  const go = (states: boolean) => {
    page.states!.page.hidden = !states;
    for (const e of video) e.hidden = states;
    if (states) page.overlay?.pause();
    [...tabs.children].forEach((b, i) => b.classList.toggle('on', (i === 0) === states));
  };
  page.states = stateView(page.STATES, document, clips.length ? (clip, head, t) => { if (page.overlay!.openAt(clip, head, t)) go(false); } : undefined);
  for (const [name, states] of [['States', true], ['Videos', false]] as const) {
    if (!states && !clips.length) continue;
    tabs.append(Object.assign(document.createElement('button'), { textContent: name, onclick: () => go(states) }));
  }
  document.body.prepend(tabs);
  go(true);
}
