import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'smol-toml';
import { BotCallFailed } from '../bots/opencodeBot';
import { isInside } from '../paths';
import { checkoutTop } from './checkout';
import { asName, closedInClaude, patternFor } from './claudeUnattended';
import { claudePlaces, closedPlaces, laidFrom, spotsIn } from './closedPlaces';
import type { FolderRules } from './folderRules';

type Closed = NonNullable<FolderRules['closed']>;
type Table = Record<string, unknown>;

/** Where a company has its rules for Codex. What it sends from its cloud or by device management is in no file. */
const COMPANY =
  process.platform === 'win32'
    ? path.join(
        process.env.ProgramData ?? 'C:\\ProgramData',
        'OpenAI',
        'Codex',
        'requirements.toml',
      )
    : '/etc/codex/requirements.toml';

/** A table, empty when it is not there. Throws for anything else: Codex does not start with that either. */
function table(x: unknown): Table {
  if (x === undefined) return {};
  if (!x || typeof x !== 'object' || Array.isArray(x))
    throw new Error('Not a table');
  return x as Table;
}
const textOf = (x: unknown): string | undefined =>
  typeof x === 'string' ? x : undefined;

const cannotRead = (file: string) =>
  new BotCallFailed(
    `Shellie cannot read which files are closed to Codex: ${file}`,
  );

/**
 * Reads a settings file of Codex and gives only what `pick` takes from it. Nothing of its text goes into an error: it can
 * hold secrets.
 */
async function readRules<T>(
  file: string,
  pick: (settings: Table) => T,
): Promise<T> {
  try {
    const text = await fs.readFile(file, 'utf8').catch((e) => {
      if (['ENOENT', 'ENOTDIR'].includes(e?.code)) return '';
      throw e;
    });
    return pick(
      parse(text.replace(/^\uFEFF/, ''), { integersAsBigInt: true }) as Table,
    );
  } catch {
    throw cannotRead(file);
  }
}

/** A path of a rule as a whole path. `from` is where a relative one starts; without it there may be none. */
function whole(said: string, from?: string): string {
  const home = /^~(?:[\\/]+(.*))?$/s.exec(said);
  if (home) return path.join(os.homedir(), home[1] ?? '');
  if (path.isAbsolute(said)) return path.resolve(said);
  if (from === undefined) throw new Error('Not a whole path');
  return path.resolve(from, said);
}

const isGlob = (said: string) => /[*?[\]]/.test(said);
const realOr = (file: string) => fs.realpath(file).catch(() => file);

/** A pattern with `**` within a name is read in two ways. With more ways than this, all below counts as closed. */
const WAYS_MAX = 16;

/** What a deny of a whole path or pattern closes. In Codex `**` within a name goes past folders. */
async function closes(said: string): Promise<Closed> {
  if (!isGlob(said))
    return [...new Set([said, await realOr(said)])].map((file) => {
      const name = path.basename(file).replace(/[{}[\]\\*?,]/g, '?');
      // The disk itself has no name.
      return name === ''
        ? { folder: file, read: ['**'] }
        : { folder: path.dirname(file), read: [patternFor(name)] };
    });
  const names = said.split(path.sep === '\\' ? /[\\/]/ : '/');
  const first = names.findIndex((name) => /[*?[\]{}\\]/.test(name));
  const folder = `${names.slice(0, first).join(path.sep)}${path.sep}`;
  let patterns = [''];
  for (const name of names
    .slice(first)
    .filter((n) => n !== '' && n !== '.')
    .map(asName)) {
    const isDeep = /\*\*/.test(name) && !/^\*+$/.test(name);
    const ways = isDeep
      ? [name.replace(/\*+/g, '*'), name.replace(/\*{2,}/g, '*/**/*')]
      : [/^\*{2,}$/.test(name) ? '**' : name];
    const isTooMany = patterns.length * ways.length > WAYS_MAX;
    patterns = patterns.flatMap((p) =>
      (isTooMany ? ['**'] : ways).map((w) => (p ? `${p}/${w}` : w)),
    );
    if (isTooMany) break;
  }
  return [{ folder, read: patterns.map((p) => patternFor(p)) }];
}

type Rule = { at: string; isDeny: boolean };
/** What a settings file says of the files: the profile it chooses, and all it has. */
type Layer = { file: string; used?: string; profiles: Table };

