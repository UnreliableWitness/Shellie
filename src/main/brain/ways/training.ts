/**
 * What a person does with a brain's ways of working: pin, remove or rewrite one, and the initial training. That reads
 * the past sessions on this computer of the project's work (`WaysQueue.train`, a `ways` job per piece of work) and
 * puts what they showed aside; nothing of it goes into the brain before the person looked (`accept`).
 */
import path from 'node:path';
import type { Brain } from '../../../shared/brain';
import type { TelemetryProps } from '../../../shared/telemetry';
import { oneLine } from '../../../shared/text';
import { dayKey } from '../../../shared/time';
import type { Repo, Task } from '../../../shared/types';
import {
  isWayPath,
  stepsText,
  type TrainingSurvey,
  type WayStep,
  type WaysView,
} from '../../../shared/ways';
import { readJson } from '../../fsRetry';
import { isInside, pathKey } from '../../paths';
import { GitError, type GitClient } from '../../services/GitClient';
import {
  isOwnRun,
  type FoundSession,
  type OwnRuns,
} from '../../sessions/allSessions';
import { placeSessions } from '../../sessions/placeSessions';
import { realFolders } from '../../sessions/realFolders';
import { MIN_TYPED } from '../../sessions/workDigest';
import { withBrainGit } from '../gitMutex';
import { isBrainFolder } from '../scaffold';
import { keepLearnedMany, readWays, saveWay, setWay } from './store';
import { asSteps } from './waysAnswer';
import type { createWaysHooks } from './waysHooks';
import { stagedKey, type WaysQueue, type WorkToLearn } from './WaysQueue';

const NOT_A_WAY = 'That page is not a way of working.';
const NOT_OFFERED =
  'That folder is not one of the folders that wait for a project. Look at the sessions again.';
const TAKEN = 'That folder was already given to another brain.';
const NOT_BY_HAND =
  'This folder belongs to a repository Shellie knows; it cannot be given by hand.';
const NOT_YET = 'Wait until the training has finished, or stop it first.';
const UNREADABLE = 'What to do with the ways of working could not be read.';

/** How long git may take in one folder: one on a drive that is gone would hold up the survey for good. */
const GIT_MS = 5_000;
/** How long git's answer on a folder is kept. */
const TOP_KEPT_MS = 10 * 60_000;

type TopOf = Parameters<typeof placeSessions>[1]['topOf'];
type AboutBrain = Pick<Brain, 'id' | 'path' | 'connectionId' | 'project'>;

/** What main gives: the queue and the job, and where the sessions of this computer are found. */
export type WaysDeps = {
  queue: WaysQueue;
  hooks: Pick<
    ReturnType<typeof createWaysHooks>,
    'train' | 'stopTraining' | 'paused' | 'takeBack'
  >;
  /** Every agent session on this computer. */
  sessions: () => Promise<FoundSession[]>;
  /** How Shellie's own runs are told apart. */
  ownRuns: () => Promise<OwnRuns>;
  tasks: () => Task[];
  /** Every registered repository, of all projects. */
  repos: () => Repo[];
  topOf: TopOf;
  claudeKeepsDays: () => Promise<number | null>;
};

/** `cleanupPeriodDays` of Claude Code's settings file, which is only read; null when it does not say. */
export async function claudeKeepsDays(file: string): Promise<number | null> {
  const days = (await readJson<{ cleanupPeriodDays?: unknown }>(file))
    ?.cleanupPeriodDays;
  return typeof days === 'number' && Number.isFinite(days) ? days : null;
}

/** Asks git about a folder for `placeSessions`; null when it is in no repository. Throws when git does not say. */
export const gitTopOf =
  (
    git: Pick<GitClient, 'commonDir' | 'remoteUrl'>,
    timeoutMs = GIT_MS,
  ): TopOf =>
  async (folder) => {
    let commonDir: string;
    try {
      commonDir = await git.commonDir(folder, { timeoutMs });
    } catch (e) {
      if (e instanceof GitError && /not a git repository/i.test(e.stderr))
        return null;
      throw e;
    }
    const remote = await git.remoteUrl(folder, 'origin', { timeoutMs });
    return { commonDir, remote };
  };

/** Keeps each folder's answer for `TOP_KEPT_MS`; a failure is not kept. */
function keptTops(topOf: TopOf, now: () => Date): TopOf {
  const kept = new Map<string, { at: number; top: ReturnType<TopOf> }>();
  return (folder) => {
    const at = now().getTime();
    const known = kept.get(folder);
    if (known && at - known.at < TOP_KEPT_MS) return known.top;
    const top = topOf(folder);
    kept.set(folder, { at, top });
    top.catch(() => {
      if (kept.get(folder)?.top === top) kept.delete(folder);
    });
    return top;
  };
}

/**
 * Whether a folder is in a brain, also one Shellie no longer lists (deleted, its folder kept): Shellie's own runs in
 * it cannot be told from a person's any more. Of a folder that is gone, what is left above it is looked at; one that
 * cannot be reached is no brain. Each folder is looked at once.
 */
function inAnyBrain(): (folder: string) => Promise<boolean> {
  const real = realFolders();
  const known = new Map<string, Promise<boolean>>();
  const look = (dir: string): Promise<boolean> => {
    let found = known.get(dir);
    if (!found) {
      const parent = path.dirname(dir);
      found = isBrainFolder(dir).then(
        (yes) => yes || (parent !== dir && look(parent)),
      );
      known.set(dir, found);
    }
    return found;
  };
  return async (folder) => {
    const { nearest } = await real(folder);
    return nearest !== null && look(nearest);
  };
}

