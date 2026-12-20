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
import {
  botItemKey,
  jobKey,
  withRepo,
  type BotFound,
  type BotPr,
  type BotPrVersion,
} from '../../../shared/botTracker';
import type {
  ItemsPart,
  MarksPart,
  PullsPart,
  TrackerWiki,
  WikiPart,
} from '../../trackers/Tracker';
import { marksIn } from '../marks';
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
import {
  TrackerError,
  TrackerNoWikiPages,
  TrackerRateLimited,
} from '../../trackers/TrackerError';
import { placeWiki, type WikiFolder } from './prepare';
import { wikiPrompt } from './prompt';
import { checkWikiReport, isWikiReport } from './report';

/**
 * A run of a bot that starts on a merged pull request and keeps the wiki true: once per pull request, across
 * computers. On Azure DevOps that is the project's wiki. On GitHub (`wikiPerRepo`) it is the wiki of the pull
 * request's repository; one whose wiki cannot be used is left alone, unclaimed, and the look says so.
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
const NO_REPO_WIKI = 'This repository has no wiki.';
const PAGE_MOVED =
  'The page was changed by someone while the bot wrote; nothing was saved, and the pull request is read again later';
const WIKI_BUSY =
  'Others kept saving in the wiki while the bot saved; nothing was saved, and the pull request is read again later';
const PART_READ =
  'How this pull request was merged could not be told for certain: the bot may have read only a part of it';
/** How often a save is tried when only other pages of a repository's wiki changed under it. */
const SAVE_TRIES = 3;
/** How long a wiki without pages is not asked again by the looks. */
const NO_PAGES_MS = 60 * 60_000;

