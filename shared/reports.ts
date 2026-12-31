// Problem reports (docs/architecture/problem-reports.md): what the page's form posts to /api/reports. The server files it as
// a public GitHub issue, so every field is checked, cleaned and capped again there.

export const REPORT_CATEGORIES = { look: 'How he looks', voice: 'Voice or hearing', answer: 'What he said', camera: 'Camera', slow: 'Slow or frozen', other: 'Something else' } as const;
export type ReportCategory = keyof typeof REPORT_CATEGORIES;

export const REPORT_LIMITS = { description: 1500, body: 24_000, params: 20, errors: 10, errorChars: 300, conversation: 8, lineChars: 400 } as const;

/** Each value in `context` must match its pattern in full, or the server leaves it out. */
export const REPORT_CONTEXT = {
  build: /^(?:[0-9a-f]{7,40}|dev|unknown)$/,
  browser: /^(?:Chrome|Edge|Firefox|Safari|Samsung Internet|Other)(?: \d{1,4})?$/,
  os: /^(?:Android|ChromeOS|iOS|Linux|macOS|Windows|Other)$/,
  device: /^(?:desktop|phone|tablet)$/,
  viewport: /^\d{1,5}x\d{1,5} @\d(?:\.\d{1,2})?$/,
  renderer: /^(?:webgpu|webgl2|webgl|other)$/,
  gpu: /^[\w .,()/+-]{1,80}$/,
  tier: /^(?:high|mid|low)$/,
  fps: /^\d{1,3}$/,
  head: /^[\w-]{1,60}$/,
  scene: /^[\w-]{1,40}$/,
  outfit: /^[\w-]{1,40}$/,
  state: /^(?:intro|idle|hearing|thinking|speaking)$/,
  mic: /^(?:handsfree|ptt|off)$/,
  camera: /^(?:on|off)$/,
  connected: /^(?:yes|no)$/,
} as const satisfies Record<string, RegExp>;
export type ReportContext = Partial<Record<keyof typeof REPORT_CONTEXT, string>>;

/** URL settings by name; values that aren't short and plain are left out */
export const REPORT_PARAM = { name: /^[A-Za-z]{1,24}$/, value: /^[\w.:+-]{1,40}$/ } as const;

export type ConversationLine = { who: 'visitor' | 'owyn'; text: string };

export type ProblemReport = {
  description: string;
  category: ReportCategory;
  context: ReportContext;
  params: Record<string, string>;
  /** recent errors on the page, oldest first */
  errors: string[];
  /** only when the visitor ticked the box */
  conversation?: ConversationLine[];
  turnstileToken?: string;
};

/** 'queued': GitHub didn't answer, the server keeps trying. `removed`: parts the content check left out. */
export type ReportAnswer = { state: 'filed' | 'queued'; url?: string; removed?: Array<'conversation' | 'details'> } | { error: string };
