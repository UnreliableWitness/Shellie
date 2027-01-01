/** What Shellie itself commits in a brain: a job's output, the index, a page checked, a dropped picture accepted. */
import fs from 'node:fs/promises';
import { AZURE_DIR } from '../../shared/brainAzure';
import { dayKey } from '../../shared/time';
import { pathExists } from '../fsRetry';
import type { GitClient } from '../services/GitClient';
import { keptAtHead } from './atHead';
import { cutOffWork, forgetJob } from './cutOff';
import {
  INDEX_MESSAGE,
  OUTSIDE_EDIT_MESSAGE,
  VERIFIED_PREFIX,
} from './brainCommits';
import { withBrainGit } from './gitMutex';
import { rebuildIndex } from './indexPage';
import { touches } from './newCommits';
import type { WikiPage } from './pages';
import { absPath, JOB_OUTPUT, relUnder } from './paths';
import { DROPPED_FILE, readDropped, writeDropped } from './pictures';
import { PROPOSAL_FILE } from './ontology/proposal';
import { onlyWayPages, putBackWays } from './projectGuard';
import { SERVER, statusPaths, unsentCount } from './share/gitUtil';
import { gitDirOnDisk, inStepOnDisk, refOnDisk } from './share/onDisk';

/** The job output paths git can stage: on disk, or tracked (deleted since). An adopted brain may lack some. */
async function stageable(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
  from: readonly string[] = JOB_OUTPUT,
): Promise<string[]> {
  const tracked = (await git.run(brainDir, ['ls-files', '--', ...from]))
    .split('\n')
    .filter(Boolean);
  const out: string[] = [];
  for (const p of from) {
    const onDisk = await pathExists(absPath(brainDir, p));
    if (onDisk || tracked.some((t) => t === p || t.startsWith(`${p}/`)))
      out.push(p);
  }
  return out;
}

/**
 * The runner's `commit` (and, with OUTSIDE_EDIT_MESSAGE, its `beforeJob`): rebuilds index.md from the pages, then
 * stages the job's output paths and commits them when anything changed, nothing else. `onlyForPages`: as `refreshIndex`.
 */
export function commitJobOutput(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
  message: string,
  brainName = 'Brain',
  o: { onlyForPages?: boolean } = {},
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    // A half-finished write of Shellie's own is not an outside edit.
    if (message === OUTSIDE_EDIT_MESSAGE) {
      await putBackCutOffNow(git, brainDir);
      await putBackWays(git, brainDir);
    }
    if (!o.onlyForPages || (await pagesMoved(git, brainDir)))
      await rebuildIndex(brainDir, brainName, {
        // A pull right after an outside edit has nothing to merge when all that moved is the list of sources.
        forPages: message === OUTSIDE_EDIT_MESSAGE,
      });
    const paths = await stageable(git, brainDir);
    if (!paths.length) return;
    await git.run(brainDir, ['add', '-A', '--', ...paths]);
    const status = await git.run(brainDir, [
      'status',
      '--porcelain',
      '--',
      ...paths,
    ]);
    if (status.trim())
      await git.run(brainDir, ['commit', '-q', '-m', message, '--', ...paths]);
  });
}

/**
 * The runner's `discard`: what a stopped job wrote is set aside, its output paths back as the last commit left them.
 * Set aside in the brain's own git (a stash), not thrown away: a page edited by hand while the job ran can be got
 * back. Sources and anything else in the folder are left alone.
 */
export function discardJobOutput(
  git: GitClient,
  brainDir: string,
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    await discardNow(git, brainDir);
  });
}

/** What a job wrote that an earlier Shellie could not end, put back in the same way. True when there was any. */
export const putBackCutOff = (
  git: GitClient,
  brainDir: string,
): Promise<boolean> =>
  withBrainGit(brainDir, () => putBackCutOffNow(git, brainDir));

async function putBackCutOffNow(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
): Promise<boolean> {
  const isJobs = await cutOffWork(brainDir);
  if (!isJobs) return false;
  // A proposal too: its job checks it before it counts, and that did not happen.
  const any = await discardNow(git, brainDir, {
    from: [...JOB_OUTPUT, PROPOSAL_FILE],
    isJobs,
  });
  await forgetJob(brainDir);
  return any;
}

