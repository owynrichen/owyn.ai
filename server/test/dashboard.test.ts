import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VISION_CANCEL_REASONS } from '../../shared/protocol.ts';
import { createMetrics } from '../src/metrics.ts';

// the registry's, plus the gauges main.ts adds for live state
const main = readFileSync('server/src/main.ts', 'utf8');
const known = new Set([
  ...[...createMetrics().registry.render().matchAll(/^# TYPE (\S+)/gm)].map((m) => m[1]!),
  ...[...main.matchAll(/new Gauge\(\s*'(owyn_\w+)'/g)].map((m) => m[1]!),
]);

describe('Grafana dashboard', () => {
  it('queries only metrics the server exposes', () => {
    const { panels } = JSON.parse(readFileSync('deploy/k8s/dashboards/owyn-ai.json', 'utf8')) as { panels: Array<{ targets: Array<{ expr: string }> }> };
    const used = panels.flatMap((p) => p.targets).flatMap((t) => t.expr.match(/owyn_\w+/g) ?? []);
    expect(used.length).toBeGreaterThan(10);
    expect(used.filter((m) => !known.has(m.replace(/_bucket$/, '')))).toEqual([]);
  });

  it('names the reasons for no picture as the server counts them', () => {
    const { panels } = JSON.parse(readFileSync('deploy/k8s/dashboards/owyn-ai.json', 'utf8')) as { panels: Array<{ title: string; description?: string }> };
    const text = panels.find((p) => p.title === 'Pictures: why not, by reason')!.description!;
    const limits = [...main.matchAll(/limit: '(limit_\w+)'/g)].map((m) => m[1]!);
    expect(limits).toHaveLength(6);
    for (const reason of [...limits, ...VISION_CANCEL_REASONS, 'unsafe', 'check_failed', 'failed', 'dropped', 'interrupted']) expect(text).toContain(reason);
  });
});

describe('alerts', () => {
  it('use only metrics the server exposes', () => {
    const used = [...readFileSync('deploy/k8s/components/home/monitoring.yaml', 'utf8').matchAll(/^\s+expr: (.*)$/gm)].flatMap((m) => m[1]!.match(/owyn_\w+/g) ?? []);
    expect(used).toContain('owyn_vision_today');
    expect(used.filter((m) => !known.has(m))).toEqual([]);
  });
});
