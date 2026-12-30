import fsp from 'node:fs/promises';
import path from 'node:path';
import type { BotRead } from '../../../shared/bots';
import { workItemSection } from '../../../shared/naming';
import type { ItemDetails } from '../../../shared/tracker';
import { unattendedConfig } from '../../dreams/dreamGit';
import {
  botItemKey,
  type BotPr,
  type BotPrVersion,
} from '../../../shared/botTracker';
import { errorMessage } from '../../../shared/errors';
import { oneLine } from '../../../shared/text';
import type { ItemsPart, PullsPart } from '../../trackers/Tracker';
import type { GitClient } from '../../services/GitClient';
import { NO_BRAIN_FILES, placeBrain, type BrainFiles } from '../brainFolder';
import { freshFolders, PR_DIFF_MAX, placeRepo, sha } from '../prepare';
import { ItemFailure, SetupFailure } from '../run/driver';
import { changedLines, inChange } from './diff';

/**
 * What describes a pull request to the list of brain pages: its title and description, and the titles of the linked
 * work items the bot reads. Never the words of the files Shellie writes around them.
 */
export function pullRequestTexts(
  pr: Pick<BotPr, 'title' | 'description'>,
  items: { details: ItemDetails }[],
): string[] {
  return [pr.title, pr.description, ...items.map((i) => i.details.title)];
}

/**
 * What a pull request bot's agent gets to read, and where it may write:
 *
 *   <root>/work/pull-request.md   title, author, branches, description, the linked work items
 *   <root>/work/change.diff       what the version changes, against where it left the target branch
 *   <root>/work/since.diff        on a later review: what changed since the version the bot read last
 *   <root>/work/repos/<name>/     the repository at the version's commit (when the bot reads the code)
 *   <root>/work/brain/            index.md, wiki/**.md, ontology/*.yaml, related.md and ways.md (when the bot reads the brain)
 *   <root>/work/items/<id>.md     the linked work items (when the bot reads work items)
 *   <root>/out/                   empty; the only place the agent may write
 */
export type PrFolder = {
  work: string;
  out: string;
  /** The folder the repository is in; null when the bot reads no code. */
  repo: string | null;
  items: number[];
  notes: string[];
  /** The change was cut for the agent; every line of it still counts for a comment. */
  cut: boolean;
  /** The version `since.diff` starts at; null when there is none (a first review, or its commit is not here). */
  since: number | null;
  inChange: (file: string, line: number) => boolean;
  /** What of the brain is there beyond `index.md` and `wiki/`. */
  brain: BrainFiles;
};

type Git = Pick<GitClient, 'run' | 'fetch'>;
const limited = { timeoutMs: 5 * 60_000 };

/** The version's commits are not in the colleague's clone, also after a fetch. */
export const NOT_FETCHED =
  'The pull request’s commits could not be fetched to this computer';

/** This computer's git could not fetch (no sign-in, no network): not the pull request's fault. */
export class FetchFailed extends Error {
  constructor(why: string) {
    super(`The pull request’s repository could not be fetched: ${why}`);
  }
}

/**
 * The colleague's clone learns the branches; its own checkout is never moved. Why this computer's git could not fetch
 * the last one it failed on; null when it could.
 */
