import {
  existsSync,
  mkdirSync,
  promises,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { withTimeout } from '../async';
import { isInside, samePath } from '../paths';
import type { Platform } from '../platform/Platform';

/** What the Codex of a task or a brain is told, and the folders and files it gets or is kept from, with whole paths. */
export type CodexTask = {
  brief: string;
  write: string[];
  read: string[];
  /** Files, folders as `dir/**`, and patterns. */
  deny: string[];
  /** What stays as it is in `folder`, where Codex runs and may write: `paths` from there, without patterns. */
  readOnly?: { folder: string; paths: string[] };
  /** The person's start command says what Codex may do: only the briefing is written. */
  ownLevel?: boolean;
};

type Table = Record<string, unknown>;
const table = (x: unknown): Table =>
  x && typeof x === 'object' && !Array.isArray(x) ? (x as Table) : {};

function readToml(file: string): Table {
  try {
    return table(parse(readFileSync(file, 'utf8')));
  } catch {
    // Not there, or broken: Codex itself says so about the person's own.
    return {};
  }
}

const NO_BRAIN_IN_NON_ADMIN =
  'Codex’s non-admin sandbox cannot keep a brain’s closed files as they are, so it runs no commands here. Set up its default sandbox: type /setup-default-sandbox in Codex.';

const ID = /^[0-9a-zA-Z-]+$/;
/** The name of a task's file and of its permissions. A project's settings cannot redefine a name with the task's id. */
const nameOf = (taskId: string) => `shellie-${taskId}`;

/** The id that the file of a brain's terminal goes by. */
export const codexBrainId = (brainId: string) => `brain-${brainId}`;

/**
 * Starts Codex with such a file. The permissions are named once more: a project's own Codex settings go over the file.
 */
export const codexProfileArgs = (name: string, ownLevel = false): string[] => [
  '--profile',
  name,
  ...(ownLevel ? [] : ['-c', `default_permissions=${name}`]),
];

/**
 * The level a person gave Codex, which the task's permissions build on. Codex cannot build on full access: that becomes
 * the normal level, since only a level keeps the secret files closed.
 */
function levelOf(own: Table): string {
  const mode = own.sandbox_mode;
  if (typeof mode === 'string')
    return mode === 'read-only' ? ':read-only' : ':workspace';
  const named = own.default_permissions;
  return typeof named === 'string' && named !== ':danger-full-access'
    ? named
    : ':workspace';
}

/** Codex reads brackets in a path as a pattern, so the file itself would stay open: `?` stands for any one character. */
const asPattern = (p: string) => p.replace(/[[\]{}]/g, '?');

/** Codex takes a pattern only to close files, and does not start with one that opens a folder. */
export const isPlain = (p: string) => !/[[\]{}*?]/.test(p);

/** The real path, also of what is not there yet. */
function realOf(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    const up = path.dirname(p);
    return up === p ? p : path.join(realOf(up), path.basename(p));
  }
}

/** How long a person's rule for a drive that does not answer is waited for. */
const LOOK_MS = 5000;

/** `realOf` without keeping the app waiting; `p` itself when there is no answer in time. */
function realLater(p: string): Promise<string> {
  const until = Date.now() + LOOK_MS;
  const real = async (at: string): Promise<string> => {
    try {
      return await promises.realpath(at);
    } catch {
      const up = path.dirname(at);
      return up === at || Date.now() >= until
        ? at
        : path.join(await real(up), path.basename(at));
    }
  };
  return withTimeout(real(p), LOOK_MS, () => p);
}

/** A path in Codex's settings as it is on this computer, from `base` when it is not whole. */
const wholeOf = (p: string, base: string) =>
  path.resolve(base, p.replace(/^~(?=[\\/]|$)/, os.homedir()));

/** One rule of the person for a path: `key` and, in a table, `sub` as they wrote it, and the path it means. */
type Rule = { key: string; sub: string | null; path: string; access: unknown };

