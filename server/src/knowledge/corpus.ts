// The knowledge corpus: data/knowledge/*.md (public text, front-matter with title, source URL and fetch date), cut
// into ~700-character chunks along headings and paragraphs. Each chunk is embedded with its document title and
// section heading so a short chunk still says what it is about.

export type Doc = { id: string; title: string; source: string; fetched: string; body: string };
export type Chunk = { id: string; doc: string; title: string; source: string; fetched: string; text: string; embedText: string };

export function parseDoc(id: string, md: string): Doc {
  const m = md.match(/^---\n([\s\S]*?)\n---\n/);
  const meta: Record<string, string> = {};
  for (const line of (m?.[1] ?? '').split('\n')) {
    const i = line.indexOf(':');
    if (i < 0) continue;
    const v = line.slice(i + 1).trim();
    try {
      meta[line.slice(0, i).trim()] = v.startsWith('"') ? JSON.parse(v) : v;
    } catch {
      meta[line.slice(0, i).trim()] = v;
    }
  }
  return { id, title: meta.title ?? id, source: meta.source ?? '', fetched: meta.fetched ?? '', body: md.slice(m?.[0].length ?? 0).trim() };
}

const TARGET = 700;
const MAX = 1000;

export function chunkDocument(d: Doc): Chunk[] {
  const out: Chunk[] = [];
  let heading = '';
  let buf: string[] = [];
  const flush = () => {
    const text = buf.join('\n\n').trim();
    buf = [];
    if (text.length < 40) return;
    const n = out.length;
    out.push({ id: `${d.id}#${n}`, doc: d.id, title: d.title, source: d.source, fetched: d.fetched, text, embedText: `${d.title}${heading ? ` / ${heading}` : ''}\n${text}` });
  };
  for (const para of d.body.split(/\n{2,}/)) {
    const h = para.match(/^#{1,6}\s+(.+)$/);
    if (h && !para.includes('\n')) {
      if (buf.join('').length > TARGET / 3) flush();
      heading = h[1]!.trim();
      buf.push(para);
      continue;
    }
    // a paragraph longer than MAX is split on sentences (or lines)
    const pieces = para.length > MAX ? splitLong(para) : [para];
    for (const p of pieces) {
      if (buf.join('\n\n').length + p.length > TARGET && buf.length) flush();
      buf.push(p);
    }
  }
  flush();
  return out;
}

function splitLong(p: string): string[] {
  const parts = p.split(/(?<=[.!?])\s+|\n/);
  const out: string[] = [];
  let cur = '';
  for (const s of parts) {
    if (cur && cur.length + s.length > TARGET) {
      out.push(cur);
      cur = '';
    }
    cur += (cur ? ' ' : '') + s;
  }
  if (cur) out.push(cur);
  return out;
}
