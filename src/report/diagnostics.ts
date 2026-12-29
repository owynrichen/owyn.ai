// What a problem report can say about this page: recent errors and the last few lines of the conversation. Both stay in this
// page's memory until the visitor sends a report that includes them (docs/architecture/problem-reports.md).
import { REPORT_LIMITS, type ConversationLine } from '../../shared/reports';

const errors: string[] = [];
const said: ConversationLine[] = [];

/** One line without this site's address, other addresses' paths and queries, or blob names. */
export function errorLine(e: unknown): string {
  const err = e instanceof Error ? e : null;
  const frame = err?.stack?.split('\n').find((l) => /:\d+:\d+/.test(l) && !l.includes(err.message));
  const text = err ? `${err.name}: ${err.message}${frame ? ` (${frame.trim()})` : ''}` : typeof e === 'string' ? e : Object.prototype.toString.call(e);
  return text
    .replaceAll(location.origin, '')
    .replace(/\?[^\s:)]*/g, '')
    .replace(/\b(?:https?|wss?|blob):\S+/g, '<link>')
    .replace(/\s+/g, ' ')
    .slice(0, REPORT_LIMITS.errorChars);
}

export function noteError(kind: string, e: unknown) {
  const line = `${kind}: ${errorLine(e)}`.slice(0, REPORT_LIMITS.errorChars);
  // the same error every frame would push out the ones before it
  if (errors.at(-1) === line) return;
  errors.push(line);
  if (errors.length > REPORT_LIMITS.errors) errors.shift();
}

export function watchErrors(target: Window = window) {
  target.addEventListener('error', (e) => noteError('error', e.error ?? e.message));
  target.addEventListener('unhandledrejection', (e) => noteError('rejection', e.reason));
  target.addEventListener('webglcontextlost', () => noteError('graphics', 'WebGL context lost'), true);
  const log = console.error;
  console.error = (...a: unknown[]) => {
    noteError('console', a.find((x) => x instanceof Error) ?? a[0]);
    log.apply(console, a);
  };
}

/** Adds to the recent conversation; Owyn's reply arrives in pieces, which join up. */
export function heard(who: ConversationLine['who'], text: string) {
  if (!text) return;
  const last = said.at(-1);
  if (who === 'owyn' && last?.who === 'owyn') last.text = (last.text + text).slice(0, REPORT_LIMITS.lineChars);
  else said.push({ who, text: text.slice(0, REPORT_LIMITS.lineChars) });
  if (said.length > REPORT_LIMITS.conversation) said.shift();
}

export const recentErrors = () => [...errors];
export const recentConversation = () => said.map((l) => ({ ...l }));
