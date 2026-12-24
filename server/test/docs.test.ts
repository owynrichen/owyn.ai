import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// Keeps the docs true: links, repo paths, review dates and the index. settings.md freshness is checked in
// src/settings/settings.test.ts. Validate Mermaid fully with `npx -y -p @mermaid-js/mermaid-cli mmdc -i <file> -o <tmp>`.
const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const markdownIn = (dir: string): string[] =>
  readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const path = `${dir}/${e.name}`;
    if (e.isDirectory()) return path === 'docs/archive' ? [] : markdownIn(path);
    return e.name.endsWith('.md') ? [path] : [];
  });

const DOCS = ['README.md', 'AGENTS.md', 'CONTRIBUTING.md', 'kiosk/README.md', ...markdownIn('docs')];
const INDEX = 'docs/architecture/README.md';
const PAGES = [...markdownIn('docs/architecture'), ...markdownIn('docs/art')].filter((f) => f !== INDEX);

// Backticked paths that are deliberately absent: local, generated or gitignored files, and ones described as removed.
const ABSENT = new Set(['tools/lipsync/measure.ts', 'tools/artpc.local.json', 'tools/vad/.cache/', 'deploy/owyn-ai']); // the last is a kubectl resource
// this page quotes paths inside the repository it evaluates
const FOREIGN = new Set(['docs/art/humanoit-evaluation.md']);
const ABSENT_PATTERN = /^public\/models\/head-owyn-|\/dist\//;
const PATH = /^(?:src|server|shared|scripts|tools|deploy|docs|data|config|kiosk|public|\.github|\.opencode|\.beads)\/[\w./-]*$/;
const DIAGRAMS = /^(flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(-v2)?|erDiagram|gantt|journey|mindmap|timeline)\b/;

const prose = (text: string) => text.replace(/^```[\s\S]*?^```/gm, '');

// GitHub's heading anchors
function anchors(text: string): Set<string> {
  const seen = new Map<string, number>();
  const out = new Set<string>();
  for (const m of prose(text).matchAll(/^#{1,6} +(.*)$/gm)) {
    const slug = m[1]!
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}_\- ]/gu, '')
      .replace(/ /g, '-');
    const n = seen.get(slug) ?? 0;
    seen.set(slug, n + 1);
    out.add(n ? `${slug}-${n}` : slug);
  }
  return out;
}

function brokenLinks(file: string): string[] {
  const text = prose(read(file)).replace(/`[^`\n]*`/g, '``');
  const links = [...text.matchAll(/\]\(<?([^)\s>]+)>?\)/g), ...text.matchAll(/^\[[^\]]+\]:\s+(\S+)/gm)].map((m) => m[1]!);
  return links.filter((link) => {
    if (/^[a-z][a-z+.-]*:/i.test(link)) return false;
    const [path, anchor] = link.split('#') as [string, string?];
    const target = path ? resolve(dirname(join(ROOT, file)), path) : join(ROOT, file);
    if (!existsSync(target)) return true;
    return !!anchor && target.endsWith('.md') && statSync(target).isFile() && !anchors(read(relative(ROOT, target))).has(anchor);
  });
}

function missingPaths(file: string): string[] {
  const spans = [...prose(read(file)).matchAll(/`([^`\n]+)`/g)].flatMap((m) => m[1]!.split(/\s+/));
  return spans
    .map((s) => s.replace(/:\d+$/, '').replace(/[.,;]$/, ''))
    .filter((s) => PATH.test(s) && !s.includes('...') && !ABSENT.has(s) && !ABSENT_PATTERN.test(s))
    .filter((s) => !existsSync(join(ROOT, s)) && !existsSync(resolve(ROOT, dirname(file), s)));
}

describe('docs', () => {
  it.each(DOCS)('%s: relative links and anchors resolve', (file) => expect(brokenLinks(file)).toEqual([]));

  it.each(DOCS.filter((f) => !FOREIGN.has(f)))('%s: repo paths in backticks exist', (file) => expect(missingPaths(file)).toEqual([]));

  it.each(DOCS)('%s: mermaid blocks start with a diagram type', (file) => {
    for (const m of read(file).matchAll(/^```mermaid\n([\s\S]*?)^```/gm)) expect(m[1]!.trim()).toMatch(DIAGRAMS);
  });

  it.each(PAGES)('%s: has a "Last reviewed:" date and the index lists it with that date', (file) => {
    const date = read(file).match(/^Last reviewed: (\d{4}-\d{2}-\d{2})$/m)?.[1];
    expect(date).toBeDefined();
    const link = relative(dirname(INDEX), file);
    const row = read(INDEX).split('\n').find((l) => l.startsWith('|') && l.includes(`](${link})`));
    expect(row).toContain(`| ${date} |`);
  });
});
