// Public-site guards on the client, kept in one isolated module: the AI disclosure label (must stay visible),
// Turnstile for session.start, and service-status display. Hook points: initGuard() at startup (main.ts),
// sessionStartExtras() and onGuardMessage() in session.ts.
import type { ClientMessage, ServerMessage } from '../../shared/protocol';
import { mountDisclosure, showCameraOn, showPicture, showServiceState } from './disclosure';
import { getTurnstileToken } from './turnstile';

export function initGuard() {
  mountDisclosure();
}

/** Extra session.start fields (a fresh Turnstile token when enabled). */
export async function sessionStartExtras(): Promise<Partial<Extract<ClientMessage, { type: 'session.start' }>>> {
  const turnstileToken = await getTurnstileToken();
  return turnstileToken ? { turnstileToken } : {};
}

export function onGuardMessage(m: ServerMessage) {
  if (m.type === 'service.status') showServiceState(m.state);
}

export { mountDisclosure, showCameraOn, showPicture, showServiceState };