/** A profile that Codex brings itself. */
const isBuiltIn = (name: string) => name.startsWith(':');

/**
 * The rules of a profile for files, with those it builds on. The file that comes first in `layers` wins, and the narrower
 * profile goes first, as in Codex. Null when a profile is in none of the files: Codex does not start with that.
 */
function rulesOf(
  name: string | undefined,
  layers: Layer[],
): { roots: string[]; files: Map<string, unknown> } | null {
  const files = new Map<string, unknown>();
  const roots = new Map<string, boolean>();
  const chain: { files: Table; roots: Table }[] = [];
  const seen = new Set<string>();
  while (name !== undefined && !seen.has(name)) {
    seen.add(name);
    const here = name;
    const found = layers.flatMap((l) =>
      Object.hasOwn(l.profiles, here) ? [table(l.profiles[here])] : [],
    );
    if (found.length === 0 && !isBuiltIn(here)) return null;
    for (const profile of found)
      chain.unshift({
        files: table(profile.filesystem),
        roots: table(profile.workspace_roots),
      });
    name = found.map((profile) => textOf(profile.extends)).find(Boolean);
  }
  // Codex's own level for work: the folders of the work are open.
  if (seen.has(':workspace')) files.set(':workspace_roots', { '.': 'write' });
  for (const one of chain) {
    for (const [root, isOn] of Object.entries(one.roots))
      roots.set(root, isOn === true);
    for (const [key, access] of Object.entries(one.files)) {
      if (key === 'glob_scan_max_depth') continue;
      const before = files.get(key);
      const isBoth = [before, access].every((x) => x && typeof x === 'object');
      files.set(key, isBoth ? { ...table(before), ...table(access) } : access);
    }
  }
  return {
    roots: [...roots].filter(([, isOn]) => isOn).map(([root]) => whole(root)),
    files,
  };
}

/** Each rule for files as whole paths and patterns, and whether it closes. */
function spelledOut(files: Map<string, unknown>, folders: string[]): Rule[] {
  const places: Record<string, string[]> = {
    // Two names for the same folders. What one closes the other does not open.
    ':workspace_roots': folders,
    ':project_roots': folders,
    ':root': [...new Set(folders.map((f) => path.parse(f).root))],
    ':tmpdir': [os.tmpdir()],
    ':slash_tmp': process.platform === 'win32' ? [] : ['/tmp'],
  };
  return [...files].flatMap(([said, access]) => {
    const starts = said.startsWith(':') ? (places[said] ?? []) : [whole(said)];
    const below: Table =
      typeof access === 'string' ? { '.': access } : table(access);
    return Object.entries(below).flatMap(([sub, how]) =>
      starts.map((start) => ({
        at: sub === '.' ? start : whole(sub, start),
        isDeny: how !== 'read' && how !== 'write',
      })),
    );
  });
}

/** The `.codex` folders that Codex reads for a folder: its own first, then those up to the top of its repository. */
async function projectFiles(folder: string): Promise<string[]> {
  const top = (await checkoutTop(folder)) ?? path.resolve(folder);
  const files: string[] = [];
  for (let at = path.resolve(folder); ; at = path.dirname(at)) {
    files.push(path.join(at, '.codex', 'config.toml'));
    if (at === top || at === path.dirname(at)) return files;
  }
}

/** What a run on Codex keeps to. */
export type CodexRun = {
  /** Shellie made the folders for the run (`closedPlaces.ts`). */
  isMade?: boolean;
  /** The company's file; another one in tests. */
  company?: string;
};

/**
 * What the person, their company and the folders close in Codex's settings. A run leaves those settings out, and Shellie's
 * tools have to keep to this. `folders` are those of the run: what a profile says of the folders of the work is about them.
 *
 * Codex cannot be asked. `codex debug prompt-input` knows all of it, but starts the servers of the person, and the app
 * server does not tell what the company closed (0.180.0). So the files are read: the person's `config.toml` in `home`, the
 * company's, and the `.codex/config.toml` of each folder. Of the last only what it closes counts, trusted or not.
 */
