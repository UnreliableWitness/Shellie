// First on purpose: ES imports run before this module's body, so the prefs copy must be an import ahead of the store.
import './renderer/migratePrefsNow';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/600.css';
// Loud's titles.
import '@fontsource/geist-mono/600.css';
import { createRoot } from 'react-dom/client';
import { App } from './renderer/App';
import {
  installErrorTracking,
  installLongTaskTracking,
  installStallTracking,
} from './renderer/telemetry';
import { firstLook, setLook } from './renderer/look';
import { installWindowChrome } from './renderer/windowChrome';
// The terminal's code comes later (pagesLoader.ts); its styles stay here, ahead of ours, which override some.
import '@xterm/xterm/css/xterm.css';
import './renderer/styles/app.css';
import './renderer/styles/review.css';

installErrorTracking();
installLongTaskTracking();
installStallTracking();
if (window.shellie) {
  installWindowChrome(window.shellie);
  setLook(firstLook(window.shellie.look));
}
createRoot(document.getElementById('root')!).render(<App />);
