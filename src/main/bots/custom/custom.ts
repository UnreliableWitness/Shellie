import {
  blocksOf,
  type BotBlocks,
  type BotPage,
  type BotRead,
} from '../../../shared/bots';
import {
  isCustomComment,
  renderCustomComment,
} from '../../../shared/botCustom';
import {
  customTags,
  hasTag,
  tagOps,
  type TagOps,
} from '../../../shared/botTags';
import type { ItemDetails } from '../../../shared/tracker';
import {
  botItemKey,
  type BotItem,
  type ItemPullRequest,
} from '../../../shared/botTracker';
import type { ItemsPart } from '../../trackers/Tracker';
import type { RunFolder } from '../prepare';
import {
  ItemFailure,
  postTried,
  runBot,
  tryBot,
  type BotJob,
  type BotPath,
  type BotResult,
} from '../run/driver';
import { itemLock, writeTags } from '../run/itemLock';
import { RECENT_ITEMS, type TriageDeps } from '../triage';
import { customPrompt } from './prompt';
import { checkCustomReport, isCustomReport } from './report';

/**
 * A run of a bot made of blocks on one work item. It is Triage's run with the bot's own parts in it: its own tags
 * for the claim, a folder with only what it may read, a report with only what it may write. A bot that has nothing
 * to say still marks the item as checked, so no computer looks at it again.
 */
export type CustomDeps = Omit<TriageDeps, 'tracker' | 'prepare'> & {
  tracker: TriageDeps['tracker'] & {
    items: Pick<ItemsPart, 'pullRequests'>;
  };
  /** The run folder, holding what the bot may read and no more. */
  prepare: (o: {
    item: ItemDetails;
    itemId: number;
    recent: BotItem[];
    reads: readonly BotRead[];
    prs: ItemPullRequest[];
    signal: AbortSignal;
  }) => Promise<RunFolder>;
  /** The colleague whose computer this is, as the comment names them. */
  person: string;
};

type Made = {
  /** The bot had nothing to say. */
  nothing: boolean;
  /** The comment as it would be posted; null when there is none to post. */
  comment: string | null;
  tags: string[];
  notes: string[];
};
type Target = { place: string; itemId: number; repo: string | null };

export const customOps = (botId: string): TagOps => tagOps(customTags(botId));

/** This bot's own comment on the item, when one is there. */
async function existingComment(
  d: CustomDeps,
  o: Target,
  name: string,
): Promise<string | null> {
  // Strict: a read that failed must never pass for "no comment yet".
  const comments = await d.tracker.items.comments(
    botItemKey(o.place, o.repo, o.itemId),
    {
      strict: true,
    },
  );
  return (
    [...comments].reverse().find((c) => isCustomComment(c.text, name))?.text ??
    null
  );
}

/** The item is checked: the claim comes off, the bot's mark and the tags it chose go on. */
const withChecked = (ops: TagOps, tags: string[], own: string[]) => [
  ...ops.withDone(tags),
  ...own.filter((t) => !hasTag(tags, t)),
];

