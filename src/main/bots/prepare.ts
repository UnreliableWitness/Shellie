import fs from 'node:fs';
import { sameName } from '../../shared/text';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { workItemSection } from '../../shared/naming';
import type { ItemDetails } from '../../shared/tracker';
import { unattendedConfig } from '../dreams/dreamGit';
import type { BotItem, ItemPullRequest } from '../../shared/botTracker';
import { PageSettingsUnread } from '../services/effectiveConfig';
import { isInside } from '../paths';
import type { GitClient } from '../services/GitClient';
import { isOwnWorktree, worktreeOwner } from '../services/gitFiles';
import {
  firstLines,
  NO_BRAIN_FILES,
  placeBrain,
  type BrainFiles,
} from './brainFolder';

/**
 * What a bot's agent gets to read for one work item, and where it may write:
 *
 *   <root>/work/item.md          the item, as a task's agent gets it
 *   <root>/work/items.md         the project's recent items, one line each
 *   <root>/work/brain/           index.md and wiki/**.md, copied, with ontology/*.yaml, related.md (the pages closest to the item)
 *                                and ways.md (the ways of working that fit it)
 *   <root>/work/prs/<id>.md      a Brain keeper's run only: each merged pull request with what it changed
 *                                (`<repo>-<id>.md` where numbers count per repository, GitHub)
 *   <root>/work/repos/<name>/    each repo at its fetched base branch (a detached worktree, kept between runs)
 *   <root>/out/                  empty; the only place the agent may write (beside `work`, never inside it)
 *
 * The colleague's own checkouts are never moved: the repos are separate worktrees of them.
 */
export type RunFolder = {
  work: string;
  out: string;
  /** The repos that are there, by folder name. */
  repos: string[];
  /** What the person should know: a repo that was left out or could not be fetched. */
  notes: string[];
  /** What of the brain is there beyond `index.md` and `wiki/`. */
  brain: BrainFiles;
  /** The ways of working in `brain/ways.md`. */
  ways: { page: string; when: string }[];
  hasPage: (page: string) => boolean;
  /** A brain page's text as the agent got it; null when there is no such page. */
  pageText: (page: string) => string | null;
  /** The pull requests whose file is there. */
  prs: number[];
  /** Their files under `prs/`, in the same order. */
  prFiles: string[];
  pageTitle: (page: string) => string;
  /** The file's line count; null when it is not a file inside that repo. */
  fileLines: (repo: string, file: string) => number | null;
  hasItem: (id: number) => boolean;
};

export type Git = Pick<GitClient, 'run' | 'fetch'>;

/** No git call of a run folder may hang the bots of this computer: a checkout can wait on the network (LFS, a partial clone). */
const GIT_TIMEOUT_MS = 5 * 60_000;
export const limited = { timeoutMs: GIT_TIMEOUT_MS };

/** Files bigger than this are not counted line by line; any line range is taken as it is. */
const COUNT_MAX_BYTES = 5 * 1024 * 1024;

/** A pull request's change is cut at this many characters: the agent reads the files for the rest. */
export const PR_DIFF_MAX = 60_000;

export const cfg = (config: string[]) => config.flatMap((c) => ['-c', c]);

export const sha = (
  git: Git,
  cwd: string,
  ref: string,
): Promise<string | null> =>
  git.run(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]).then(
    (s) => s.trim() || null,
    () => null,
  );

/** The commit of the repo's base branch: as fetched now, else as last fetched, else the local branch. */
export async function baseOf(
  git: Git,
  repoPath: string,
  target: string,
): Promise<{ sha: string; fetched: boolean } | null> {
  const fetched = await git
    .fetch(repoPath, `origin/${target}`, { unattended: true })
    .then(
      (ok) => ok !== false,
      () => false,
    );
  const remote = await sha(git, repoPath, `refs/remotes/origin/${target}`);
  if (remote && fetched) return { sha: remote, fetched: true };
  const found =
    remote ??
    (await sha(git, repoPath, `refs/heads/${target}`)) ??
    (await sha(git, repoPath, 'HEAD'));
  return found ? { sha: found, fetched: false } : null;
}

