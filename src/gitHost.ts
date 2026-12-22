import { createGitHost } from './main/gitHost/host';
import type { ToGitHost } from './main/gitHost/protocol';

// The git host's utility process (src/main/gitHost/utility.ts starts it): git is started here, not in main.
const port = process.parentPort;
const handle = createGitHost((m) => port.postMessage(m));
port.on('message', (e: { data: ToGitHost }) => handle(e.data));
