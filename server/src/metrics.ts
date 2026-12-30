// Minimal Prometheus text-format registry (no dependency): counters, callback gauges and histograms with labels.
// Served on GET /metrics behind PROMETHEUS_METRICS_TOKEN. Labels are low-cardinality enums only: never IPs or text.

type Labels = Record<string, string>;
const key = (l: Labels) =>
  Object.keys(l)
    .sort()
    .map((k) => `${k}="${String(l[k]).replace(/["\\\n]/g, '_')}"`)
    .join(',');

abstract class Metric {
  constructor(readonly name: string, readonly help: string, readonly type: string) {}
  abstract lines(): string[];
}

export class Counter extends Metric {
  private v = new Map<string, number>();
  constructor(name: string, help: string) {
    super(name, help, 'counter');
  }
  inc(labels: Labels = {}, by = 1) {
    const k = key(labels);
    this.v.set(k, (this.v.get(k) ?? 0) + by);
  }
  get(labels: Labels = {}) {
    return this.v.get(key(labels)) ?? 0;
  }
  lines() {
    return [...this.v].map(([k, v]) => `${this.name}${k ? `{${k}}` : ''} ${v}`);
  }
}

export class Gauge extends Metric {
  constructor(name: string, help: string, private read: () => Array<[Labels, number]>) {
    super(name, help, 'gauge');
  }
  lines() {
    return this.read().map(([l, v]) => {
      const k = key(l);
      return `${this.name}${k ? `{${k}}` : ''} ${v}`;
    });
  }
}

export class Histogram extends Metric {
  private v = new Map<string, { counts: number[]; sum: number; n: number; labels: Labels }>();
  constructor(name: string, help: string, private buckets: number[]) {
    super(name, help, 'histogram');
  }
  observe(value: number, labels: Labels = {}) {
    const k = key(labels);
    let e = this.v.get(k);
    if (!e) this.v.set(k, (e = { counts: this.buckets.map(() => 0), sum: 0, n: 0, labels }));
    this.buckets.forEach((b, i) => {
      if (value <= b) e!.counts[i]!++;
    });
    e.sum += value;
    e.n++;
  }
  lines() {
    const out: string[] = [];
    for (const [k, e] of this.v) {
      const pre = k ? `${k},` : '';
      this.buckets.forEach((b, i) => out.push(`${this.name}_bucket{${pre}le="${b}"} ${e.counts[i]}`));
      out.push(`${this.name}_bucket{${pre}le="+Inf"} ${e.n}`);
      out.push(`${this.name}_sum${k ? `{${k}}` : ''} ${e.sum}`);
      out.push(`${this.name}_count${k ? `{${k}}` : ''} ${e.n}`);
    }
    return out;
  }
}

export class Registry {
  private metrics: Metric[] = [];
  add<T extends Metric>(m: T): T {
    this.metrics.push(m);
    return m;
  }
  render(): string {
    return (
      this.metrics.flatMap((m) => [`# HELP ${m.name} ${m.help}`, `# TYPE ${m.name} ${m.type}`, ...m.lines()]).join('\n') + '\n'
    );
  }
}

const STAGE_SECONDS = [0.05, 0.1, 0.2, 0.3, 0.5, 0.75, 1, 1.5, 2, 3, 5, 8];
const SECONDS = [0.25, 0.5, 1, 1.5, 2, 3, 5, 8, 13, 20, 30];