export async function fetchBranches(
  git: Pick<GitClient, 'fetch'>,
  repoPath: string,
  branches: string[],
): Promise<string | null> {
  let failed: string | null = null;
  for (const branch of branches) {
    // A branch may be named like an option of git; such a name is never handed to it.
    if (branch.startsWith('-')) continue;
    await git
      .fetch(repoPath, `origin/${branch}`, { unattended: true })
      .catch((e: unknown) => {
        const why = errorMessage(e);
        // A branch that is gone is the target's matter; anything else is this computer's git.
        if (!/has no branch|couldn't find remote ref/i.test(why)) failed = why;
      });
  }
  return failed;
}

/** A run's failure for the driver: commits that are not there are the target's, a fetch that failed is this computer's. */
export const asFailure = (e: unknown): unknown => {
  if (e instanceof FetchFailed) return new SetupFailure(e.message);
  return e instanceof Error && e.message === NOT_FETCHED
    ? new ItemFailure(NOT_FETCHED)
    : e;
};

/** The colleague's clone of the pull request's repository. */
export async function cloneOfPr(
  clone: (repo: string) => Promise<string | null>,
  pr: Pick<BotPr, 'repo'>,
): Promise<string> {
  const repoPath = await clone(pr.repo);
  if (!repoPath)
    throw new SetupFailure(
      `This computer has no clone of ${pr.repo}, the pull request’s repository`,
    );
  return repoPath;
}

/** The first five work items the pull request is linked to; none when the bot reads no work items. */
export async function linkedItems(
  tracker: {
    pulls: Pick<PullsPart, 'workItems'>;
    items: Pick<ItemsPart, 'details'>;
  },
  place: string,
  pr: Pick<BotPr, 'id' | 'repoId'>,
  reads: readonly BotRead[],
): Promise<{ id: number; details: ItemDetails }[]> {
  if (!reads.includes('work-items')) return [];
  const items: { id: number; details: ItemDetails }[] = [];
  const linked = await tracker.pulls.workItems(place, pr.repoId, pr.id);
  for (const { repo, id } of linked.slice(0, 5)) {
    const details = await tracker.items
      .details(botItemKey(place, repo, id))
      .catch(() => null);
    if (details) items.push({ id, details });
  }
  return items;
}

export async function preparePr(
  d: { git: Git },
  o: {
    /** `<userData>/bots/<connectionId>/pr`. */
    root: string;
    pr: BotPr;
    version: BotPrVersion;
    /** The colleague's clone of the pull request's repository. */
    repoPath: string;
    brainDir: string | null;
    reads: readonly BotRead[];
    /** The work items the pull request is linked to. */
    items: { id: number; details: ItemDetails }[];
    /** The version the bot read last, and its head: what changed since goes in `since.diff`. */
    since?: { version: number; head: string | null } | null;
    /**
     * The pull request is completed: `version.head` is the commit the merge left on the target branch and
     * `version.base` the target's tip right before it. What landed is the difference of those two; the merge base
     * of a merged commit and its target would be the commit itself.
     */
    landed?: boolean;
    signal?: AbortSignal;
  },
): Promise<PrFolder> {
  const { work, out, reposDir, hooks } = await freshFolders(o.root);
  const notes: string[] = [];

  const fetchFailed = await fetchBranches(d.git, o.repoPath, [
    o.pr.source,
    o.pr.target,
  ]);
  if (o.signal?.aborted) throw new Error('stopped');
  const head = o.version.head && (await sha(d.git, o.repoPath, o.version.head));
  if (!head) {
    if (fetchFailed !== null) throw new FetchFailed(fetchFailed);
    throw new Error(NOT_FETCHED);
  }
  const target = await sha(
    d.git,
    o.repoPath,
    `refs/remotes/origin/${o.pr.target}`,
  );
  const base = o.landed
    ? ((o.version.base && (await sha(d.git, o.repoPath, o.version.base))) ??
      // Not named by Azure DevOps: the commit's first parent is where the target branch was.
      (await sha(d.git, o.repoPath, `${head}^1`)))
    : ((target &&
        (await d.git
          .run(o.repoPath, ['merge-base', head, target], limited)
          .then(
            (s) => s.trim() || null,
            () => null,
          ))) ??
      (o.version.base && (await sha(d.git, o.repoPath, o.version.base))));
  if (!base) throw new Error(NOT_FETCHED);

  const diff = (...more: string[]) =>
    d.git.run(
      o.repoPath,
      [
        '-c',
        'core.quotePath=false',
        'diff',
        '--no-color',
        '--no-ext-diff',
        '--no-textconv',
        // Whatever the colleague's git config says about prefixes, the headers read a/ and b/.
        '--src-prefix=a/',
        '--dst-prefix=b/',
        ...more,
        base,
        head,
      ],
      limited,
    );
  const patch = await diff('--patch');
  const stat = await diff('--stat', '--stat-width=120');
  const lines = changedLines(patch);
  const cut = patch.length > PR_DIFF_MAX;
  await fsp.writeFile(
    path.join(work, 'change.diff'),
    `${stat.trimEnd()}\n\n${
      cut
        ? `${patch.slice(0, PR_DIFF_MAX)}\n[cut here: the change is longer${o.reads.includes('repos') ? '; read the files in repos/ for the rest' : ''}]\n`
        : patch
    }`,
  );

  // A later review: what changed since the version read last. A head that is gone (a force push) leaves the whole change.
  let since: number | null = null;
  const before = o.since?.head && (await sha(d.git, o.repoPath, o.since.head));
  if (o.since && before) {
    const moved = await d.git
      .run(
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
          '--patch',
          before,
          head,
        ],
        limited,
      )
      .catch(() => null);
    if (moved !== null) {
      await fsp.writeFile(
        path.join(work, 'since.diff'),
        moved.length > PR_DIFF_MAX
          ? `${moved.slice(0, PR_DIFF_MAX)}\n[cut here: what changed is longer]\n`
          : moved,
      );
      since = o.since.version;
    }
  }

  const items = o.reads.includes('work-items') ? o.items : [];
  const prText = `# Pull request ${o.pr.id}: ${oneLine(o.pr.title)}

Repository: ${oneLine(o.pr.repo)}
Opened by: ${oneLine(o.pr.author) || '(unknown)'}
From branch \`${oneLine(o.pr.source)}\` into \`${oneLine(o.pr.target)}\`
${o.landed ? 'Completed: this is what it brought to the target branch' : `Version ${o.version.id} of the pull request`}

## Description

${o.pr.description.trim() || '(none)'}
${
  items.length > 0
    ? `\n## Linked work items\n\n${items.map((i) => `- #${i.id}: \`items/${i.id}.md\``).join('\n')}\n`
    : ''
}`;
  await fsp.writeFile(path.join(work, 'pull-request.md'), prText);
  if (items.length > 0) {
    await fsp.mkdir(path.join(work, 'items'), { recursive: true });
    for (const i of items)
      await fsp.writeFile(
        path.join(work, 'items', `${i.id}.md`),
        `# Work item ${i.id}\n\n${workItemSection(i.details, i.details.url)}\n`,
      );
  }

  const brain =
    o.reads.includes('brain') && o.brainDir
      ? await placeBrain({
          brainDir: o.brainDir,
          dest: path.join(work, 'brain'),
          texts: pullRequestTexts(o.pr, items),
          prefix: 'brain/',
        })
      : NO_BRAIN_FILES;

  let repo: string | null = null;
  const name =
    o.pr.repo.replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '') || 'repo';
  // Another pull request's repository leaves the folder, and its repo forgets the worktree.
  for (const old of await fsp.readdir(reposDir))
    if (old !== name || !o.reads.includes('repos'))
      await fsp.rm(path.join(reposDir, old), { recursive: true, force: true });
  await d.git.run(o.repoPath, ['worktree', 'prune'], limited).catch(() => '');
  if (o.reads.includes('repos')) {
    if (o.signal?.aborted) throw new Error('stopped');
    // A link committed in a repo could point anywhere on this disk: with core.symlinks off git writes it as a file.
    const config = [...unattendedConfig(hooks), 'core.symlinks=false'];
    try {
      await placeRepo(
        d.git,
        config,
        o.repoPath,
        path.join(reposDir, name),
        head,
      );
      repo = name;
    } catch {
      notes.push(
        `${o.pr.repo} could not be laid down; only the change was read`,
      );
      await fsp.rm(path.join(reposDir, name), { recursive: true, force: true });
    }
  }
  return {
    work,
    out,
    repo,
    items: items.map((i) => i.id),
    notes,
    cut,
    since,
    inChange: (file, line) => inChange(lines, file, line),
    brain,
  };
}
