/**
 * What a person does with a brain's ways of working: pin, remove or rewrite one, and the initial training. That reads
 * the past sessions on this computer of the project's work (`WaysQueue.train`, a `ways` job per piece of work) and
 * puts what they showed aside; nothing of it goes into the brain before the person looked (`accept`).
 */
import type { Brain } from '../../../shared/brain';
import type { TelemetryProps } from '../../../shared/telemetry';
import { clip, oneLine } from '../../../shared/text';
import { dayKey } from '../../../shared/time';
import type { Repo, Task } from '../../../shared/types';
import {
  isWayPage,
  WAY_LIMITS,
  type TrainingSurvey,
  type WaysView,
} from '../../../shared/ways';
import { readJson } from '../../fsRetry';
import { samePath } from '../../paths';
import type { GitClient } from '../../services/GitClient';
import {
  isOwnRun,
  type FoundSession,
  type OwnRuns,
} from '../../sessions/allSessions';
import { placeSessions } from '../../sessions/placeSessions';
import { MIN_TYPED } from '../../sessions/workDigest';
import { withBrainGit } from '../gitMutex';
import { keepLearnedMany, readWays, saveWay, setWay } from './store';
import type { createWaysHooks } from './waysHooks';
import { stagedKey, type WaysQueue, type WorkToLearn } from './WaysQueue';

const NOT_A_WAY = 'That page is not a way of working.';
const NOT_OFFERED =
  'That folder is not one of the folders that wait for a project. Look at the sessions again.';
const TAKEN = 'That folder was already given to another brain.';
const UNREADABLE = 'What to do with the ways of working could not be read.';

type AboutBrain = Pick<Brain, 'id' | 'path' | 'connectionId' | 'project'>;

/** What main gives: the queue and the job, and where the sessions of this computer are found. */
export type WaysDeps = {
  queue: WaysQueue;
  hooks: Pick<ReturnType<typeof createWaysHooks>, 'train' | 'stopTraining'>;
  /** Every agent session on this computer. */
  sessions: () => Promise<FoundSession[]>;
  /** How Shellie's own runs are told apart. */
  ownRuns: () => Promise<OwnRuns>;
  tasks: () => Task[];
  /** Every registered repository, of all projects. */
  repos: () => Repo[];
  topOf: Parameters<typeof placeSessions>[1]['topOf'];
  claudeKeepsDays: () => Promise<number | null>;
};

/** `cleanupPeriodDays` of Claude Code's settings file, which is only read; null when it does not say. */
export async function claudeKeepsDays(file: string): Promise<number | null> {
  const days = (await readJson<{ cleanupPeriodDays?: unknown }>(file))
    ?.cleanupPeriodDays;
  return typeof days === 'number' && Number.isFinite(days) ? days : null;
}

/** A way's words, to tell whether two say the same. */
const wordsOf = (w: { when: string; do: string }): string =>
  `${oneLine(w.when)}\n${oneLine(w.do)}`;

const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

