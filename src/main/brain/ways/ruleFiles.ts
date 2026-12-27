/**
 * The rules a repository has for its agents (`isRuleFile`), read from a checkout, and which of a brain's ways of working
 * are such a rule: a dream ends the file it makes from a way with a line that names the way's page.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  isRuleFile,
  RULE_FILES,
  RULE_FOLDERS,
} from '../../../shared/ruleFiles';

/** A rule file by its path in the repository, with forward slashes. */
export type RuleFile = { file: string; text: string };

/** What is read of one repository at most. */
export const RULE_LIMITS = { files: 200, bytes: 64 * 1024 } as const;

/** The files below a folder of a checkout. A link is not followed, and counts as none. */
async function filesBelow(dir: string, folder: string): Promise<string[]> {
  const entries = await fs
    .readdir(path.join(dir, ...folder.split('/')), { withFileTypes: true })
    .catch(() => []);
  const found = await Promise.all(
    entries.map((e) => {
      const file = `${folder}/${e.name}`;
      if (e.isDirectory()) return filesBelow(dir, file);
      return e.isFile() ? [file] : [];
    }),
  );
  return found.flat();
}

/** Whether every folder of this path, and the path itself, is there and no link. */
async function isPlain(dir: string, rel: string): Promise<boolean> {
  let at = dir;
  for (const part of rel.split('/')) {
    at = path.join(at, part);
    const stat = await fs.lstat(at).catch(() => null);
    if (!stat || stat.isSymbolicLink()) return false;
  }
  return true;
}

/** The rules of a checkout, by path. One that is too large or cannot be read is left out; never throws. */
export async function rulesIn(dir: string): Promise<RuleFile[]> {
  const found = await Promise.all([
    ...RULE_FILES.map(async (f) => ((await isPlain(dir, f)) ? [f] : [])),
    ...RULE_FOLDERS.map(async (f) =>
      (await isPlain(dir, f)) ? filesBelow(dir, f) : [],
    ),
  ]);
  const files = found
    .flat()
    .filter(isRuleFile)
    .sort()
    .slice(0, RULE_LIMITS.files);
  const read = await Promise.all(
    files.map(async (file): Promise<RuleFile[]> => {
      const at = path.join(dir, ...file.split('/'));
      try {
        const stat = await fs.lstat(at);
        if (!stat.isFile() || stat.size > RULE_LIMITS.bytes) return [];
        return [{ file, text: await fs.readFile(at, 'utf8') }];
      } catch {
        return [];
      }
    }),
  );
  return read.flat();
}

/** The pages a rule says it was made from: its line `From the project's brain: wiki/way-….md`. */
export const waysNamed = (text: string): string[] =>
  [
    ...text.matchAll(
      /From the project['’]s brain:[\s`*_]*(wiki\/way-[^\s`*]+?\.md)(?=[\s`*_.,)]*$)/gm,
    ),
  ].map((m) => m[1]);

/**
 * The ways that are a rule already where the work is done: page to the full path of the file, in the first checkout. Only
 * a way that has its rule in each of the checkouts: elsewhere an agent would miss it.
 */
export async function ruledBy(
  dirs: readonly string[],
  pages: readonly string[],
): Promise<Map<string, string>> {
  if (!pages.length) return new Map();
  const each = await Promise.all(
    dirs.map(async (dir) => {
      const files = new Map<string, string>();
      for (const { file, text } of await rulesIn(dir))
        for (const page of waysNamed(text))
          if (!files.has(page))
            files.set(page, path.join(dir, ...file.split('/')));
      return files;
    }),
  );
  return new Map(
    pages.flatMap((page) => {
      const at = each[0]?.get(page);
      return at && each.every((files) => files.has(page)) ? [[page, at]] : [];
    }),
  );
}
