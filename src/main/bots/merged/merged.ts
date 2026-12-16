import { blocksOf, type BotPage, type BotRead } from '../../../shared/bots';
import { prKey, prOfKey } from '../../../shared/botPr';
import {
  applyWikiChange,
  mergedMark,
  mergedMarks,
  wikiSaid,
  wikiSaveComment,
  type WikiChange,
  type WikiResult,
} from '../../../shared/botWiki';
import type { AdoWiki } from '../../../shared/brain';
import type { ItemDetails } from '../../../shared/tracker';
import { findSecrets } from '../../brain/secrets';
import type { BotPr, BotPrVersion } from '../../services/AdoClient';
import type {
  ItemsPart,
  MarksPart,
  PullsPart,
  WikiPart,
} from '../../trackers/Tracker';
import { FetchFailed, NOT_FETCHED, type PrFolder } from '../pr/prepare';
import {
  ItemFailure,
  postTried,
  runBot,
  SetupFailure,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
  type RunDeps,
} from '../run/driver';
import type { Lock } from '../run/lock';
import { placeWiki, type WikiFolder } from './prepare';
import { wikiPrompt } from './prompt';
import { checkWikiReport, isWikiReport } from './report';

/**
 * A run of a bot that starts on a merged pull request and keeps the project's wiki true: once per pull request,
 * across computers.
 *
 *   look     the project's pull requests completed after the bot's `since`, in a repository this computer has a
 *            clone of, that do not carry the bot's mark
 *   claim    the mark: a git ref in the pull request's repository that can be made only once (`mergedMark`)
 *   run      a read-only agent in a folder with what the pull request brought, the wiki's pages, and what else
 *            the bot may read
 *   check    one change to one page, which must fit the page as the run read it
 *   post     the page is read again and the change made on it as it is then; the save names the text it was made
 *            on, so a page someone saved meanwhile is not written over
 *   done     the mark stays: a pull request is read once
 *
 * `itemId` in a job is the pull request's number under `prKey`, as for a bot that starts on an open one.
 */
export const MERGED_LOOKED = 50;
export const NO_WIKI = 'The project has no wiki in Azure DevOps';
const PAGE_MOVED =
  'The page was changed by someone while the bot wrote; nothing was saved, and the pull request is read again later';

export type MergedDeps = RunDeps & {
  tracker: {
    pulls: Pick<
      PullsPart,
      'closedPullRequests' | 'botPullRequest' | 'pullRequestWorkItems'
    >;
    items: Pick<ItemsPart, 'details'>;
    marks: Pick<MarksPart, 'createRef' | 'deleteRef' | 'refsUnder'>;
    wiki: Pick<WikiPart, 'wikis' | 'wikiPages' | 'wikiPage' | 'saveWikiPage'>;
  };
  /** The colleague's clone of a repository of the project, by its Azure DevOps name; null when there is none. */
  clone: (repo: string) => Promise<string | null>;
  /** The pull request's folder (`preparePr` with what landed). */
  prepare: (o: {
    pr: BotPr;
    version: BotPrVersion;
    repoPath: string;
    reads: readonly BotRead[];
    items: { id: number; details: ItemDetails }[];
    landed: true;
    signal: AbortSignal;
  }) => Promise<PrFolder>;
  /** The colleague whose computer this is, as the page's history names them. */
  person: string;
};

type Wiki = Pick<AdoWiki, 'id' | 'name'>;
/** The wiki a bot changes: the project's own, or the first one published from a repository. */
export async function wikiOf(
  d: { tracker: { wiki: Pick<WikiPart, 'wikis'> } },
  adoProject: string,
): Promise<Wiki | null> {
  const all = await d.tracker.wiki.wikis(adoProject);
  const wiki = all.find((w) => w.type === 'projectWiki') ?? all[0];
  return wiki ? { id: wiki.id, name: wiki.name } : null;
}

type Merged = BotPr & { merged: { commit: string; onto: string | null } };
const isMerged = (pr: BotPr): pr is Merged =>
  typeof pr.merged?.commit === 'string';

