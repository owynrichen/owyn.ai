// The reply LLM may end a joke with a marker (asked for in the scene notes' `## jokes`), so the page can honk after it.
// It is taken out of the stream before anything is shown, checked, spoken or remembered.
const MARK = /[ \t]*\[joke\]/gi;
/** the start of a marker that the next piece of the stream may complete */
const PARTIAL = /\[(j(o(ke?)?)?)?$/i;

export class JokeMark {
  found = false;
  private held = '';

  push(delta: string): string {
    const text = (this.held + delta).replace(MARK, () => ((this.found = true), ''));
    this.held = PARTIAL.exec(text)?.[0] ?? '';
    return text.slice(0, text.length - this.held.length);
  }

  /** what was held back and turned out to be ordinary text */
  flush(): string {
    const rest = this.held;
    this.held = '';
    return rest;
  }
}
