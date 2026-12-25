// The page of the realism job: review/realism/index.html on the share, shown inside review/index.html. Numbers only.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { alike, allChecks, changes, latest, type Change, type Entry } from './job.ts';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const num = (x: number) => x.toFixed(Math.abs(x) >= 10 ? 0 : 2);
const WORD: Record<Change['status'], string> = { fails: 'now fails', worse: 'worse', better: 'better', passes: 'now passes', same: '' };
export const isRegression = (c: Change) => c.status === 'fails' || c.status === 'worse';

export type Summary = { entry: Entry; before?: Entry; live?: Entry; sinceLast: Change[]; againstLive: Change[]; passed: number; measured: number; blocking: string[] };

/** The newest run of each head, against that head's run before it and against the live head's newest. */
export function summarise(history: Entry[], heads: { live: string; candidates: string[] }): Summary[] {
  const checks = allChecks();
  return [heads.live, ...heads.candidates].flatMap((head) => {
    const entry = latest(history, (e) => e.head === head && !e.look);
    if (!entry) return [];
    const like = alike(entry);
    const before = latest(history, (e) => e.head === head && e.run !== entry.run && e.date <= entry.date && like(e));
    const live = head === heads.live ? undefined : latest(history, (e) => e.head === heads.live && like(e));
    const verdicts = Object.values(entry.checks).filter(([v]) => v !== null);
    return [{
      entry, before, live, passed: verdicts.filter(([, p]) => p).length, measured: verdicts.length,
      sinceLast: before ? changes(before.checks, entry.checks, checks) : [], againstLive: live ? changes(live.checks, entry.checks, checks) : [],
      // a blocking check that wasn't measured is not a pass
      blocking: checks.filter((c) => c.block && !entry.checks[c.id]?.[1]).map((c) => c.id),
    }];
  });
}

const list = (cs: Change[]) => cs.map((c) => `<li class="${isRegression(c) ? 'bad' : 'good'}">${c.block ? '<b>' : ''}${esc(c.id)}${c.block ? '</b>' : ''} ${WORD[c.status]}: ${num(c.before)} → ${num(c.after)} (noise ±${num(c.noise)})</li>`).join('');
const moved = (title: string, cs: Change[]) => {
  const some = cs.filter((c) => c.status !== 'same').sort((a, b) => Number(isRegression(b)) - Number(isRegression(a)));
  return `<h3>${title}: ${some.filter(isRegression).length} worse, ${some.filter((c) => !isRegression(c)).length} better</h3>${some.length ? `<ul>${list(some)}</ul>` : ''}`;
};

export function page(all: Summary[], generated = new Date()): string {
  const checks = allChecks();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>owyn.ai realism</title><style>
body{margin:0;padding:8px 12px;background:#1d1d1d;color:#ddd;font:14px/1.5 system-ui,sans-serif}
.muted{color:#888} .bad{color:#f99} .good{color:#9c9} h2{margin:12px 0 0;font-size:17px} h3{margin:6px 0 0;font-size:14px;font-weight:600} ul{margin:2px 0}
table{border-collapse:collapse;margin:8px 0} td,th{border:1px solid #333;padding:1px 8px;text-align:right} td:first-child,th:first-child{text-align:left}</style></head><body>
<p class="muted">Realism suite, updated ${generated.toISOString().slice(0, 16).replace('T', ' ')} UTC. Bold checks block publishing. Numbers only; a change counts when it is more than twice the noise.</p>
${all.map((s) => `<h2>${esc(s.entry.head)}: ${s.passed} of ${s.measured} checks pass, ${s.blocking.length} blocking failure${s.blocking.length === 1 ? '' : 's'}</h2>
<p class="muted">${esc(s.entry.run)} · ${esc(s.entry.sha256.slice(0, 12))} · code ${esc(s.entry.code)}</p>
${s.blocking.length ? `<p class="bad">Blocking: ${s.blocking.map(esc).join(', ')}</p>` : ''}
${s.before ? moved(`Since ${esc(s.before.run)}${s.before.sha256 === s.entry.sha256 ? ' (same head, other code)' : ''}`, s.sinceLast) : '<p class="muted">First run of this head with this version of the suite.</p>'}
${s.live ? moved('Against the live head', s.againstLive) : ''}`).join('\n')}
<details><summary>All checks</summary><table><tr><th>Check</th><th>Noise</th>${all.map((s) => `<th>${esc(s.entry.head)}</th>`).join('')}</tr>
${checks.map((c) => `<tr><td>${c.block ? '<b>' : ''}${esc(c.id)}${c.block ? '</b>' : ''}</td><td>${c.noise === undefined ? '-' : `±${num(c.noise)}`}</td>${all.map((s) => {
    const [v, p] = s.entry.checks[c.id] ?? [null, null];
    return `<td class="${p === false ? 'bad' : ''}">${v === null ? '-' : num(v)}</td>`;
  }).join('')}</tr>`).join('\n')}</table></details>
</body></html>
`;
}

export function writeReport(review: string, all: Summary[]): string {
  const dir = join(review, 'realism');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), page(all));
  return join(dir, 'index.html');
}
