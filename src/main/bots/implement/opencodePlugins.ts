import fs from 'node:fs/promises';
import path from 'node:path';
import { botAgentOf } from '../../../shared/bots';
import { parseJsonc } from '../../jsonc';
import { obj } from '../report';

/**
 * The OpenCode plugins of a repository itself. OpenCode runs them inside its own process whatever it is told (1.19.3:
 * neither `OPENCODE_DISABLE_PROJECT_CONFIG` nor `OPENCODE_PURE` keeps them out), where they can change the rules it
 * holds an agent to. So OpenCode does not build in such a repository.
 */
const FOLDERS = ['.opencode/plugin', '.opencode/plugins'];
const FILES = ['', '.opencode/'].flatMap((d) => [
  `${d}opencode.json`,
  `${d}opencode.jsonc`,
]);

const isFilled = (v: unknown): boolean =>
  Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null;

/** The first file that brings a plugin, by its path in the repository; null when none does. */
export async function pluginIn(folder: string): Promise<string | null> {
  for (const at of FOLDERS) {
    const names = await fs.readdir(path.join(folder, at)).catch(() => []);
    // Whatever could be code: a later OpenCode can take more than the .js and .ts files of today.
    const name = names.find((n) => !/^\.|\.(md|txt|json)$/i.test(n));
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