export async function placeRepo(
  git: Git,
  config: string[],
  repoPath: string,
  dir: string,
  commit: string,
): Promise<void> {
  const reuse = async () => {
    await git.run(
      dir,
      [...cfg(config), 'checkout', '-q', '--detach', commit],
      limited,
    );
    await git.run(dir, [...cfg(config), 'clean', '-fdxq'], limited);
  };
  // An earlier run could write here: git runs in it only when it is this repo's worktree as git made it.
  if (await isOwnWorktree(repoPath, dir))
    try {
      await reuse();
      return;
    } catch {
      /* a broken one: made again below */
    }
  await fsp.rm(dir, { recursive: true, force: true });
  await git.run(repoPath, ['worktree', 'prune'], limited);
  await git.run(
    repoPath,
    [
      ...cfg(config),
      'worktree',
      'add',
      '-q',
      '--force',
      '--detach',
      dir,
      commit,
    ],
    limited,
  );
}

/** What describes a work item to the list of brain pages: its title and its section, without the folder's heading. */
export function workItemTexts(item: ItemDetails): string[] {
  return [item.title, firstLines(workItemSection(item, item.url))];
}

/** `rel` inside `base` as a real path, or null when it is not a plain relative path that stays inside. */
export function inside(base: string, rel: string): string | null {
  if (!rel || path.isAbsolute(rel) || rel.includes('\0')) return null;
  const file = path.resolve(base, rel);
  try {
    const real = fs.realpathSync.native(file);
    const root = fs.realpathSync.native(base);
    return real !== root && real.startsWith(root + path.sep) ? real : null;
  } catch {
    return null;
  }
}

/**
 * Whether `rel` is exactly how `real`, a real path under `base`, is spelled there, with `/` between: on macOS and
 * Windows another case opens the same file, and git knows it by one name only.
 */
export const spelled = (base: string, real: string, rel: string): boolean =>
  path
    .relative(fs.realpathSync.native(base), real)
    .split(path.sep)
    .join('/') === rel;

const cell = (s: string) => s.replace(/\s+/g, ' ').replaceAll('|', '/').trim();