/** What Codex calls the folders it works in, now and in older settings. */
const WORK = [':workspace_roots', ':project_roots'];

/** The person's rules at the level they chose and those it builds on. `folder` is where Codex runs, when it matters. */
function rulesOf(own: Table, level: string, folder?: string): Rule[] {
  const profiles = table(own.permissions);
  const rules = new Map<string, Rule>();
  // Of a rule and a list of rules for one key, the one closest to the person's choice replaces the other.
  const shapes = new Map<string, string>();
  const seen = new Set<string>();
  for (let at = level; !seen.has(at) && at in profiles;) {
    seen.add(at);
    const profile = table(profiles[at]);
    for (const [key, rule] of Object.entries(table(profile.filesystem))) {
      if ((shapes.get(key) ?? typeof rule) !== typeof rule) continue;
      shapes.set(key, typeof rule);
      const isWork = WORK.includes(key);
      if (key.startsWith(':') && !(isWork && folder)) continue;
      const whole = isWork ? folder! : wholeOf(key, path.sep);
      const add = (sub: string | null, access: unknown) => {
        const id = JSON.stringify([key, sub]);
        // The level closest to the person's choice goes first.
        if (!rules.has(id))
          rules.set(id, {
            key,
            sub,
            path: path.join(whole, sub ?? ''),
            access,
          });
      };
      if (typeof rule === 'string') add(null, rule);
      else
        for (const [sub, access] of Object.entries(table(rule)))
          add(sub, access);
    }
    at = typeof profile.extends === 'string' ? profile.extends : '';
  }
  return [...rules.values()];
}

/**
 * The rules that are compared with a path: all of them for the brain Codex runs in, and for a task, which only is not
 * given what the person closed, those that close. A pattern is no path.
 */
const comparedOf = (rules: Rule[], isBrain: boolean): Rule[] =>
  rules.filter(
    (r) => (isBrain || isDenied(r)) && isPlain(r.key) && isPlain(r.sub ?? ''),
  );

const isDenied = (r: Rule) => r.access === 'deny' || r.access === 'none';

/**
 * What a path that stays as it is gets: `read`, or `deny` where the person closed it to reading too, by itself or with
 * a folder around it in `folder`. Their rule closest to the path counts. All paths are real ones.
 */
function accessOf(p: string, folder: string, rules: Rule[]): 'read' | 'deny' {
  const around = rules.filter(
    (r) => isInside(folder, r.path) && isInside(r.path, p),
  );
  const closest = Math.max(...around.map((r) => r.path.length));
  return around.some((r) => r.path.length === closest && isDenied(r))
    ? 'deny'
    : 'read';
}

/** What Shellie says of one key: what it gets, or that of paths in it. */
type Entry = [key: string, says: string | Record<string, string>];

/**
 * `entries` as one table; a later one goes over an earlier one for the same path. Where the person has a list of rules
 * for a key and Shellie one rule, or the other way round, it becomes a list with both: Codex puts one in the place of
 * the other, and a list beside a list.
 */
function beside(rules: Rule[], entries: Entry[]): Table {
  const out = new Map<string, Record<string, string>>();
  const isList = new Set(rules.filter((r) => r.sub !== null).map((r) => r.key));
  for (const [key, says] of entries) {
    const isOne = typeof says === 'string';
    const theirs = rules.find((r) => r.key === key && r.sub === null);
    if (!isOne && Object.keys(says).some((sub) => sub !== '.')) isList.add(key);
    out.set(key, {
      ...(typeof theirs?.access === 'string' ? { '.': theirs.access } : {}),
      ...out.get(key),
      ...(isOne ? { '.': says } : says),
    });
  }
  return Object.fromEntries(
    [...out].map(([key, says]) => [key, isList.has(key) ? says : says['.']]),
  );
}

/** The settings file each task and each brain has in the person's Codex folder, given with `--profile`. No other file is touched. */
export class CodexProfiles {
  constructor(
    private readonly home: string,
    /** Where the folders a person trusted in a task's Codex are kept: Codex writes the answer in the task's file. */
    private readonly trustFile: string,
  ) {}