export async function closedInCodex(
  folders: string[],
  home: string,
  { company = COMPANY, isMade = false }: CodexRun = {},
): Promise<Closed> {
  const theirs = await readRules(company, (s) => {
    const { filesystem, ...profiles } = table(s.permissions);
    const denied = table(filesystem).deny_read ?? [];
    if (!Array.isArray(denied)) throw new Error('Not a list');
    const used = textOf(s.default_permissions);
    const allowed = s.allowed_permission_profiles;
    return {
      file: company,
      used,
      profiles,
      denied: denied.map((d) => whole(String(d), path.dirname(company))),
      /** Whether the person may use a profile. */
      allows: (name: string) =>
        allowed === undefined || table(allowed)[name] === true,
    };
  });
  const layerOf = (file: string): Promise<Layer> =>
    readRules(file, (s) => ({
      file,
      used: textOf(s.default_permissions),
      profiles: table(s.permissions),
    }));
  const person = await layerOf(path.join(home, 'config.toml'));

  const reals = new Map<string, string>();
  for (const f of folders) reals.set(f, await realOr(f));
  const ruleSet = (
    chosen: string | undefined,
    layers: Layer[],
    at: string[],
  ) => {
    const from = layers.find((l) => l.used === chosen) ?? person;
    try {
      const found = rulesOf(chosen, layers);
      if (found) return spelledOut(found.files, [...at, ...found.roots]);
    } catch {
      // Said below, without what the file holds.
    }
    throw cannotRead(from.file);
  };
  const denied: string[] = [...theirs.denied];
  const add = async (rules: Rule[], opens: (r: Rule) => boolean) => {
    const opened = await Promise.all(
      rules
        .filter((r) => !r.isDeny && opens(r))
        .map((r) => realOr(r.at.replace(/[\\/]\*\*$/, ''))),
    );
    /** A narrower rule opens every folder of the run that is in it. What it closes elsewhere is nothing to the run. */
    const isOpened = async (at: string) => {
      if (isGlob(at)) return false;
      const wide = await realOr(at);
      const within = [...reals.values()].filter((f) => isInside(wide, f));
      return (
        within.length > 0 &&
        within.every((f) =>
          opened.some((o) => o !== wide && isInside(wide, o) && isInside(o, f)),
        )
      );
    };
    for (const r of rules)
      if (r.isDeny && !(await isOpened(r.at))) denied.push(r.at);
  };

  const chosen = person.used ?? theirs.used;
  const projects = await Promise.all(
    folders.map(async (folder) => ({
      folder,
      layers: (
        await Promise.all(
          (await projectFiles(laidFrom(folder) ?? folder))
            .filter((file) => path.dirname(file) !== path.resolve(home))
            .map(layerOf),
        )
      ).filter((l) => l.used !== undefined || Object.keys(l.profiles).length),
    })),
  );
  // A folder may bring the profile that the person chose.
  const isBare = projects.some((p) => p.layers.length === 0);
  const own =
    isBare || rulesOf(chosen, [theirs, person])
      ? ruleSet(chosen, [theirs, person], folders)
      : [];
  await add(own, () => true);
  if (chosen !== undefined && !theirs.allows(chosen))
    await add(ruleSet(theirs.used, [theirs, person], folders), () => true);
  const opens = new Set(own.filter((r) => !r.isDeny).map((r) => r.at));
  for (const { folder, layers } of projects)
    if (layers.length > 0)
      await add(
        ruleSet(
          layers.find((l) => l.used !== undefined)?.used ?? chosen,
          [theirs, ...layers, person],
          [folder],
        ),
        // What a repository opens does not count.
        (r) => opens.has(r.at),
      );

  const closed = (await Promise.all([...new Set(denied)].map(closes))).flat();
  if (!isMade) return closed;
  const spots = closed.flatMap((c) =>
    (c.read ?? []).map((pattern) => ({
      start: c.folder,
      names: pattern.split('/'),
      use: 'read' as const,
    })),
  );
  return closedPlaces(
    (await Promise.all(folders.map((f) => spotsIn(f, spots)))).flat(),
  );
}

/** The same with what those settings close on Claude Code, since a run on Codex keeps to both. */
export async function closedForCodex(
  folders: string[],
  home: string,
  run: CodexRun = {},
): Promise<Closed> {
  const all = await Promise.all([
    closedInCodex(folders, home, run),
    ...(run.isMade
      ? [claudePlaces(folders).then(closedPlaces)]
      : folders.map((folder) => closedInClaude(folder))),
  ]);
  const each = new Map(all.flat().map((c) => [JSON.stringify(c), c]));
  return [...each.values()];
}
