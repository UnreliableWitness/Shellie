/**
 * The check after a brain job's run: Shellie's own pages (front matter `type: shellieProject` or
 * `type: shellieRepository`) and its project module are changed only by a person, through Shellie. The agents'
 * permission rules deny them by path during the run; this check is the second line, by type: a run that changed,
 * created, renamed or deleted such a page, or the module, is refused and what it wrote is put back. So is a run that
 * touched a way of working: its page, or Shellie's records of where it was seen and used.
 */
import fs from 'node:fs/promises';
import { nameIn } from '../../shared/claudeProtected';
import {
  isShellieOwnPath,
  isShelliePageType,
  SERVICE_TYPE,
  SHELLIE_KIND_WORDS,
  SYSTEM_TYPE,
  type ShelliePageType,
} from '../../shared/shelliePages';
import { RELATIONS_FILE } from '../../shared/projectRelations';
import {
  isWayPage,
  isWayPath,
  isWaysRecord,
  SightingSchema,
  WAY_USES_DIR,
  WAYS_DIR,
} from '../../shared/ways';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';
import { splitFrontmatter, str } from './pages';
import { absPath, JOB_OUTPUT } from './paths';
import { statusPaths } from './share/gitUtil';
import {
  INSTRUCTION_FILES,
  isOwnProjectModuleText,
  PROJECT_MODULE_PATH,
} from './templates';

type Git = Pick<GitClient, 'run'>;

/** Shellie's records of ways: where each was seen, and the work it was followed in. */
const WAY_RECORDS = [WAYS_DIR, WAY_USES_DIR];

/** Shellie's kind of a page's text (by its `type:`), or null for any other page, a missing one or one with no front matter. */
export function shellieKindOf(text: string | null): ShelliePageType | null {
  if (text === null) return null;
  const t = splitFrontmatter(text).data?.type;
  return isShelliePageType(t) ? t : null;
}

/**
 * Whether a write to the brain path `p` reaches one of Shellie's pages: by its path, or by the type of any of the
 * page's texts given (as it is now, as the change leaves it). Dreams and bots' proposals are refused on such a page.
 */
export const isShellieTarget = (
  p: string,
  ...texts: (string | null)[]
): boolean =>
  isShellieOwnPath(p) || texts.some((t) => shellieKindOf(t) !== null);

/** Whether a path has the name of a file that tells an agent what to do: only a person writes those in a brain. */
export const isInstructionFile = (p: string): boolean =>
  nameIn(INSTRUCTION_FILES, p.split('/')) !== undefined;

/** Whether the text at a path makes it the page of a way of working. */
const isWayText = (p: string, text: string | null): boolean =>
  text !== null &&
  isWayPage({ path: p, type: str(splitFrontmatter(text).data?.type) });

/**
 * Whether a write to the brain path `p` reaches the page of a way of working, by any of the page's texts given (as it
 * is now, as the change leaves it). The path in any case: some disks do not tell `Way-` from `way-`.
 */
export const isWayTarget = (p: string, ...texts: (string | null)[]): boolean =>
  texts.some((t) => isWayText(p.toLowerCase(), t));

/** A file's text on disk; null when it is not there. */
const diskText = (dir: string, p: string): Promise<string | null> =>
  fs.readFile(absPath(dir, p), 'utf8').catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return null;
    throw e;
  });

/** A path's text in the last commit; null when the commit does not have it (or there is no commit). */
async function headText(
  git: Git,
  dir: string,
  p: string,
  rev = 'HEAD',
): Promise<string | null> {
  return git.run(dir, ['--literal-pathspecs', 'show', `${rev}:${p}`]).then(
    (t) => t,
    () => null,
  );
}

/** The paths that differ from the last commit under `paths`, untracked files one by one, renames as two paths. */
async function changedUnder(
  git: Git,
  dir: string,
  paths: string[],
): Promise<string[]> {
  return statusPaths(
    await git.run(dir, [
      '-c',
      'core.quotePath=false',
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--',
      ...paths,
    ]),
  );
}

/**
 * The texts of `paths` in the last commit (or `rev`), by path (null: the commit does not have it, or there is no
 * commit), read by one git for all of them (`cat-file --batch`) instead of one `git show` each. A path the batch cannot
 * name (one with a line break) is read on its own.
 */
