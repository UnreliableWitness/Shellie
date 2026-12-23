import { execFile } from 'node:child_process';

/** Every process with its environment as text; empty when it cannot be read, and then nothing is ended. */
const listed = (os: NodeJS.Platform): Promise<string> =>
  new Promise((resolve) => {
    execFile(
      'ps',
      // prettier-ignore
      [os === 'darwin' ? '-axEww' : 'axeww', '-o', 'pid=', '-o', 'pgid=', '-o', 'command='],
      // With every environment in it the list is megabytes long.
      { timeout: 10_000, maxBuffer: 256 * 1024 * 1024, windowsHide: true },
      (err, stdout) => resolve(err ? '' : stdout),
    );
  });

/**
 * Ends what a program left running: every process with `name=value` in its environment, with the rest of its group.
 * Claude Code gives each command it runs a group of its own, so ending Claude Code's group misses a server it started.
 * macOS does not show the environment of its own programs (`/bin/sleep`): of those, only the ones in a group with
 * another program are found. Nothing on Windows, where the tree is ended with the program (`killTree`).
 */
export async function endMarked(
  name: string,
  value: string,
  deps: {
    os?: NodeJS.Platform;
    list?: (os: NodeJS.Platform) => Promise<string>;
    kill?: (pid: number) => void;
  } = {},
): Promise<void> {
  const os = deps.os ?? process.platform;
  if (os === 'win32') return;
  const kill = deps.kill ?? ((pid) => process.kill(pid, 'SIGKILL'));
  const list = await (deps.list ?? listed)(os);
  const processes = list.split('\n').flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s(.*)$/.exec(line);
    return m ? [{ pid: Number(m[1]), group: Number(m[2]), text: m[3] }] : [];
  });
  const own = processes.find((p) => p.pid === process.pid)?.group;
  const marked = processes.filter((p) =>
    p.text.split(' ').includes(`${name}=${value}`),
  );
  const targets = new Set(
    marked.map((p) => (p.group === own || p.group <= 1 ? p.pid : -p.group)),
  );
  for (const pid of targets)
    try {
      kill(pid);
    } catch {
      // Gone by itself.
    }
}
