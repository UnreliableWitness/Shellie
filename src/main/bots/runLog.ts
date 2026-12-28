import fs from 'node:fs/promises';
import path from 'node:path';
import type { BotRunLog } from '../../shared/botView';

/** How many runs of a project keep their log. */
export const KEEP_LOGS = 40;
/** A run's log stops growing here: what an agent prints in ten minutes can be many megabytes. */
const MAX_BYTES = 4_000_000;
/** How much of a log a screen is given: its end, where a failure is. */
const READ_BYTES = 400_000;
const OUTPUT_BYTES = 200_000;

/** What stands between the first report of a run and that of its second read. */
const SECOND_READ = '--- the second read';

const SAFE = /^[\w-]+$/;
const NONE: BotRunLog = {
  log: null,
  truncated: false,
  output: null,
  outFiles: [],
};

export type RunLogs = {
  /**
   * A run begins: `head` is what it was started with. `goesOn`: what the log holds already is kept. `mask` takes
   * secret values out of all that is kept: the head, every line, how it ended and the report.
   */
  start(
    project: string,
    runId: string,
    head: string,
    o?: { goesOn?: boolean; mask?: (text: string) => string },
  ): void;
  /** One line the agent printed. */
  add(project: string, runId: string, line: string): void;
  /** The run's agent ended: how, and what it left in `out` is kept beside the log. */
  end(
    project: string,
    runId: string,
    o: {
      out: string;
      error?: string;
      /** Takes secret values out of the report before it is kept. */
      mask?: (text: string) => string;
      /** This was the run's second read: its report goes after the one that is kept. */
      second?: boolean;
    },
  ): Promise<void>;
  read(project: string, runId: string): Promise<BotRunLog>;
};

/**
 * What each bot run printed and wrote, kept under `<root>/<project>/logs` for the person who wants to see why a run
 * went the way it did. It never leaves the computer, and it is not what a run is judged by: a log that cannot be
 * written costs the run nothing.
 */
export function createRunLogs(
  root: string,
  opts: { readBytes?: number } = {},
): RunLogs {
  const dirOf = (project: string) => path.join(root, project, 'logs');
  /** Per run: what is still to be written, how much was, and the write under way. */
  const open = new Map<
    string,
    {
      file: string;
      pending: string;
      bytes: number;
      writing: Promise<void>;
      mask: (text: string) => string;
    }
  >();
  const flush = (e: {
    file: string;
    pending: string;
    writing: Promise<void>;
  }) => {
    if (!e.pending) return e.writing;
    const text = e.pending;
    e.pending = '';
    e.writing = e.writing
      .then(() => fs.appendFile(e.file, text))
      .catch(() => undefined);
    return e.writing;
  };
  /** `after` ends what is written, and is not masked: a line must be masked as it was printed. */
  const write = (
    project: string,
    runId: string,
    printed: string,
    after: string,
  ) => {
    const e = open.get(`${project}/${runId}`);
    if (!e || e.bytes >= MAX_BYTES) return;
    const text = `${e.mask(printed)}${after}`;
    e.bytes += text.length;
    const first = e.pending === '';
    e.pending +=
      e.bytes >= MAX_BYTES ? `${text}--- the log stops here: too long\n` : text;
    // Lines come in bursts: one write for each.
    if (first) setTimeout(() => void flush(e), 200).unref();
  };
  const keptFile = (project: string, runId: string) =>
    path.join(dirOf(project), `${runId}.report.txt`);
  /** What the out folder held, an empty line, and the report. */
  const readKept = async (project: string, runId: string) => {
    const kept = await fs
      .readFile(keptFile(project, runId), 'utf8')
      .catch(() => null);
    const cut = kept?.indexOf('\n\n') ?? -1;
    if (kept === null || cut < 0) return null;
    return {
      outFiles: cut > 0 ? kept.slice(0, cut).split('\n') : [],
      output: kept.slice(cut + 2),
    };
  };
  const prune = async (project: string) => {
    const names = (await fs.readdir(dirOf(project)).catch(() => []))
      .filter((n) => n.endsWith('.log'))
      // Run ids start with the time they were made.
      .sort();
    for (const n of names.slice(0, Math.max(0, names.length - KEEP_LOGS)))
      for (const f of [n, n.replace(/\.log$/, '.report.txt')])
        await fs.rm(path.join(dirOf(project), f), { force: true });
  };

  return {
    start(project, runId, head, o = {}) {
      if (!SAFE.test(project) || !SAFE.test(runId)) return;
      const file = path.join(dirOf(project), `${runId}.log`);
      const writing = fs
        .mkdir(dirOf(project), { recursive: true })
        .then(() => fs.writeFile(file, '', { flag: o.goesOn ? 'a' : 'w' }))
        .catch(() => undefined);
      open.set(`${project}/${runId}`, {
        file,
        pending: '',
        bytes: 0,
        writing,
        mask: o.mask ?? ((text) => text),
      });
      write(project, runId, head, "\n--- the agent's output\n");
    },
    add(project, runId, line) {
      write(project, runId, line, '\n');
    },
    async end(project, runId, o) {
      const key = `${project}/${runId}`;
      const e = open.get(key);
      if (!e) return;
      const files = (await fs.readdir(o.out).catch(() => [])).sort();
      const mask = o.mask ?? e.mask;
      const written = await fs
        .readFile(path.join(o.out, 'report.json'), 'utf8')
        .then((text) => mask(text).slice(0, OUTPUT_BYTES))
        .catch(() => '');
      // After the report was read: a mask that remembers knows its secrets now, for the first report too.
      e.pending += `--- ended: ${e.mask(o.error ?? 'the agent finished')}\n--- the out folder holds: ${files.join(', ') || 'nothing'}\n`;
      open.delete(key);
      await flush(e);
      const first = o.second
        ? `${mask((await readKept(project, runId))?.output ?? '')}\n${SECOND_READ}\n`
        : '';
      await fs
        .writeFile(
          keptFile(project, runId),
          `${files.join('\n')}\n\n${first}${written}`,
        )
        .catch(() => undefined);
      await prune(project).catch(() => undefined);
    },
    async read(project, runId) {
      if (!SAFE.test(project) || !SAFE.test(runId)) return NONE;
      const e = open.get(`${project}/${runId}`);
      if (e) await flush(e);
      const max = opts.readBytes ?? READ_BYTES;
      let log: string;
      try {
        log = await fs.readFile(
          path.join(dirOf(project), `${runId}.log`),
          'utf8',
        );
      } catch {
        return NONE;
      }
      const kept = await readKept(project, runId);
      return {
        log: log.length > max ? log.slice(-max) : log,
        truncated: log.length > max,
        output: kept?.output || null,
        outFiles: kept?.outFiles ?? [],
      };
    },
  };
}