async function headTexts(
  git: Git,
  dir: string,
  paths: string[],
  rev = 'HEAD',
): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>();
  const batched = paths.filter((p) => !/[\r\n]/.test(p));
  if (batched.length) {
    // Byte for byte: a blob's size is in bytes, and a path or a page may hold any character.
    const input = Buffer.from(
      batched.map((p) => `${rev}:${p}\n`).join(''),
      'utf8',
    ).toString('latin1');
    const raw = await git
      .run(dir, ['cat-file', '--batch'], { input, encoding: 'latin1' })
      .catch(() => null);
    if (raw !== null) {
      let at = 0;
      for (const p of batched) {
        const eol = raw.indexOf('\n', at);
        if (eol < 0) break;
        const header = raw.slice(at, eol);
        at = eol + 1;
        const m = /^[0-9a-f]+ (\S+) (\d+)$/.exec(header);
        if (!m) {
          // `<name> missing` (or ambiguous): not in the last commit.
          out.set(p, null);
          continue;
        }
        const size = Number(m[2]);
        const body = raw.slice(at, at + size);
        at += size + 1;
        out.set(
          p,
          m[1] === 'blob' ? Buffer.from(body, 'latin1').toString('utf8') : null,
        );
      }
    }
  }
  for (const p of paths)
    if (!out.has(p)) out.set(p, await headText(git, dir, p, rev));
  return out;
}

/** Whether each of the changed `paths` is a way's page and nothing else, in the commit `rev` and on disk. */
export async function onlyWayPages(
  git: Git,
  dir: string,
  rev: string,
  paths: string[],
): Promise<boolean> {
  if (!paths.every(isWayPath)) return false;
  const befores = await headTexts(git, dir, paths, rev);
  for (const p of paths)
    for (const text of [befores.get(p) ?? null, await diskText(dir, p)])
      if (text !== null && !isWayText(p, text)) return false;
  return true;
}

/**
 * The paths Shellie guards that differ from the last commit: the wiki, its project module, the suggestions file and
 * the records of where ways were seen and used.
 */
const guarded = (git: Git, dir: string) =>
  changedUnder(git, dir, [
    'wiki',
    PROJECT_MODULE_PATH,
    RELATIONS_FILE,
    ...WAY_RECORDS,
  ]);

/**
 * Why the run may not be kept: the first of Shellie's pages or its module it touched, as a sentence; null when it
 * touched none. Pages are judged against the last commit (a job's `beforeJob` committed every edit made before it,
 * so what differs now is the run's): a page whose type was or is one of Shellie's kinds. The module is judged when
 * the last commit or the file now is Shellie's module, or one of the two is missing: a brain's own module of that name
 * that a person is editing (from before v20) is not the run's. `changed`: the paths under the wiki and the module that
 * differ (read when not given).
 */
export async function shellieEditOf(
  git: Git,
  dir: string,
  changed?: string[],
): Promise<string | null> {
  const looked = (
    changed ?? (await changedUnder(git, dir, ['wiki', PROJECT_MODULE_PATH]))
  ).filter((p) => p === PROJECT_MODULE_PATH || p.toLowerCase().endsWith('.md'));
  const befores = await headTexts(git, dir, looked);
  for (const p of looked) {
    const before = befores.get(p) ?? null;
    const now = await diskText(dir, p);
    if (p === PROJECT_MODULE_PATH) {
      const own =
        before !== null &&
        now !== null &&
        isOwnProjectModuleText(before) &&
        isOwnProjectModuleText(now);
      if (!own)
        return "The job changed Shellie's project module, which only Shellie changes; nothing it wrote was kept.";
      continue;
    }
    const kind = shellieKindOf(before) ?? shellieKindOf(now);
    if (kind)
      return `The job changed ${SHELLIE_KIND_WORDS[kind]}, which ${
        kind === SERVICE_TYPE || kind === SYSTEM_TYPE
          ? 'only Shellie writes'
          : 'only a person changes, in the Project view'
      }; nothing it wrote was kept.`;
  }
  return null;
}

/**
 * Why the run may not be kept: it changed, added or removed a way of working's page or anything in Shellie's records of
 * where ways were seen and used; null when it did not. A page is a way when the last commit or the file now says so: a
 * brain's own page with such a name is not guarded. `changed`: the paths that differ from the last commit (read when
 * not given).
 */
export async function wayEditOf(
  git: Git,
  dir: string,
  changed?: string[],
): Promise<string | null> {
  const looked =
    changed ?? (await changedUnder(git, dir, ['wiki', ...WAY_RECORDS]));
  const pages = looked.filter((p) => isWayPath(p.toLowerCase()));
  let touched = looked.some(isWaysRecord);
  if (!touched) {
    const befores = await headTexts(git, dir, pages);
    for (const p of pages)
      touched ||= isWayTarget(
        p,
        befores.get(p) ?? null,
        await diskText(dir, p),
      );
  }
  return touched
    ? 'The job changed a way of working, which only a person or Shellie changes.'
    : null;
}

