import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureConsole, run } from '../test/run.ts';

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs/promises', () => ({
  mkdir: async () => {},
  readdir: async () => [...disk.keys()].map((k) => k.replace('data/knowledge/', '')),
  readFile: async (p: string) => disk.get(p)!,
  writeFile: async (p: string, data: string) => void disk.set(p, data),
}));

const load = (args: string[]) => run(() => import('./fetch.ts'), args);
const doc = (id: string) => disk.get(`data/knowledge/${id}.md`);

const page = (body: string) => `Title: x\nStatus: published\n\n${body}`;
const resume = page([
  '## Work', '~~~mermaid\ngraph\n~~~', '[TOC]', 'I <b>built</b> [things](http://x) &amp; more&#33; &#x41; &nope; ![img](y.png)', '<!-- hidden --><script>bad()</script>',
  '```\n<kept> &amp;\n```',
].join('\n\n'));

const repos = [
  { name: 'tool', fork: false, description: 'A tool', html_url: 'https://github.com/owynrichen/tool', pushed_at: '2026-01-02T00:00:00Z', language: 'Go' },
  { name: 'bare', fork: false, description: null, html_url: 'https://github.com/owynrichen/bare', pushed_at: '2025-01-02T00:00:00Z', language: null },
  { name: 'forked', fork: true, description: null, html_url: '', pushed_at: '', language: null },
  { name: 'test', fork: false, description: null, html_url: '', pushed_at: '', language: null },
];
const readme = '# Tool\n\n![badge](b)\n\nDoes [work](http://w) <https://a.example> <br>\n\n| t |\nhttps://bare.example\n---\n\n```sh\nx\n```\n\n## Installation\n\nnpm i';

