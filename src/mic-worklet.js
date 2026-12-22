// AudioWorklet: downsamples the mic (whatever the AudioContext rate is) to 16 kHz mono PCM16 and posts 20 ms frames
// (320 samples) to the main thread. Plain JS: it is loaded as a separate module via audioWorklet.addModule.
const OUT_RATE = 16000;
const FRAME = 320;

class MicCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / OUT_RATE; // input samples per output sample
    this.pos = 0; // fractional read position into the current input block
    this.acc = 0;
    this.accN = 0;
    this.out = new Int16Array(FRAME);
    this.n = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (!ch) return true;
    // box-filter decimation: average the input samples that fall into each output sample
    for (let i = 0; i < ch.length; i++) {
      this.acc += ch[i];
      this.accN++;
      this.pos += 1;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        const v = Math.max(-1, Math.min(1, this.acc / this.accN));
        this.acc = 0;
        this.accN = 0;
        this.out[this.n++] = v < 0 ? v * 0x8000 : v * 0x7fff;
        if (this.n === FRAME) {
          this.port.postMessage(this.out.buffer, [this.out.buffer]);
          this.out = new Int16Array(FRAME);
          this.n = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('mic-capture', MicCapture);
