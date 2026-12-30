import {
  buildKey,
  buildMark,
  buildMarks,
  FIX_LIMITS,
} from '../../shared/botFix';
import { PR_FAILURES, prKey, prState } from '../../shared/botPr';
import type { BotBlocks, BotPage } from '../../shared/bots';
import {
  BOT_TAGS,
  hasTag,
  riskOf,
  sizeOf,
  type KindTags,
} from '../../shared/botTags';
import { withRepo, type BotItem } from '../../shared/botTracker';
import type { BotPick } from '../../shared/botView';
import { mergedMark, mergedMarks, WIKI_LIMITS } from '../../shared/botWiki';
import type { Handlers } from '../../shared/ipc';
import type { Connection } from '../../shared/types';
import type { BotHandlerDeps } from './botHandlers';
import { MEMBERS_UNREAD, membersNote, notTheTeams } from './fix/fix';
import { marksIn } from './marks';
import { STALE_CLAIM_MS } from './run/itemLock';

/** How many of a project's newest work items are read for a list. */
export const RECENT = 100;

/** What a person can try a bot on: the list behind `bot:items`. */
type PickDeps = Pick<BotHandlerDeps, 'now' | 'teamMembers'> & {
  connectionOf: (project: string) => Connection;
  trackerOf: (
    project: string,
  ) => NonNullable<ReturnType<BotHandlerDeps['tracker']>>;
  /** The bot (also one that is being made here) and where it starts; null when there is no such bot. */
  startOf: (
    project: string,
    botId: unknown,
  ) => Promise<{ bot: BotPage; starts: BotBlocks['starts'] } | null>;
  tagsOfBot: (project: string, botId: unknown) => Promise<KindTags>;
};

