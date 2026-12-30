import { describe, expect, it, vi } from 'vitest';
import { runScript } from '../tools/test/run';

const h = vi.hoisted(() => ({ base: '', overlay: '', read: [] as string[] }));
vi.mock('node:fs', async (original) => {
  const real = await original<typeof import('node:fs')>();
  const api = {
    ...real,
    readFileSync: ((f: any, o: any) => {
      const s = String(f);
      if (!s.startsWith('deploy/')) return real.readFileSync(f, o);
      h.read.push(s);
      return s.endsWith('configmap.yaml') ? h.base : h.overlay;
    }) as typeof real.readFileSync,
  };
  return { ...api, default: api };
});

const base = `kind: ConfigMap
metadata: { name: unrelated }
data: { NOPE: x }
---
kind: ConfigMap
metadata: { name: owyn-ai-env }
data:
  LLM_MODEL: base-model
  KEPT: "it's kept"
  DROPPED: gone
  SPEND_STATE_FILE: /data/spend.json
  ALLOWED_ORIGINS: https://owyn.ai,http://localhost:5173
  lower: skipped
`;
const overlay = `patches:
  - target: { kind: Deployment, name: owyn-ai }
    patch: |-
      - { op: replace, path: /data/LLM_MODEL, value: wrong }
  - target: { kind: ConfigMap, name: other }
    patch: "[]"
  - target: { kind: ConfigMap, name: owyn-ai-env }
    patch: |-
      - { op: replace, path: /data/LLM_MODEL, value: prod-model }
      - { op: remove, path: /data/DROPPED }
      - { op: add, path: /data/TURNS, value: 5 }
      - { op: add, path: /metadata/labels, value: x }
      - { op: test }
  - target: { kind: ConfigMap, name: owyn-ai-env }
    patch: ""
`;
const run = () => runScript(() => import('./prod-env'));
const env = (out: string) => Object.fromEntries(out.split('\n').map((l) => /^export (\w+)='(.*)'$/.exec(l)!.slice(1)));

describe('prod env export', () => {
  it('applies the prod /data patches to the base ConfigMap with local tweaks, as quoted exports', async () => {
    h.base = base;
    h.overlay = overlay;
    vi.stubEnv('TURNS_PER_IP_PER_HOUR', undefined);
    const r = await run();
    const e = env(r.out);
    expect(e).toMatchObject({ LLM_MODEL: 'prod-model', TURNS: '5', PERSONA_FILE: 'deploy/k8s/overlays/prod/persona.md', TURNS_PER_IP_PER_HOUR: '600' });
    expect(e.KEPT).toBe("it'\\''s kept");
    expect(e).not.toHaveProperty('DROPPED');
    expect(e).not.toHaveProperty('SPEND_STATE_FILE');
    expect(e).not.toHaveProperty('lower');
    expect(e.BUG_REPORTS).toBe('off');
    expect(e.ALLOWED_ORIGINS).toBe('https://owyn.ai,http://localhost:5173,http://127.0.0.1:5173,http://localhost:3000,http://127.0.0.1:3000');
    expect(h.read.some((f) => f.includes('secret'))).toBe(false);
  });

  it('works without a base ConfigMap or patches, keeping an explicit turn limit and soft cap', async () => {
    h.base = 'kind: Secret\n';
    h.overlay = 'resources: []\n';
    vi.stubEnv('TURNS_PER_IP_PER_HOUR', '7');
    vi.stubEnv('SPEND_SOFT_CAP_FRACTION', '0');
    vi.stubEnv('VISION', 'on');
    vi.stubEnv('VISION_GAP_MS', '0');
    const e = env((await run()).out);
    expect(e.TURNS_PER_IP_PER_HOUR).toBe('7');
    expect(e.SPEND_SOFT_CAP_FRACTION).toBe('0'); // text only
    expect(e).toMatchObject({ VISION: 'on', VISION_GAP_MS: '0' });
    expect(e.ALLOWED_ORIGINS).toContain('http://localhost:3000');
    vi.unstubAllEnvs();
  });
});
