import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { FIX_LIMITS, fixRef, isFixProtected } from '../../../shared/botFix';
import type { BotRead } from '../../../shared/bots';
import {
  changedPaths,
  commitFiles,
  commitSubject,
  unattendedConfig,
} from '../../dreams/dreamGit';
import type { BotBuild } from '../../../shared/botTracker';
import type { GitClient } from '../../services/GitClient';
import { FetchFailed, NOT_FETCHED } from '../pr/prepare';
import { NO_BRAIN_FILES, placeBrain, type BrainFiles } from '../brainFolder';
import { cfg, placeRepo, sha } from '../prepare';

/**
 * Where a failed-build bot's agent works:
 *
 *   <root>/work/                    the repository at the commit the build ran on: a worktree the agent may edit
 *   <root>/work/.shellie-build/     what Shellie lays beside the code for it to read, taken away before the commit:
 *                                   build.md, logs/<n>-<step>.log, brain/ (when the bot reads the brain)
 *   <root>/out/                     empty; where the agent writes its report
 */
export const BUILD_DIR = '.shellie-build';

export type FixStep = { name: string; issues: string[]; lines: string[] };

export type FixFolder = {
  work: string;
  out: string;
  /** What the worktree's `.git` file said before the agent ran. */
  gitFile: string;
  config: string[];
  logs: string[];
  /** The logs were cut for the agent. */
  cut: boolean;
  /** What of the brain is there beyond `index.md` and `wiki/`. */
  brain: BrainFiles;
};

type Git = Pick<GitClient, 'run' | 'fetch'>;
/** What the commit helpers of dreams ask of git. */
export type FixGit = Pick<
  GitClient,
  'run' | 'branchExists' | 'worktreeRemove' | 'worktreePrune'
>;
const limited = { timeoutMs: 5 * 60_000 };

/** The build's branch is no longer where the build found it: a fix would be for code that is gone. */
export const BRANCH_MOVED = 'The branch moved since the build';

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'step';

/** A log line without the time Azure Pipelines puts before it. */
const bare = (line: string) =>
  line.replace(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+Z /, '');

/** What describes a failed build to the list of brain pages: the pipeline, the failed steps and their issues. */
export function buildTexts(
  build: Pick<BotBuild, 'pipeline'>,
  steps: FixStep[],
): string[] {
  return [build.pipeline, ...steps.flatMap((s) => [s.name, ...s.issues])];
}

export async function prepareFix(
  d: { git: Git },
  o: {
    /** `<userData>/bots/<connectionId>/fix`. */
    root: string;
    build: BotBuild;
    steps: FixStep[];
    /** The colleague's clone of the build's repository. */
    repoPath: string;
    brainDir: string | null;
    reads: readonly BotRead[];
    signal?: AbortSignal;
  },
): Promise<FixFolder> {
  const work = path.join(o.root, 'work');
  const out = path.join(o.root, 'out');
  const hooks = path.join(o.root, 'no-hooks');
  await fsp.rm(out, { recursive: true, force: true });
  await fsp.mkdir(out, { recursive: true });
  await fsp.mkdir(hooks, { recursive: true });

  let fetchFailed: string | null = null;
  // A branch may be named like an option of git; such a name is never handed to it.
  if (!o.build.branch.startsWith('-'))
    await d.git
      .fetch(o.repoPath, `origin/${o.build.branch}`, { unattended: true })
      .catch((e: unknown) => {
        const why = e instanceof Error ? e.message : String(e);
        if (!/has no branch|couldn't find remote ref/i.test(why))
          fetchFailed = why;
      });
  if (o.signal?.aborted) throw new Error('stopped');
  const head = await sha(d.git, o.repoPath, o.build.commit);
  if (!head) {
    if (fetchFailed !== null) throw new FetchFailed(fetchFailed);
    throw new Error(NOT_FETCHED);
  }
  const tip = await sha(
    d.git,
    o.repoPath,
    `refs/remotes/origin/${o.build.branch}`,
  );
  if (tip !== head) {
    // What this clone knows of the branch may be old: without a fetch it cannot say the branch moved.
    if (fetchFailed !== null) throw new FetchFailed(fetchFailed);
    throw new Error(BRANCH_MOVED);
  }

  // A link committed in a repo could point anywhere on this disk: with core.symlinks off git writes it as a file.
  const config = [...unattendedConfig(hooks), 'core.symlinks=false'];
  // Never a folder an earlier run edited: what it left would be this run's fix, or a trap for git.
  await fsp.rm(work, { recursive: true, force: true });
  await d.git.run(o.repoPath, ['worktree', 'prune']).catch(() => undefined);
  await placeRepo(d.git, config, o.repoPath, work, head);
  const gitFile = await fsp.readFile(path.join(work, '.git'), 'utf8');

  const dir = path.join(work, BUILD_DIR);
  await fsp.mkdir(path.join(dir, 'logs'), { recursive: true });
  const logs: string[] = [];
  let left: number = FIX_LIMITS.logChars;
  let cut = false;
  for (const [i, step] of o.steps.entries()) {
    let lines = step.lines.map(bare);
    if (lines.length > FIX_LIMITS.logLines) {
      lines = lines.slice(-FIX_LIMITS.logLines);
      cut = true;
    }
    let text = lines.join('\n');
    if (text.length > left) {
      // The end of a log is where it says what went wrong.
      text = text.slice(text.length - Math.max(0, left));
      cut = true;
    }
    left -= text.length;
    const name = `logs/${i + 1}-${slug(step.name)}.log`;
    await fsp.writeFile(path.join(dir, name), `${text}\n`);
    logs.push(name);
  }
  const one = (s: string) => s.replace(/\s+/g, ' ').trim();
  const buildText = `# Build ${one(o.build.number)} of ${one(o.build.pipeline)} failed

Repository: ${one(o.build.repo)}
Branch: \`${one(o.build.branch)}\`${
    o.build.prId === null
      ? ''
      : `\nIt validated pull request ${o.build.prId}: the build ran on this branch merged into the pull request’s target, so the log is the merge’s. The code here is the branch itself.`
  }

## The steps that failed

${o.steps
  .map(
    (s, i) =>
      `- ${one(s.name)}: \`${BUILD_DIR}/${logs[i]}\`${s.issues.length > 0 ? `\n${s.issues.map((x) => `  - ${one(x)}`).join('\n')}` : ''}`,
  )
  .join('\n')}
