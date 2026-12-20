/**
 * The check after a brain job's run: Shellie's own pages (front matter `type: shellieProject` or
 * `type: shellieRepository`) and its project module are changed only by a person, through Shellie. The agents'
 * permission rules deny them by path during the run; this check is the second line, by type: a run that changed,
 * created, renamed or deleted such a page, or the module, is refused and what it wrote is put back.
 */
import fs from 'node:fs/promises';
import { isShelliePageType, type ShelliePageType } from '../../shared/brain';
import { isShelliePagePath } from '../../shared/projectPages';
import { RELATIONS_FILE } from '../../shared/projectRelations';
import type { GitClient } from '../services/GitClient';
import { withBrainGit } from './gitMutex';
import { splitFrontmatter } from './pages';
import { absPath, JOB_OUTPUT } from './paths';
import { isOwnProjectModuleText, PROJECT_MODULE_PATH } from './templates';

type Git = Pick<GitClient, 'run'>;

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
  isShelliePagePath(p) || texts.some((t) => shellieKindOf(t) !== null);

const KIND_WORDS: Record<ShelliePageType, string> = {
  shellieProject: 'the project page',
  shellieRepository: 'a repository page',
};

/** A path's text in the last commit; null when the commit does not have it (or there is no commit). */
async function headText(
  git: Git,
  dir: string,
  p: string,
): Promise<string | null> {
  return git.run(dir, ['--literal-pathspecs', 'show', `HEAD:${p}`]).then(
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
  return (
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
    ])
  )
    .split('\0')
    .filter((e) => e.length > 3)
    .map((e) => e.slice(3));
}

/**
 * Why the run may not be kept: the first of Shellie's pages or its module it touched, as a sentence; null when it
 * touched none. Pages are judged against the last commit (a job's `beforeJob` committed every edit made before it,
 * so what differs now is the run's): a page whose type was or is one of Shellie's kinds. The module is judged when
 * the last commit or the file now is Shellie's module, or one of the two is missing: a brain's own module of that name
 * that a person is editing (from before v20) is not the run's.
 */
export async function shellieEditOf(
  git: Git,
  dir: string,
): Promise<string | null> {
  for (const p of await changedUnder(git, dir, ['wiki', PROJECT_MODULE_PATH])) {
    const before = await headText(git, dir, p);
    const now = await fs
      .readFile(absPath(dir, p), 'utf8')
      .catch((e: NodeJS.ErrnoException) => {
        if (e.code === 'ENOENT') return null;
        throw e;
      });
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
    if (!p.toLowerCase().endsWith('.md')) continue;
    const kind = shellieKindOf(before) ?? shellieKindOf(now);
    if (kind)
      return `The job changed ${KIND_WORDS[kind]}, which only a person changes, in the Project view; nothing it wrote was kept.`;
  }
  return null;
}

/**
 * The suggestions for the project's repositories are written by Shellie alone, from a relate pass's answer: a change to
 * the file by any other job (or left there by anyone) is set aside in the brain's git (a stash, so nothing is lost) and
 * the file is as the last commit has it. Call under the brain's git lock.
 */
async function putBackSuggestionsHeld(git: Git, dir: string): Promise<boolean> {
  const changed = await changedUnder(git, dir, [RELATIONS_FILE]);
  if (!changed.length) return false;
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
 * The runner's check before a job's commit: when the run touched one of Shellie's pages or its module, everything the
 * run wrote (the job's output paths and the module) is set aside in the brain's git (a stash, as a stopped job's
 * output is, so a hand edit made meanwhile can be got back) and the job fails with one sentence. Runs under the brain's
 * git lock.
 */
export function refuseShellieEdits(git: Git, dir: string): Promise<void> {
  return withBrainGit(dir, async () => {
    await putBackSuggestionsHeld(git, dir);
    const offence = await shellieEditOf(git, dir);
    if (!offence) return;
    const changed = await changedUnder(git, dir, [
      ...JOB_OUTPUT,
      PROJECT_MODULE_PATH,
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