export function createWaysActions(
  d: WaysDeps & {
    git: Pick<GitClient, 'run'>;
    /** The ids of the repositories of the brain's project. */
    reposOf: (b: AboutBrain) => string[];
    brainIds: () => string[];
    installId: () => Promise<string>;
    now: () => Date;
    event: (name: string, props: TelemetryProps) => void;
  },
) {
  const event = (
    action: string,
    n: { work?: number; ways?: number; dropped?: number } = {},
  ) => d.event('brain.ways', { action, work: 0, ways: 0, dropped: 0, ...n });

  /** The folders the last survey of each brain listed: only those can be given to it. */
  const offered = new Map<string, string[]>();
  let listing: Promise<FoundSession[]> | null = null;
  /** People's sessions with enough in them; one listing at a time, which every question meanwhile shares. */
  const peoples = (): Promise<FoundSession[]> =>
    (listing ??= (async () => {
      const found = await d.sessions();
      // After the listing: a run that began meanwhile is known by then.
      const own = await d.ownRuns();
      return found.filter((s) => s.typed >= MIN_TYPED && !isOwnRun(s, own));
    })().finally(() => {
      listing = null;
    }));

  /** The work of the brain's project on this computer, newest first, and the folders nobody placed. */
  const gather = async (b: AboutBrain) => {
    await d.queue.load();
    const found = await peoples();
    const brains = new Set(d.brainIds());
    const { placed, notPlaced } = await placeSessions(found, {
      tasks: d.tasks(),
      // All of them: what is another project's is placed there, not offered here.
      repos: d.repos(),
      topOf: d.topOf,
      byHand: d.queue.byHand().filter((h) => brains.has(h.brainId)),
    });
    const repos = new Set(d.reposOf(b));
    const works = new Map<string, { title: string; of: typeof placed }>();
    for (const p of placed.toSorted(
      (x, y) => x.session.last - y.session.last,
    )) {
      const mine =
        p.byHandBrainId === undefined
          ? repos.has(p.repoId)
          : p.byHandBrainId === b.id;
      if (!mine) continue;
      const of = works.get(p.work)?.of ?? [];
      of.push(p);
      // Taken out and put back: the work with the latest session comes last. Its title is that session's.
      works.delete(p.work);
      works.set(p.work, { title: p.title, of });
    }
    return {
      notPlaced,
      byId: new Map(
        placed.map(({ session: s }) => [`${s.agent}:${s.id}`, s] as const),
      ),
      works: [...works].reverse().map(([work, { title, of }]): WorkToLearn => ({
        brainId: b.id,
        work,
        title,
        from: 'training',
        sessions: of.map((p) => ({
          agent: p.session.agent,
          id: p.session.id,
        })),
        repoIds: [...new Set(of.flatMap((p) => p.repoId || []))],
      })),
    };
  };

  const wayPage = (page: unknown): string => {
    if (typeof page !== 'string' || !isWayPage(page))
      throw new Error(NOT_A_WAY);
    return page;
  };

  return {
    view: async (b: AboutBrain): Promise<WaysView> => {
      await d.queue.load();
      const ways = await readWays(b.path);
      const staged = d.queue.staged(b.id);
      const { waiting, done, of } = d.queue.training(b.id);
      const state = waiting ? 'running' : staged.length ? 'review' : 'idle';
      return { ready: true, ways, training: { state, done, of }, staged };
    },

    survey: async (b: AboutBrain): Promise<TrainingSurvey> => {
      const [{ works, notPlaced, byId }, keeps] = await Promise.all([
        gather(b),
        d.claudeKeepsDays(),
      ]);
      offered.set(
        b.id,
        notPlaced.map((f) => f.folder),
      );
      const unread = d.queue.unread(b.id, works);
      const waiting = new Set(d.queue.pending(b.id).map((w) => w.work));
      const sessions = unread.flatMap((w) =>
        w.sessions.flatMap((s) => byId.get(`${s.agent}:${s.id}`) ?? []),
      );
      const claude = sessions.filter((s) => s.agent === 'claude').length;
      event('survey', { work: unread.length });
      return {
        work: unread.length,
        sessions: { claude, opencode: sessions.length - claude },
        from: sessions.length
          ? dayKey(
              new Date(
                sessions.reduce((min, s) => Math.min(min, s.first), Infinity),
              ),
            )
          : null,
        notPlaced,
        alreadyRead:
          works.filter((w) => !waiting.has(w.work)).length - unread.length,
        claudeKeepsDays: keeps,
      };
    },

    train: async (b: AboutBrain): Promise<{ work: number }> => {
      const work = await d.hooks.train(b.id, (await gather(b)).works);
      event('train', { work });
      return { work };
    },

    stop: async (b: AboutBrain): Promise<void> => {
      event('stop', { work: await d.hooks.stopTraining(b.id) });
    },

    place: async (
      b: AboutBrain,
      folder: string,
      mine: boolean,
    ): Promise<void> => {
      if (typeof folder !== 'string' || typeof mine !== 'boolean')
        throw new Error(NOT_OFFERED);
      await d.queue.load();
      const has = (folders: string[] = []) =>
        folders.some((f) => samePath(f, folder));
      if (mine) {
        const others = d.brainIds().filter((id) => id !== b.id);
        if (others.some((id) => has(d.queue.placedByHand(id))))
          throw new Error(TAKEN);
        if (!has(offered.get(b.id)) && !has(d.queue.placedByHand(b.id)))
          throw new Error(NOT_OFFERED);
      }
      await d.queue.place(b.id, folder, mine);
      event('placed');
    },

    /** Writes the kept ways into the brain, in one commit, and takes them and the dropped ones off the list. */
    accept: async (
      b: AboutBrain,
      keep: string[],
      drop: string[],
    ): Promise<{ ways: number }> => {
      if (!isIds(keep) || !isIds(drop)) throw new Error(UNREADABLE);
      await d.queue.load();
      const install = await d.installId();
      const at = d.now();
      const done = await withBrainGit(b.path, async () => {
        const staged = d.queue.staged(b.id);
        const ids = staged.flatMap((s) => s.ways.map((w) => w.id));
        const kept = new Set(keep);
        const dropped = ids.filter((id) => !kept.has(id) && drop.includes(id));
        // The page, or the way kept just now, that has these words already.
        const same = new Map(
          (await readWays(b.path))
            .filter((w) => w.state !== 'removed')
            .map((w) => [wordsOf(w), w.page]),
        );
        const keys = new Set<string>();
        const works = staged.flatMap(({ work, title, ways }) => {
          const chosen = ways
            .filter((w) => kept.has(w.id))
            .map((w) => {
              const key = stagedKey(w.id);
              const page =
                w.known !== null && (isWayPage(w.known) || keys.has(w.known))
                  ? w.known
                  : null;
              const known = page ?? same.get(wordsOf(w)) ?? null;
              if (known === null) same.set(wordsOf(w), key);
              keys.add(key);
              return { ...w, key, known };
            });
          return chosen.length ? [{ work, title, ways: chosen }] : [];
        });
        const written = await keepLearnedMany(d.git, b.path, {
          install,
          from: 'training',
          today: dayKey(at),
          at: at.toISOString(),
          works,
        });
        const pages = new Map(
          works.flatMap((w, i) =>
            w.ways.flatMap(({ key }, j) => {
              const page = written[i].pages[j];
              return page === null ? [] : [[key, page] as const];
            }),
          ),
        );
        // After the commit: when this fails, accepting again finds the pages by their words.
        await d.queue.clearStaged(
          b.id,
          ids.filter((id) => kept.has(id) || dropped.includes(id)),
          pages,
        );
        return {
          work: written.filter((w) => w.pages.some((p) => p !== null)).length,
          ways: new Set(pages.values()).size,
          dropped: dropped.length,
        };
      });
      event('accepted', done);
      return { ways: done.ways };
    },

    set: async (
      b: AboutBrain,
      page: string,
      set: 'pinned' | 'removed' | null,
    ): Promise<void> => {
      const rel = wayPage(page);
      if (set !== null && set !== 'pinned' && set !== 'removed')
        throw new Error(UNREADABLE);
      await withBrainGit(b.path, () => setWay(d.git, b.path, rel, set));
      event('set', { ways: 1 });
    },

    save: async (
      b: AboutBrain,
      page: string,
      text: { when: string; do: string },
    ): Promise<void> => {
      const rel = wayPage(page);
      if (typeof text?.when !== 'string' || typeof text.do !== 'string')
        throw new Error(UNREADABLE);
      const words = {
        when: clip(oneLine(text.when), WAY_LIMITS.when),
        do: clip(oneLine(text.do), WAY_LIMITS.do),
      };
      await withBrainGit(b.path, () => saveWay(d.git, b.path, rel, words));
      event('changed', { ways: 1 });
    },
  };
}
