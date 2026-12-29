// POST /api/reports: a visitor's problem report, filed as a public GitHub issue (docs/architecture/problem-reports.md).
// Order matters: the cheap refusals come first, the shared hourly and daily caps are only taken by a report that passed
// the challenge, and nothing is published that the content check didn't pass. A report told to Owyn (spoken.ts) goes through
// the same `submit`.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { REPORT_LIMITS, type ProblemReport, type ReportAnswer } from '../../../shared/reports.ts';
import { HourlyCap } from '../guard/limits.ts';
import { cleanReport, issueDraft, parseReport, type ReportSource } from './draft.ts';
import { GitHubIssues } from './github.ts';

export type ReportsMode = 'off' | 'operator' | 'on';
export type ReportsConfig = { mode: ReportsMode; token: string; repo: string; operatorToken: string; perIpPerHour: number; perHour: number; perDay: number };

export type ReportsDeps = {
  originAllowed: (req: IncomingMessage) => boolean;
  /** what the per-visitor limits count by */
  visitor: (req: IncomingMessage) => { ip: string; key: string };
  bearerOk: (req: IncomingMessage, token: string) => boolean;
  /** null = Turnstile is off */
  challenge: ((token: string | undefined, ip: string) => Promise<boolean>) | null;
  /** null = moderation is off */
  safe: ((text: string) => Promise<'safe' | 'unsafe' | 'error'>) | null;
  /** lines that may never be published (server/src/guard/reply-filter.ts) */
  isPrivate: () => (line: string) => boolean;
  /** false past the spend hard cap: the content check costs money */
  open: () => boolean;
  usedToday: () => number;
  take: () => void;
  count: (outcome: string) => void;
};

export type Submitted = { status: number; body: ReportAnswer; outcome: string };

const TOKEN_MIN = 16;
const BODY_MS = 10_000;
const real = (secret: string) => !!secret && !secret.startsWith('REPLACE');

/** Whether reports can be on with this config, and why not. */
export function reportsNote(c: ReportsConfig, moderated: boolean): string {
  if (c.mode === 'off') return 'off (BUG_REPORTS)';
  if (!real(c.token)) return 'off (needs GITHUB_ISSUES_TOKEN)';
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.repo)) return 'off (GITHUB_ISSUES_REPO is not owner/name)';
  if (c.mode === 'operator') return real(c.operatorToken) && c.operatorToken.length >= TOKEN_MIN ? 'operator only' : `off (needs BUG_REPORTS_OPERATOR_TOKEN, ${TOKEN_MIN}+ characters)`;
  return moderated ? 'on' : 'off (needs MODERATION)';
}

/** The request body, or null when it is over the limit, too slow or broken off. */
function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const parts: Buffer[] = [];
    let size = 0;
    const done = (v: string | null) => {
      clearTimeout(timer);
      req.off('data', onData);
      resolve(v);
    };
    const onData = (b: Buffer) => {
      size += b.length;
      if (size > REPORT_LIMITS.body) done(null);
      else parts.push(b);
    };
    const timer = setTimeout(() => done(null), BODY_MS);
    req.on('data', onData);
    req.once('end', () => done(Buffer.concat(parts).toString('utf8')));
    req.once('error', () => done(null));
    req.once('close', () => done(null));
  });
}

