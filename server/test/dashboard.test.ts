import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createMetrics } from '../src/metrics.ts';

describe('Grafana dashboard', () => {
  it('queries only metrics the server exposes', () => {
    // the registry's, plus the gauges main.ts adds for live state
    const known = new Set([
      ...[...createMetrics().registry.render().matchAll(/^# TYPE (\S+)/gm)].map((m) => m[1]!),
      ...[...readFileSync('server/src/main.ts', 'utf8').matchAll(/new Gauge\(\s*'(owyn_\w+)'/g)].map((m) => m[1]!),
    ]);
    const { panels } = JSON.parse(readFileSync('deploy/k8s/dashboards/owyn-ai.json', 'utf8')) as { panels: Array<{ targets: Array<{ expr: string }> }> };
    const used = panels.flatMap((p) => p.targets).flatMap((t) => t.expr.match(/owyn_\w+/g) ?? []);
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((m) => !known.has(m.replace(/_bucket$/, '')))).toEqual([]);
  });
});
