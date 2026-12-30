// One look at one approved picture (docs/architecture/vision-spec.md, section 6): the picture check and the description run
// side by side, the description is cleaned and moderated, and only that text leaves here. Every failure ends in a fixed
// line. The picture is never logged, stored or kept past this function.
import { readFile } from 'node:fs/promises';
import type { Cover } from '../../../shared/protocol.ts';
import type { PictureDescriber, UsageFn, Vision } from '../engines/types.ts';
import { coverNote, isCovered } from './covers.ts';
import { checkDescription, describeSchema, plainText, READ_NOTE, wrapDescription, type Description } from './description.ts';

/** What Owyn says when there is no description. Fixed text, so it needs no model. */
export const LINES = {
  capped: "I've done enough looking for today. Happy to keep talking, though.",
  session: "That's enough looking for one conversation. Happy to keep talking, though.",
  soon: 'Give me a few seconds before I look again.',
  no_camera: "I can't see anything, the camera's off.",
  no_detector: "I can't take a look right now.",
  unsafe: "I'd rather not describe that one. Ask me something else?",
  failed: "I couldn't make that out. Want to try again?",
  guess: "I'll stick to what's plain to see, and not guess about people. Ask me something else?",
  nobody: "I can't make out who's there. Part of the picture is covered, so there may well be someone.",
  expression: "Faces are covered before I get a picture, so I can't tell anyone's expression.",
} as const;

export type LookOutcome = 'answered' | 'unsafe' | 'check_failed' | 'failed' | 'dropped' | 'interrupted';
export type LookResult = { outcome: 'answered'; data: string } | { outcome: Exclude<LookOutcome, 'answered'> };

export type Prompts = { describe: string; answer: string; later: string };

/** The sections of config/vision.md. */
export function parsePrompts(md: string): Prompts {
  const section = (name: string) => {
    const text = md.split(/^## /m).slice(1).find((s) => s.startsWith(`${name}\n`));
    if (!text) throw new Error(`vision prompt: no "## ${name}" section`);
    return text.slice(name.length).trim();
  };
  return { describe: section('describe'), answer: section('answer'), later: section('later') };
}

export const loadPrompts = async (file: string) => parsePrompts(await readFile(file, 'utf8'));

export type LookDeps = {
  vision: Vision;
  prompt: string;
  timeoutMs: number;
  totalMs: number;
  /** true = the text may be used; anything else (unsafe, error) is false */
  moderate(text: string): Promise<boolean>;
  meter(model: string, input: number, output: number): void;
};

/** `covers`: what the device covered; null = it didn't say */
export type Look = { readText: boolean; covers: readonly Cover[] | null };

export async function look(jpeg: Buffer, { readText, covers }: Look, d: LookDeps, signal: AbortSignal): Promise<LookResult> {
  const stop = new AbortController();
  const all = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(d.totalMs)]);
  const attempt = <T>(model: string, run: (s: AbortSignal, usage: UsageFn) => Promise<T>) => {
    const s = AbortSignal.any([all, AbortSignal.timeout(d.timeoutMs)]);
    return run(s, (input, output) => d.meter(model, input, output));
  };
  const describe = async (): Promise<Description | null> => {
    const prompt = [d.prompt, isCovered(covers) && coverNote(covers), readText && READ_NOTE].filter(Boolean).join('\n\n');
    const by = (m: PictureDescriber) => attempt(m.model, async (s, usage) => ({ raw: await m.describe(jpeg, prompt, describeSchema(readText), s, usage) }));
    const { raw } = await by(d.vision.describer).catch((err) => {
      if (!d.vision.fallback || all.aborted) throw err;
      return by(d.vision.fallback);
    });
    return checkDescription(raw, { readText, covers });
  };
  try {
    const { checker } = d.vision;
    const checked = attempt(checker.model, (s, usage) => checker.check(jpeg, s, usage)).catch(() => null);
    const described = describe().then((description) => ({ description }), () => null);
    const verdict = await checked;
    if (signal.aborted) return { outcome: 'interrupted' };
    if (!verdict) return { outcome: 'check_failed' };
    if (verdict.unsafe) return { outcome: 'unsafe' };
    const result = await described;
    if (signal.aborted) return { outcome: 'interrupted' };
    if (!result) return { outcome: 'failed' };
    const { description } = result;
    if (!description) return { outcome: 'dropped' };
    if (description.text && (verdict.document || verdict.orders)) {
      delete description.text;
      description.writing = 'present, not read';
    }
    const text = plainText(description);
    if (text && !(await d.moderate(text).catch(() => false))) return { outcome: 'dropped' };
    return { outcome: 'answered', data: wrapDescription(description) };
  } finally {
    stop.abort();
    jpeg.fill(0);
  }
}
