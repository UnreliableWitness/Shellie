import { type ChildProcess, fork } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { ProgramEnd, ProgramJob } from '../platform/program';
import type { Starter } from '../programHost/client';
import type { FromHost } from '../programHost/protocol';

const MAIN = path.resolve(import.meta.dirname, '..');

/**
 * The program helper in a process of its own, as in the app but forked by Node. `slowMs` makes every start in it hold
 * its thread that long, as Windows does at times.
 */
export function forkedPrograms(
  dir: string,
  slowMs = 0,
): { start: Starter<ProgramJob, ProgramEnd>; child: () => ChildProcess } {
  const entry = path.join(dir, 'helper.cjs');
  writeFileSync(
    entry,
    [
      `const cp = require('node:child_process');`,
      `for (const f of ['spawn', 'execFile']) {`,
      `  const real = cp[f];`,
      `  cp[f] = (...a) => { if (${slowMs}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${slowMs}); return real(...a); };`,
      `}`,
      `const jiti = require(${JSON.stringify(createRequire(import.meta.url).resolve('jiti'))})(__filename);`,
      `const { createHost } = jiti(${JSON.stringify(path.join(MAIN, 'programHost', 'host.ts'))});`,
      `const { runProgramHere } = jiti(${JSON.stringify(path.join(MAIN, 'platform', 'program.ts'))});`,
      `const handle = createHost((m) => process.send(m), runProgramHere);`,
      `process.on('message', handle);`,
    ].join('\n'),
  );
  let child: ChildProcess;
  return {
    child: () => child,
    start: (on) => {
      const c = fork(entry, [], { serialization: 'advanced' });
      child = c;
      c.on('message', (m) => on.message(m as FromHost<ProgramEnd>));
      c.once('exit', () => on.exit());
      return { post: (m) => c.send(m), kill: () => c.kill() };
    },
  };
}
