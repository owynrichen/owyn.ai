// Installation kiosk hook (?kiosk=1, docs/architecture/kiosk.md): hides the cursor, blocks zoom and the context menu,
// and posts a heartbeat (frames drawn, app state) to the kiosk's local agent on the loopback interface. The agent's
// reply can ask the page to reload or to switch to its offline/closed screen. Off unless ?kiosk=1.

export type KioskAction = 'none' | 'reload' | 'offline' | 'closed';

export const DEFAULT_AGENT_PORT = 9333;
const HEARTBEAT_MS = 5000;

/** ?kiosk=1 turns it on; ?kioskport= picks the agent's loopback port. Only 127.0.0.1 is ever contacted. */
export function kioskAgentFrom(params: URLSearchParams): string | null {
  if (params.get('kiosk') !== '1') return null;
  const p = Number(params.get('kioskport'));
  const port = Number.isInteger(p) && p >= 1024 && p <= 65535 ? p : DEFAULT_AGENT_PORT;
  return `http://127.0.0.1:${port}`;
}

export function parseAction(body: unknown): KioskAction {
  const a = (body as { action?: unknown } | null)?.action;
  return a === 'reload' || a === 'offline' || a === 'closed' ? a : 'none';
}

/** `state` is the app's conversation state, undefined until the app has started (reported as 0 fps). */
export function startKiosk(agent: string, state: () => string | undefined): void {
  document.documentElement.classList.add('kiosk');
  addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('wheel', (e) => e.ctrlKey && e.preventDefault(), { passive: false });
  for (const t of ['gesturestart', 'gesturechange']) addEventListener(t, (e) => e.preventDefault());

  let frames = 0;
  const tick = () => {
    frames++;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  let last = performance.now();
  setInterval(async () => {
    const now = performance.now();
    const s = state();
    const fps = s === undefined ? 0 : (frames * 1000) / (now - last);
    frames = 0;
    last = now;
    try {
      const res = await fetch(`${agent}/heartbeat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page: 'app', fps: Math.round(fps * 10) / 10, state: s ?? 'not-started', visible: !document.hidden }),
        signal: AbortSignal.timeout(3000),
      });
      const action = parseAction(await res.json());
      if (action === 'reload') location.reload();
      else if (action !== 'none') location.href = `${agent}/${action}`;
    } catch {
      // agent down or restarting: the page keeps running; the agent's own watchdog covers the browser
    }
  }, HEARTBEAT_MS);
}