export function createReports(c: ReportsConfig, d: ReportsDeps, issues = new GitHubIssues({ token: c.token, repo: c.repo, onSettled: (s) => d.count(s) })) {
  const note = reportsNote(c, !!d.safe);
  const mode: ReportsMode = note.startsWith('off') ? 'off' : c.mode;
  const perVisitor = new HourlyCap(c.perIpPerHour);
  const total = new HourlyCap(c.perHour);

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const answer = (status: number, body: ReportAnswer, outcome?: string) => {
      if (outcome) d.count(outcome);
      // an unread body would otherwise be taken for the next request on this connection
      if (!req.complete) res.setHeader('connection', 'close');
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    };
    if (mode === 'off') return answer(404, { error: 'Problem reports are off.' });
    if (req.method !== 'POST') return answer(405, { error: 'POST only.' });
    // a JSON type also makes a browser ask before posting from another site
    if (!d.originAllowed(req) || !/^application\/json\b/i.test(req.headers['content-type'] ?? '')) return answer(403, { error: 'Not allowed.' }, 'refused');
    const { ip, key } = d.visitor(req);
    if (!perVisitor.has(key)) return answer(429, { error: "That's a lot of reports for one hour. Please try again later." }, 'limited');
    // every try counts, so guessing the operator code is limited too
    perVisitor.add(key);
    if (mode === 'operator' && !d.bearerOk(req, c.operatorToken)) return answer(403, { error: 'That operator code is wrong.' }, 'refused');
    const raw = await readBody(req);
    if (raw === null) return answer(413, { error: 'That report is too long.' }, 'invalid');
    const report = parseReport(raw);
    if (!report) return answer(400, { error: 'Please describe the problem.' }, 'invalid');
    if (mode === 'on' && d.challenge && !(await d.challenge(report.turnstileToken, ip))) return answer(403, { error: "We couldn't check that you're human. Please try again." }, 'challenge');
    const r = await submit(report, 'form');
    return answer(r.status, r.body, r.outcome);
  }

  const roomForAll = () => total.has('') && d.usedToday() < c.perDay;

  /** From the shared limits on: the same for every way a report comes in. */
  async function submit(report: ProblemReport, source: ReportSource): Promise<Submitted> {
    const answer = (status: number, body: ReportAnswer, outcome: string): Submitted => ({ status, body, outcome });
    if (!d.open()) return answer(503, { error: 'Reports are resting until tomorrow.' }, 'limited');
    if (!roomForAll()) return answer(429, { error: 'Lots of reports came in just now. Please try again later.' }, 'limited');
    total.add('');
    d.take();

    const clean = cleanReport(report, d.isPrivate);
    const removed: Array<'conversation' | 'details'> = [];
    const details = [clean.gpu, clean.params, clean.errors].filter(Boolean).join('\n');
    const check = async (text: string) => (!text ? 'safe' : d.safe ? d.safe(text) : 'unchecked');
    const [words, extra, talk] = await Promise.all([check(clean.description), check(details), check(clean.conversation)]);
    if (words === 'error') return answer(503, { error: "The report couldn't be checked just now. Please try again in a minute." }, 'check_failed');
    if (words === 'unsafe') return answer(422, { error: "Reports are public, and this text can't be published. Please word it differently." }, 'unsafe');
    if (extra === 'unsafe' || extra === 'error') {
      Object.assign(clean, { gpu: '', params: '', errors: '' });
      removed.push('details');
    }
    // what was said is only published when it was checked, in operator mode too
    if (talk !== 'safe') {
      clean.conversation = '';
      removed.push('conversation');
    }
    const r = await issues.file(issueDraft(report, clean, source));
    if (r.state === 'failed') return answer(502, { error: "The report couldn't be filed. Please try again later." }, 'failed');
    const more = removed.length ? { removed } : {};
    if (r.state === 'queued') return answer(202, { state: 'queued', ...more }, 'queued');
    return answer(201, { state: 'filed', url: r.url, ...more }, r.state);
  }

  /**
   * A confirmed report from a session (its origin and Turnstile were checked when it started). It counts as one of the
   * visitor's tries. Only when reports are on for everyone: a session can't show the operator's code.
   */
  async function fileSpoken(report: Pick<ProblemReport, 'description' | 'category' | 'context'>, key: string): Promise<Submitted> {
    const run = async (): Promise<Submitted> => {
      if (mode !== 'on') return { status: 404, body: { error: 'Problem reports are off.' }, outcome: 'refused' };
      if (!perVisitor.has(key)) return { status: 429, body: { error: "That's a lot of reports for one hour." }, outcome: 'limited' };
      perVisitor.add(key);
      // the same shape check; no settings, errors or conversation go along
      const checked = parseReport(JSON.stringify({ description: report.description, category: report.category, context: report.context }));
      return checked ? submit(checked, 'voice') : { status: 400, body: { error: 'Please describe the problem.' }, outcome: 'invalid' };
    };
    const r = await run();
    d.count(r.outcome);
    return r;
  }

  /** whether a report from this visitor would get past the limits now */
  const hasRoom = (key: string) => mode === 'on' && d.open() && perVisitor.has(key) && roomForAll();

  return { mode, note, handle, fileSpoken, hasRoom, isPrivate: d.isPrivate, sweep: () => (perVisitor.sweep(), total.sweep()) };
}
