import fsp from 'node:fs/promises';
import path from 'node:path';
import {
  FIX_LIMITS,
  FIX_PROTECTED_WORDS,
  fixRef,
  isFixProtected,
} from '../../../shared/botFix';
import { CLAUDE_PROTECTED, sameName } from '../../../shared/claudeProtected';
import type { BotRead } from '../../../shared/bots';
import {
  changedPaths,
  commitFiles,
  commitSubject,
  unattendedConfig,
} from '../../dreams/dreamGit';
import type { BotBuild } from '../../../shared/botTracker';
import { oneLine } from '../../../shared/text';
import { removeTree } from '../../fsRetry';
import type { GitClient } from '../../services/GitClient';
import { GIT_TOUCHED, isOwnWorktree } from '../../services/gitFiles';
import { FetchFailed, fetchBranches, NOT_FETCHED } from '../pr/prepare';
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
  config: string[];
  logs: string[];
  /** The logs were cut for the agent. */
  cut: boolean;
  /** What of the brain is there beyond `index.md` and `wiki/`. */
  brain: BrainFiles;
};

type Git = Pick<GitClient, 'run' | 'fetch'>;
/** What the commit helpers of dreams ask of git. */
type FixGit = Pick<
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

  const fetchFailed = await fetchBranches(d.git, o.repoPath, [o.build.branch]);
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
  const buildText = `# Build ${oneLine(o.build.number)} of ${oneLine(o.build.pipeline)} failed

Repository: ${oneLine(o.build.repo)}
Branch: \`${oneLine(o.build.branch)}\`${
    o.build.prId === null
      ? ''
      : `\nIt validated pull request ${o.build.prId}: the build ran on this branch merged into the pull request’s target, so the log is the merge’s. The code here is the branch itself.`
  }

## The steps that failed

${o.steps
  .map(
    (s, i) =>
      `- ${oneLine(s.name)}: \`${BUILD_DIR}/${logs[i]}\`${s.issues.length > 0 ? `\n${s.issues.map((x) => `  - ${oneLine(x)}`).join('\n')}` : ''}`,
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
  return { work, out, config, logs, cut, brain };
}

/** Why the run gives no fix, which a person is told as it is. */
export class NoFix extends Error {
  constructor(
    message: string,
    /** The files it is about, when the person should know which. */
    readonly files: string[] = [],
  ) {
    super(message);
  }
}
export const ONLY_PROTECTED = `All it changed are files a bot may not change: ${FIX_PROTECTED_WORDS}`;
const ONLY_LINKS = 'All it made are links, which a fix may not hold';
/** A fix a person cannot read in full on its card is not one they can decide on. */
export const TOO_LARGE = 'The fix is too large to show in full';

export type Collected = {
  /** Null when nothing was changed. */
  commit: string | null;
  files: string[];
  /** What was put back or removed, `links` too. */
  left: string[];
  /** The links the run made. */
  links: string[];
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
  // Before any git call here.
  if (!(await isOwnWorktree(o.repoPath, work))) {
    await fsp.rm(work, { recursive: true, force: true });
    throw new NoFix(GIT_TOUCHED);
  }
  await fsp.rm(path.join(work, BUILD_DIR), { recursive: true, force: true });
  // Before git and before anything is put back: neither may go through a link to another folder.
  const links = await removeLinks(work);
  const inLink = (p: string) => links.some((l) => atOrIn(l, p));
  const changed = await changedPaths(d.git, work, config);
  const behind =
    changed.length > 0 ? await behindLinks(d.git, work, config) : [];
  const back = changed.filter(
    (p) =>
      inLink(p) ||
      isFixProtected(p, o.pipelineFile) ||
      behind.some((b) => atOrIn(b, p)),
  );
  for (const p of back) {
    const had = await d.git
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
    if (!had)
      await fsp
        .rm(path.join(work, p), { recursive: true, force: true })
        .catch((e: NodeJS.ErrnoException) => {
          // A folder on its way is a file again: what was in it is gone.
          if (e.code !== 'ENOTDIR') throw e;
        });
  }
  // A folder that was made a link is named once, not by each file in it.
  const left = [...links, ...back.filter((p) => !inLink(p))].sort();
  const files = changed.filter((p) => !back.includes(p));
  if (files.length === 0) {
    if (left.length > 0)
      throw new NoFix(
        left.every(
          (p) => links.includes(p) && !isFixProtected(p, o.pipelineFile),
        )
          ? ONLY_LINKS
          : ONLY_PROTECTED,
        left,
      );
    return { commit: null, files, left, links, diff: '' };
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
    throw new NoFix(TOO_LARGE);
  }
  return { commit, files, left, links, diff };
}

