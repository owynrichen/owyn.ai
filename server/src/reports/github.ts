// Posts problem reports to GitHub: once while the visitor waits, then with backoff from a short in-memory queue. A report
// that says the same as one filed in the last week becomes a comment on that issue.
import type { IssueDraft } from './draft.ts';

export type FileResult = { state: 'filed' | 'duplicate'; url: string } | { state: 'queued' } | { state: 'failed' };

export type IssuesOptions = {
  token: string;
  /** owner/name */
  repo: string;
  fetch?: typeof fetch;
  now?: () => number;
  /** a queued report's end: 'filed', 'duplicate' or 'failed' */
  onSettled?: (state: 'filed' | 'duplicate' | 'failed') => void;
  log?: (msg: string) => void;
};

const TIMEOUT_MS = 8000;
const DEDUPE_MS = 7 * 86_400_000;
const MAX_REMEMBERED = 500;
const MAX_QUEUED = 20;
const MAX_ATTEMPTS = 8;
const MAX_COMMENTS = 5;

type Attempt = FileResult | { state: 'retry'; afterMs?: number };
type Queued = { draft: IssueDraft; attempts: number; at: number };

export class GitHubIssues {
  private seen = new Map<string, { at: number; number: number; url: string; comments: number }>();
  private queue: Queued[] = [];
  private running = false;
  private timer: NodeJS.Timeout | null = null;
  /** one request at a time, so two equal reports can't both open an issue */
  private last: Promise<unknown> = Promise.resolve();
  private fetch: typeof fetch;
  private now: () => number;

  constructor(private o: IssuesOptions) {
    this.fetch = o.fetch ?? ((...a) => fetch(...a));
    this.now = o.now ?? Date.now;
  }

  get queued() {
    return this.queue.length;
  }

  async file(draft: IssueDraft): Promise<FileResult> {
    const r = await this.attempt(draft);
    if (r.state !== 'retry') return r;
    if (this.queue.length >= MAX_QUEUED) return { state: 'failed' };
    this.queue.push({ draft, attempts: 1, at: this.now() + this.delay(1, r.afterMs) });
    this.schedule();
    return { state: 'queued' };
  }

  /** Works through what is due; the timer calls it. */
  async run() {
    if (this.running) return;
    this.running = true;
    for (const q of this.queue.filter((x) => x.at <= this.now())) {
      const r = await this.attempt(q.draft);
      q.attempts++;
      if (r.state === 'retry' && q.attempts < MAX_ATTEMPTS) {
        q.at = this.now() + this.delay(q.attempts, r.afterMs);
        continue;
      }
      this.queue.splice(this.queue.indexOf(q), 1);
      this.o.onSettled?.(r.state === 'filed' || r.state === 'duplicate' ? r.state : 'failed');
    }
    this.running = false;
    this.schedule();
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private delay(attempts: number, afterMs = 0) {
    return Math.max(Math.min(afterMs, 3_600_000), Math.min(3_600_000, 30_000 * 2 ** (attempts - 1)) * (0.8 + Math.random() * 0.4));
  }

  private schedule() {
    this.stop();
    if (!this.queue.length || this.running) return;
    this.timer = setTimeout(() => void this.run(), Math.max(0, Math.min(...this.queue.map((q) => q.at)) - this.now()));
    this.timer.unref?.();
  }

  private attempt(draft: IssueDraft): Promise<Attempt> {
    const next = this.last.then(() => this.post(draft));
    this.last = next;
    return next;
  }

  private async post(draft: IssueDraft): Promise<Attempt> {
    const now = this.now();
    for (const [k, v] of this.seen) if (now - v.at > DEDUPE_MS || this.seen.size > MAX_REMEMBERED) this.seen.delete(k);
    const dup = this.seen.get(draft.dedupe);
    if (dup && dup.comments >= MAX_COMMENTS) return { state: 'duplicate', url: dup.url };
    let res: Response;
    try {
      res = await this.fetch(`https://api.github.com/repos/${this.o.repo}/issues${dup ? `/${dup.number}/comments` : ''}`, {
        method: 'POST',
        // a redirect (a renamed repository) must not carry the token elsewhere
        redirect: 'manual',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          authorization: `Bearer ${this.o.token}`,
          accept: 'application/vnd.github+json',
          'x-github-api-version': '2022-11-28',
          'content-type': 'application/json',
          'user-agent': 'owyn-ai-server',
        },
        body: JSON.stringify(dup ? { body: draft.body } : { title: draft.title, body: draft.body, labels: draft.labels }),
      });
    } catch {
      this.log('no answer');
      return { state: 'retry' };
    }
    if (res.ok) {
      if (dup) {
        dup.comments++;
        void res.body?.cancel();
        return { state: 'duplicate', url: dup.url };
      }
      const j = (await res.json().catch(() => null)) as { number?: unknown } | null;
      const number = Number.isInteger(j?.number) ? (j!.number as number) : 0;
      const url = `https://github.com/${this.o.repo}/issues${number ? `/${number}` : ''}`;
      if (number) this.seen.set(draft.dedupe, { at: now, number, url, comments: 0 });
      return { state: 'filed', url };
    }
    void res.body?.cancel();
    // the status only: an answer could quote the request
    this.log(`HTTP ${res.status}`);
    const retryAfter = Number(res.headers.get('retry-after')) * 1000;
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000 - now;
    const limited = res.status === 429 || (res.status === 403 && (retryAfter > 0 || res.headers.get('x-ratelimit-remaining') === '0'));
    if (limited) return { state: 'retry', afterMs: retryAfter > 0 ? retryAfter : Math.max(0, reset || 0) };
    return res.status >= 500 ? { state: 'retry' } : { state: 'failed' };
  }

  private log(why: string) {
    (this.o.log ?? console.warn)(`problem report: GitHub ${why}`);
  }
}
