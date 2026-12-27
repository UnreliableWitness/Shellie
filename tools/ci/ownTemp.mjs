// vitest's globalSetup: a run has a temporary folder of its own, which goes when it ends. Tests make thousands of folders
// and not every one is taken away by its test; a Mac had 390,000 of them after a week (2026-12-27), and a test that lists
// the temporary folder then runs out of time.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Short: a socket's path may be no longer than 104 characters on macOS, a file's 260 on Windows.
const RUN = /^st-(\d+)-/;

const remove = (folder) =>
  fs.promises
    .rm(folder, { recursive: true, force: true, maxRetries: 3 })
    // A program a test started can still hold a file: the next run tries again.
    .catch(() => undefined);

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

/** Takes away what runs that were stopped left in `base`: the process is in the name. */
export async function clean(base) {
  for (const name of fs.readdirSync(base)) {
    const pid = Number(RUN.exec(name)?.[1] ?? 0);
    if (pid > 0 && !isAlive(pid)) await remove(path.join(base, name));
  }
}

/** Makes the folder of this run in `base` and names it in `env`; the answer takes it away. */
export function ownTemp(base, env) {
  const own = fs.mkdtempSync(path.join(base, `st-${process.pid}-`));
  // The last two are Windows' names for it.
  Object.assign(env, { TMPDIR: own, TEMP: own, TMP: own });
  return () => remove(own);
}

export default async function setup() {
  const base = os.tmpdir();
  const done = ownTemp(base, process.env);
  // CI's computers are thrown away after the run.
  if (process.env.CI) return undefined;
  await clean(base);
  return done;
}