export function createItemPicks(d: PickDeps): Handlers['bot:items'] {
  const { connectionOf, trackerOf, startOf, tagsOfBot } = d;
  const pickOf = (i: BotItem, tags: KindTags = BOT_TAGS): BotPick => ({
    id: i.id,
    ...withRepo(i.repo),
    title: i.title,
    type: i.type,
    state: hasTag(i.tags, tags.claim)
      ? 'claimed'
      : hasTag(i.tags, tags.done)
        ? 'triaged'
        : hasTag(i.tags, tags.failed)
          ? 'left'
          : 'new',
    changedAt: i.changedDate,
    by: i.changedBy,
    size: sizeOf(i.tags),
    risk: riskOf(i.tags),
  });

  /** Whether a pick matches the search: its number, in `numbered`'s form, or every word of it in the title. */
  const searchOf = (query: unknown, numbered: RegExp) => {
    const q = (typeof query === 'string' ? query : '').trim().toLowerCase();
    const number = numbered.exec(q);
    const words = q.split(/\s+/).filter(Boolean);
    return (id: number, title: string): boolean =>
      number
        ? id === Number(number[1])
        : words.every((w) => title.toLowerCase().includes(w));
  };
  const BUILD_NUMBER = /^(?:#|build ?)?(\d{1,9})$/;
  const PR_NUMBER = /^(?:#|!|pr ?|pull request ?)?(\d{1,9})$/;
  /** A picks list shows a mark it could not read as no mark. */
  const marksOrNone = (t: ReturnType<typeof trackerOf>) => ({
    refsUnder: (place: string, repoId: string, prefix: string) =>
      t.marks.refsUnder(place, repoId, prefix).catch((): string[] => []),
  });

  /** The newest failed builds a failed-build bot can be tried on, each under its `buildKey`. */
  const buildPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, BUILD_NUMBER);
    // A try is for seeing what the bot does: builds from before it was added count too.
    const since = new Date(
      d.now() - FIX_LIMITS.tryDays * 24 * 3_600_000,
    ).toISOString();
    const failed = (await t.builds.failedBuilds(c.project, since)).filter((b) =>
      matches(b.id, `${b.pipeline} ${b.number} ${b.branch}`),
    );
    const marks = marksIn(marksOrNone(t), c.project, buildMarks(bot.id));
    const out: BotPick[] = [];
    const shown = failed.slice(0, 20);
    // A try works on any build; the list says which a real run would leave alone.
    let unread: unknown = null;
    const team = shown.some((b) => b.prId !== null)
      ? await (d.teamMembers?.(c.id) ?? Promise.reject(new Error())).catch(
          (e: unknown) => {
            unread = e;
            return null;
          },
        )
      : null;
    // The tracker's own reason the team could not be read (GitHub without push access); the usual words otherwise.
    const why = team === null && unread !== null ? membersNote(unread) : null;
    const teamWhy = why !== null && why !== MEMBERS_UNREAD ? why : null;
    for (const b of shown) {
      out.push({
        id: buildKey(b.id),
        title: `${b.pipeline} ${b.number} on ${b.branch}`,
        type: b.repo,
        state: (await marks.has(b.repoId, buildMark(bot.id, b.id)))
          ? 'triaged'
          : 'new',
        changedAt: b.finishedAt,
        by: null,
        size: null,
        risk: null,
        ...(notTheTeams(b, team)
          ? { notTeam: true, ...(teamWhy ? { notTeamWhy: teamWhy } : {}) }
          : {}),
      });
    }
    return out;
  };

  /** The open pull requests a pull request bot can be tried on, each under its `prKey`. */
  const prPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, PR_NUMBER);
    const open = (await t.pulls.open(c.project))
      .filter((p) => matches(p.id, p.title))
      .slice(0, 20);
    const staleBefore = new Date(d.now() - STALE_CLAIM_MS).toISOString();
    return Promise.all(
      open.map(async (p) => {
        const versions = await t.pulls
          .versions(c.project, p.repoId, p.id)
          .catch(() => []);
        const version = Math.max(0, ...versions.map((v) => v.id));
        const state = prState(
          await t.marks
            .prMarks(c.project, p.repoId, p.id, bot.id)
            .catch(() => []),
          { botId: bot.id, version },
          staleBefore,
        );
        return {
          id: prKey(p.id),
          ...withRepo(p.keyRepo),
          title: p.title,
          type: p.repo,
          state: state.done
            ? ('triaged' as const)
            : state.claim
              ? ('claimed' as const)
              : state.failures >= PR_FAILURES
                ? ('left' as const)
                : ('new' as const),
          changedAt:
            versions.find((v) => v.id === version)?.createdAt ?? p.createdAt,
          by: p.author,
          size: null,
          risk: null,
        };
      }),
    );
  };

  /** The newest merged pull requests a wiki bot can be tried on, each under its `prKey`. */
  const mergedPicks = async (
    c: Connection,
    t: ReturnType<typeof trackerOf>,
    bot: BotPage,
    query: unknown,
  ): Promise<BotPick[]> => {
    const matches = searchOf(query, PR_NUMBER);
    const since = new Date(
      d.now() - WIKI_LIMITS.tryDays * 24 * 60 * 60_000,
    ).toISOString();
    const merged = (await t.pulls.closed(c.project, since))
      .filter((p) => p.merged?.commit && matches(p.id, p.title))
      .slice(0, 20);
    const marks = marksIn(marksOrNone(t), c.project, mergedMarks(bot.id));
    return Promise.all(
      merged.map(async (p) => ({
        id: prKey(p.id),
        ...withRepo(p.keyRepo),
        title: p.title,
        type: p.repo,
        state: (await marks.has(p.repoId, mergedMark(bot.id, p.id)))
          ? ('triaged' as const)
          : ('new' as const),
        changedAt: p.closedAt ?? p.createdAt,
        by: p.author,
        size: null,
        risk: null,
      })),
    );
  };

  /** What a bot can be tried on, by where it starts; one that starts on a work item picks from work items. */
  const picksByStart: Partial<Record<BotBlocks['starts'], typeof prPicks>> = {
    'pull-request': prPicks,
    'merged-pull-request': mergedPicks,
    'failed-build': buildPicks,
  };

  return async (project, query, botId) => {
    const c = connectionOf(project);
    const t = trackerOf(project);
    // A bot that starts on something other than a work item picks from its own list; the others from work items.
    const start = await startOf(project, botId);
    const picks = start && picksByStart[start.starts];
    if (start && picks) return picks(c, t, start.bot, query);
    const tags = await tagsOfBot(project, botId);
    const pick = (i: BotItem) => pickOf(i, tags);
    const q = (typeof query === 'string' ? query : '').trim().toLowerCase();
    const recent = await t.items.recent(c.project, RECENT);
    // `12`, `#12`, and on GitHub `repo#12`: an issue's number counts in its repository.
    const number = /^(?:([\w.-]+)#|#)?(\d{1,9})$/.exec(q);
    if (number) {
      const id = Number(number[2]);
      const repo = number[1] ?? null;
      const same = recent.filter(
        (i) =>
          i.id === id &&
          (repo === null || i.repo?.toLowerCase() === repo.toLowerCase()),
      );
      if (same.length > 0) return same.map(pick);
      const read = (r: string | null) =>
        t.items.forBot(c.project, id, r).catch(() => null);
      // Not among the recent ones: Azure DevOps reads it by its number, GitHub in each repository of the project.
      const found =
        c.provider === 'github'
          ? await Promise.all(
              (repo !== null
                ? [repo]
                : (await t.repos.list(c.project).catch(() => [])).map(
                    (r) => r.name,
                  )
              ).map(read),
            )
          : [await read(null)];
      return found.flatMap((i) => (i ? [pick(i)] : []));
    }
    const words = q.split(/\s+/).filter(Boolean);
    return recent
      .filter((i) => {
        const title = i.title.toLowerCase();
        return words.every((w) => title.includes(w));
      })
      .slice(0, 30)
      .map(pick);
  };
}