/**
 * Removes every link in the worktree, a junction on Windows too, never what it leads to, and names them. All are the
 * run's: the repository's own are laid down as plain files (`core.symlinks=false`). Git on Windows takes a junction
 * for a folder, so left there it would read and write what is behind it.
 */
async function removeLinks(work: string): Promise<string[]> {
  const found: string[] = [];
  const todo = [''];
  while (todo.length > 0) {
    const dir = todo.pop() as string;
    for (const e of await fsp.readdir(path.join(work, dir), {
      withFileTypes: true,
    })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        await removeTree(path.join(work, rel));
        found.push(rel);
      } else if (e.isDirectory()) todo.push(rel);
    }
  }
  return found.sort();
}

/** Whether the path `p` is `at` or lies in it, as a disk may read their names. */
function atOrIn(at: string, p: string): boolean {
  const names = p.split('/').map(sameName);
  return at.split('/').every((name, i) => names[i] === sameName(name));
}

const LINKS_MAX = 40;

/**
 * Where the repository's own links with a protected name, or in a folder with one, lead, and the links on the way: who
 * changes `conf/npmrc` changes `.npmrc` when that is a link to it. Read from git, not from the worktree the agent had.
 */
async function behindLinks(
  git: FixGit,
  work: string,
  config: string[],
): Promise<string[]> {
  const linksOf = async (paths: string[]) => {
    const rows = await git.run(
      work,
      [...cfg(config), 'ls-files', '-s', '-z', '--', ...paths],
      limited,
    );
    return new Map(
      rows.split('\0').flatMap((row): [string, string][] => {
        const m = /^120000 (\S+) \d\t(.+)$/s.exec(row);
        return m ? [[m[2], m[1]]] : [];
      }),
    );
  };
  const anywhere = (name: string) => `:(glob,icase)**/${name}`;
  // Nearly no repository has one, and the list of all files can be long.
  const todo = [
    ...(
      await linksOf(
        CLAUDE_PROTECTED.flatMap((n) => [anywhere(n), anywhere(`${n}/**`)]),
      )
    ).keys(),
  ];
  // `.config` as a link: `.config/git` is then behind it.
  for (const name of CLAUDE_PROTECTED) {
    const parts = name.split('/');
    for (let n = 1; n < parts.length; n++)
      for (const link of (
        await linksOf([anywhere(parts.slice(0, n).join('/'))])
      ).keys())
        todo.push([link, ...parts.slice(n)].join('/'));
  }
  if (todo.length === 0) return [];
  const links = await linksOf([]);
  const targets = new Map<string, string>();
  const targetOf = async (id: string) => {
    const to =
      targets.get(id) ??
      (await git.run(work, [...cfg(config), 'cat-file', 'blob', id]));
    targets.set(id, to);
    return to;
  };
  const found = new Set<string>();
  const seen = new Set<string>();
  for (let from = todo.pop(); from !== undefined; from = todo.pop()) {
    if (seen.has(from)) continue;
    seen.add(from);
    const at = await follow(from.split('/'));
    // Empty for the whole repository, or out of it: that would leave nothing to fix.
    if (at.length === 0) continue;
    const place = at.join('/');
    found.add(place);
    // What a link in there leads to is as protected.
    for (const link of links.keys()) if (atOrIn(place, link)) todo.push(link);
  }
  return [...found];

  /** Where a path of the repository really is; the links on the way go in `found`. Empty when it is outside. */
  async function follow(path: string[]): Promise<string[]> {
    let rest = path;
    const at: string[] = [];
    for (let followed = 0; rest.length > 0;) {
      const [name, ...more] = rest;
      rest = more;
      if (name === '' || name === '.') continue;
      if (name === '..') {
        // Out of the repository.
        if (at.pop() === undefined) return [];
        continue;
      }
      at.push(name);
      const id = links.get(at.join('/'));
      if (id === undefined) continue;
      found.add(at.join('/'));
      const to = await targetOf(id);
      if (to.startsWith('/') || ++followed > LINKS_MAX) return [];
      at.pop();
      rest = [...to.split('/'), ...rest];
    }
    return at;
  }
}