/** True when there was anything. `isJobs`: which of the changed files go; absent, all. */
async function discardNow(
  git: Pick<GitClient, 'run'>,
  brainDir: string,
  o: {
    from?: readonly string[];
    isJobs?: (file: string) => Promise<boolean>;
  } = {},
): Promise<boolean> {
  const paths = await stageable(git, brainDir, o.from);
  if (!paths.length) return false;
  // Unstaged first: a stash refuses a path whose deletion is staged, as a commit that was cut off leaves it.
  await git.run(brainDir, ['reset', '-q', '--', ...paths]);
  // Only what changed: a pathspec git does not know (a new folder no file of is tracked) would refuse it all.
  const changed: string[] = [];
  for (const p of statusPaths(
    await git.run(brainDir, [
      'status',
      '--porcelain',
      '-z',
      '--no-renames',
      '--untracked-files=all',
      '--',
      ...paths,
    ]),
  ))
    if (!o.isJobs || (await o.isJobs(p))) changed.push(p);
  if (!changed.length) return false;
  // The files come back as they were committed: no line-ending change (Windows' autocrlf) on pages put back.
  await git.run(brainDir, [
    '-c',
    'core.autocrlf=false',
    '--literal-pathspecs',
    'stash',
    'push',
    '--include-untracked',
    '-q',
    '-m',
    'Shellie: what a stopped job wrote',
    '--',
    ...changed,
  ]);
  return true;
}

/** The commit that last changed index.md per brain folder, by the HEAD it was looked up at. */
const keptIndexAt = keptAtHead<string>();
/** The commits the server lacks per brain folder, by the HEAD and the server's commit they were counted for. */
const keptUnsent = keptAtHead<number>();

/** `unsentCount`, counted again only when the brain or what is known of the server moved. */
export async function unsentHere(git: GitClient, dir: string): Promise<number> {
  if (await inStepOnDisk(dir)) return 0;
  const gitDir = await gitDirOnDisk(dir);
  const server = gitDir && (await refOnDisk(gitDir, `refs/remotes/${SERVER}`));
  return server
    ? keptUnsent.get(git, dir, server, (rev) =>
        unsentCount(git, dir, rev, server),
      )
    : unsentCount(git, dir);
}

/** Whether what index.md lists differs from what it was when index.md was last committed. */
async function pagesMoved(
  git: Pick<GitClient, 'run'>,
  dir: string,
): Promise<boolean> {
  const at = await keptIndexAt.get(
    git,
    dir,
    '',
    async (rev) =>
      (
        await git.run(dir, ['log', '-1', '--format=%H', rev, '--', 'index.md'])
      ).trim(),
    (had, commits) => commits.find((c) => touches(c, 'index.md'))?.id ?? had,
  );
  if (!at) return true;
  const listed = ['wiki', AZURE_DIR, 'brain/azure.json'];
  const moved = await git
    .run(dir, [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      at,
      '--',
      ...listed,
    ])
    .catch(() => null);
  if (moved === null) return true;
  // The index lists no way of working, but a brain's own page with such a name.
  const changed = moved.split('\0').filter(Boolean);
  if (!(await onlyWayPages(git, dir, at, changed))) return true;
  const added = await git.run(dir, [
    'ls-files',
    '-z',
    '--others',
    '--exclude-standard',
    '--',
    ...listed,
  ]);
  // only what the index can list: a .DS_Store that is never committed would make every look a reason to write it
  const pages = added.split('\0').filter((f) => f.endsWith('.md'));
  return !(await onlyWayPages(git, dir, at, pages));
}

/**
 * index.md rebuilt from the pages outside a job (a page added by hand, an older brain) and committed alone, so a
 * human's wiki edits stay outside edits. True when the index changed. `onlyForPages`, for a brain in a Teams folder:
 * not when the pages are as the last index was made from, so two versions of Shellie that write the same pages
 * differently never answer each other.
 */
