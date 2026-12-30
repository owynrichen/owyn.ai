// What the device covered (`covers` in vision.frame), so that a covered person is never taken for an empty room
// (docs/architecture/vision-spec.md, "Telling him what was covered"). Numbers and three fixed words come in; only our own words go to
// the models.
import { COVER_KINDS, MAX_COVERS, type Cover } from '../../../shared/protocol.ts';

/** null = the client didn't say; undefined = not a list of covers */
export function parseCovers(raw: unknown): Cover[] | null | undefined {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || raw.length > MAX_COVERS) return undefined;
  const out: Cover[] = [];
  for (const c of raw as Array<Partial<Cover> | null>) {
    const kind = COVER_KINDS.find((k) => k === c?.kind);
    const box = [c?.x, c?.y, c?.w, c?.h];
    if (!kind || !box.every((v): v is number => typeof v === 'number' && v >= 0 && v <= 1)) return undefined;
    const [x, y, w, h] = box as [number, number, number, number];
    out.push({ kind, x, y, w, h });
  }
  return out;
}

/** Someone may be under a cover. */
export const isCovered = (covers: readonly Cover[] | null) => !covers || covers.length > 0;

const GRID = 40;

/** "about 65% of the picture, on the left and in the middle"; '' when nothing was covered */
export function whereCovered(covers: readonly Cover[] | null): string {
  if (!covers) return 'parts of the picture';
  if (!covers.length) return '';
  const thirds = [0, 0, 0];
  let hidden = 0;
  for (let i = 0; i < GRID * GRID; i++) {
    const [x, y] = [((i % GRID) + 0.5) / GRID, (Math.floor(i / GRID) + 0.5) / GRID];
    if (!covers.some((c) => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h)) continue;
    hidden++;
    thirds[Math.floor(x * 3)]!++;
  }
  const at = ['on the left', 'in the middle', 'on the right'].filter((_, i) => thirds[i]! > 0.1 * hidden);
  const share = Math.max(5, Math.round((hidden / (GRID * GRID)) * 20) * 5);
  return `about ${share}% of the picture${at.length ? `, ${at.join(' and ')}` : ''}`;
}

/**
 * Added to the describe prompt when something was covered. The wording was measured (vision-spec.md, "Telling him what was
 * covered"): longer explanations made the model count fewer of the people who are partly in view.
 */
export const coverNote = (covers: readonly Cover[] | null) =>
  `The patches hide ${whereCovered(covers)}. Each patch may hide a person or most of one: a sleeve, a hand or a leg beside a patch is a person, and counts. Never call the place empty.`;
