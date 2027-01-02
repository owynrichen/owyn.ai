import { describe, expect, it } from 'vitest';
import { count, seeded, table } from './counts.ts';
import { SCENARIOS, trackOf } from './scenarios.ts';

describe('expression counts', () => {
  it('counts the scripted conversations, with no smile added to the sad one', async () => {
    const all = await count('src', SCENARIOS, 1);
    expect(all.speaking.seconds).toBeGreaterThan(15);
    expect(all.thinking.nods).toBeGreaterThan(0);
    expect(table(all)).toContain('| speaking |');
    const sad = await count('src', SCENARIOS.filter((s) => s.id === 'serious'), 1);
    expect(sad.speaking.smiles).toBe(0);
    expect(sad.speaking.smiling).toBe(0);
    expect(sad.speaking.raises).toBe(0);
  });

  it('makes a track for a reply, and repeats its chances', () => {
    expect(trackOf('Yes. No.').track.filter((v) => v.viseme === 'viseme_sil')).toHaveLength(2);
    expect(trackOf('hm').seconds).toBeGreaterThan(0);
    expect(seeded(3)()).toBe(seeded(3)());
  });
});