  /** The real paths of the person's rules, by the path as they wrote it. */
  private readonly looked = new Map<string, string>();

  /**
   * Looks up the person's rules for the next `write`, which would otherwise do it while the app waits. `folder` is that
   * of a brain.
   */
  async look(folder?: string): Promise<void> {
    const own = readToml(path.join(this.home, 'config.toml'));
    const rules = comparedOf(rulesOf(own, levelOf(own), folder), !!folder);
    await Promise.all(
      [...new Set(rules.map((r) => r.path))].map(async (p) =>
        this.looked.set(p, await realLater(p)),
      ),
    );
  }

  private fileOf(taskId: string) {
    return path.join(this.home, `${nameOf(taskId)}.config.toml`);
  }

  private trusted(): Table {
    try {
      return table(JSON.parse(readFileSync(this.trustFile, 'utf8')));
    } catch {
      return {};
    }
  }

  /** Keeps the folders trusted in `file`, and returns all that were kept. */
  private keepTrust(file: Table): Table {
    const known = this.trusted();
    const fresh = Object.entries(table(file.projects)).filter(
      ([folder, p]) => table(p).trust_level === 'trusted' && !(folder in known),
    );
    if (fresh.length === 0) return known;
    const all = {
      ...known,
      ...Object.fromEntries(
        fresh.map(([folder]) => [folder, { trust_level: 'trusted' }]),
      ),
    };
    write(this.trustFile, JSON.stringify(all));
    return all;
  }

  /** Writes the task's file and returns its name. */
  write(taskId: string, t: CodexTask): string {
    if (!ID.test(taskId)) throw new Error('Not a task id');
    const own = readToml(path.join(this.home, 'config.toml'));
    // What Codex wrote itself stays: a trusted folder, a model picked in the tab.
    const before = readToml(this.fileOf(taskId));
    const name = nameOf(taskId);
    const level = levelOf(own);
    // The older settings belong to the normal level, also when that is not named.
    const older =
      level === ':workspace' &&
      (own.sandbox_mode === 'workspace-write' ||
        (own.sandbox_mode === undefined &&
          own.default_permissions === undefined))
        ? table(own.sandbox_workspace_write)
        : {};
    const stays = t.readOnly?.paths ?? [];
    const stayIn = t.readOnly?.folder ?? '';
    const closed = stays.map((p) => realOf(path.resolve(stayIn, p)));
    const rules = rulesOf(own, level, t.readOnly?.folder);
    const read = t.read.filter(isPlain);
    const compared =
      t.ownLevel || (read.length === 0 && stays.length === 0)
        ? []
        : comparedOf(rules, stays.length > 0).map((r) => ({
            ...r,
            path: this.looked.get(r.path) ?? realOf(r.path),
          }));
    const denied = compared.filter(isDenied);
    const access = closed.map((p) => accessOf(p, realOf(stayIn), compared));
    /**
     * The person's rules that open what stays as it is, closed again as they spelled them: Codex lets a rule to write
     * go over one to read for the same path, unless it is spelled the same. What they open deeper inside is left to them.
     */
    const again = compared.flatMap((r) => {
      const i = closed.findIndex((c) => samePath(c, r.path));
      return i >= 0 && r.access === 'write'
        ? [[r.key, { [r.sub ?? '.']: access[i]! }] as Entry]
        : [];
    });
    const roots = Array.isArray(older.writable_roots)
      ? older.writable_roots
          .filter((r) => typeof r === 'string')
          .map((r) => wholeOf(r, this.home))
          .filter((r) => !closed.some((c) => isInside(c, realOf(r))))
      : [];
    const mine = own.developer_instructions;
    // What the person's own settings say of a folder goes over an earlier yes.
    const decided = table(own.projects);
    const projects = Object.fromEntries(
      Object.entries({
        ...this.keepTrust(before),
        ...table(before.projects),
      }).filter(([folder]) => !(folder in decided)),
    );
    const {
      default_permissions: _level,
      permissions: _permissions,
      projects: _projects,
      ...kept
    } = before;
    const text = stringify({
      ...kept,
      developer_instructions: [
        ...(typeof mine === 'string' && mine.trim() ? [mine.trim()] : []),
        t.brief,
      ].join('\n\n'),
      ...(t.ownLevel
        ? {}
        : {
            default_permissions: name,
            permissions: {
              [name]: {
                extends: level,
                ...(older.network_access === true
                  ? { network: { enabled: true } }
                  : {}),
                filesystem: beside(rules, [
                  ...(older.exclude_slash_tmp === true
                    ? [[':slash_tmp', 'read'] as Entry]
                    : []),
                  ...(older.exclude_tmpdir_env_var === true
                    ? [[':tmpdir', 'read'] as Entry]
                    : []),
                  // At another level the person's own rules say where Codex may write.
                  ...(level === ':workspace' ? [...t.write, ...roots] : [])
                    .filter(isPlain)
                    .map((p): Entry => [p, 'write']),
                  // Not what the person closed: for the same path this would go over it.
                  ...read
                    .filter(
                      (p) => !denied.some((r) => samePath(r.path, realOf(p))),
                    )
                    .map((p): Entry => [p, 'read']),
                  ...t.deny.map((p): Entry => [asPattern(p), 'deny']),
                  // In full, which goes over the same path in settings of the person or the project.
                  ...stays
                    .map((p, i): Entry => [path.resolve(stayIn, p), access[i]!])
                    .filter(([p]) => isPlain(p)),
                  ...again,
                  // And from the folder itself, so that brackets in its name do no harm.
                  ...(stays.length > 0
                    ? [
                        [
                          WORK[0],
                          Object.fromEntries(
                            stays.map((p, i) => [p, access[i]]),
                          ),
                        ] as Entry,
                      ]
                    : []),
                ]),
              },
            },
          }),
      ...(Object.keys(projects).length > 0 ? { projects } : {}),
    });
    write(this.fileOf(taskId), text);
    return name;
  }

