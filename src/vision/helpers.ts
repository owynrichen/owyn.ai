// The workers that share the searches of one picture with cover.worker.ts. One that doesn't load isn't used, which only takes
// longer; if one fails once it is in use, so does the picture.
import type { Found } from './boxes';
import { pool, type Job, type Search } from './find';
import type { FindIn, FindOut } from './find.worker';

/** How many, for a device with this many cores: one is for this worker, one for the page itself. */
export const helpersFor = (cores: number | undefined): number => Math.max(0, Math.min(2, (cores ?? 1) - 2));

export class Helper {
  private waiting = new Map<number, { resolve(f: Found[]): void; reject(e: Error): void }>();
  private started!: { resolve(): void; reject(e: Error): void };
  private error: Error | null = null;
  private nextId = 1;

  constructor(private worker: Worker) {
    worker.onmessage = (e: MessageEvent<FindOut>) => this.message(e.data);
    worker.onerror = (e) => this.fail(e.message || 'worker error');
  }

  /** `count` of them, less any that fail to load. */
  static async start(count: number, base: string, make: () => Worker): Promise<Helper[]> {
    const all = await Promise.all(Array.from({ length: count }, async () => {
      const worker = make();
      const h = new Helper(worker);
      return h.load(base).then(() => h, () => (worker.terminate(), null));
    }));
    return all.filter((h) => h !== null);
  }

  private send(m: FindIn, transfer: Transferable[] = []) {
    this.worker.postMessage(m, transfer);
  }

  private load(base: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.started = { resolve, reject };
      this.send({ type: 'init', base });
    });
  }

  /** Hands it the picture; `drop` takes it away again. */
  show(pixels: ImageData) {
    this.send({ type: 'picture', pixels }, [pixels.data.buffer]);
  }

  readonly search = (job: Job): Promise<Found[]> =>
    new Promise((resolve, reject) => {
      if (this.error) return reject(this.error);
      const id = this.nextId++;
      this.waiting.set(id, { resolve, reject });
      this.send({ type: 'job', id, job });
    });

  drop() {
    this.send({ type: 'drop' });
  }

  private message(m: FindOut) {
    if (m.type === 'failed') return this.fail(m.message);
    if (m.type === 'ready') return this.started.resolve();
    this.waiting.get(m.id)?.resolve(m.found);
    this.waiting.delete(m.id);
  }

  private fail(message: string) {
    this.error = new Error(`helper: ${message}`);
    this.started?.reject(this.error);
    for (const w of this.waiting.values()) w.reject(this.error);
    this.waiting.clear();
  }
}

/** Lets messages in: a worker that searches without a break never hears that a helper is done. */
const breath = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

/** Shares searches between the helpers and this worker's `own`. Each helper has one waiting, so it needn't wait for this worker. */
export const sharedWith = (helpers: readonly Helper[], own: (job: Job) => Promise<Found[]>): Search =>
  helpers.length ? pool([...helpers, ...helpers].map((h) => h.search).concat(async (job) => (await breath(), own(job)))) : pool([own]);
