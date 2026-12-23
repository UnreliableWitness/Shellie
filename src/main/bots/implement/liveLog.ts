import fs from 'node:fs/promises';
import path from 'node:path';
import {
  LIVE_LINES,
  withLines,
  type BuildLogLine,
} from '../../../shared/buildLive';

/** How many builds of a project keep their log. */
export const KEEP_LIVE_LOGS = 20;
/** Lines in a file before it is written anew with the last `LIVE_LINES`: a line that changed is there twice. */
const FILE_LINES = 2_000;
/** More than such a file can hold: another program's, or a damaged one. */
const READ_MAX = 8_000_000;
const WRITE_MS = 500;
/** It holds pieces of code and what commands printed: for this user only. */
const MODE = 0o600;
const END = '.live.jsonl';
const SAFE = /^[\w-]+$/;

export type LiveLogs = {
  /** What was kept, oldest first; nothing for a build from before there was a log, or one that cannot be read. */
  read: (project: string, buildId: string) => Promise<BuildLogLine[]>;
  /** A line that is new, or takes the place of the one with its number. `all`: the whole log with it. */
  add: (
    project: string,
    buildId: string,
    line: BuildLogLine,
    all: BuildLogLine[],
  ) => void;
  /** Takes the log of a build away. */
  remove: (project: string, buildId: string) => Promise<void>;
  /** Writes what is not written yet. */
  flush: () => Promise<void>;
};

function lineOf(text: string): BuildLogLine | null {
  try {
    const l = JSON.parse(text) as BuildLogLine | null;
    return l !== null &&
      Number.isSafeInteger(l.n) &&
      typeof l.text === 'string' &&
      typeof l.kind === 'string' &&
      typeof l.who === 'string'
      ? l
      : null;
  } catch {
    // The last line of a file that was cut off.
    return null;
  }
}

/** The logs of builds, beside those of the bots' runs: `<root>/<project>/logs/<build>.live.jsonl`. */
export function createLiveLogs(root: string): LiveLogs {
  type File = {
    file: string;
    pending: string;
    lines: number;
    all: BuildLogLine[];
    timer: ReturnType<typeof setTimeout> | null;
    writing: Promise<void>;
  };
  const files = new Map<string, File>();
  const dirOf = (project: string) => path.join(root, project, 'logs');
  const nameOf = (project: string, id: string) =>
    path.join(dirOf(project), `${id}${END}`);

  const prune = async (project: string, keep: string): Promise<void> => {
    const dir = dirOf(project);
    const names = (await fs.readdir(dir)).filter((n) => n.endsWith(END));
    if (names.length <= KEEP_LIVE_LOGS) return;
    const seen = await Promise.all(
      names.map(async (n) => ({
        n,
        at: (await fs.stat(path.join(dir, n))).mtimeMs,
      })),
    );
    for (const { n } of seen
      .toSorted((a, b) => b.at - a.at)
      .slice(KEEP_LIVE_LOGS))
      if (path.join(dir, n) !== keep)
        await fs.rm(path.join(dir, n), { force: true });
  };

  const write = (f: File): Promise<void> => {
    if (f.timer) clearTimeout(f.timer);
    f.timer = null;
    const { pending, all } = f;
    f.pending = '';
    if (pending === '') return f.writing;
    const isLong = f.lines > FILE_LINES;
    if (isLong) f.lines = all.length;
    f.writing = f.writing
      .then(() =>
        isLong
          ? fs.writeFile(
              f.file,
              all.map((l) => `${JSON.stringify(l)}\n`).join(''),
              { mode: MODE },
            )
          : fs.appendFile(f.file, pending, { mode: MODE }),
      )
      // A log that cannot be written costs the build nothing.
      .catch(() => undefined);
    return f.writing;
  };

  return {
    read: async (project, id) => {
      if (!SAFE.test(project) || !SAFE.test(id)) return [];
      try {
        const file = nameOf(project, id);
        if ((await fs.stat(file)).size > READ_MAX) return [];
        const text = await fs.readFile(file, 'utf8');
        return withLines(
          [],
          text.split('\n').flatMap((l) => (l && lineOf(l)) || []),
        ).slice(-LIVE_LINES);
      } catch {
        return [];
      }
    },
    add: (project, id, line, all) => {
      if (!SAFE.test(project) || !SAFE.test(id)) return;
      const key = `${project}/${id}`;
      const begin = (): File => {
        const file = nameOf(project, id);
        const f: File = {
          file,
          pending: '',
          // Not known how many there are: the first time it is taken for a long one.
          lines: FILE_LINES,
          all,
          timer: null,
          writing: fs
            .mkdir(dirOf(project), { recursive: true })
            .then(() => prune(project, file))
            .catch(() => undefined),
        };
        files.set(key, f);
        const [first] = files.keys();
        // One build goes on at a time; the others are done with theirs.
        if (files.size > 4 && !files.get(first)?.timer) files.delete(first);
        return f;
      };
      const f = files.get(key) ?? begin();
      f.pending += `${JSON.stringify(line)}\n`;
      f.lines += 1;
      f.all = all;
      f.timer ??= setTimeout(() => void write(f), WRITE_MS);
      f.timer.unref();
    },
    remove: async (project, id) => {
      if (!SAFE.test(project) || !SAFE.test(id)) return;
      const key = `${project}/${id}`;
      const f = files.get(key);
      files.delete(key);
      if (f?.timer) clearTimeout(f.timer);
      await f?.writing;
      await fs.rm(nameOf(project, id), { force: true }).catch(() => undefined);
    },
    flush: async () => {
      await Promise.all([...files.values()].map(write));
    },
  };
}