/** The bot's path through the driver, for the bot as `bot` has it (its name, its tags). */
function customPath(
  d: CustomDeps,
  place: string,
  bot: Pick<BotPage, 'id' | 'name'> & { blocks: BotBlocks },
): BotPath<BotItem, RunFolder, Made> {
  const ops = customOps(bot.id);
  const { blocks } = bot;
  const at = (item: BotItem) => ({ place, itemId: item.id, repo: item.repo });
  return {
    find: (o) => d.tracker.items.forBot(o.place, o.itemId, o.repo),
    gone: 'The work item is gone',
    lock: itemLock(d, place, ops),
    about: (item) => ({ title: item.title }),
    async prepare(item, job) {
      const [details, recent, prs] = await Promise.all([
        d.tracker.items.details(botItemKey(place, item.repo, item.id)),
        d.tracker.items.recent(place, RECENT_ITEMS),
        blocks.reads.includes('pull-requests')
          ? d.tracker.items
              .pullRequests(place, item.id, item.repo)
              .then((all) => all.filter((p) => p.merged))
          : [],
      ]);
      return {
        folder: await d.prepare({
          item: details,
          itemId: item.id,
          recent,
          reads: blocks.reads,
          prs,
          signal: job.signal,
        }),
      };
    },
    prompt: (folder, _item, job) =>
      customPrompt({
        name: job.bot.name,
        job: job.bot.job,
        blocks,
        out: folder.out,
        repos: folder.repos,
        prs: folder.prs,
        brain: folder.brain,
      }),
    isReport: isCustomReport,
    async decide(written, folder, item, job) {
      const report = checkCustomReport(written, {
        itemId: item.id,
        hasPage: folder.hasPage,
        fileLines: folder.fileLines,
        hasItem: folder.hasItem,
        blocks,
      });
      if ('failed' in report)
        throw new ItemFailure(`The bot handed back ${report.failed}`);
      const tags = report.nothing ? [] : report.tags;
      return {
        nothing: report.nothing,
        comment:
          report.nothing || report.comment === null
            ? null
            : renderCustomComment(
                { comment: report.comment, points: report.points, tags },
                {
                  name: job.bot.name,
                  person: d.person,
                  workItemUrl: (id) => d.workItemUrl(id, item.repo),
                  pageTitle: folder.pageTitle,
                },
              ),
        tags,
        notes:
          !report.nothing && report.dropped > 0
            ? [
                `${report.dropped} ${report.dropped === 1 ? 'part was' : 'parts were'} left out: a point at something that is not there, or a tag that is not the bot’s`,
              ]
            : [],
      };
    },
    record: (made) => ({
      comment: made.comment,
      custom: { nothing: made.nothing, tags: made.tags },
    }),
    // The comment (unless the bot's is there), then the tags in one write.
    async post(item, made, wrote) {
      // Asked again here: the run took minutes, and a computer that lost its claim may have posted meanwhile.
      const there =
        made.comment === null
          ? null
          : await existingComment(d, at(item), bot.name);
      if (made.comment !== null && there === null) {
        await d.tracker.items.addComment(
          botItemKey(place, item.repo, item.id),
          made.comment,
        );
        wrote();
      }
      // The tags are this run's own: a comment that is there says nothing Shellie acts on, whoever signed it.
      const tags = made.tags;
      await writeTags(d, at(item), (now) => withChecked(ops, now, tags));
      return {
        record: {
          comment: there ?? made.comment,
          custom: { nothing: made.nothing, tags },
        },
        notes:
          there !== null
            ? [
                'A comment signed as this bot was already there; no second one was posted',
              ]
            : [],
      };
    },
    tried: {
      made: (run) =>
        run.custom
          ? {
              nothing: run.custom.nothing,
              comment: run.comment,
              tags: run.custom.tags,
              notes: [],
            }
          : null,
      // The try says what the bot was then: a page that lost the comment or one of these tags since makes it stale.
      refuse: (run, made) =>
        (made.comment !== null && !blocks.writes.includes('comment')) ||
        made.tags.some((t) => !blocks.tags.includes(t))
          ? 'The bot changed since this try; try it again'
          : null,
      check: (item) =>
        hasTag(item.tags, ops.tags.done)
          ? 'The item was checked in the meantime'
          : hasTag(item.tags, ops.tags.claim)
            ? 'Another computer is checking the item now'
            : null,
      lost: async () => 'The item changed just now; try again',
    },
  };
}

const jobPath = (d: CustomDeps, o: BotJob) =>
  customPath(d, o.place, { ...o.bot, blocks: blocksOf(o.bot) });

export const customItem = (d: CustomDeps, o: BotJob): Promise<BotResult> =>
  runBot(d, jobPath(d, o), o);

/** Runs the bot on any item and posts nothing: what it would say and tag, kept as a run with outcome `tried`. */
export const tryCustom = (d: CustomDeps, o: BotJob): Promise<BotResult> =>
  tryBot(d, jobPath(d, o), o);

/** Posts what a try produced: it then counts as the bot's check of the item. */
export const postCustomTry = (
  d: CustomDeps,
  o: {
    project: string;
    place: string;
    runId: string;
    /** The bot as its page has it now: the name its comment is known by, the tags it may still set. */
    bot: { id: string; name: string; blocks: BotBlocks };
  },
) => postTried(d, customPath(d, o.place, o.bot), o);
