import './styles.css';
import { initApp } from './App';
import { openGpu } from './gpu';
import { initGuard } from './guard';
import { settings } from './settings';
import { kioskAgentFrom, startKiosk } from './kiosk';
import { startAssetCache } from './asset-cache';
import { watchErrors } from './report/diagnostics';

// before the app, so a problem report can say why it didn't start
watchErrors();

// first, so the kiosk watchdog also hears about an app that fails to start (no state: reported as not rendering)
const kioskAgent = kioskAgentFrom(settings().params());
if (kioskAgent) startKiosk(kioskAgent, () => window.__owyn?.state);

void startAssetCache(settings().get('nosw') === true);

const mount = document.getElementById('app')!;
if (settings().str('renderer') === 'webgpu') void openGpu().then((gpu) => (initApp(mount, gpu), initGuard()));
else {
  initApp(mount);
  initGuard();
}
