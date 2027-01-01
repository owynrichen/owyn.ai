// The home-screen icons, manifest and link-preview tags (docs/architecture/client.md, "Icons and link previews"):
// everything index.html and the manifest name exists in public/ at the size they say.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { drift } from '../../tools/icons/set';

const html = readFileSync('index.html', 'utf8');
const manifest = JSON.parse(readFileSync('public/manifest.webmanifest', 'utf8')) as {
  name: string;
  display: string;
  icons: Array<{ src: string; sizes: string; purpose: string }>;
};
const pngSize = (path: string) => {
  const b = readFileSync(`public${path}`);
  return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
};
/** the first start-of-frame segment holds a JPEG's size */
const jpegSize = (path: string) => {
  const b = readFileSync(`public${path}`);
  let i = 2;
  while (!(b[i + 1]! >= 0xc0 && b[i + 1]! <= 0xc2)) i += 2 + b.readUInt16BE(i + 2);
  return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`;
};

describe('web app metadata', () => {
  it('links only files that exist', () => {
    const links = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon|manifest)" href="([^"]+)"/g)].map((m) => m[1]!);
    expect(links.length).toBe(6);
    for (const href of links) expect(existsSync(`public${href}`), href).toBe(true);
  });

  it('has icons of the sizes it declares', () => {
    for (const icon of manifest.icons) expect(pngSize(icon.src)).toBe(icon.sizes);
    expect(manifest.icons.map((i) => i.purpose)).toContain('maskable');
    expect(manifest).toMatchObject({ name: 'Owyn', display: 'standalone' });
    expect(pngSize('/apple-touch-icon.png')).toBe('180x180');
    expect(pngSize('/icons/favicon-16.png')).toBe('16x16');
    expect(pngSize('/icons/favicon-32.png')).toBe('32x32');
  });

  it('has icons and a link picture rendered from the live head, with the words of today (npm run icons)', () => {
    expect(drift('.', JSON.parse(readFileSync('data/art/live-head.json', 'utf8')) as { head: string; sha256: string })).toEqual([]);
  });

  it('gives shared links a 1200x630 picture by its full address, and says it is an AI', () => {
    expect(html).toContain('<meta property="og:image" content="https://owyn.ai/og.jpg" />');
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image" />');
    expect(html).toContain('<link rel="canonical" href="https://owyn.ai/" />');
    expect(jpegSize('/og.jpg')).toBe('1200x630');
    for (const [, text] of html.matchAll(/(?:og|twitter):description" content="([^"]+)"/g)) expect(text).toMatch(/\bAI\b.*[Nn]ot the real person/);
  });
});
