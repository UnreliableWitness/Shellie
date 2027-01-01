import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GUARD_PATHS } from '../bots/implement/opencodeGuard';
import type { runWithInput } from './run';

/**
 * Shellie's own OpenCode plugin for the runs without a person (the builder's has more to look after: `opencodeGuard.ts`).
 * Shellie holds every file that is written to the run's own rules itself, and keeps git's own files from being read.
 */

type Rules = Record<string, unknown>;
type Config = {
  default_agent: string;
  /** The rules of the run are on the default one. */
  agent: Record<string, { permission?: Rules }>;
  plugin?: string[];
};

/** Closes everything, as the last `edit` rule. The guard takes it out as it loads, so without the guard nothing is written. */
const LOCK = '***';

/** Plain JS with one export: OpenCode refuses a module that exports anything but plugins. `guard.json` lies beside it. */
const SOURCE = String.raw`// Written by Shellie for one run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ShellieWriteGuard = async ({ directory }) => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const o = JSON.parse(fs.readFileSync(path.join(here, 'guard.json'), 'utf8'));
${GUARD_PATHS}
  const READERS = ['read', 'grep', 'glob', 'list'];
  const slashes = (p) => p.replace(/\\/g, '/');
  // OpenCode's own matching, in any letter case: the last rule that fits wins.
  const fits = (text, pattern) =>
    new RegExp('^' + same(slashes(pattern)).replace(/[.+^$\{}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 's').test(same(slashes(text)));
  const allows = (kind, text) => {
    let action;
    for (const [name, rules] of Object.entries(o.permission))
      if (fits(kind, name)) for (const [p, a] of Object.entries(typeof rules === 'string' ? { '*': rules } : rules)) if (fits(text, p)) action = a;
    return action === 'allow';
  };
  const base = same(real(directory));
  const mayWrite = (p) => {
    const given = path.resolve(directory, p);
    // Windows leaves these out of the name, or takes them for something else.
    if (!posix && /:|[. ](\\|$)/.test(given.slice(path.parse(given).root.length))) no('this name cannot be used');
    // As it is named, the place itself (which can be a link), and where that leads.
    const all = [path.join(real(path.dirname(given)), path.basename(given)), real(given)].map(same);
    if (within(base, same(given))) all.push(same(given));
    for (const f of all) {
      if (!within(base, f) && !allows('external_directory', f)) no('it is outside the folders you may write in');
      if (f === base || !allows('edit', path.relative(base, f))) no('this file is not yours to change');
    }
  };
  // Git's settings can hold a sign-in. OpenCode has no rule for the folder that a search starts in.
  const mayRead = (p) => {
    const given = path.resolve(directory, p);
    for (const f of both(given)) {
      const names = (within(base, f) ? path.relative(base, f) : f).split(path.sep);
      // Windows leaves a dot or a space at the end out, and a colon starts a part of the same file.
      if (names.some((n) => (posix ? n : n.replace(/(:|[. ]+$).*/, '')) === '.git')) no('these files are git’s own');
    }
  };
  return {
    config: async (c) => {
      const lists = Object.values(c.agent ?? {}).map((x) => x?.permission?.edit).filter((x) => x?.[o.lock]);
      if (!lists.length) return;
      for (const x of lists) delete x[o.lock];
      fs.writeFileSync(path.join(here, 'ready'), '');
    },
    'tool.execute.before': async ({ tool }, { args }) => {
      fresh();
      if (READERS.includes(tool)) return mayRead(args?.filePath ?? args?.path ?? '.');
      if (!WRITERS.includes(tool)) return;
      const files = PATCHERS.includes(tool) ? patched(args?.patchText) : [args?.filePath ?? args?.path];
      if (!files) no('the patch cannot be read');
      for (const f of files) typeof f === 'string' ? mayWrite(f) : no('the name of the file is missing');
    },
  };
};
`;

/** The guard was not there, so what the run may write was not looked after. */
export class UnguardedRun extends Error {
  constructor() {
    super('OpenCode ran without Shellie’s guard, so it was ended');
  }
}

/** Whether OpenCode is at work: before its first event it can still be loading. */
const isEvent = (line: string): boolean => {
  try {
    const { type } = JSON.parse(line) as { type?: unknown };
    return typeof type === 'string' && type !== 'error';
  } catch {
    return false;
  }
};

const locked = (permission: Rules): Rules => {
  const { edit = {} } = permission;
  return {
    ...permission,
    edit: {
      ...(typeof edit === 'string' ? { '*': edit } : (edit as Rules)),
      [LOCK]: 'deny',
    },
  };
};

/**
 * Starts an OpenCode as `run` does, with the guard in its inline config. The guard writes a file as it loads; a run
 * without it is ended at its first event and fails with `UnguardedRun`.
 */
export const guardedRun =
  (run: typeof runWithInput): typeof runWithInput =>
  async (cmd, o) => {
    const given = { ...o.env, ...cmd.env }.OPENCODE_CONFIG_CONTENT;
    const config = JSON.parse(given) as Config;
    // Its start is what `sweepSettingsFolders` looks for.
    const home = await mkdtemp(path.join(tmpdir(), 'shellie-job-guard-'));
    const isThere = () => existsSync(path.join(home, 'ready'));
    const ending = new AbortController();
    try {
      const plugin = path.join(home, 'guard.js');
      await writeFile(plugin, SOURCE);
      await writeFile(
        path.join(home, 'guard.json'),
        JSON.stringify({
          permission: config.agent[config.default_agent].permission,
          lock: LOCK,
        }),
      );
      const guarded: Config = {
        ...config,
        agent: Object.fromEntries(
          Object.entries(config.agent).map(([name, a]) => [
            name,
            a.permission ? { ...a, permission: locked(a.permission) } : a,
          ]),
        ),
        plugin: [...(config.plugin ?? []), plugin],
      };
      const out = await run(
        {
          ...cmd,
          // What the command has goes before what is given.
          env: {
            ...cmd.env,
            OPENCODE_CONFIG_CONTENT: JSON.stringify(guarded),
            // `1` would leave the guard out, and empty is an error to OpenCode.
            OPENCODE_PURE: '0',
          },
        },
        {
          ...o,
          // It is ended with the servers it started.
          ownGroup: true,
          signal: o.signal
            ? AbortSignal.any([o.signal, ending.signal])
            : ending.signal,
          onLine: (line) => {
            if (!isThere() && isEvent(line)) return ending.abort();
            o.onLine?.(line);
          },
        },
      );
      if (!isThere()) throw new UnguardedRun();
      return out;
    } catch (e) {
      throw ending.signal.aborted ? new UnguardedRun() : e;
    } finally {
      await rm(home, { recursive: true, force: true }).catch(() => undefined);
    }
  };
