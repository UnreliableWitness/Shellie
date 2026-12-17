import { createPtyHost } from './main/ptyHost/host';
import type { ToHost } from './main/ptyHost/protocol';

// The pty host's utility process (src/main/ptyHost/utility.ts starts it): headless jobs run here.
const port = process.parentPort;
const handle = createPtyHost((m) => port.postMessage(m));
port.on('message', (e: { data: ToHost }) => handle(e.data));