/** The app's metrics. Gauges that read live state are registered by main.ts. */
export function createMetrics() {
  const registry = new Registry();
  return {
    registry,
    sessions: registry.add(new Counter('owyn_sessions_total', 'Sessions started (session.ready sent)')),
    turns: registry.add(new Counter('owyn_turns_total', 'Turns by outcome (complete, interrupted, error, moderated)')),
    rejections: registry.add(new Counter('owyn_rejections_total', 'Requests refused, by reason')),
    containedErrors: registry.add(
      new Counter('owyn_contained_errors_total', 'Unexpected errors caught without ending the process, by scope (uncaught and rejection got past every handler); each is a bug'),
    ),
    sttStream: registry.add(
      new Counter('owyn_stt_stream_total', 'Streaming STT utterances by outcome (server_endpoint, client_endpoint, fallback, error)'),
    ),
    sttNameFix: registry.add(new Counter('owyn_stt_name_fix_total', 'Transcripts whose opening name was corrected to Owyn (server/src/engines/name-fix.ts), by STT source')),
    speculation: registry.add(
      new Counter('owyn_speculation_total', 'Speculative LLM starts on an eager end of turn, by outcome (committed, resumed, mismatch, dropped, capped)'),
    ),
    speculationWasted: registry.add(new Counter('owyn_speculation_wasted_units_total', 'Metered units (tokens) spent on dropped speculations, by kind and model')),
    moderation: registry.add(new Counter('owyn_moderation_total', 'Moderation checks by stage (input, output, picture, report) and verdict')),
    replyFilter: registry.add(
      new Counter('owyn_reply_filter_total', 'Reply sentences replaced by the fixed filter (server/src/guard/reply-filter.ts), by rule. Never what was said'),
    ),
    llmFailures: registry.add(
      new Counter('owyn_llm_failures_total', 'LLM failures by model and reason (timeout = no first token in time, error, mid_reply); timeout/error hand over to the fallback'),
    ),
    ttsFallback: registry.add(
      new Counter('owyn_tts_fallback_total', 'Turns that used the fallback voice, by reason (spend, breaker, error, timeout)'),
    ),
    ttsFailures: registry.add(new Counter('owyn_tts_failures_total', 'TTS failures by engine (primary, fallback) and reason (error, timeout)')),
    spendUsd: registry.add(new Counter('owyn_spend_usd_total', 'Estimated spend in USD since process start, by kind and model')),
    units: registry.add(new Counter('owyn_usage_units_total', 'Metered units (tokens, characters, audio seconds) by kind and model')),
    turnSeconds: registry.add(new Histogram('owyn_turn_duration_seconds', 'Turn duration', SECONDS)),
    firstAudioSeconds: registry.add(new Histogram('owyn_turn_first_audio_seconds', 'Time from text.input to the first audio frame', SECONDS)),
    firstTextSeconds: registry.add(new Histogram('owyn_turn_first_text_seconds', 'Time from text.input to the first reply text', SECONDS)),
    stageSeconds: registry.add(
      new Histogram(
        'owyn_turn_stage_seconds',
        'Per-stage turn latency: stt, llm_first_token, llm_first_chunk, guard, vision, tts_first_audio, first_audio (server, from input), by model and A/B variant',
        STAGE_SECONDS,
      ),
    ),
    toolCalls: registry.add(new Counter('owyn_tool_calls_total', 'Tool calls by tool and outcome (ok, error, timeout, invalid, unknown, capped, paused)')),
    toolSeconds: registry.add(new Histogram('owyn_tool_seconds', 'Tool call duration (ok, error, timeout), by tool', STAGE_SECONDS)),
    vision: registry.add(
      new Counter('owyn_vision_total', 'Picture requests and pictures by outcome (server/src/vision/look.ts): requested, answered, or why not. Never what was in one'),
    ),
    visionSpendUsd: registry.add(
      new Counter('owyn_vision_spend_usd_total', 'The part of owyn_spend_usd_total that went on looking at pictures (description, picture check, moderation), by model'),
    ),
    problemReports: registry.add(
      new Counter('owyn_problem_reports_total', 'Problem reports by outcome (filed, duplicate, queued, failed, or why one was refused). Never what was in one'),
    ),
    sttSeconds: registry.add(new Histogram('owyn_stt_duration_seconds', 'Time from audio.end to the final transcript', SECONDS)),
  };
}
export type Metrics = ReturnType<typeof createMetrics>;