/** routes by URL: a string is a 200 body, a number a status */
let routes: Record<string, string | number>;
const calls: string[] = [];
beforeEach(() => {
  disk.clear();
  calls.length = 0;
  routes = {
    'https://raw.githubusercontent.com/robots.txt': 404,
    'https://www.discogs.com/robots.txt': 'User-agent: nobody\nDisallow: /\nUser-agent: *\nDisallow: /search*$\nDisallow:\n',
    'https://api.github.com/users/owynrichen/repos': JSON.stringify(repos),
    '/content/pages/resume.md': resume,
    '/content/leadership.md': 'Status: draft\n\nsecret',
    '/content/deepfaking_my_voice.md': page('My mom laughed.\nThe voice works.'),
    '/content/planes_around_the_earth.md': 500,
    '/content/post.md': 404,
    'new-gears-and-ajax': '<html><body><nav>menu</nav><main><h2>Gears and MySpace</h2><ul><li>Speaker:</li></ul><p>Owyn on adding search to their mail system.</p><footer>f</footer></main></body></html>',
    'myspace-message-center': '<article>no markers here</article>',
    'discogs.com/release': '<html><body>Label\n<p>Format:</p><p>CD</p><p>1</p><p>Intro</p><p>Buy Digital Album now</p>Barcode and Other Identifiers</body></html>',
    'oregonnews': '<html><pre class="ocr">junk in 1999 joined the Proz and Con-\nz, rap legend Jay-Z. more</pre></html>',
    'HEAD/README.md': 404,
    '/tool/HEAD/README.md': readme,
  };
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    const hit = Object.entries(routes).reverse().find(([k]) => url.includes(k))?.[1];
    if (hit === undefined) throw new Error('offline');
    return typeof hit === 'number' ? new Response('<html>no</html>', { status: hit }) : new Response(hit);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('knowledge fetch', () => {
  it('writes each public source with its citation, skipping what it may not or cannot read', async () => {
    const { out } = captureConsole();
    await load(['--fetch']);

    expect(doc('resume')).toMatch(/^---\ntitle: "Resume \(owynrichen.com\)"\nsource: "https:\/\/github.com\/.*"\nfetched: "\d{4}-\d\d-\d\d"\nkind: "own-writing"\n---/);
    expect(doc('resume')).toContain('I built things & more! A &nope;');
    expect(doc('resume')).toContain('<kept> &amp;');
    expect(doc('resume')).not.toMatch(/mermaid|TOC|bad\(\)|hidden|img/);
    expect(doc('deepfaking-voice')).toContain('The voice works.');
    expect(doc('deepfaking-voice')).not.toContain('mom');

    expect(out()).toContain('skip leadership-musings: not published');
    expect(out()).toContain('skip planes-around-the-world: HTTP 500');
    expect(out()).toContain('skip google-io-2008-launch: google-io-2008-launch: start marker not found');
    expect(doc('leadership-musings')).toBeUndefined();

    // only the main region, between the markers, with the note and joined label lines
    const io = doc('google-io-2008-listing')!;
    expect(io).toContain("> Google's Gears team blog listing");
    expect(io).toContain('Gears and MySpace');
    expect(io).not.toMatch(/menu|\nf\n/);
    expect(doc('discogs-posanegavybe')).toContain('Format: CD');
    expect(doc('discogs-posanegavybe')).toContain('1. Intro');
    expect(doc('discogs-posanegavybe')).not.toContain('Buy Digital');
    expect(doc('portland-observer-2018')).toContain('in 1999 joined the Proz and Conz, rap legend Jay-Z.');
    expect(doc('bandcamp-xennedys')).toBeUndefined();
    expect(calls.some((c) => c.includes('bandcamp'))).toBe(false);

    const gh = doc('github')!;
    expect(gh).toContain('## tool\n\nRepository: https://github.com/owynrichen/tool (last push 2026-01-02, Go)\nDescription: A tool\n\n# Tool');
    expect(gh).toContain('Does work https://a.example');
    expect(gh).not.toMatch(/npm i|badge|bare\.example|\| t \|/);
    expect(gh).toContain('## bare\n\nRepository: https://github.com/owynrichen/bare (last push 2025-01-02)');
    expect(gh).not.toMatch(/forked|## test/);
    // robots.txt is asked for once per origin
    expect(calls.filter((c) => c === 'https://raw.githubusercontent.com/robots.txt')).toHaveLength(1);
  });

  it('skips what robots.txt disallows and keeps going when it cannot be read', async () => {
    routes['https://www.discogs.com/robots.txt'] = 'User-agent: *\nDisallow: /release/*\n';
    delete routes['https://raw.githubusercontent.com/robots.txt'];
    routes['https://oregonnews.uoregon.edu/robots.txt'] = '<!doctype html>';
    routes['discogs.com/release'] = 'x';
    routes['new-gears-and-ajax'] = '<div>Gears and MySpace without its end</div>';
    const { out } = captureConsole();
    await load(['--fetch']);
    expect(out()).toContain('skip discogs-posanegavybe: disallowed by robots.txt');
    expect(out()).toContain('end marker not found');
    expect(doc('resume')).toBeDefined();
    expect(doc('portland-observer-2018')).toBeDefined();
  });

  it('continues past page and README network errors, keeping the old page and rebuilding the index', async () => {
    delete routes['/content/pages/resume.md'];
    disk.set('data/knowledge/resume.md', 'previous resume');
    routes['/content/planes_around_the_earth.md'] = page('Later page.');
    const fetchSource = globalThis.fetch;
    vi.stubEnv('CF_ACCOUNT_ID', 'acc');
    vi.stubEnv('CF_API_TOKEN', 'tok');
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/tool/HEAD/README.md')) throw new Error('offline');
      if (url.includes('/accounts/acc/ai/run/')) {
        const n = JSON.parse(String(init?.body)).text.length;
        return new Response(JSON.stringify({ result: { data: Array.from({ length: n }, () => [1, 2]) } }));
      }
      return fetchSource(url, init);
    }));
    const { out } = captureConsole();
    await load([]);
    expect(doc('resume')).toBe('previous resume');
    expect(doc('planes-around-the-world')).toContain('Later page.');
    expect(doc('github')).toContain('## bare');
    expect(disk.get('data/knowledge/index.json')).toBeDefined();
    expect(out()).toContain('skip resume: fetch failed');
    expect(out()).toContain('skip tool README: fetch failed');
  });

  it('keeps the previous GitHub corpus if the repository listing fails', async () => {
    delete routes['https://api.github.com/users/owynrichen/repos'];
    disk.set('data/knowledge/github.md', 'previous github');
    const { out } = captureConsole();
    await load(['--fetch']);
    expect(doc('github')).toBe('previous github');
    expect(out()).toContain('skip github: fetch failed');
  });

  it('embeds every chunk in batches and writes the index', async () => {
    disk.set('data/knowledge/a.md', `---\ntitle: "A"\nsource: "s"\n---\n\n${Array.from({ length: 30 }, (_, i) => `## H${i}\n\n${'word '.repeat(130)}`).join('\n\n')}`);
    disk.set('data/knowledge/index.json', 'old');
    const batches: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toContain('/accounts/acc/ai/run/@cf/baai/bge-m3');
      const n = JSON.parse(String(init.body)).text.length;
      batches.push(n);
      return new Response(JSON.stringify({ result: { data: Array.from({ length: n }, () => [1, 2]) } }));
    }));
    vi.stubEnv('CF_ACCOUNT_ID', 'acc');
    vi.stubEnv('CF_API_TOKEN', 'tok');
    vi.stubEnv('KNOWLEDGE_EMBED_MODEL', undefined);
    captureConsole();
    await load(['--index']);
    const index = JSON.parse(disk.get('data/knowledge/index.json')!);
    expect(index).toMatchObject({ model: '@cf/baai/bge-m3', dims: 2 });
    expect(batches[0]).toBe(20);
    expect(batches.reduce((a, b) => a + b)).toBe(index.chunks.length);
    expect([...new Float32Array(new Uint8Array(Buffer.from(index.chunks[0].v, 'base64')).buffer)]).toEqual([1, 2]);
  });

  it('refuses to index without credentials', async () => {
    vi.stubEnv('CF_ACCOUNT_ID', '');
    vi.stubEnv('CF_API_TOKEN', undefined);
    await expect(load(['--index'])).rejects.toThrow('CF_ACCOUNT_ID and CF_API_TOKEN');
  });
});
