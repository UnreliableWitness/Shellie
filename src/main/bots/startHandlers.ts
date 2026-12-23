import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isOpenBuild, type Build } from '../../shared/botBuild';
import {
  checkSaid,
  lineWords,
  STARTABLE,
  YOU_STOPPED,
  type BotOnItem,
  type BotWish,
} from '../../shared/botStart';
import { jobKey, type BotTarget } from '../../shared/botTracker';
import { BOT_REFUSALS } from '../../shared/botView';
import type { Handlers } from '../../shared/ipc';
import type { BotRun, BotStore } from './BotStore';
import type { Bots } from './startBots';

/** Starting a bot on an item from its row, and what the rows show of it. */

type Channel = 'bot:startable' | 'bot:start' | 'bot:startOff' | 'bot:onItems';
export type StartHandlers = Pick<Handlers, Channel>;
export const START_CHANNELS = [
  'bot:startable',
  'bot:start',
  'bot:startOff',
  'bot:onItems',
] as const satisfies readonly Channel[];

type Deps = {
  store: Pick<BotStore, 'wishes' | 'runs' | 'run' | 'onChange'>;
  bots: () => Pick<
    Bots,
    'startable' | 'start' | 'startOff' | 'line' | 'running' | 'lane'
  > | null;
  projects: () => string[];
  /** Throws for a project that is not in Shellie. */
  connectionOf: (project: string) => unknown;
  /** What bots do with items changed: all of it. */
  onItems?: (items: BotOnItem[]) => void;
};

type Said = Pick<BotOnItem, 'state' | 'does' | 'why'>;

/** How a run ended, for the row of its item; null when it came to nothing the row should say. */
function runSaid(run: BotRun): Said | null {
  if (run.outcome === 'failed')
    return { state: 'failed', does: 'could not', why: run.reason };
  if (run.kind === 'implementer') return checkSaid(run);
  return run.outcome === 'tried'
    ? {
        state: 'yours',
        does: 'is done, not posted',
        why: 'It practises. Read what it would say, and post it if it is right.',
      }
    : { state: 'done', does: 'is done', why: null };
}

/** The same of its build while that has no task: from then on the row shows the task. */
function buildSaid(b: Build): Said | null {
  if (b.taskId !== null) return null;
  if (isOpenBuild(b) && b.state !== 'failed' && b.state !== 'stuck')
    return { state: 'busy', does: 'is setting up', why: null };
  return b.state === 'failed' || b.state === 'stuck'
    ? { state: 'failed', does: 'could not', why: b.reason }
    : null;
}

export function createStartHandlers(d: Deps) {
  /** How the start of an item went, once it had its turn. */
  const endedOf = (project: string, wish: BotWish): BotOnItem | null => {
    const key = jobKey(wish);
    const of = {
      project,
      itemId: wish.itemId,
      repo: wish.repo,
      botId: wish.botId,
      bot: wish.bot,
      off: 'row' as const,
    };
    const { ended } = wish;
    if (!ended) return null;
    // The run it had, or a later one: the bot may have come back to it by itself, as after a reply to its question. An
    // earlier one, as before a limit, is not why it ended.
    const last = d.store
      .runs(project)
      .find(
        (r) =>
          jobKey(r) === key &&
          r.botId === wish.botId &&
          !r.try &&
          ['posted', 'tried', 'failed'].includes(r.outcome) &&
          (r.id === ended.runId || r.startedAt > ended.at),
      );
    const builds = d.bots()?.lane?.all(project) ?? [];
    const build = last && builds.find((b) => b.runId === last.id);
    if (build) {
      const said = buildSaid(build);
      return said && { ...of, ...said, runId: build.runId };
    }
    const said = last && runSaid(last);
    if (said) return { ...of, ...said, runId: last.id };
    return {
      ...of,
      ...(ended.why === YOU_STOPPED
        ? { state: 'done', does: 'was stopped', why: null }
        : ended.why === null
          ? // Its run is not kept any more.
            { state: 'done', does: 'is done', why: null }
          : { state: 'failed', does: 'could not', why: ended.why }),
      runId:
        ended.runId && d.store.run(project, ended.runId) ? ended.runId : null,
    };
  };

  const now = (): BotOnItem[] => {
    const bots = d.bots();
    if (!bots) return [];
    const at = bots.running();
    const run = at?.runId ? d.store.run(at.project, at.runId) : null;
    const started = at
      ? d.store
          .wishes(at.project)
          .find((w) => w.id === at.wish && jobKey(w) === jobKey(at))
      : undefined;
    const name = started?.bot ?? run?.botName;
    const kind = run?.kind ?? at?.botId;
    const works: BotOnItem[] =
      at && name && !run?.try && STARTABLE.some((k) => k === kind)
        ? [
            {
              project: at.project,
              itemId: at.itemId,
              repo: at.repo,
              botId: at.botId,
              bot: name,
              state: 'busy',
              does: kind === 'triage' ? 'reads it' : 'checks it',
              why: null,
              runId: at.runId,
              off: null,
            },
          ]
        : [];
    const line = bots.line().map(({ project, wish, why }, i): BotOnItem => ({
      project,
      itemId: wish.itemId,
      repo: wish.repo,
      botId: wish.botId,
      bot: wish.bot,
      state: 'waits',
      does: lineWords(i + 1),
      why,
      runId: null,
      off: 'queue',
    }));
    const keyOf = (project: string, t: BotTarget) => `${project}\n${jobKey(t)}`;
    const told = new Set([...works, ...line].map((i) => keyOf(i.project, i)));
    const ended = d.projects().flatMap((project) =>
      d.store.wishes(project).flatMap((w) => {
        const said =
          w.ended && !told.has(keyOf(project, w)) ? endedOf(project, w) : null;
        return said ? [said] : [];
      }),
    );
    return [...works, ...line, ...ended];
  };

  let told: BotOnItem[] = [];
  /** The windows hear it when a row changes, and only then. */
  const changed = (): void => {
    if (!d.onItems) return;
    const items = now();
    if (isDeepStrictEqual(items, told)) return;
    told = items;
    d.onItems(items);
  };
  d.store.onChange(changed);

  const targetOf = (t: { itemId: unknown; repo?: unknown }): BotTarget => {
    if (!Number.isSafeInteger(t?.itemId)) throw new Error('Which item?');
    return {
      itemId: t.itemId as number,
      repo: typeof t.repo === 'string' && t.repo !== '' ? t.repo : null,
    };
  };

  const handlers: StartHandlers = {
    'bot:startable': async (project, target) => {
      d.connectionOf(project);
      return (
        (await d.bots()?.startable(project, target && targetOf(target))) ?? []
      );
    },
    'bot:start': async (project, botId, item) => {
      d.connectionOf(project);
      const bots = d.bots();
      if (!bots) return { ok: false, reason: `${BOT_REFUSALS.notStarted}.` };
      return bots.start(project, botId, {
        ...targetOf(item),
        title: String(item.title ?? '').slice(0, 300),
        id: randomUUID(),
      });
    },
    'bot:startOff': async (project, item) => {
      d.connectionOf(project);
      await d.bots()?.startOff(project, targetOf(item));
    },
    'bot:onItems': async () => now(),
  };
  return { handlers, changed };
}