  /**
   * Why a brain's terminal cannot run with the sandbox the person chose on Windows; null when it can. The non-admin one
   * refuses every command in a folder that is partly closed. One that only reads is left alone.
   */
  whyNoBrain(platform: Pick<Platform, 'codexSandbox'>): string | null {
    if (platform.codexSandbox === 'system') return null;
    const own = readToml(path.join(this.home, 'config.toml'));
    const features = table(own.features);
    const isNonAdmin =
      table(own.windows).sandbox !== undefined
        ? table(own.windows).sandbox === 'unelevated'
        : features.elevated_windows_sandbox !== true &&
          (features.experimental_windows_sandbox === true ||
            features.enable_experimental_windows_sandbox === true);
    return isNonAdmin &&
      features.prefer_mxc !== true &&
      levelOf(own) !== ':read-only'
      ? NO_BRAIN_IN_NON_ADMIN
      : null;
  }

  /** The task is over. */
  async remove(taskId: string): Promise<void> {
    if (!ID.test(taskId) || !existsSync(this.fileOf(taskId))) return;
    this.keepTrust(readToml(this.fileOf(taskId)));
    rmSync(this.fileOf(taskId), { force: true });
  }
}

/** The tasks of `had` that are finished or gone; `had` keeps those that are not, and gets the new ones. */
export function endedTasks(
  had: Set<string>,
  tasks: readonly { id: string; status: string }[],
): string[] {
  const live = new Set(
    tasks.filter((t) => t.status !== 'done').map((t) => t.id),
  );
  const ended = [...had].filter((id) => !live.has(id));
  had.clear();
  for (const id of live) had.add(id);
  return ended;
}

function write(file: string, text: string) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, text, { encoding: 'utf8', mode: 0o600 });
  renameSync(tmp, file);
}