function titleOf(file: string, fallback: string): string {
  try {
    const text = fs.readFileSync(file, 'utf8').slice(0, 4000);
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
    const title = front && /^title:\s*(.+)$/m.exec(front[1]);
    if (title) return title[1].trim().replace(/^["']|["']$/g, '');
    const heading = /^#\s+(.+)$/m.exec(text);
    if (heading) return heading[1].trim();
  } catch {
    /* the name will do */
  }
  return fallback;
}

/**
 * What a merged pull request changed, from whichever of the project's repos has both commits; null when none has
 * (the repo is not on this computer, or the commits were not fetched).
 */
export async function prDiff(
  git: Git,
  repoPaths: string[],
  pr: Pick<ItemPullRequest, 'base' | 'head'>,
): Promise<string | null> {
  if (!pr.base || !pr.head) return null;
  for (const repo of repoPaths) {
    if (!(await sha(git, repo, pr.base)) || !(await sha(git, repo, pr.head)))
      continue;
    const diff = await git
      .run(
        repo,
        [
          'diff',
          '--no-color',
          '--no-ext-diff',
          '--no-textconv',
          '--stat-width=120',
          '--stat',
          '--patch',
          pr.base,
          pr.head,
        ],
        limited,
      )
      .catch(() => null);
    if (diff === null) continue;
    // A fence of four backticks holds the diff: a longer run in it would end the fence early.
    const safe = diff.replaceAll('````', '` ` ` `');
    return safe.length > PR_DIFF_MAX
      ? `${safe.slice(0, PR_DIFF_MAX)}\n[cut here: the change is longer; read the files in repos/ for the rest]`
      : safe.trimEnd();
  }
  return null;
}

/** The folder a repository gets under `repos/`, beside those already `taken`. */
export function repoFolder(repo: string, taken: string[]): string {
  const base = repo.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'repo';
  let name = base;
  // Folders that differ only in case are one folder on macOS and Windows.
  const isTaken = (x: string) => taken.some((p) => sameName(p, x));
  for (let n = 2; isTaken(name); n += 1) name = `${base}-${n}`;
  return name;
}

/**
 * Empties `out` and everything in `work` but the repos, which are kept between runs; `hooks` is an empty folder git
 * takes its hooks from.
 */
export async function freshFolders(root: string) {
  const work = path.join(root, 'work');
  const out = path.join(root, 'out');
  const reposDir = path.join(work, 'repos');
  const hooks = path.join(root, 'no-hooks');
  await fsp.rm(out, { recursive: true, force: true });
  await fsp.mkdir(out, { recursive: true });
  await fsp.mkdir(hooks, { recursive: true });
  await fsp.mkdir(reposDir, { recursive: true });
  // Everything in `work` but the repos is written fresh.
  for (const name of await fsp.readdir(work))
    if (name !== 'repos')
      await fsp.rm(path.join(work, name), { recursive: true, force: true });
  return { work, out, reposDir, hooks };
}

/**
 * Puts every repo of the project under `reposDir`, and takes out what is there of any other. A repo that cannot be
 * read is left out with a note.
 */
export async function placeRepos(
  d: { git: Git; baseBranch: (repo: { path: string }) => Promise<string> },
  o: {
    reposDir: string;
    hooks: string;
    /** `folder`: the name it gets under `reposDir`; else the first free one among those placed. */
    repos: { name: string; path: string; folder?: string }[];
    /** Every repo at this commit, which is there already, instead of at its base branch. */
    at?: string;
    /** Sleep, quit or Stop: no further repo is placed. */
    signal?: AbortSignal;
  },
): Promise<{
  placed: string[];
  /** The user's own checkout of each placed repo, by folder name. */
  paths: Map<string, string>;
  commits: Record<string, string>;
  notes: string[];
}> {
  const { reposDir } = o;
  // A link committed in a repo could point anywhere on this disk, and the agent would follow it: with
  // core.symlinks off git writes it as a small file holding the link's text.
  const config = [...unattendedConfig(o.hooks), 'core.symlinks=false'];
  const placed: string[] = [];
  const paths = new Map<string, string>();
  const commits: Record<string, string> = {};
  const notes: string[] = [];
  for (const repo of o.repos) {
    const name = repo.folder ?? repoFolder(repo.name, placed);
    if (o.signal?.aborted) throw new Error('stopped');
    try {
      const at = o.at
        ? { sha: o.at, fetched: true }
        : await baseOf(d.git, repo.path, await d.baseBranch(repo));
      if (!at) throw new Error('no commit');
      await placeRepo(
        d.git,
        config,
        repo.path,
        path.join(reposDir, name),
        at.sha,
      );
      if (!at.fetched)
        notes.push(`${repo.name} could not be fetched; read as it was`);
      placed.push(name);
      paths.set(name, repo.path);
      commits[name] = at.sha;
    } catch (e) {
      notes.push(
        e instanceof PageSettingsUnread
          ? e.message
          : `${repo.name} could not be read`,
      );
      await fsp.rm(path.join(reposDir, name), { recursive: true, force: true });
    }
  }
  // A repo that left the project leaves the folder, and its repo forgets the worktree.
  const own = fs.realpathSync.native(path.resolve(reposDir, '..', '..'));
  for (const name of await fsp.readdir(reposDir))
    if (!placed.includes(name)) {
      const dir = path.join(reposDir, name);
      // Read from its files, without git: an earlier run could write here. Never a repository among the bot's own
      // folders: a run could have made that one.
      const owner = await worktreeOwner(dir);
      await fsp.rm(dir, { recursive: true, force: true });
      if (owner && !isInside(own, owner))
        await d.git.run(owner, ['worktree', 'prune']).catch(() => undefined);
    }
  return { placed, paths, commits, notes };
}

/** The file of a brain page under `brain`; null when it is no page. */
export function brainPage(brain: string, p: string): string | null {
  const real = p.toLowerCase().endsWith('.md') ? inside(brain, p) : null;
  if (!real || !fs.statSync(real).isFile()) return null;
  // The prepared lists are not pages of the brain.
  const rel = path.relative(fs.realpathSync.native(brain), real);
  return ['related.md', 'ways.md'].includes(rel.toLowerCase()) ? null : real;
}

/** The line count of a file of a placed repo; null when it is not a file inside that repo. */
export function linesIn(
  reposDir: string,
  placed: string[],
  repo: string,
  file: string,
): number | null {
  if (!placed.includes(repo)) return null;
  const real = inside(path.join(reposDir, repo), file);
  if (!real) return null;
  const stat = fs.statSync(real);
  if (!stat.isFile()) return null;
  if (stat.size > COUNT_MAX_BYTES) return Number.MAX_SAFE_INTEGER;
  const text = fs.readFileSync(real, 'utf8');
  const lines = text.split('\n').length;
  return text.endsWith('\n') ? lines - 1 : lines;
}

export async function prepareRun(
  d: { git: Git; baseBranch: (repo: { path: string }) => Promise<string> },
  o: {
    /** `<userData>/bots/<connectionId>`. */
    root: string;
    item: ItemDetails;
    itemId: number;
    brainDir: string;
    repos: { name: string; path: string }[];
    recent: BotItem[];
    /** A Brain keeper's run: the merged pull requests to lay beside the item. */
    prs?: ItemPullRequest[];
    /** The pull requests are numbered per repository (GitHub): each file is named with its repository too. */
    prsByRepo?: boolean;
    /** A bot that may not read the brain: the folder gets none. */
    noBrain?: boolean;
    /** The Implementer's check: what it finds clear it builds, so it gets the ways whole. */
    builds?: boolean;
    /** Every repo at this commit, which is there already, instead of at its base branch. */
    at?: string;
    /** Sleep, quit or Stop: no further repo is placed. */
    signal?: AbortSignal;
  },
): Promise<RunFolder> {
  const { work, out, reposDir, hooks } = await freshFolders(o.root);

  const itemText = `# Work item ${o.itemId}\n\n${workItemSection(o.item, o.item.url)}\n`;
  await fsp.writeFile(path.join(work, 'item.md'), itemText);
  await fsp.writeFile(
    path.join(work, 'items.md'),
    `# The project's recent work items\n\n${o.recent
      .map(
        (i) =>
          `- #${i.id} · ${cell(i.type)} · ${cell(i.state)} · ${cell(i.title)}${i.tags.length > 0 ? ` · ${i.tags.map(cell).join(', ')}` : ''}`,
      )
      .join('\n')}\n`,
  );

  const brain = path.join(work, 'brain');
  await fsp.mkdir(brain, { recursive: true });
  const { given, ...brainFiles } = o.noBrain
    ? { ...NO_BRAIN_FILES, given: [] }
    : await placeBrain({
        brainDir: o.brainDir,
        dest: brain,
        texts: workItemTexts(o.item),
        prefix: 'brain/',
        builds: o.builds,
      });

  const { placed, paths, notes } = await placeRepos(d, {
    reposDir,
    hooks,
    repos: o.repos,
    at: o.at,
    signal: o.signal,
  });

  const prs: number[] = [];
  const prFiles: string[] = [];
  if (o.prs && o.prs.length > 0) {
    const dir = path.join(work, 'prs');
    await fsp.mkdir(dir, { recursive: true });
    for (const pr of o.prs) {
      if (o.signal?.aborted) throw new Error('stopped');
      const diff = await prDiff(d.git, [...paths.values()], pr);
      if (diff === null)
        notes.push(
          `What pull request ${pr.id} changed could not be read on this computer`,
        );
      // `#8` of two GitHub repositories are two pull requests: two files.
      const file = o.prsByRepo ? `${pr.repo}-${pr.id}.md` : `${pr.id}.md`;
      await fsp.writeFile(
        path.join(dir, file),
        `# Pull request ${o.prsByRepo ? `${pr.repo}#` : ''}${pr.id}: ${cell(pr.title)}

Repository: ${cell(pr.repo)}

## Description

${pr.description.trim() || '(none)'}

## What it changed

${
  diff === null
    ? 'The change could not be read here. Go by the title, the description and the code as it is now.'
    : `\`\`\`\`diff
${diff}
\`\`\`\``
}
`,
      );
      prs.push(pr.id);
      prFiles.push(file);
    }
  }

  const itemIds = new Set(o.recent.map((i) => i.id));
  const page = (p: string) => brainPage(brain, p);
  return {
    work,
    out,
    repos: placed,
    notes,
    brain: brainFiles,
    ways: given.map(({ page, when }) => ({ page, when })),
    hasPage: (p) => page(p) !== null,
    pageText: (p) => {
      const real = page(p);
      // Under exactly that name: a change stored for `wiki/Auth.md` could never be committed to `wiki/auth.md`.
      const exact = real !== null && spelled(brain, real, p);
      return exact ? fs.readFileSync(real, 'utf8') : null;
    },
    prs,
    prFiles,
    pageTitle: (p) => {
      const real = page(p);
      const name = path.posix.basename(p, '.md');
      return real ? titleOf(real, name) : name;
    },
    fileLines: (repo, file) => linesIn(reposDir, placed, repo, file),
    hasItem: (id) => itemIds.has(id),
  };
}
