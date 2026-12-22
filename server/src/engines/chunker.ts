// Splits streamed LLM text into speakable pieces so TTS can start on the first sentence while the rest streams.

const MIN_CHARS = 20; // avoid tiny TTS requests ("Hi!") that sound clipped and cost a round trip each
const MAX_CHARS = 220; // force a split at a comma/space if a "sentence" runs long

export class SentenceChunker {
  private buf = '';

  /** Adds streamed text; returns any complete chunks. */
  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    for (;;) {
      const cut = this.findCut();
      if (cut < 0) break;
      const piece = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (piece) out.push(piece);
    }
    return out;
  }

  /** Returns whatever is left at the end of the stream. */
  flush(): string[] {
    const piece = this.buf.trim();
    this.buf = '';
    return piece ? [piece] : [];
  }

  private findCut(): number {
    // sentence end: . ! ? (optionally followed by quotes/brackets) then whitespace, or a newline
    const re = /[.!?…]+["'”’)\]]*\s+|\n+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(this.buf))) {
      const end = m.index + m[0].length;
      if (this.buf.slice(0, end).trim().length >= MIN_CHARS) return end;
    }
    if (this.buf.length > MAX_CHARS) {
      const head = this.buf.slice(0, MAX_CHARS);
      const at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      if (at >= MIN_CHARS) return at + 2;
      const sp = head.lastIndexOf(' ');
      return sp > 0 ? sp + 1 : MAX_CHARS;
    }
    return -1;
  }
}