/** A way's words, to tell whether two say the same. */
const wordsOf = (w: { when: string; steps: WayStep[] }): string =>
  `${oneLine(w.when)}\n${stepsText(w.steps)}`;

const isIds = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

export function createWaysActions(
  d: WaysDeps & {
    git: Pick<GitClient, 'run'>;
    /** The ids of the repositories of the brain's project. */
    reposOf: (b: AboutBrain) => string[];
    /** Every brain on this computer. */
    brains: () => Pick<Brain, 'id' | 'path'>[];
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
  const offered = new Map<string, TrainingSurvey['notPlaced']>();
  const keptTopOf = keptTops(d.topOf, d.now);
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
  const gather = async (b: AboutBrain, topOf: TopOf) => {
    await d.queue.load();
    const found = await peoples();
    const brains = d.brains();
    const { placed, notPlaced } = await placeSessions(found, {
      tasks: d.tasks(),
      // All of them: what is another project's is placed there, not offered here.
      repos: d.repos(),
      topOf,
      byHand: d.queue
        .byHand()
        .filter((h) => brains.some((x) => x.id === h.brainId)),
      // What runs in a brain is about the brain: Shellie's own runs, and a person's in its terminal.
      leaveOut: brains.map((x) => x.path),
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
          ...(p.byHandFolder !== undefined && { folder: p.byHandFolder }),
        })),
        repoIds: [...new Set(of.flatMap((p) => p.repoId || []))],
      })),
    };
  };

  const wayPage = (page: unknown): string => {
    if (typeof page !== 'string' || !isWayPath(page))
      throw new Error(NOT_A_WAY);
    return page;
  };

  return {
    view: async (b: AboutBrain): Promise<WaysView> => {
      await d.queue.load();
      const ways = await readWays(b.path);
      const staged = d.queue.staged(b.id);
      const { waiting, done, of } = d.queue.training(b.id);
      const paused = waiting ? d.hooks.paused(b.id) : null;
      const state = paused
        ? 'paused'
        : waiting
          ? 'running'
          : staged.length
            ? 'review'
            : 'idle';
      const training = {
        state,
        done,
        of,
        reason: paused?.reason ?? null,
      } as const;
      return { ready: true, ways, training, staged };
    },

    survey: async (b: AboutBrain): Promise<TrainingSurvey> => {
      const [{ works, notPlaced: loose, byId }, keeps] = await Promise.all([
        gather(b, keptTopOf),
        d.claudeKeepsDays(),
      ]);
      const inBrain = inAnyBrain();
      const notPlaced: TrainingSurvey['notPlaced'] = [];
      for (const f of loose) if (!(await inBrain(f.folder))) notPlaced.push(f);
      offered.set(b.id, notPlaced);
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
        byHand: [...d.queue.placedByHand(b.id)],
        alreadyRead:
          works.filter((w) => !waiting.has(w.work)).length - unread.length,
        claudeKeepsDays: keeps,
      };
    },

    train: async (b: AboutBrain): Promise<{ work: number }> => {
      // Git is asked anew: a kept answer may be of a repository that is no longer there.
      const { works } = await gather(b, d.topOf);
      // Never while ways are being accepted: a job would be told of waiting ways that are pages a moment later.
      const work = await withBrainGit(b.path, () => d.hooks.train(b.id, works));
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
      // Exactly that folder, however it is spelled: as `placeSessions` compares them.
      const real = realFolders();
      const keyOf = async (f: string) => pathKey((await real(f)).real);
      const key = await keyOf(folder);
      const find = async (folders: string[]) => {
        for (const f of folders) if ((await keyOf(f)) === key) return f;
        return undefined;
      };
      const own = await find(d.queue.placedByHand(b.id));
      if (!mine) {
        if (own === undefined) return;
        await d.hooks.takeBack(b.id, own);
      } else if (own === undefined) {
        const brains = d.brains();
        for (const x of brains)
          if (isInside(await keyOf(x.path), key)) throw new Error(NOT_BY_HAND);
        if (await inAnyBrain()(folder)) throw new Error(NOT_BY_HAND);
        const others = brains.filter((x) => x.id !== b.id);
        if (await find(others.flatMap((x) => d.queue.placedByHand(x.id))))
          throw new Error(TAKEN);
        const listed = offered.get(b.id) ?? [];
        const at = await find(listed.map((f) => f.folder));
        const row = listed.find((f) => f.folder === at);
        if (!row) throw new Error(NOT_OFFERED);
        if (!row.assignable) throw new Error(NOT_BY_HAND);
        await d.queue.place(b.id, folder);
      }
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
        // A job that still reads may name a waiting way as known: it would come after as a second page.
        if (d.queue.training(b.id).waiting) throw new Error(NOT_YET);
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
            .map((found) => {
              const w = { ...found, ...asSteps(found.do) };
              const key = stagedKey(w.id);
              const page =
                w.known !== null && (isWayPath(w.known) || keys.has(w.known))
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
      const words = { when: text.when, ...asSteps(text.do) };
      await withBrainGit(b.path, () =>
        saveWay(d.git, b.path, rel, words, dayKey(d.now())),
      );
      event('changed', { ways: 1 });
    },
  };
}
