import { execFile } from 'node:child_process';
import type { Command } from './Platform';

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

/**
 * The command under a small shell that has `name` in its own command and stays until the end, for `watchGroups`: a
 * command such as `npm test` says nothing of whose it is, and its shell gives way to it. Its exit code is the command's.
 */
export const namedCommand = (
  cmd: Command,
  name: string,
  os: NodeJS.Platform = process.platform,
): Command =>
  os === 'win32'
    ? cmd
    : {
        ...cmd,
        command: '/bin/sh',
        // `name` is the shell's `$0`; without a command after it the shell would give way too.
        args: ['-c', '"$@"; exit $?', name, cmd.command, ...cmd.args],
      };

/** Between two looks. */
const LOOK_GAP_MS = 3_000;
/** A command needs a moment to be there after the agent says that it runs it. */
const LOOK_DELAY_MS = 300;
/** Without being asked: a long command can start others. */
const LOOK_EVERY_MS = 30_000;
/** On Linux the time a process began is worked out anew at each look, from the clock. */
const SAME_START_MS = 1_000;

/** `start` is when it began: with the number it tells a process from a later one that got the same number. */
type Process = { pid: number; parent: number; group: number; start: number };

/** Every process with its command, but not its environment. It is quick: the list is a part of a megabyte. */
const tree = (): Promise<string> =>
  new Promise((resolve) => {
    execFile(
      'ps',
      // prettier-ignore
      ['-axww', '-o', 'pid=', '-o', 'ppid=', '-o', 'pgid=', '-o', 'lstart=', '-o', 'command='],
      {
        // A stopped agent waits for the last look.
        timeout: 3_000,
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
        // The day and the month in the words that `Date.parse` reads.
        env: { ...process.env, LC_ALL: 'C' },
      },
      (err, stdout) => resolve(err ? '' : stdout),
    );
  });

/**
 * Follows what an agent starts while it runs, to end what is left of it afterwards. It finds what `endMarked` cannot: a
 * shell of macOS that loops in the background, whose environment is hidden. Once its parent is gone nothing says any
 * more that it was the agent's, so its group has to be seen before. `named` is a text in the command of the agent that
 * nothing else under Shellie has. The agent is under Shellie, not always its child: in the app the pty host starts it.
 * Nothing on Windows (`killTree`).
 */
export function watchGroups(
  named: string,
  deps: {
    os?: NodeJS.Platform;
    list?: () => Promise<string>;
    kill?: (pid: number) => void;
  } = {},
) {
  const off = (deps.os ?? process.platform) === 'win32';
  const list = deps.list ?? tree;
  const kill = deps.kill ?? ((pid) => process.kill(pid, 'SIGKILL'));
  /** The processes seen under the agent, by number. */
  const seen = new Map<number, Process>();
  let last = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let looking: Promise<unknown> = Promise.resolve();
  let over = false;

  /** Looks once, remembers what is the agent's and gives the groups of it that are there now. */
  async function groups(): Promise<Set<number>> {
    last = Date.now();
    const rows = (await list()).split('\n').flatMap((line) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+(?:\s+\S+){4})\s(.*)$/.exec(
        line,
      );
      if (!m) return [];
      const [pid, parent, group] = m.slice(1, 4).map(Number);
      const start = Date.parse(m[4]);
      return [{ pid, parent, group, start, command: m[5] }];
    });
    const found = new Set<number>();
    const own = rows.find((p) => p.pid === process.pid)?.group;
    if (own === undefined) return found;
    const mayEnd = (p: Process) => p.group > 1 && p.group !== own;
    const isKnown = (p: Process) => {
      const was = seen.get(p.pid);
      return (
        was?.group === p.group && Math.abs(was.start - p.start) <= SAME_START_MS
      );
    };
    const under = new Set([process.pid]);
    for (let size = 0; size !== under.size;) {
      size = under.size;
      for (const p of rows) if (under.has(p.parent)) under.add(p.pid);
    }
    const ours = new Set<number>();
    for (let size = -1; size !== ours.size;) {
      size = ours.size;
      for (const p of rows) {
        if (p.pid === process.pid || ours.has(p.pid)) continue;
        const isAgent = under.has(p.parent) && p.command.includes(named);
        if (isAgent || isKnown(p) || ours.has(p.parent) || found.has(p.group)) {
          ours.add(p.pid);
          if (mayEnd(p)) found.add(p.group);
        }
      }
    }
    for (const { command: _, ...p } of rows)
      if (ours.has(p.pid) && mayEnd(p)) seen.set(p.pid, p);
    return found;
  }

  /** One at a time. */
  const next = (): Promise<Set<number>> => {
    const look = looking.then(groups).catch(() => new Set<number>());
    looking = look;
    return look;
  };
  const every = off ? undefined : setInterval(() => soon(), LOOK_EVERY_MS);
  every?.unref();

  /** Looks in a moment, and not more than once every few seconds. */
  function soon(): void {
    if (off || over || timer) return;
    const wait = Math.max(LOOK_DELAY_MS, last + LOOK_GAP_MS - Date.now());
    timer = setTimeout(() => {
      timer = undefined;
      void next();
    }, wait);
    timer.unref();
  }

  return {
    soon,
    /** Looks now: for just before the agent ends. */
    look: async (): Promise<void> => {
      if (!off && !over) await next();
    },
    /** Ends what is left. The agent itself has ended. */
    end: async (): Promise<void> => {
      over = true;
      clearInterval(every);
      clearTimeout(timer);
      if (off) return;
      for (const group of await next())
        try {
          kill(-group);
        } catch {
          // Gone by itself.
        }
    },
  };
}
