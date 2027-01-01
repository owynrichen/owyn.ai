// The published icon set and link picture: which files they are, the words on the picture, and the record that ties
// them to the head they were rendered from (docs/architecture/client.md, "Icons and link previews").
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Owyn's pick (2026-12-30) of the options tools/icons/make.ts draws */
export const OPTION = 'turned-monogram';
export const RECORD = 'data/art/icons.json';
/** a drawn file -> where the site serves it from */
export const PUBLIC: Record<string, string> = {
  'favicon-16.png': 'public/icons/favicon-16.png',
  'favicon-32.png': 'public/icons/favicon-32.png',
  'favicon.ico': 'public/favicon.ico',
  'favicon.svg': 'public/favicon.svg',
  'apple-touch-icon.png': 'public/apple-touch-icon.png',
  'icon-192.png': 'public/icons/icon-192.png',
  'icon-512.png': 'public/icons/icon-512.png',
  'icon-maskable-512.png': 'public/icons/icon-maskable-512.png',
  'og.jpg': 'public/og.jpg',
};
export type IconRecord = { head: string; sha256: string; option: string; tagline: string; files: Record<string, string> };

/** The words on the link picture are the shared link's description in index.html, so they can't drift apart. */
export function tagline(html: string): string {
  const text = html.match(/<meta property="og:description" content="([^"]+)"/)?.[1];
  if (!text) throw new Error('index.html has no og:description');
  return text;
}

export type Sentence = { small: boolean; words: Array<{ word: string; bold: boolean }> };

/**
 * How the words are set (Owyn, 2027-01-01), by their place in the text and never by a copy of it: in the first sentence
 * what follows the comma is bold, the middle sentences are smaller, and the last is bold.
 */
export function setting(text: string): Sentence[] {
  const all = text.split(/(?<=\.)\s+/);
  return all.map((sentence, i) => {
    const last = i === all.length - 1;
    let bold = last;
    return {
      small: i > 0 && !last,
      words: sentence.split(' ').map((word) => {
        const set = { word, bold };
        if (i === 0 && word.endsWith(',')) bold = true;
        return set;
      }),
    };
  });
}

const hash = (file: string) => (existsSync(file) ? createHash('sha256').update(readFileSync(file)).digest('hex') : '');

export function record(root: string, live: { head: string; sha256: string }): IconRecord {
  return {
    head: live.head,
    sha256: live.sha256,
    option: OPTION,
    tagline: tagline(readFileSync(join(root, 'index.html'), 'utf8')),
    files: Object.fromEntries(Object.values(PUBLIC).map((f) => [f, hash(join(root, f))])),
  };
}

/** Why the committed icons aren't those of the live head and today's words; empty when they are. */
export function drift(root: string, live: { head: string; sha256: string }): string[] {
  const was = JSON.parse(readFileSync(join(root, RECORD), 'utf8')) as IconRecord;
  const now = record(root, live);
  return [
    ...(['head', 'sha256', 'option', 'tagline'] as const).filter((k) => was[k] !== now[k]).map((k) => `${k} is ${was[k]}, should be ${now[k]}`),
    ...Object.entries(now.files).filter(([f, h]) => was.files[f] !== h).map(([f]) => `${f} is not the file that was rendered`),
  ];
}