/**
 * The suggestions for the project's repositories are written by Shellie alone, from a relate pass's answer: a change to
 * the file by any other job (or left there by anyone) is set aside in the brain's git (a stash, so nothing is lost) and
 * the file is as the last commit has it. Call under the brain's git lock.
 */
async function putBackSuggestionsHeld(
  git: Git,
  dir: string,
  changed?: string[],
): Promise<boolean> {
  const held = (
    changed ?? (await changedUnder(git, dir, [RELATIONS_FILE]))
  ).filter((p) => p === RELATIONS_FILE);
  if (!held.length) return false;
  await git.run(dir, [
    '-c',
    'core.autocrlf=false',
    '--literal-pathspecs',
    'stash',
    'push',
    '--include-untracked',
    '-q',
    '-m',
    'Shellie: a change to the suggestions no relate pass made',
    '--',
    RELATIONS_FILE,
  ]);
  return true;
}

/** `putBackSuggestionsHeld` under the brain's git lock: for a job whose commit does not go through `refuseShellieEdits`. */
export const putBackSuggestions = (git: Git, dir: string): Promise<boolean> =>
  withBrainGit(dir, () => putBackSuggestionsHeld(git, dir));

/**
 * A change under `sources/ways/` or `sources/way-uses/` that is not committed is no one's to keep: only Shellie
 * writes there, and commits at once, so it is a write cut off (Shellie was closed) or a stray one. It is set aside in
 * the brain's git (a stash), with the new way pages such a sighting names (`keepLearned` writes the sighting first):
 * they are not a person's edit. Run before outside edits are committed, so the guard after a job judges only the job.
 * Call under the brain's git lock.
 */
export async function putBackWays(git: Git, dir: string): Promise<void> {
  const stray = await changedUnder(git, dir, WAY_RECORDS);
  if (!stray.length) return;
  const named = new Set<string>();
  for (const p of stray) {
    const text = await fs.readFile(absPath(dir, p), 'utf8').catch(() => '');
    try {
      for (const w of SightingSchema.parse(JSON.parse(text)).ways) named.add(w);
    } catch {
      /* cut off itself: no page was written after it */
    }
  }
  const pages = (await changedUnder(git, dir, ['wiki'])).filter(
    (p) => isWayPath(p) && named.has(p),
  );
  const heads = await headTexts(git, dir, pages);
  const aside = [...stray, ...pages.filter((p) => heads.get(p) === null)];
  // Unstaged first: a stash refuses a path whose deletion is staged, and one staged as new that is gone from disk.
  await git.run(dir, ['--literal-pathspecs', 'reset', '-q', '--', ...aside]);
  const own = new Set(aside);
  const left = (await changedUnder(git, dir, ['wiki', ...WAY_RECORDS])).filter(
    (p) => own.has(p),
  );
  if (!left.length) return;
  await git.run(dir, [
    '-c',
    'core.autocrlf=false',
    '--literal-pathspecs',
    'stash',
    'push',
    '--include-untracked',
    '-q',
    '-m',
    'Shellie: a record of ways that was not finished',
    '--',
    ...left,
  ]);
}

/**
 * The runner's check before a job's commit: when the run touched one of Shellie's pages, its module or a way of
 * working, everything the run wrote (the job's output paths, the module and the records of ways) is set aside in the
 * brain's git (a stash, as a stopped job's output is, so a hand edit made meanwhile can be got back) and the job fails
 * with one sentence. Runs under the brain's git lock.
 */
export function refuseShellieEdits(git: Git, dir: string): Promise<void> {
  return withBrainGit(dir, async () => {
    // One status for every check: the suggestions file, the wiki with the module, and the ways.
    const guardedNow = await guarded(git, dir);
    await putBackSuggestionsHeld(git, dir, guardedNow);
    const rest = guardedNow.filter((p) => p !== RELATIONS_FILE);
    const offence =
      (await shellieEditOf(git, dir, rest)) ??
      (await wayEditOf(git, dir, rest));
    if (!offence) return;
    const changed = await changedUnder(git, dir, [
      ...JOB_OUTPUT,
      PROJECT_MODULE_PATH,
      ...WAY_RECORDS,
    ]);
    if (changed.length)
      await git.run(dir, [
        '-c',
        'core.autocrlf=false',
        '--literal-pathspecs',
        'stash',
        'push',
        '--include-untracked',
        '-q',
        '-m',
        'Shellie: what a refused job wrote',
        '--',
        ...changed,
      ]);
    throw new Error(offence);
  });
}
