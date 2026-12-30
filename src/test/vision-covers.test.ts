import { describe, expect, it } from 'vitest';
import { MAX_COVERS } from '../../shared/protocol';
import { parseCovers } from '../../server/src/vision/covers';
import { coversOf } from '../vision/covers';
import type { Area } from '../vision/find';

const area = (by: Area['by'], x: number, y: number, w: number, h: number): Area => ({ by, x, y, w, h });

describe('what the server is told about the covering', () => {
  it('is rounded boxes and three kinds, faces first', () => {
    expect(coversOf([area('shade', 0.5, 0, 0.5, 1), area('tap', 0.111, 0.222, 0.1, 0.1), area('recent', 0.2, 0.2, 0.1, 0.1), area('faint', 0.123, 0.5, 0.2, 0.2)])).toEqual([
      { kind: 'face', x: 0.2, y: 0.2, w: 0.1, h: 0.1 },
      { kind: 'maybe', x: 0.5, y: 0, w: 0.5, h: 1 },
      { kind: 'maybe', x: 0.12, y: 0.5, w: 0.21, h: 0.2 },
      { kind: 'tap', x: 0.11, y: 0.22, w: 0.11, h: 0.11 },
    ]);
  });

  it('leaves out what is inside another, or outside the picture', () => {
    expect(coversOf([area('person', 0.1, 0.1, 0.5, 0.5), area('faint', 0.2, 0.2, 0.1, 0.1), area('faint', 1, 0.2, -0.1, 0.1)])).toHaveLength(1);
    expect(coversOf([])).toEqual([]);
  });

  it('stays within what the server takes, and keeps the faces', () => {
    const many = Array.from({ length: 200 }, (_, i) => area('faint', (i % 20) / 20, Math.floor(i / 20) / 10, 0.05, 0.1));
    const covers = coversOf([...many, area('face', 0.93, 0.93, 0.07, 0.07)]);
    expect(covers).toHaveLength(MAX_COVERS);
    expect(covers[0]!.kind).toBe('face');
    expect(parseCovers(covers)).toEqual(covers);
  });
});
