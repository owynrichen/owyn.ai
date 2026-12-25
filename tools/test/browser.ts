// A fake of playwright-core and of a vite dev server: page.evaluate runs the callback here, against whatever fake
// browser globals the test has stubbed.

type Fake = {
  /** console messages the page "logs" once it has navigated */
  logs: string[];
  visited: string[];
  launches: unknown[];
  closed: number;
  served: number;
  routed: number;
  initScripts: Array<[Function, unknown]>;
  consoles: Array<(m: { text(): string; type(): string }) => void>;
};
const g = globalThis as { __browser?: Fake };
const fresh = (): Fake => ({ logs: [], visited: [], launches: [], closed: 0, served: 0, routed: 0, initScripts: [], consoles: [] });
export const fake: Fake = (g.__browser ??= fresh());
export const resetBrowser = () => Object.assign(fake, fresh());

/** a stand-in for pngjs that keeps sizes only: a "file" is `width,height` */
class Sheet {
  width: number;
  height: number;
  constructor(o: { width: number; height: number }) {
    this.width = o.width;
    this.height = o.height;
  }
  static bitblt(from: Sheet, to: Sheet, _sx: number, _sy: number, w: number, h: number, x: number, y: number) {
    if (w > from.width || h > from.height || x + w > to.width || y + h > to.height) throw new Error('bitblt reaches outside the image');
  }
  static sync = {
    write: (s: Sheet) => Buffer.from(`${s.width},${s.height}`),
    read: (b: Buffer) => {
      const [width, height] = b.toString().split(',').map(Number) as [number, number];
      return new Sheet({ width, height });
    },
  };
}
export const pngjs = { PNG: Sheet };

function newPage(viewport = { width: 4, height: 4 }) {
  const handlers: Record<string, Array<(x: any) => void>> = {};
  return {
    on: (event: string, f: (x: any) => void) => void (handlers[event] ??= []).push(f),
    route: async (_url: string, f: (r: { abort(): void }) => void) => f({ abort: () => void fake.routed++ }),
    goto: async (url: string) => {
      fake.visited.push(url);
      for (const l of fake.logs) for (const f of handlers.console ?? []) f({ text: () => l, type: () => (l.startsWith('error') ? 'error' : 'log') });
      for (const f of handlers.pageerror ?? []) f(new Error('page error: boom'));
    },
    waitForFunction: async (f: () => unknown) => void f(),
    waitForTimeout: async () => {},
    addStyleTag: async () => {},
    evaluate: async (f: (a: any) => unknown, arg?: unknown) => f(arg),
    screenshot: async () => Sheet.sync.write(new Sheet(viewport)),
    video: () => ({ path: async () => '/virtual/video.webm' }),
    close: async () => void fake.closed++,
  };
}

export const playwright = {
  chromium: {
    launch: async (options: unknown) => {
      fake.launches.push(options);
      return {
        newPage: async (o?: { viewport?: { width: number; height: number } }) => newPage(o?.viewport),
        newContext: async (o?: { viewport?: { width: number; height: number } }) => ({
          addInitScript: async (f: Function, a?: unknown) => void fake.initScripts.push([f, a]),
          newPage: async () => newPage(o?.viewport),
          close: async () => {},
        }),
        close: async () => void fake.closed++,
      };
    },
  },
};

export const vite = {
  build: async () => [{ output: [{ code: '/* bundled */' }] }],
  createServer: async (o: { server: { port: number } }) => ({
    listen: async () => void (fake.served = o.server.port),
    resolvedUrls: { local: [`http://localhost:${o.server.port}/`] },
    close: async () => void fake.closed++,
  }),
};
