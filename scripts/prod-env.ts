// Prints the prod server environment (non-secret) as shell `export` lines, rebuilt from the base ConfigMap plus every
// /data/ patch in the prod overlay, with local tweaks (persona file path, no spend file, localhost origins). Used by
// `npm run server:prod`, which adds the SOPS secrets in memory only. Keeps local runs identical to prod settings.
import { readFileSync } from 'node:fs';
import { parse, parseAllDocuments } from 'yaml';

const base = parseAllDocuments(readFileSync('deploy/k8s/base/configmap.yaml', 'utf8'))
  .map((d) => d.toJS())
  .find((d) => d?.kind === 'ConfigMap' && d.metadata?.name === 'owyn-ai-env');
const env: Record<string, string> = { ...(base?.data ?? {}) };

const overlay = parse(readFileSync('deploy/k8s/overlays/prod/kustomization.yaml', 'utf8'));
for (const p of overlay.patches ?? []) {
  if (p.target?.kind !== 'ConfigMap' || p.target?.name !== 'owyn-ai-env') continue;
  for (const op of parse(String(p.patch)) ?? []) {
    const m = /^\/data\/(.+)$/.exec(op.path ?? '');
    if (!m) continue;
    if (op.op === 'remove') delete env[m[1]!];
    else env[m[1]!] = String(op.value);
  }
}

// local differences from the cluster
env.PERSONA_FILE = 'deploy/k8s/overlays/prod/persona.md'; // scene-notes.md is found beside it
delete env.SPEND_STATE_FILE;
const local = ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:3000', 'http://127.0.0.1:3000'];
env.ALLOWED_ORIGINS = [...new Set([...(env.ALLOWED_ORIGINS ?? '').split(',').filter(Boolean), ...local])].join(',');
env.TURNS_PER_IP_PER_HOUR = process.env.TURNS_PER_IP_PER_HOUR ?? '600';

// a local run must not open public issues
env.BUG_REPORTS = process.env.BUG_REPORTS ?? 'off';

// trying "what do you see?" locally: VISION=on npm run server:prod (and its limits, for evals)
for (const [k, v] of Object.entries(process.env)) if (/^VISION(_[A-Z_]+)?$/.test(k) && v) env[k] = v;

// evals without speech: SPEND_SOFT_CAP_FRACTION=0 npm run server:prod answers in text only
if (process.env.SPEND_SOFT_CAP_FRACTION) env.SPEND_SOFT_CAP_FRACTION = process.env.SPEND_SOFT_CAP_FRACTION;

const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`;
for (const [k, v] of Object.entries(env)) if (/^[A-Z][A-Z0-9_]*$/.test(k)) console.log(`export ${k}=${q(v)}`);
