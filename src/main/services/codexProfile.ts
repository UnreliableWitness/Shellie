import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, stringify } from 'smol-toml';
import { isInside, samePath } from '../paths';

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

/** A path in Codex's settings as it is on this computer, from `base` when it is not whole. */
const wholeOf = (p: string, base: string) =>
  path.resolve(base, p.replace(/^~(?=[\\/]|$)/, os.homedir()));

/**
 * The person's own rules, at the level they chose and those it builds on, that open one of `closed` (real paths), now
 * closed. Codex lets a rule to write go over one to read for the same path, unless it is spelled the same. What they
 * open deeper inside is left to them.
 */
function closedAgain(own: Table, level: string, closed: string[]): Table {
  const profiles = table(own.permissions);
  const isClosed = (p: string) => closed.some((c) => samePath(c, realOf(p)));
  const out: Table = {};
  const seen = new Set<string>();
  for (let at = level; !seen.has(at) && at in profiles;) {
    seen.add(at);
    const profile = table(profiles[at]);
    for (const [key, rule] of Object.entries(table(profile.filesystem))) {
      if (key.startsWith(':')) continue;
      const whole = wholeOf(key, path.sep);
      if (rule === 'write' && isClosed(whole)) out[key] = 'read';
      for (const [sub, access] of Object.entries(table(rule)))
        if (access === 'write' && isClosed(path.join(whole, sub)))
          out[key] = { ...table(out[key]), [sub]: 'read' };
    }
    at = typeof profile.extends === 'string' ? profile.extends : '';
  }
  return out;
}

/** The settings file each task and each brain has in the person's Codex folder, given with `--profile`. No other file is touched. */
export class CodexProfiles {
  constructor(
    private readonly home: string,
    /** Where the folders a person trusted in a task's Codex are kept: Codex writes the answer in the task's file. */
    private readonly trustFile: string,
  ) {}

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
                filesystem: Object.fromEntries([
                  ...(older.exclude_slash_tmp === true
                    ? [[':slash_tmp', 'read']]
                    : []),
                  ...(older.exclude_tmpdir_env_var === true
                    ? [[':tmpdir', 'read']]
                    : []),
                  // At another level the person's own rules say where Codex may write.
                  ...(level === ':workspace' ? [...t.write, ...roots] : [])
                    .filter(isPlain)
                    .map((p) => [p, 'write']),
                  ...t.read.filter(isPlain).map((p) => [p, 'read']),
                  ...t.deny.map((p) => [asPattern(p), 'deny']),
                  // In full, which goes over the same path in settings of the person or the project.
                  ...stays
                    .map((p) => path.resolve(stayIn, p))
                    .filter(isPlain)
                    .map((p) => [p, 'read']),
                  ...Object.entries(closedAgain(own, level, closed)),
                  // And from the folder itself, so that brackets in its name do no harm.
                  ...(stays.length > 0
                    ? [
                        [
                          ':workspace_roots',
                          Object.fromEntries(stays.map((p) => [p, 'read'])),
                        ],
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
