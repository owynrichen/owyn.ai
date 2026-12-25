// Scene debug editor entry: loaded with a dynamic import only for ?scenedebug=1, ?scene=<name>, ?preset=<json|path>,
// ?env= (and envrot, envint, envbg) or the "Scene editor" toggle in the ?debug=1 panel, so it costs nothing otherwise. ?scene/?preset apply a preset
// without the editor UI (the kiosk). See docs/architecture/client.md "Scene debug editor".
import { BUILTIN_PRESETS, envOverride, parsePreset, presetSource, type Preset } from './preset';
import { SceneRuntime, type SceneDebugHost } from './runtime';
import type { ScenePanel } from './panel';

export type SceneDebug = { runtime: SceneRuntime; setPanel(on: boolean): Promise<void> };

async function loadPreset(params: URLSearchParams): Promise<Preset | null> {
  const src = presetSource(params);
  if (!src) return null;
  if (src.kind === 'builtin') return BUILTIN_PRESETS[src.name]!;
  if (src.kind === 'inline') return parsePreset(src.json);
  const res = await fetch(src.url);
  if (!res.ok) throw new Error(`${src.url}: HTTP ${res.status}`);
  return parsePreset(await res.text());
}

export async function startSceneDebug(host: SceneDebugHost, ready: Promise<unknown>, params: URLSearchParams, panel: boolean): Promise<SceneDebug> {
  await ready.catch(() => {});
  const runtime = new SceneRuntime(host);
  runtime.capture();
  try {
    const p = await loadPreset(params);
    if (p) await runtime.apply(p);
  } catch (e) {
    console.warn('scene preset not applied:', e);
  }
  try {
    const p = envOverride(params, runtime.snapshot());
    if (p) await runtime.apply(p);
  } catch (e) {
    console.warn('environment not applied:', e);
  }
  let ui: ScenePanel | null = null;
  const api: SceneDebug = {
    runtime,
    async setPanel(on) {
      if (on && !ui) {
        const { ScenePanel } = await import('./panel');
        ui = new ScenePanel(runtime);
      }
      ui?.setVisible(on);
    },
  };
  if (panel) await api.setPanel(true);
  (window as unknown as { __owynScene?: SceneDebug }).__owynScene = api;
  return api;
}
