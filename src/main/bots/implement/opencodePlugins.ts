import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { botAgentOf } from '../../../shared/bots';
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

/** The first file that brings a plugin, by its path in the repository; null when none does. */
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
    } catch {
      // OpenCode may read what Shellie cannot.
      if (/plugin/i.test(text)) return at;
    }
  }
  return null;
}

/** Said when a run without a person is not started for such a plugin. */
export const HAS_PLUGIN =
  'OpenCode was not started: this folder has an OpenCode plugin of its own. Remove the plugin, or choose Claude Code.';

/**
 * Whether OpenCode would start a plugin of the folder it runs in: it looks there and in the folders above, up to the
 * top of the repository. The person's own, in their home folder, are theirs.
 */
export async function startsPlugin(folder: string): Promise<boolean> {
  const home = os.homedir();
  for (let at = path.resolve(folder); at !== home; at = path.dirname(at)) {
    if (await pluginIn(at)) return true;
    const isTop = await fs.stat(path.join(at, '.git')).then(
      () => true,
      () => false,
    );
    if (isTop || path.dirname(at) === at) break;
  }
  return false;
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
      return `${r.name} has an OpenCode plugin of its own (${file}), which could undo the limits Shellie sets. Choose Claude Code for this bot, or remove the plugin from the repository.`;
  }
  return null;
}
