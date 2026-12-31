// The style registry (config/styles.json): looks laid over the whole picture, head and room. The page draws them
// (src/styles/), the server matches their names (shared/scene-commands.ts), the help lists them
// (shared/command-registry.ts). See docs/architecture/style-shaders.md.
import registry from '../config/styles.json' with { type: 'json' };

export type StyleDef = {
  label: string;
  /** what he says when asked for it */
  line: string;
  /** the whole utterances that ask for it */
  phrases: string[];
  /** rooms it is the default of */
  rooms: string[];
  /** it moves by itself (grain, flicker): held still with reduced motion */
  moves: boolean;
  /** the painted styles: their strokes, 0 smooth to 1 broad (the `oilbrush` setting overrides) */
  brush?: number;
};

export const STYLES: Record<string, StyleDef> = registry.styles;
export const STYLE_IDS = Object.keys(STYLES);
export const STYLE_LINES = registry.lines;
export const STYLE_OFF_PHRASES: string[] = registry.off;
export const STYLE_NEXT_PHRASES: string[] = registry.next;

export const roomStyle = (room: string | null | undefined): string | null => STYLE_IDS.find((id) => STYLES[id]!.rooms.includes(room ?? '')) ?? null;

/** The style to show: what was asked for by voice, else the setting, else the room's own. `off` and unknown ids are none. */
export function effectiveStyle(asked: string | null | undefined, setting: string | null, room: string | null): string | null {
  const id = asked ?? setting ?? roomStyle(room);
  return id && Object.hasOwn(STYLES, id) ? id : null;
}