`;
  await fsp.writeFile(path.join(dir, 'build.md'), buildText);
  const brain =
    o.reads.includes('brain') && o.brainDir
      ? await placeBrain({
          brainDir: o.brainDir,
          dest: path.join(dir, 'brain'),
          texts: buildTexts(o.build, o.steps),
          prefix: `${BUILD_DIR}/brain/`,
        })
      : NO_BRAIN_FILES;
  return { work, out, gitFile, config, logs, cut, brain };
}

/** The agent pointed the worktree at another repository: nothing of it is trusted, and git is not run in it. */
export const GIT_TOUCHED = 'The run changed git’s own files';
export const ONLY_PIPELINE =
  'All it changed are files a bot may not change: the pipeline, hooks or an agent’s settings';
/** A fix a person cannot read in full on its card is not one they can decide on. */
export const TOO_LARGE = 'The fix is too large to show in full';

export type Collected = {
  /** Null when nothing was changed. */
  commit: string | null;
  files: string[];
  left: string[];
  diff: string;
};

/**
 * Turns what the agent left in the worktree into one commit, kept reachable in the colleague's clone. Files a fix
 * may not change are put back first.
 */
export async function collectFix(
  d: { git: FixGit },
  o: {
    folder: FixFolder;
    repoPath: string;
    runId: string;
    base: string;
    subject: string;
    body: string;
    pipelineFile: string | null;
  },
): Promise<Collected> {
  const { work, config } = o.folder;
  const gitPath = path.join(work, '.git');
  const stat = await fsp.lstat(gitPath).catch(() => null);
  if (
    !stat?.isFile() ||
    (await fsp.readFile(gitPath, 'utf8')) !== o.folder.gitFile
  ) {
    await fsp.rm(work, { recursive: true, force: true });
    throw new Error(GIT_TOUCHED);
  }
  // A folder named `.git` deeper down would be a repository of the agent's making, with its own config: git must
  // never look into one. Checked before any git call here.
  if (await nestedGit(work)) {
    await fsp.rm(work, { recursive: true, force: true });
    throw new Error(GIT_TOUCHED);
  }
  await fsp.rm(path.join(work, BUILD_DIR), { recursive: true, force: true });
  const changed = await changedPaths(d.git, work, config);
  const left = changed.filter((p) => isFixProtected(p, o.pipelineFile));
  for (const p of left) {
    const back = await d.git
      .run(work, [
        ...cfg(config),
        '--literal-pathspecs',
        'checkout',
        '-q',
        'HEAD',
        '--',
        p,
      ])
      .then(
        () => true,
        () => false,
      );
    // Not in the commit: a file the agent made.
    if (!back)
      await fsp.rm(path.join(work, p), { recursive: true, force: true });
  }
  const files = changed.filter((p) => !left.includes(p));
  if (files.length === 0) {
    if (left.length > 0) throw new Error(ONLY_PIPELINE);
    return { commit: null, files, left, diff: '' };
  }
  const commit = await commitFiles(d.git, work, {
    files,
    subject: commitSubject(o.subject, ''),
    body: o.body,
    config,
  });
  await d.git.run(o.repoPath, [
    ...cfg(config),
    'update-ref',
    fixRef(o.runId),
    commit,
  ]);
  // The worktree goes back to the commit of the build: the fix lives in the ref.
  await d.git
    .run(work, [...cfg(config), 'checkout', '-q', '--detach', o.base], limited)
    .catch(() => undefined);
  const diff = await d.git.run(
    o.repoPath,
    [
      '-c',
      'core.quotePath=false',
      'diff',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      o.base,
      commit,
    ],
    limited,
  );
  if (diff.length > FIX_LIMITS.diff) {
    await d.git
      .run(o.repoPath, ['update-ref', '-d', fixRef(o.runId)])
      .catch(() => undefined);
    throw new Error(TOO_LARGE);
  }
  return { commit, files, left, diff };
}

/** Whether anything below the worktree's root is named `.git`. Links are not followed. */
async function nestedGit(root: string): Promise<boolean> {
  const todo = [root];
  while (todo.length > 0) {
    const dir = todo.pop() as string;
    for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
      if (e.name.toLowerCase() === '.git') {
        if (dir !== root) return true;
        continue;
      }
      if (e.isDirectory()) todo.push(path.join(dir, e.name));
    }
  }
  return false;
}

export const fixFolderExists = (root: string): boolean =>
  fs.existsSync(path.join(root, 'work', '.git'));