/** The merged pull requests the bot should run on now, oldest first; with a note when it can run on none. */
export async function lookMerged(
  d: Pick<MergedDeps, 'tracker' | 'clone'>,
  o: {
    adoProject: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`prKey`) this computer leaves for now. */
    skip: number[];
  },
): Promise<{ found: { itemId: number; takeOver: boolean }[]; note?: string }> {
  if (!(await wikiOf(d, o.adoProject))) return { found: [], note: NO_WIKI };
  const closed = (
    await d.tracker.pulls.closedPullRequests(o.adoProject, o.bot.since)
  )
    .filter(isMerged)
    .slice(0, MERGED_LOOKED)
    .reverse();
  const found: { itemId: number; takeOver: boolean }[] = [];
  const clones = new Map<string, string | null>();
  const marks = new Map<string, Set<string>>();
  for (const pr of closed) {
    if (o.skip.includes(prKey(pr.id))) continue;
    if (!clones.has(pr.repo)) clones.set(pr.repo, await d.clone(pr.repo));
    // Left for a colleague's computer that has the repository.
    if (!clones.get(pr.repo)) continue;
    if (!marks.has(pr.repoId))
      marks.set(
        pr.repoId,
        new Set(
          await d.tracker.marks.refsUnder(
            o.adoProject,
            pr.repoId,
            mergedMarks(o.bot.id),
          ),
        ),
      );
    if (
      marks
        .get(pr.repoId)
        ?.has(mergedMark(o.bot.id, pr.id).replace(/^refs\//, ''))
    )
      continue;
    found.push({ itemId: prKey(pr.id), takeOver: false });
  }
  return { found };
}

type Found = { pr: Merged; wiki: Wiki; adoProject: string };
type Folder = PrFolder & { wiki: WikiFolder };
type Made = { result: WikiResult; notes: string[] };

/** The lock: the bot's mark on the pull request, made once. It is also the done mark, and a failure keeps it. */
function mergedLock(
  d: Pick<MergedDeps, 'tracker'>,
  botId: string,
): Lock<Found> {
  return {
    jitterMs: 2000,
    async claim(f) {
      const mark = mergedMark(botId, f.pr.id);
      // Of the computers that try, one makes it.
      if (
        !(await d.tracker.marks.createRef(
          f.adoProject,
          f.pr.repoId,
          mark,
          f.pr.merged.commit,
        ))
      )
        return null;
      return {
        // Before anything was saved the pull request is another computer's (or a later turn's) to read; after,
        // the page has the change and the mark says so.
        release: async (wrote) => {
          if (!wrote)
            await d.tracker.marks
              .deleteRef(f.adoProject, f.pr.repoId, mark, f.pr.merged.commit)
              .catch(() => false);
        },
        failed: async () => undefined,
      };
    },
  };
}

const resultOf = (f: Found, change: WikiChange | null): WikiResult => ({
  pr: { id: f.pr.id, repo: f.pr.repo, url: f.pr.url },
  wiki: f.wiki,
  change,
  url: null,
});

/** The bot's path through the driver, for the bot as `bot` has it (its name). */
function mergedPath(
  d: MergedDeps,
  bot: Pick<BotPage, 'id' | 'name'>,
): BotPath<Found, Folder, Made> {
  return {
    async find(o) {
      const pr = await d.tracker.pulls.botPullRequest(
        o.adoProject,
        prOfKey(o.itemId),
      );
      if (!pr || !isMerged(pr)) return null;
      const wiki = await wikiOf(d, o.adoProject);
      return wiki ? { pr, wiki, adoProject: o.adoProject } : null;
    },
    gone: 'The pull request was not completed, or the project has no wiki in Azure DevOps',
    lock: mergedLock(d, bot.id),
    about: (f) => ({ title: f.pr.title, record: { wiki: resultOf(f, null) } }),
    async prepare(f, job) {
      const blocks = blocksOf(job.bot);
      const repoPath = await d.clone(f.pr.repo);
      if (!repoPath)
        throw new SetupFailure(
          `This computer has no clone of ${f.pr.repo}, the pull request’s repository`,
        );
      const items: { id: number; details: ItemDetails }[] = [];
      if (blocks.reads.includes('work-items'))
        for (const id of (
          await d.tracker.pulls.pullRequestWorkItems(
            job.adoProject,
            f.pr.repoId,
            f.pr.id,
          )
        ).slice(0, 5)) {
          const details = await d.tracker.items
            .details({ place: job.adoProject, id })
            .catch(() => null);
          if (details) items.push({ id, details });
        }
      let folder: PrFolder;
      try {
        folder = await d.prepare({
          pr: f.pr,
          version: {
            id: 0,
            createdAt: f.pr.closedAt ?? '',
            head: f.pr.merged.commit,
            base: f.pr.merged.onto,
          },
          repoPath,
          reads: blocks.reads,
          items,
          landed: true,
          signal: job.signal,
        });
      } catch (e) {
        if (e instanceof Error && e.message === NOT_FETCHED)
          throw new ItemFailure(NOT_FETCHED);
        if (e instanceof FetchFailed) throw new SetupFailure(e.message);
        throw e;
      }
      const wiki = await placeWiki(
        {
          paths: async () =>
            (await d.tracker.wiki.wikiPages(job.adoProject, f.wiki.id)).map(
              (p) => p.path,
            ),
          page: (p) => d.tracker.wiki.wikiPage(job.adoProject, f.wiki.id, p),
        },
        { work: folder.work, wikiName: f.wiki.name, signal: job.signal },
      );
      return {
        folder: { ...folder, wiki, notes: [...folder.notes, ...wiki.notes] },
      };
    },
    prompt: (folder, _f, job) =>
      wikiPrompt({
        name: job.bot.name,
        job: job.bot.job,
        reads: blocksOf(job.bot).reads,
        out: folder.out,
        repo: folder.repo,
        items: folder.items,
        cut: folder.cut,
        brain: folder.brain,
        emptyWiki: folder.wiki.paths.length === 0,
      }),
    isReport: isWikiReport,
    async decide(written, folder, f) {
      const report = checkWikiReport(written);
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      if (report.nothing) return { result: resultOf(f, null), notes: [] };
      const c = report.change;
      // What goes into a wiki stays there for everyone: a change that carries what looks like a credential is not
      // saved, whatever the pull request had in it.
      if (findSecrets(c.text).length > 0)
        throw new ItemFailure(
          'The bot’s change holds what looks like a secret; nothing was saved',
        );
      const there = folder.wiki.paths.includes(c.page);
      if (c.kind === 'new') {
        const above = c.page.slice(0, c.page.lastIndexOf('/'));
        if (there)
          throw new ItemFailure(
            `The bot made a new page where the wiki already has one (${c.page})`,
          );
        if (above !== '' && !folder.wiki.paths.includes(above))
          throw new ItemFailure(
            `The bot made a new page under a page the wiki does not have (${above})`,
          );
      } else {
        const page = folder.wiki.pages.get(c.page);
        // A page that was not laid down was not read: nothing is changed on a text the bot never saw.
        if (!page)
          throw new ItemFailure(
            there
              ? `The bot changed a page it could not read (${c.page})`
              : `The bot changed a page the wiki does not have (${c.page})`,
          );
        const fits = applyWikiChange(page.content, c);
        if (!fits.ok)
          throw new ItemFailure(
            `The bot’s change does not fit the page ${c.page}: ${fits.why}`,
          );
      }
      return { result: resultOf(f, c), notes: [] };
    },
    record: (made) => ({
      comment: made.result.change?.why ?? null,
      custom: { nothing: made.result.change === null, tags: [] },
      wiki: made.result,
    }),
    async post(f, made, wrote) {
      const c = made.result.change;
      if (!c) return {};
      // Read here, right before the save: the change is made on the page as it is now, and the save names that text.
      const now = await d.tracker.wiki.wikiPage(
        f.adoProject,
        f.wiki.id,
        c.page,
      );
      const fits = applyWikiChange(now?.content ?? null, c);
      // The page moved under the change since the run read it: the pull request's own matter, said on its run.
      if (!fits.ok)
        throw new ItemFailure(
          `The page ${c.page} is no longer what the bot read: ${fits.why}`,
        );
      const saved = await d.tracker.wiki.saveWikiPage(
        f.adoProject,
        f.wiki.id,
        c.page,
        fits.content,
        {
          etag: now?.etag ?? null,
          comment: wikiSaveComment({
            bot: bot.name,
            prId: f.pr.id,
            person: d.person,
          }),
        },
      );
      if (!saved.saved) {
        // Someone saved the page in between: the pull request is read again later. The same text still there means
        // Azure DevOps will not take this save at all, and trying again every hour would change nothing.
        const after = await d.tracker.wiki
          .wikiPage(f.adoProject, f.wiki.id, c.page)
          .catch(() => undefined);
        if (
          after !== undefined &&
          (after?.etag ?? null) === (now?.etag ?? null)
        )
          throw new ItemFailure(
            `Azure DevOps did not take the change to ${c.page}; nothing was saved`,
          );
        throw new SetupFailure(PAGE_MOVED);
      }
      wrote();
      return {
        record: {
          wiki: { ...made.result, url: saved.url ?? now?.url ?? null },
        },
      };
    },
    tried: {
      made: (run) => (run.wiki ? { result: run.wiki, notes: [] } : null),
      refuse: (_run, made) =>
        made.result.change === null ? wikiSaid(null) : null,
      lost: async () =>
        'This pull request was read, or is being read, by another computer',
    },
  };
}

export const mergedItem = (d: MergedDeps, o: BotJob): Promise<BotResult> =>
  runBot(d, mergedPath(d, o.bot), o);

/** Runs the bot on any merged pull request and saves nothing: kept as a run with outcome `tried`. */
export const tryMerged = (d: MergedDeps, o: BotJob): Promise<BotResult> =>
  tryBot(d, mergedPath(d, o.bot), o);

/** Saves the change a try came to, when the page still has the passage. */
export const postMergedTry = (
  d: MergedDeps,
  o: {
    project: string;
    adoProject: string;
    runId: string;
    bot: Pick<BotPage, 'id' | 'name'>;
  },
) => postTried(d, mergedPath(d, o.bot), o);

/** Takes the bot's mark off a merged pull request, so it is read once more. */
export async function forgiveMerged(
  d: {
    tracker: {
      pulls: Pick<PullsPart, 'botPullRequest'>;
      marks: Pick<MarksPart, 'deleteRef'>;
    };
  },
  o: { adoProject: string; itemId: number; botId: string },
): Promise<void> {
  const pr = await d.tracker.pulls.botPullRequest(
    o.adoProject,
    prOfKey(o.itemId),
  );
  if (!pr || !isMerged(pr)) return;
  await d.tracker.marks.deleteRef(
    o.adoProject,
    pr.repoId,
    mergedMark(o.botId, pr.id),
    pr.merged.commit,
  );
}
