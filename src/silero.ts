// Silero VAD v5 (MIT, snakers4/silero-vad v5.1.2, public/vad/) on onnxruntime-web's single-threaded WASM SIMD
// backend. 16 kHz mono in 512-sample windows (32 ms) with the previous window's last 64 samples as context, as the
// reference wrapper does; the LSTM state carries over between windows. Runtime-agnostic: the browser runs it in
// src/silero.worker.ts, the offline evaluation (tools/vad/eval.ts) in Node.
import type * as Ort from 'onnxruntime-web';

export const SILERO_RATE = 16000;
export const SILERO_WINDOW = 512;
const CONTEXT = 64;

export class SileroModel {
  private state: Ort.Tensor;
  private readonly sr: Ort.Tensor;
  private readonly input = new Float32Array(CONTEXT + SILERO_WINDOW);
  private buf = new Float32Array(SILERO_WINDOW);
  private n = 0;
  /** samples fed so far (the stream position a probability covers up to) */
  fed = 0;
  /** inference time of the last window (ms) */
  lastMs = 0;

  private constructor(private ort: typeof Ort, private session: Ort.InferenceSession) {
    this.state = new ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
    this.sr = new ort.Tensor('int64', BigInt64Array.from([BigInt(SILERO_RATE)]), []);
  }

  static async create(ort: typeof Ort, model: Uint8Array | ArrayBuffer): Promise<SileroModel> {
    const session = await ort.InferenceSession.create(model instanceof Uint8Array ? model : new Uint8Array(model), {
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
    });
    return new SileroModel(ort, session);
  }

  reset() {
    this.state = new this.ort.Tensor('float32', new Float32Array(2 * 128), [2, 1, 128]);
    this.input.fill(0);
    this.n = 0;
    this.fed = 0;
  }

  /** Speech probability of one 512-sample window (float, -1..1). */
  async window(x: Float32Array): Promise<number> {
    const t0 = performance.now();
    this.input.copyWithin(0, SILERO_WINDOW, SILERO_WINDOW + CONTEXT); // last window's tail becomes the context
    this.input.set(x, CONTEXT);
    const r = await this.session.run({
      input: new this.ort.Tensor('float32', this.input.slice(), [1, CONTEXT + SILERO_WINDOW]),
      state: this.state,
      sr: this.sr,
    });
    this.state = r.stateN as Ort.Tensor;
    this.lastMs = performance.now() - t0;
    return (r.output as Ort.Tensor).data[0] as number;
  }

  /** Feeds PCM16 of any length; returns a probability (and its stream end) for each window completed. */
  async feed(pcm: Int16Array): Promise<{ prob: number; end: number }[]> {
    const out: { prob: number; end: number }[] = [];
    for (let i = 0; i < pcm.length; i++) {
      this.buf[this.n++] = pcm[i]! / 32768;
      this.fed++;
      if (this.n === SILERO_WINDOW) {
        this.n = 0;
        out.push({ prob: await this.window(this.buf), end: this.fed });
      }
    }
    return out;
  }
}
