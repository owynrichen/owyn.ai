import './styles.css';
import { initApp } from './App';
import { initGuard } from './guard';
import { kioskAgentFrom, startKiosk } from './kiosk';

// first, so the kiosk watchdog also hears about an app that fails to start (no state: reported as not rendering)
const kioskAgent = kioskAgentFrom(new URLSearchParams(location.search));
if (kioskAgent) startKiosk(kioskAgent, () => window.__owyn?.state);

const mount = document.getElementById('app')!;
initApp(mount);
initGuard();
