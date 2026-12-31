import { realpathSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { botAgentOf } from '../../../shared/bots';
import { GitClient } from '../../services/GitClient';
import { parseJsonc } from '../../jsonc';
import { obj } from '../report';

/**
 * The OpenCode plugins of a repository itself. OpenCode runs them inside its own process whatever it is told (1.19.3:
 * neither `OPENCODE_DISABLE_PROJECT_CONFIG` nor `OPENCODE_PURE` keeps them out), where they can change the rules it
 * holds an agent to. So OpenCode does no work without a person in such a repository.
 */
const FOLDERS = ['.opencode/plugin', '.opencode/plugins'];
const FILES = ['', '.opencode/'].flatMap((d) => [
  `${d}opencode.json`,
  `${d}opencode.jsonc`,
]);

/** By exact name: OpenCode loads a script whose name starts with a dot too, and a later one may load other kinds. */
const HARMLESS = ['.gitkeep', '.DS_Store', 'README.md'];

const isFilled = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null;

/** Whether `references` has one that is no local folder: OpenCode fetches it with git, also when it is told not to read the file. */
const hasAddress = (references: unknown): boolean =>
  Object.values(obj(references) ?? {}).some((r) =>
    typeof r === 'string'
      ? !/^[./~]/.test(r)
      : !obj(r) || 'repository' in obj(r)! || !('path' in obj(r)!),
  );

/** The first file that brings a plugin or such an address, by its path in the folder; null when none does. */
export async function pluginIn(folder: string): Promise<string | null> {
  for (const at of FOLDERS) {
    let names: string[];
    try {
      // Through links as well, as OpenCode does.
      names = await fs.readdir(path.join(folder, at));
    } catch (e) {
      const { code = '' } = e as NodeJS.ErrnoException;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      return at;
    }
    const name = names.find((n) => !HARMLESS.includes(n));
    if (name) return `${at}/${name}`;
  }
  for (const at of FILES) {
    const text = await fs
      .readFile(path.join(folder, at), 'utf8')
      .catch(() => '');
    try {
      const config = obj(parseJsonc(text || '{}'));
      if (isFilled(config?.plugin) || isFilled(config?.plugins)) return at;
      // The second is its older name.
      if (hasAddress(config?.references) || hasAddress(config?.reference))
        return at;
    } catch {
      // OpenCode may read what Shellie cannot.
      if (/plugin|reference|\\u/i.test(text)) return at;
    }
  }
  return null;
}

/** As git gives it: with the letter case of the disk, and on Windows no short name (`RUNNER~1`). */
const real = (p: string): string => {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
};

const whatIs = (file: string): string =>
  /(^|\/)opencode\.jsonc?$/.test(file) && !/\/plugins?\//.test(file)
    ? `names a plugin or a git address for OpenCode in ${file}`
    : `has an OpenCode plugin of its own (${file})`;

/**
 * Why a run without a person does not start OpenCode in `folder`; null when it may. OpenCode looks there and in the
 * folders above, up to the top that git gives. Where git gives none it can go up to the top of the disk (1.19.3, with
 * a `.git` that leads nowhere). The person's own, in their home folder, are theirs.
 */
export async function pluginRefusal(
  folder: string,
  /** What the person can do beside removing it. */
  instead = 'choose Claude Code',
): Promise<string | null> {
  const start = real(path.resolve(folder));
  const home = real(os.homedir());
  const top = await new GitClient()
    .run(start, ['-c', 'core.longpaths=true', 'rev-parse', '--show-toplevel'], {
      expected: ['not-a-repo'],
    })
    .then(
      (out) => real(path.resolve(out.trim())),
      () => null,
    );
  for (let at = start; at !== home; at = path.dirname(at)) {
    const file = await pluginIn(at);
    if (file) {
      const from = path.relative(start, path.join(at, file));
      return `OpenCode was not started: this folder ${whatIs(from.replaceAll('\\', '/'))}. Remove it, or ${instead}.`;
    }
    if (at === top || path.dirname(at) === at) break;
  }
  return null;
}

/** Whether a worktree would get the file too: git has it, or a link on the way to it. */
export const isInGit =
  (git: { run: (cwd: string, args: string[]) => Promise<string> }) =>
  async (folder: string, file: string): Promise<boolean> => {
    const parts = file.split('/');
    const ways = parts.map((_, i) => parts.slice(0, i + 1).join('/'));
    const out = await git.run(folder, ['ls-files', '-s', '-z', '--', ways[0]]);
    return out.split('\0').some((entry) => {
      const [about, name] = entry.split('\t');
      return (
        name === file ||
        name?.startsWith(`${file}/`) ||
        (about.startsWith('120000') && ways.includes(name))
      );
    });
  };

/** Why a bot with this model does not build in these repositories; null when it may. Claude Code always may. */
export async function pluginBlock(
  model: string,
  repositories: { name: string; path: string }[],
  /** Whether what was found counts (`pluginIn`). */
  counts: (folder: string, file: string) => Promise<boolean> = async () => true,
): Promise<string | null> {
  if (botAgentOf(model) !== 'opencode') return null;
  for (const r of repositories) {
    const file = await pluginIn(r.path);
    if (file && (await counts(r.path, file)))
      return `${r.name} ${whatIs(file)}, which could undo the limits Shellie sets. Choose Claude Code for this bot, or remove it from the repository.`;
  }
  return null;
}
