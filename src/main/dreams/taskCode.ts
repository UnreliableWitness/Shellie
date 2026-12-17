/**
 * The code a task merged into the repo's PR target (spec: dreams update the brain): its commits, stat and diff, for a
 * dream to read. The diff is customer material: it is returned to the caller and never logged here.
 */

import { configFlags, type GitClient } from '../services/GitClient';

export type TaskCode = {
  mergeSha: string;
  /** Newest first. */
  commits: { sha: string; subject: string; date: string }[];
  stat: string;
  diff: string;
  /** The diff could not be read (larger than git's output cap, or too slow): only the commits and stat are written. */
  diffLeftOut?: true;
};

/** One task's diff in `tasks/<name>.code.md` is cut to this many characters. */
export const CODE_TASK_MAX = 40_000;
/** All the diffs of one dream together are cut to this many characters. */
export const CODE_TOTAL_MAX = 200_000;
/** Under this much room left, a task's diff is left out and only its stat is written. */
const MIN_ROOM = 2_000;

/** Every git call here ends after this, like the changes diff of a dream. */
const TIMEOUT_MS = 120_000;

/** Lock files and build output are not read as code: in the stat, not in the diff. */
const DIFF_EXCLUDES = [
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
  '**/*.min.js',
  '**/dist/**',
].map((p) => `:(exclude,glob)${p}`);

type Git = Pick<GitClient, 'run'>;
type Run = (args: string[]) => Promise<string>;

/** Where a task merged into the target: its merge commit, and the range of the task's commits (`a..b`). */
export type TaskMerge = { mergeSha: string; range: string };

const runIn =
  (git: Git, repoPath: string, config: string[]): Run =>
  (args) =>
    git.run(repoPath, [...configFlags(config), ...args], {
      timeoutMs: TIMEOUT_MS,
    });

/**
 * Where the task merged into `targetRef`, or null when it is not merged there. A branch tip (local, else origin's)
 * that is an ancestor of the target is merged (a merge commit or a fast-forward); else a `prId` finds the newest
 * commit on the target whose subject starts `Merged PR <prId>:` (Azure DevOps' merge and squash subject); else the
 * task's commits are looked for on the target by their patch ids (a rebase and fast-forward made new commits with
 * the same changes and no merge commit). Reads no commit list, stat or diff: `readCode` does, for the tasks a dream
 * writes.
 */
export async function mergeOf(
  git: Git,
  repoPath: string,
  o: {
    targetRef: string;
    branch: string;
    baseSha: string | null;
    prId: number | null;
    config: string[];
  },
): Promise<TaskMerge | null> {
  const run = runIn(git, repoPath, o.config);
  const attempt = async (args: string[]): Promise<string | null> => {
    try {
      return await run(args);
    } catch {
      return null;
    }
  };
  const resolve = async (ref: string) =>
    (
      (await attempt(['rev-parse', '--verify', '-q', `${ref}^{commit}`])) ?? ''
    ).trim() || null;

  const target = await resolve(o.targetRef);
  if (!target) return null;

  const tip =
    (await resolve(`refs/heads/${o.branch}`)) ??
    (await resolve(`refs/remotes/origin/${o.branch}`));
  if (
    tip &&
    (await attempt(['merge-base', '--is-ancestor', tip, target])) !== null
  ) {
    const first = (
      await run([
        'rev-list',
        '--first-parent',
        '--ancestry-path',
        '--reverse',
        `${tip}..${target}`,
      ])
    )
      .split('\n')
      .find(Boolean);
    // A fast-forward put the tip itself on the target (it is the target, or the first commit after it on the line
    // has it as first parent); else that first commit is the merge that took it in.
    const mergeSha =
      first === undefined
        ? tip === target
          ? tip
          : null
        : (await resolve(`${first}^1`)) === tip
          ? tip
          : first;
    // Without a recorded base: where the branch left the line before the merge (a fast-forward leaves only its tip).
    const base =
      o.baseSha ??
      (mergeSha
        ? ((await attempt(['merge-base', tip, `${mergeSha}^1`])) ?? '').trim()
        : '');
    const range = `${base}..${tip}`;
    // A merge of no commits of the task is none: the pull request and patch ids are looked at next.
    if (
      mergeSha &&
      base &&
      Number((await run(['rev-list', '--count', range])).trim()) > 0
    )
      return { mergeSha, range };
  }

  const found =
    o.prId === null
      ? undefined
      : (
          await run([
            'log',
            '--first-parent',
            '--format=%H%x00%s',
            `--grep=^Merged PR ${o.prId}:`,
            target,
          ])
        )
          .split('\n')
          .map((l) => l.split('\0'))
          .find(([, subject]) => subject?.startsWith(`Merged PR ${o.prId}:`));
  const sha = found?.[0];
  if (!sha) return tip ? rebased(run, attempt, tip, target, o.baseSha) : null;
  // A root commit has no first parent.
  if (!(await resolve(`${sha}^1`))) return null;
  return { mergeSha: sha, range: `${sha}^1..${sha}` };
}