export type MergedDeps = RunDeps & {
  tracker: {
    pulls: Pick<PullsPart, 'closed' | 'forBot' | 'workItems'>;
    items: Pick<ItemsPart, 'details'>;
    marks: Pick<MarksPart, 'createRef' | 'deleteRef' | 'refsUnder'>;
    wiki: Pick<
      WikiPart,
      'wikis' | 'wiki' | 'wikiPages' | 'wikiPage' | 'saveWikiPage'
    >;
  };
  /**
   * Each repository has a wiki of its own (GitHub); left out, the project has one. `noPages` is the project's
   * memory between looks: the repositories whose wiki had no pages, when that was asked, and what was answered.
   */
  wikiPerRepo?: { noPages: Map<string, { at: number; why: string }> };
  /** The colleague's clone of a repository of the project, by the tracker's name for it; null when there is none. */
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
type FoundWiki = Wiki & Pick<TrackerWiki, 'unusable'>;
/**
 * The wiki a bot changes: with `repo` (GitHub) that repository's, else the project's own, or the first one published
 * from a repository.
 */
export async function wikiOf(
  d: { tracker: { wiki: Pick<WikiPart, 'wikis' | 'wiki'> } },
  place: string,
  repo: string | null,
): Promise<FoundWiki | null> {
  const { wiki: part } = d.tracker;
  let wiki: TrackerWiki | null | undefined;
  // One repository's wiki without asking about every other's.
  if (repo !== null && part.wiki) wiki = await part.wiki(place, repo);
  else {
    const all = await part.wikis(place);
    wiki =
      repo !== null
        ? all.find((w) => w.repositoryId.toLowerCase() === repo.toLowerCase())
        : (all.find((w) => w.type === 'projectWiki') ?? all[0]);
  }
  return wiki
    ? {
        id: wiki.id,
        name: wiki.name,
        ...(wiki.unusable !== undefined && { unusable: wiki.unusable }),
      }
    : null;
}

type PerRepo = NonNullable<MergedDeps['wikiPerRepo']>;
/** Why a repository's wiki cannot be used; null when it can. Throws when the tracker could not say. */
async function whyUnusable(
  d: Pick<MergedDeps, 'tracker' | 'now'>,
  { noPages }: PerRepo,
  place: string,
  wiki: FoundWiki | null,
): Promise<string | null> {
  if (!wiki) return NO_REPO_WIKI;
  if (wiki.unusable !== undefined) return wiki.unusable;
  try {
    await d.tracker.wiki.wikiPages(place, wiki.id);
  } catch (e) {
    if (!(e instanceof TrackerNoWikiPages)) throw e;
    noPages.set(wiki.id, { at: d.now(), why: e.message });
    return e.message;
  }
  noPages.delete(wiki.id);
  return null;
}

/** For one look: why a repository's wiki cannot be used now, each asked once, and only when a pull request needs it. */
function repoWikis(
  d: Pick<MergedDeps, 'tracker' | 'now'>,
  perRepo: PerRepo,
  place: string,
): (repo: string) => Promise<string | null> {
  // Listed once for the look, where a tracker has no read of one wiki.
  let listed: ReturnType<WikiPart['wikis']> | null = null;
  const tracker = {
    wiki: {
      wikis: () => (listed ??= d.tracker.wiki.wikis(place)),
      wiki: d.tracker.wiki.wiki?.bind(d.tracker.wiki),
    },
  };
  const whys = new Map<string, string | null>();
  const ask = async (repo: string): Promise<string | null> => {
    const wiki = await wikiOf({ tracker }, place, repo);
    const before =
      wiki && wiki.unusable === undefined && perRepo.noPages.get(wiki.id);
    if (before && d.now() - before.at < NO_PAGES_MS) return before.why;
    // One wiki that cannot be read is no reason to leave the other repositories' pull requests.
    return whyUnusable(d, perRepo, place, wiki).catch((e: unknown) => {
      // The sign-in and the request limit are the same for every repository: the look fails.
      if (
        e instanceof TrackerRateLimited ||
        (e instanceof TrackerError && e.kind === 'unauthorized')
      )
        throw e;
      return e instanceof Error ? e.message : String(e);
    });
  };
  return async (repo) => {
    if (!whys.has(repo)) whys.set(repo, await ask(repo));
    return whys.get(repo) ?? null;
  };
}

type Merged = BotPr & {
  merged: { commit: string; onto: string | null; unsure?: boolean };
};
const isMerged = (pr: BotPr): pr is Merged =>
  typeof pr.merged?.commit === 'string';

/** "Not for web: this repository has no wiki." */
const notFor = (repo: string, why: string): string =>
  `Not for ${repo}: ${/^(This|Your|The|Could) /.test(why) ? why.charAt(0).toLowerCase() + why.slice(1) : why}${why.endsWith('.') ? '' : '.'}`;

/** The newest of each repository, so a busy one does not push the others out. */
const newestPerRepo = (prs: Merged[]): Merged[] => {
  const taken = new Map<string, number>();
  return prs.filter((pr) => {
    const n = (taken.get(pr.repo) ?? 0) + 1;
    taken.set(pr.repo, n);
    return n <= MERGED_LOOKED;
  });
};

/**
 * The merged pull requests the bot should run on now, oldest first; with a note when the project has no wiki, or
 * `notFor`: a sentence per repository whose wiki cannot be used, when each has its own.
 */
export async function lookMerged(
  d: Pick<MergedDeps, 'tracker' | 'clone' | 'now' | 'wikiPerRepo'>,
  o: {
    place: string;
    bot: Pick<BotPage, 'id' | 'since'>;
    /** Keys (`jobKey` of a `prKey`) this computer leaves for now. */
    skip: string[];
  },
): Promise<{ found: BotFound[]; note?: string; notFor?: string }> {
  if (!d.wikiPerRepo && !(await wikiOf(d, o.place, null)))
    return { found: [], note: NO_WIKI };
  const merged = (await d.tracker.pulls.closed(o.place, o.bot.since)).filter(
    isMerged,
  );
  const closed = (
    d.wikiPerRepo ? newestPerRepo(merged) : merged.slice(0, MERGED_LOOKED)
  ).reverse();
  const whyNot = d.wikiPerRepo ? repoWikis(d, d.wikiPerRepo, o.place) : null;
  const notes = new Map<string, string>();
  const found: BotFound[] = [];
  const clones = new Map<string, string | null>();
  const marks = marksIn(d.tracker.marks, o.place, mergedMarks(o.bot.id));
  for (const pr of closed) {
    if (o.skip.includes(jobKey({ repo: pr.keyRepo, itemId: prKey(pr.id) })))
      continue;
    if (!clones.has(pr.repo)) clones.set(pr.repo, await d.clone(pr.repo));
    // Left for a colleague's computer that has the repository.
    if (!clones.get(pr.repo)) continue;
    if (await marks.has(pr.repoId, mergedMark(o.bot.id, pr.id))) continue;
    const why = (await whyNot?.(pr.repo)) ?? null;
    if (why !== null) {
      notes.set(pr.repo, notFor(pr.repo, why));
      continue;
    }
    found.push({
      itemId: prKey(pr.id),
      takeOver: false,
      ...withRepo(pr.keyRepo),
    });
  }
  return {
    found,
    ...(notes.size > 0 ? { notFor: [...notes.values()].sort().join(' ') } : {}),
  };
}

type Found = { pr: Merged; wiki: Wiki; place: string };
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
          f.place,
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
              .deleteRef(f.place, f.pr.repoId, mark, f.pr.merged.commit)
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
  /** Why `find` found no wiki to change in the pull request's repository. */
  let whyNot: string | null = null;
  return {
    async find(o) {
      whyNot = null;
      const pr = await d.tracker.pulls.forBot(
        o.place,
        prOfKey(o.itemId),
        o.repo,
      );
      if (!pr || !isMerged(pr)) return null;
      const wiki = await wikiOf(d, o.place, d.wikiPerRepo ? pr.repo : null);
      // Before the claim: nothing is claimed and no agent runs for a wiki that cannot be used.
      if (d.wikiPerRepo)
        whyNot = await whyUnusable(d, d.wikiPerRepo, o.place, wiki);
      return wiki && whyNot === null
        ? { pr, wiki: { id: wiki.id, name: wiki.name }, place: o.place }
        : null;
    },
    get gone() {
      return (
        whyNot ??
        (d.wikiPerRepo
          ? 'The pull request was not merged, or it comes from a fork'
          : 'The pull request was not completed, or the project has no wiki in Azure DevOps')
      );
    },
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
        for (const { repo, id } of (
          await d.tracker.pulls.workItems(job.place, f.pr.repoId, f.pr.id)
        ).slice(0, 5)) {
          const details = await d.tracker.items
            .details(botItemKey(job.place, repo, id))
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
            (await d.tracker.wiki.wikiPages(job.place, f.wiki.id)).map(
              (p) => p.path,
            ),
          page: (p) => d.tracker.wiki.wikiPage(job.place, f.wiki.id, p),
        },
        { work: folder.work, wikiName: f.wiki.name, signal: job.signal },
      );
      return {
        folder: {
          ...folder,
          wiki,
          notes: [
            ...(f.pr.merged.unsure ? [PART_READ] : []),
            ...folder.notes,
            ...wiki.notes,
          ],
        },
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
      const now = await d.tracker.wiki.wikiPage(f.place, f.wiki.id, c.page, {
        fresh: true,
      });
      const fits = applyWikiChange(now?.content ?? null, c);
      // The page moved under the change since the run read it: the pull request's own matter, said on its run.
      if (!fits.ok)
        throw new ItemFailure(
          `The page ${c.page} is no longer what the bot read: ${fits.why}`,
        );
      const save = () =>
        d.tracker.wiki
          .saveWikiPage(f.place, f.wiki.id, c.page, fits.content, {
            etag: now?.etag ?? null,
            comment: wikiSaveComment({
              bot: bot.name,
              prId: f.pr.id,
              person: d.person,
            }),
          })
          .catch((e: unknown) => {
            // A repository's wiki that refuses this save (the name, the page's encoding, no write access) refuses it
            // the next time too: the pull request's own failure, not a run every hour.
            if (
              d.wikiPerRepo &&
              e instanceof TrackerError &&
              e.kind === 'http' &&
              !(e instanceof TrackerRateLimited)
            )
              throw new ItemFailure(e.message);
            throw e;
          });
      let saved = await save();
      for (let tries = 1; !saved.saved; tries += 1) {
        // Someone saved the page in between: the pull request is read again later. The same text still there means
        // Azure DevOps will not take this save at all, and trying again every hour would change nothing.
        const after = await d.tracker.wiki
          .wikiPage(f.place, f.wiki.id, c.page)
          .catch(() => undefined);
        if (
          after !== undefined &&
          (after?.etag ?? null) === (now?.etag ?? null)
        ) {
          if (!d.wikiPerRepo)
            throw new ItemFailure(
              `Azure DevOps did not take the change to ${c.page}; nothing was saved`,
            );
          // A GitHub wiki is saved as a whole: another page was saved first, and this one is still as it was read.
          if (tries >= SAVE_TRIES) throw new SetupFailure(WIKI_BUSY);
          saved = await save();
          continue;
        }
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
    place: string;
    runId: string;
    bot: Pick<BotPage, 'id' | 'name'>;
  },
) => postTried(d, mergedPath(d, o.bot), o);

/** Takes the bot's mark off a merged pull request, so it is read once more. */
export async function forgiveMerged(
  d: {
    tracker: {
      pulls: Pick<PullsPart, 'forBot'>;
      marks: Pick<MarksPart, 'deleteRef'>;
    };
  },
  o: { place: string; itemId: number; repo: string | null; botId: string },
): Promise<void> {
  const pr = await d.tracker.pulls.forBot(o.place, prOfKey(o.itemId), o.repo);
  if (!pr || !isMerged(pr)) return;
  await d.tracker.marks.deleteRef(
    o.place,
    pr.repoId,
    mergedMark(o.botId, pr.id),
    pr.merged.commit,
  );
}
