// Network rules for the workers that see camera pictures: this origin only, for loading their own code and models.
// Also gives module workers the importScripts that MediaPipe's loader (a classic script with a global factory) needs.

type Scope = { importScripts: (...urls: string[]) => void; fetch: typeof fetch };

/** Installs the rules. The returned function shuts the network off for good, for once everything is loaded. */
export function guardNetwork(name: string): () => void {
  const scope = self as unknown as Scope & Record<string, unknown>;
  let shut = false;
  const allowed = (url: string | URL) => !shut && new URL(String(url), location.href).origin === location.origin;
  const blocked = () => new Error(`${name}: blocked ${shut ? 'request after loading' : 'off-origin request'}`);
  const realFetch = scope.fetch.bind(self);
  scope.fetch = (input: RequestInfo | URL, init?: RequestInit) => (allowed(input instanceof Request ? input.url : input) ? realFetch(input, init) : Promise.reject(blocked()));
  const realOpen = XMLHttpRequest.prototype.open as (this: XMLHttpRequest, ...a: unknown[]) => void;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...a: unknown[]) {
    if (!allowed(a[1] as string)) throw blocked();
    realOpen.apply(this, a);
  } as typeof XMLHttpRequest.prototype.open;
  scope.importScripts = (...urls: string[]) => {
    for (const u of urls) {
      const x = new XMLHttpRequest();
      x.open('GET', u, false);
      x.send();
      if (x.status !== 200) throw new Error(`${name}: ${u} ${x.status}`);
      (0, eval)(x.responseText);
    }
  };
  return () => {
    shut = true;
    for (const k of ['WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'BroadcastChannel', 'Worker']) if (k in scope) scope[k] = undefined;
  };
}
