/**
 * The rules a repository has for its agents (`isRuleFile`), read from a checkout, and which of a brain's ways of working
 * are such a rule: a dream ends the file it makes from a way with a line that names the way's page.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../../../shared/errors';
import type { GitClient } from '../../services/GitClient';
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

/**
 * The rules a branch has, by path: as `rulesIn`, whatever a checkout of the repository has now. None when git cannot
 * say; never throws.
 */
export async function rulesAt(
  git: Pick<GitClient, 'run'>,
  repoPath: string,
  ref: string,
): Promise<RuleFile[]> {
  // Every line of every rule in one call: git on Windows is slow to start.
  const out = await git
    .run(repoPath, [
      '--literal-pathspecs',
      'grep',
      '--no-line-number',
      '--no-column',
      '--no-color',
      '--full-name',
      '-zIe',
      '',
      ref,
      '--',
      ...RULE_FILES,
      ...RULE_FOLDERS,
    ])
    .catch(() => '');
  const lines = new Map<string, string[]>();
  for (const line of out.split('\n')) {
    const at = line.indexOf('\0');
    if (at < 0) continue;
    const file = line.slice(ref.length + 1, at);
    const of = lines.get(file) ?? [];
    of.push(line.slice(at + 1));
    lines.set(file, of);
  }
  return [...lines]
    .map(([file, of]) => ({ file, text: of.join('\n') }))
    .filter((r) => isRuleFile(r.file) && r.text.length <= RULE_LIMITS.bytes)
    .sort((a, b) => (a.file < b.file ? -1 : 1))
    .slice(0, RULE_LIMITS.files);
}

const MADE_FROM =
  /From the project['’]s brain:[\s`*_]*(wiki\/way-[^\s`*,]+?\.md)[`*_]*(?:, as of ([\dT:.Z-]+?))?[\s`*_.)]*$/gm;

/** The last line of a rule made from a way: its page, and the moment whose words it has. */
export const madeFromLine = (page: string, asOf: string): string =>
  `From the project's brain: ${page}, as of ${asOf}`;

/** The ways a rule says it was made from (`madeFromLine`); `asOf` in ms, null when it does not say, as those before 2026-12-27. */
export const madeFrom = (
  text: string,
): { page: string; asOf: number | null }[] =>
  [...text.matchAll(MADE_FROM)].map(([, page, at]) => {
    const asOf = Date.parse(at ?? '');
    return { page, asOf: Number.isNaN(asOf) ? null : asOf };
  });

/** The repository's rule of a way: the full path of its file, and whether the way changed since. */
export type RuledWay = { file: string; behind: boolean };

/**
 * The ways that are a rule already where the work is done, by page. One that is behind is given whatever the other
 * checkouts have; else only a way that has its rule in each of them: elsewhere an agent would miss it.
 */
export async function ruledBy(
  dirs: readonly string[],
  ways: readonly { page: string; changed: string | null }[],
): Promise<Map<string, RuledWay>> {
  if (!ways.length) return new Map();
  const each = await Promise.all(
    dirs.map(async (dir) => {
      const files = new Map<string, { file: string; asOf: number | null }>();
      for (const { file, text } of await rulesIn(dir))
        for (const { page, asOf } of madeFrom(text))
          if (!files.has(page))
            files.set(page, {
              file: path.join(dir, ...file.split('/')),
              asOf,
            });
      return files;
    }),
  );
  return new Map(
    ways.flatMap(({ page, changed }): [string, RuledWay][] => {
      const rules = each.flatMap((files) => files.get(page) ?? []);
      const old =
        changed === null
          ? undefined
          : rules.find((r) => r.asOf === null || r.asOf < Date.parse(changed));
      if (old) return [[page, { file: old.file, behind: true }]];
      return rules.length && rules.length === dirs.length
        ? [[page, { file: rules[0].file, behind: false }]]
        : [];
    }),
  );
}

/**
 * The rules of these repositories, each at its base branch (`baseOf`). One whose branch or rules cannot be read has none,
 * and costs the others nothing.
 */
export const rulesOfAll = <
  R extends { id: string; name: string; path: string },
>(
  git: Pick<GitClient, 'run'>,
  repos: readonly R[],
  baseOf: (repo: R) => Promise<string>,
): Promise<{ repoId: string; repo: string; rules: RuleFile[] }[]> =>
  Promise.all(
    repos.map(async (r) => ({
      repoId: r.id,
      repo: r.name,
      rules: await baseOf(r)
        .then((ref) => rulesAt(git, r.path, ref))
        .catch((e: unknown) => {
          console.error('[brain] rules were not read', errorMessage(e));
          return [];
        }),
    })),
  );
