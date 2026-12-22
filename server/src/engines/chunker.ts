// Splits streamed LLM text into speakable pieces so TTS can start on the first piece while the rest streams.
// The first piece may end at a clause (`,` `;` `:` dash) to cut time to first audio; later pieces end at sentences.

export type ChunkerOptions = {
  /** where the first piece may end: 'clause' (or a sentence end, whichever comes first) or 'sentence' */
  first: 'clause' | 'sentence';
  /** a clause cut needs at least this many characters (shorter openers like "Honestly," wait for more) */
  firstMinChars: number;
  /** with no clause or sentence end by this length, the first piece is cut at a word boundary; 0 = never */
  firstMaxChars: number;
  /** avoid tiny TTS requests ("Hi!") that sound clipped and cost a round trip each */
  minChars: number;
  /** force a split at a comma/space if a "sentence" runs long */
  maxChars: number;
};

export const DEFAULT_CHUNKER: ChunkerOptions = { first: 'clause', firstMinChars: 24, firstMaxChars: 0, minChars: 20, maxChars: 220 };

export class SentenceChunker {
  private buf = '';
  private emitted = 0;
  private o: ChunkerOptions;

  constructor(o: Partial<ChunkerOptions> = {}) {
    this.o = { ...DEFAULT_CHUNKER, ...o };
  }

  /** Adds streamed text; returns any complete chunks. */
  push(text: string): string[] {
    this.buf += text;
    const out: string[] = [];
    for (;;) {
      const cut = this.findCut();
      if (cut < 0) break;
      const piece = this.buf.slice(0, cut).trim();
      this.buf = this.buf.slice(cut);
      if (piece) {
        out.push(piece);
        this.emitted++;
      }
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
      if (this.buf.slice(0, end).trim().length >= this.o.minChars) return end;
    }
    if (this.emitted === 0 && this.o.first === 'clause') {
      // clause end: , ; : or a dash, then whitespace (not "1,000")
      const cl = /[,;:]["'”’)\]]*\s+|\s[—–-]+\s+|—/g;
      while ((m = cl.exec(this.buf))) {
        const end = m.index + m[0].length;
        if (this.buf.slice(0, end).trim().length >= this.o.firstMinChars) return end;
      }
      if (this.o.firstMaxChars > 0 && this.buf.length > this.o.firstMaxChars) {
        const sp = this.buf.slice(0, this.o.firstMaxChars).lastIndexOf(' ');
        if (sp >= this.o.firstMinChars) return sp + 1;
      }
    }
    if (this.buf.length > this.o.maxChars) {
      const head = this.buf.slice(0, this.o.maxChars);
      const at = Math.max(head.lastIndexOf(', '), head.lastIndexOf('; '), head.lastIndexOf(': '));
      if (at >= this.o.minChars) return at + 2;
      const sp = head.lastIndexOf(' ');
      return sp > 0 ? sp + 1 : this.o.maxChars;
    }
    return -1;
  }
}
