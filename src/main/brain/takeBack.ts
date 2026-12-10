import fs from 'node:fs/promises';
import type { GitClient } from '../services/GitClient';
import { jobSubject, TIDY_TAKEN_BACK_MESSAGE } from './brainCommits';
import { withBrainGit } from './gitMutex';
import { absPath } from './paths';

const TIDY_MESSAGE = jobSubject({ kind: 'tidy', source: null });
/** The commit that puts a tidy's pages back. Not a job's subject (`parseJobSubject`): nothing runs it again. */
export { TIDY_TAKEN_BACK_MESSAGE };
const DAY_MS = 24 * 3600 * 1000;
const NOT_A_TIDY = 'That is not a tidy';

type TakeBack = { ok: true; pages: string[] } | { ok: false; reason: string };

/** `wiki/component-order.md` as people say it: `component-order`. */
const pageName = (p: string) => p.replace(/^wiki\//, '').replace(/\.md$/, '');

/**
 * Puts the wiki pages one tidy changed back as they were before it, in a new commit (nothing is rewritten, so a
 * shared brain syncs it like any other). `log.md` and the brain's own files stay: every job writes them, so they
 * would clash at once. When a page changed since the tidy, nothing is written and the answer says which.
 */
export function takeBackTidy(
  git: Pick<GitClient, 'run'>,
  dir: string,
  commit: string,
): Promise<TakeBack> {
  return withBrainGit(dir, async () => {
    // Only a full hash: never an option or a ref name.
    if (!/^[0-9a-f]{40}$/.test(commit))
      return { ok: false, reason: NOT_A_TIDY };
    const subject = await git
      .run(dir, ['log', '-1', '--format=%s', commit, '--'])
      .catch(() => null);
    if (subject?.trim() !== TIDY_MESSAGE)
      return { ok: false, reason: NOT_A_TIDY };
    const pages = (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'diff',
        // A rename is its old name and its new one: both are put back.
        '--no-renames',
        '--name-only',
        `${commit}^`,
        commit,
        '--',
        'wiki/',
      ])
    )
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (!pages.length)
      return { ok: false, reason: 'That tidy changed no page' };
    // Against the working tree, so an edit not committed yet counts too.
    const changed = (
      await git.run(dir, [
        '-c',
        'core.quotepath=off',
        'diff',
        '--name-only',
        commit,
        '--',
        ...pages,
      ])
    )
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (changed.length)
      return {
        ok: false,
        reason: `These pages changed since: ${changed.map(pageName).join(', ')}`,
      };
    const before = new Set(
      (
        await git.run(dir, [
          '-c',
          'core.quotepath=off',
          'ls-tree',
          '-r',
          '--name-only',
          `${commit}^`,
          '--',
          ...pages,
        ])
      )
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean),
    );
    const restore = pages.filter((p) => before.has(p));
    const remove = pages.filter((p) => !before.has(p));
    if (restore.length)
      // As they were committed: no line-ending change (Windows' autocrlf) on the pages put back.
      await git.run(dir, [
        '-c',
        'core.autocrlf=false',
        'checkout',
        `${commit}^`,
        '--',
        ...restore,
      ]);
    for (const p of remove) await fs.rm(absPath(dir, p), { force: true });
    await git.run(dir, ['add', '-A', '--', ...pages]);
    await git.run(dir, [
      'commit',
      '-q',
      '-m',
      TIDY_TAKEN_BACK_MESSAGE,
      '--',
      ...pages,
    ]);
    return { ok: true, pages };
  });
}

/**
 * The tidy Health offers to take back: the newest of the last day, unless a take back is newer (then that tidy is
 * dealt with). Null when there is none.
 */
export async function lastTidy(
  git: Pick<GitClient, 'run'>,
  dir: string,
  now: Date,
): Promise<{ commit: string; at: string } | null> {
  const out = await git
    .run(dir, [
      'log',
      `--since=${new Date(now.getTime() - DAY_MS).toISOString()}`,
      '--format=%H%x01%s%x01%cI',
      '-E',
      '--grep=^Brain: tidy( taken back)?$',
      // Only one that changed a page: a tidy that fixed nothing (its log line only) has nothing to take back.
      '--',
      'wiki',
    ])
    .catch(() => '');
  for (const line of out.split('\n')) {
    const [commit, subject, at] = line.split('\u0001');
    // --grep also matches a body line: the subject decides.
    if (subject === TIDY_MESSAGE) return { commit, at };
    if (subject === TIDY_TAKEN_BACK_MESSAGE) return null;
  }
  return null;
}