/** The commits, stat and diff of a merge `mergeOf` found. Throws when git cannot list the commits or the stat. */
export async function readCode(
  git: Git,
  repoPath: string,
  config: string[],
  merge: TaskMerge,
): Promise<TaskCode> {
  const run = runIn(git, repoPath, config);
  return {
    mergeSha: merge.mergeSha,
    commits: await commitList(run, merge.range),
    ...(await statAndDiff(run, merge.range)),
  };
}

/** The merged code of the task (`mergeOf`, then `readCode`), or null when it is not merged into `targetRef`. */
export async function mergedCode(
  git: Git,
  repoPath: string,
  o: Parameters<typeof mergeOf>[2],
): Promise<TaskCode | null> {
  const merge = await mergeOf(git, repoPath, o);
  return merge && readCode(git, repoPath, o.config, merge);
}

/**
 * A task rebased onto the target and fast-forwarded there: every commit of the branch has a commit with the same
 * patch id on the target since they parted, and those copies follow one another on the target's first-parent line.
 * The newest copy is the merge; the copies are the commits. Null when any of that does not hold.
 */
async function rebased(
  run: Run,
  attempt: (args: string[]) => Promise<string | null>,
  tip: string,
  target: string,
  baseSha: string | null,
): Promise<TaskMerge | null> {
  const parted = ((await attempt(['merge-base', tip, target])) ?? '').trim();
  if (!parted) return null;
  // `git cherry <upstream> <head> <limit>`: each commit of limit..head, `-` when upstream has one with its patch id.
  const marks = async (upstream: string, head: string, limit: string) =>
    ((await attempt(['cherry', upstream, head, limit])) ?? '')
      .split('\n')
      .filter(Boolean)
      .map((l) => ({ same: l.startsWith('-'), sha: l.slice(2).trim() }));
  const mine = await marks(target, tip, baseSha ?? parted);
  if (mine.length === 0 || mine.some((c) => !c.same)) return null;
  const copies = new Set(
    (await marks(tip, target, parted)).filter((c) => c.same).map((c) => c.sha),
  );
  if (copies.size === 0) return null;
  // Newest first, as the target's line has them; they must be next to one another there.
  const line = (
    await run(['rev-list', '--first-parent', `${parted}..${target}`])
  )
    .split('\n')
    .filter(Boolean);
  const at = line.flatMap((c, i) => (copies.has(c) ? [i] : []));
  if (at.length !== copies.size || at[at.length - 1] - at[0] !== at.length - 1)
    return null;
  const mergeSha = line[at[0]];
  return { mergeSha, range: `${line[at[at.length - 1]]}^1..${mergeSha}` };
}

async function commitList(
  run: Run,
  range: string,
): Promise<TaskCode['commits']> {
  return (await run(['log', '--format=%H%x00%cI%x00%s', range]))
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      const [sha = '', date = '', subject = ''] = l.split('\0');
      return { sha, date, subject };
    });
}

async function statAndDiff(
  run: Run,
  range: string,
): Promise<Pick<TaskCode, 'stat' | 'diff' | 'diffLeftOut'>> {
  const flags = [
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--no-renames',
  ];
  const stat = (await run(['diff', ...flags, '--stat', range])).trimEnd();
  // Binary files have `-` counts in numstat: they stay in the stat only.
  const binaries = (await run(['diff', ...flags, '--numstat', '-z', range]))
    .split('\0')
    .filter((e) => e.startsWith('-\t-\t'))
    .map((e) => `:(exclude,literal)${e.slice(4)}`);
  try {
    const diff = await run([
      'diff',
      ...flags,
      range,
      '--',
      '.',
      ...DIFF_EXCLUDES,
      ...binaries,
    ]);
    return { stat, diff };
  } catch {
    // Larger than git's output cap, or too slow: the commits and the stat still tell the dream what was merged.
    return { stat, diff: '', diffLeftOut: true };
  }
}

/**
 * A task's code as the text of `tasks/<name>.code.md`: heading, commits, stat, then the diff cut to
 * `min(CODE_TASK_MAX, room)` characters at a line end. `used` is the diff characters written, for the caller to
 * take off the dream's remaining `room`.
 */
export function renderCode(
  label: string,
  code: TaskCode,
  room: number,
): { text: string; used: number } {
  const lines = [
    `# ${label}`,
    '',
    `Merged as ${code.mergeSha}.`,
    '',
    '## Commits',
    '',
    ...code.commits.map((c) => `- ${c.sha} ${c.date} ${c.subject}`),
    '',
    '## Stat',
    '',
    '```',
    code.stat,
    '```',
    '',
    '## Diff',
    '',
  ];
  const limit = Math.min(CODE_TASK_MAX, room);
  if (code.diffLeftOut) {
    lines.push('(diff left out: too large to read)');
    return { text: `${lines.join('\n')}\n`, used: 0 };
  }
  if (room < MIN_ROOM) {
    lines.push('(diff left out: too much code tonight)');
    return { text: `${lines.join('\n')}\n`, used: 0 };
  }
  let diff = code.diff;
  let cut = false;
  if (diff.length > limit) {
    const end = diff.lastIndexOf('\n', limit);
    diff = diff.slice(0, end < 0 ? 0 : end + 1);
    cut = true;
  }
  lines.push('```diff', diff.replace(/\n$/, ''), '```');
  if (cut) lines.push('(diff cut here)');
  return { text: `${lines.join('\n')}\n`, used: diff.length };
}