export async function refreshIndex(
  git: GitClient,
  brainDir: string,
  brainName: string,
  o: {
    onlyForPages?: boolean;
    onPages?: (pages: WikiPage[]) => void;
  } = {},
): Promise<boolean> {
  // Under the git queue like a job's commit, so the two rebuilds never interleave.
  return withBrainGit(brainDir, async () => {
    if (o.onlyForPages && !(await pagesMoved(git, brainDir))) return false;
    if (
      !(await rebuildIndex(brainDir, brainName, {
        forPages: true,
        onPages: o.onPages,
      }))
    )
      return false;
    await git.run(brainDir, ['add', '--', 'index.md']);
    await git.run(brainDir, [
      'commit',
      '-q',
      '-m',
      INDEX_MESSAGE,
      '--',
      'index.md',
    ]);
    return true;
  });
}

/**
 * Marks the source's drop at `where` accepted (now) and commits brain/pictures-dropped.json alone as
 * `Brain: accepted dropped picture`. A drop accepted before keeps its time and makes no commit.
 */
export async function acceptDrop(
  git: GitClient,
  brainDir: string,
  source: string,
  where: string,
  now: Date,
): Promise<void> {
  return withBrainGit(brainDir, async () => {
    const drop = (await readDropped(brainDir))[source]?.dropped.find(
      (d) => d.where === where,
    );
    if (!drop) throw new Error('Unknown dropped picture');
    if (drop.accepted) return;
    await writeDropped(brainDir, (f) => ({
      ...f,
      [source]: {
        ...f[source],
        dropped: f[source].dropped.map((d) =>
          d.where === where ? { ...d, accepted: now.toISOString() } : d,
        ),
      },
    }));
    await git.run(brainDir, ['add', '--', DROPPED_FILE]);
    await git.run(brainDir, [
      'commit',
      '-q',
      '-m',
      'Brain: accepted dropped picture',
      '--',
      DROPPED_FILE,
    ]);
  });
}

/**
 * Writes today's local date as the page's `verified` (replacing an earlier one) and commits the page alone as
 * `Brain: verified <page>`. Only a wiki page with frontmatter; the value comes from the clock, never from a skill.
 * An uncommitted edit of the page is committed first as an outside edit, so Health and /sync still see it.
 */
export async function verifyPage(
  git: GitClient,
  brainDir: string,
  page: string,
  now: Date,
): Promise<string> {
  const rel = relUnder(page, 'wiki');
  if (rel === null || !/^wiki\/.+\.md$/.test(rel))
    throw new Error('Only a page under wiki/ can be verified');
  const file = absPath(brainDir, rel);
  const day = dayKey(now);
  return withBrainGit(brainDir, async () => {
    const text = await fs.readFile(file, 'utf8');
    const m = /^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/.exec(text);
    if (!m) throw new Error('The page has no frontmatter');
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = m[1].split(/\r?\n/).filter((l) => !l.startsWith('verified:'));
    lines.push(`verified: ${day}`);
    const next = `---${eol}${lines.join(eol)}${eol}---${m[2]}${text.slice(m[0].length)}`;
    // Already verified today, wherever the line sits: nothing to commit.
    const current = /^verified:[ \t]*(.*?)[ \t]*$/m.exec(m[1])?.[1];
    if (next === text || current === day) return day;
    const dirty = (
      await git.run(brainDir, [
        '--literal-pathspecs',
        'status',
        '--porcelain',
        '--',
        rel,
      ])
    ).trim();
    if (dirty) {
      await git.run(brainDir, ['--literal-pathspecs', 'add', '--', rel]);
      await git.run(brainDir, [
        '--literal-pathspecs',
        'commit',
        '-q',
        '-m',
        OUTSIDE_EDIT_MESSAGE,
        '--',
        rel,
      ]);
    }
    await fs.writeFile(file, next, 'utf8');
    await git.run(brainDir, ['--literal-pathspecs', 'add', '--', rel]);
    await git.run(brainDir, [
      '--literal-pathspecs',
      'commit',
      '-q',
      '-m',
      `${VERIFIED_PREFIX}${rel}`,
      '--',
      rel,
    ]);
    return day;
  });
}
