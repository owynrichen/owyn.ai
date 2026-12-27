// Scene presets and debug editor entry: a dynamic import after the page starts (the default scene), for ?scenedebug=1, ?scene=<name>, ?preset=<json|path>,
// ?env= (and envrot, envint, envbg) or the "Scene editor" toggle in the ?debug=1 panel; the editor itself is only loaded for
// those last. ?scene/?preset apply a preset without the editor UI (the kiosk). See docs/architecture/client.md "Scene debug editor".
import { BUILTIN_PRESETS, envOverride, loadPreset, type Preset } from './preset';
import { SceneRuntime, type SceneDebugHost } from './runtime';
import type { ScenePanel } from './panel';

export type SceneDebug = { runtime: SceneRuntime; setPanel(on: boolean): Promise<void> };

export async function startSceneDebug(host: SceneDebugHost, ready: Promise<unknown>, params: URLSearchParams, panel: boolean, preset?: Promise<Preset | null>): Promise<SceneDebug> {
  await ready.catch(() => {});
  const runtime = new SceneRuntime(host);
  runtime.capture();
  // the default scene is v2's; ?skin=v1 keeps its own rig
  const v2 = host.version === 'v2';
  if (v2) runtime.initial = structuredClone(BUILTIN_PRESETS.default!);
  try {
    const p = await (preset ?? loadPreset(params));
    if (p) await runtime.apply(p);
    else if (v2) {
      // only what differs from the rig: its lights keep the tier's shadow map, and ?tone= stays
      const { env, scene } = BUILTIN_PRESETS.default!;
      await runtime.setEnv(env, scene.background, true);
    }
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
