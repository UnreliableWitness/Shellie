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

/**
 * The merged code of the task, or null when it is not merged into `targetRef`. A branch tip (local, else origin's)
 * that is an ancestor of the target is merged (a merge commit or a fast-forward); else a `prId` finds the newest
 * commit on the target whose subject starts `Merged PR <prId>:` (Azure DevOps' merge and squash subject).
 */
export async function mergedCode(
  git: Git,
  repoPath: string,
  o: {
    targetRef: string;
    branch: string;
    baseSha: string | null;
    prId: number | null;
    config: string[];
  },
): Promise<TaskCode | null> {
  const c = configFlags(o.config);
  const run = (args: string[]) =>
    git.run(repoPath, [...c, ...args], { timeoutMs: TIMEOUT_MS });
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
    const line = (await run(['rev-list', '--first-parent', target]))
      .split('\n')
      .filter(Boolean);
    // A fast-forward put the tip itself on the target; else the first merge that took it in.
    const mergeSha = line.includes(tip)
      ? tip
      : ((
          await run([
            'rev-list',
            '--first-parent',
            '--ancestry-path',
            '--reverse',
            `${tip}..${target}`,
          ])
        )
          .split('\n')
          .find(Boolean) ?? null);
    // Without a recorded base: where the branch left the line before the merge (a fast-forward leaves only its tip).
    const base =
      o.baseSha ??
      (mergeSha
        ? ((await attempt(['merge-base', tip, `${mergeSha}^1`])) ?? '').trim()
        : '');
    const range = `${base}..${tip}`;
    const commits = base ? await commitList(run, range) : [];
    if (mergeSha && commits.length > 0)
      return { mergeSha, commits, ...(await statAndDiff(run, range)) };
  }

  if (o.prId === null) return null;
  const found = (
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
  if (!sha) return null;
  const range = `${sha}^1..${sha}`;
  try {
    return {
      mergeSha: sha,
      commits: await commitList(run, range),
      ...(await statAndDiff(run, range)),
    };
  } catch {
    // A root commit has no first parent.
    return null;
  }
}

async function commitList(
  run: (args: string[]) => Promise<string>,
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
  run: (args: string[]) => Promise<string>,
  range: string,
): Promise<{ stat: string; diff: string }> {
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
