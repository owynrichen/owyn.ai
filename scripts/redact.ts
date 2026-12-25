// Runs a command with secrets masked in everything it prints, so a slip (`env`, a debug log, an error that echoes a
// header) can't put a key in a terminal, an agent's session log or CI output (docs/architecture/security.md, "Agents").
//   npm run -s redact -- <command> [args...]      # or: <command> | npm run -s redact
// Masked: the value of every secret-named variable in the environment wherever it appears, whatever follows a
// secret-named variable (NAME=..., "NAME": "..."), bearer tokens, private keys and well-known key formats.
import { spawn } from 'node:child_process';
import { constants } from 'node:os';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';

const MASK = '[redacted]';
const SECRET_NAME = /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|WEBHOOK_URL)$/i;
const ASSIGNED = /\b([A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?|WEBHOOK_URL))(["']?\s*[=:]\s*)(?:"[^"\n]*"|'[^'\n]*'|[^\s"',;]+)/g;
const FORMATS = [
  /\bsk[-_][A-Za-z0-9_-]{16,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}|\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /AGE-SECRET-KEY-[A-Z0-9-]+/g,
  /\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]+/g,
];

/** the values to mask: secret-named variables long enough not to match ordinary words */
export function secretValues(env: Record<string, string | undefined>): string[] {
  const values = Object.entries(env).flatMap(([k, v]) => (v && v.length >= 8 && SECRET_NAME.test(k) ? [v] : []));
  // longest first, so a value that contains another is masked whole
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

export function redact(line: string, values: readonly string[] = []): string {
  let out = line;
  for (const v of values) out = out.replaceAll(v, MASK).replaceAll(encodeURIComponent(v), MASK);
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9+/_.~=-]{8,}/gi, `$1 ${MASK}`).replace(ASSIGNED, (_m, name: string, eq: string) => `${name}${eq}${MASK}`);
  for (const f of FORMATS) out = out.replace(f, MASK);
  return out;
}

/** copies `from` to `to` line by line, masked; resolves at the end of `from` */
export async function pipeRedacted(from: Readable, to: Writable, values: readonly string[]): Promise<void> {
  for await (const line of createInterface({ input: from, crlfDelay: Infinity })) to.write(`${redact(line, values)}\n`);
}

export async function main(argv: string[], env = process.env): Promise<number> {
  const values = secretValues(env);
  if (!argv.length) {
    await pipeRedacted(process.stdin, process.stdout, values);
    return 0;
  }
  const child = spawn(argv[0]!, argv.slice(1), { env, stdio: ['inherit', 'pipe', 'pipe'] });
  const forward = (sig: NodeJS.Signals) => void child.kill(sig);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, forward);
  const code = new Promise<number>((resolve) => {
    child.on('error', (err) => {
      console.error(redact(err.message, values));
      resolve(127);
    });
    child.on('exit', (c, sig) => resolve(c ?? 128 + (sig ? constants.signals[sig] : 0)));
  });
  await Promise.all([pipeRedacted(child.stdout, process.stdout, values), pipeRedacted(child.stderr, process.stderr, values)]);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.off(sig, forward);
  return code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main(process.argv.slice(2));
