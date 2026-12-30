import { runProgramHere } from './main/platform/program';
import { createHost } from './main/programHost/host';
import { createPtyHost } from './main/ptyHost/host';
import type { FromShared, ToShared } from './main/ptyHost/shared';

// The pty host's utility process (src/main/ptyHost/utility.ts starts it): headless jobs run here, and every program
// but git is started here, not in main.
const port = process.parentPort;
const post = (m: FromShared) => port.postMessage(m);
const headless = createPtyHost(post);
const programs = createHost((program) => post({ program }), runProgramHere);
port.on('message', ({ data }: { data: ToShared }) =>
  'program' in data ? programs(data.program) : headless(data),
);
