// Microphone capture: getUserMedia with the browser's echo cancellation, noise suppression and auto gain on, through
// an AudioWorklet that emits 16 kHz PCM16 20 ms frames. Shares the player's AudioContext so the browser's echo
// canceller sees the same device graph.
import workletUrl from './mic-worklet.js?url';

export class Mic {
  private stream: MediaStream | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private sink: GainNode | null = null;

  constructor(private ctx: AudioContext, private onFrame: (pcm: Int16Array) => void) {}

  get active() {
    return !!this.stream;
  }

  /** Must follow a user gesture (permission prompt). Throws if the visitor refuses. */
  async start() {
    if (this.stream) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    await this.ctx.audioWorklet.addModule(workletUrl);
    this.source = this.ctx.createMediaStreamSource(stream);
    this.node = new AudioWorkletNode(this.ctx, 'mic-capture', { numberOfInputs: 1, numberOfOutputs: 1 });
    this.node.port.onmessage = (e: MessageEvent<ArrayBuffer>) => this.onFrame(new Int16Array(e.data));
    // a silent path to the destination keeps the worklet pulled in every browser
    this.sink = this.ctx.createGain();
    this.sink.gain.value = 0;
    this.source.connect(this.node).connect(this.sink).connect(this.ctx.destination);
    this.stream = stream;
  }

  stop() {
    this.source?.disconnect();
    this.sink?.disconnect();
    this.node?.port.close();
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.node = null;
    this.source = null;
  }
}
