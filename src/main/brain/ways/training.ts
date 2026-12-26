/**
 * What a person does with a brain's ways of working: pin, remove or rewrite one, look at what was learned (`accept`:
 * no new way and no change of one goes into the brain before), and the initial training. That reads the past sessions
 * on this computer of the project's work (`WaysQueue.train`, a `ways` job per piece of work).
 */
import path from 'node:path';
import { z } from 'zod';
import { signalsReady, type Brain } from '../../../shared/brain';
import { dayKey } from '../../../shared/time';
import type { Repo, Task } from '../../../shared/types';
import {
  canMerge,
  isLive,
  isWayPath,
  saysWhen,
  stepsText,
  WAY_LIMITS,
  waysWeek,
  wayLine,
  WayStepSchema,
  type Staged,
  type StagedWay,
  type TrainingSurvey,
  momentProposed,
  WayMomentSchema,
  type WayRow,
  type WaysView,
  type WayWords,
} from '../../../shared/ways';
import { withTimeout } from '../../async';
import { readJson } from '../../fsRetry';
import { isInside, pathKey } from '../../paths';
import { commonDirOf } from '../../services/gitAnswers';
import { GitError, type GitClient } from '../../services/GitClient';
import {
  isOwnRun,
  type FoundSession,
  type OwnRuns,
} from '../../sessions/allSessions';
import { placeSessions } from '../../sessions/placeSessions';
import { realFolders } from '../../sessions/realFolders';
import { MIN_TYPED } from '../../sessions/workDigest';
import type { Telemetry } from '../../telemetry/AppInsightsClient';
import { safeEvent } from '../../telemetry/helpers';
import { withBrainGit } from '../gitMutex';
import { isBrainFolder } from '../scaffold';
import {
  keepLearnedMany,
  mergeWays,
  readWayPages,
  readWaysAndRecords,
  saveWay,
  setMoments,
  setWay,
  TOO_LITTLE,
  wayPageState,
  type LearnedWork,
} from './store';
import { exampleIn } from './examples';
import { waysProps, type createWaysHooks } from './waysHooks';
import {
  stagedKey,
  workBy,
  type WaysQueue,
  type WorkToLearn,
} from './WaysQueue';

const NOT_A_WAY = 'That page is not a way of working.';
const NOT_OFFERED =
  'That folder is not one of the folders that wait for a project. Look at the sessions again.';
const TAKEN = 'That folder was already given to another brain.';
const NOT_BY_HAND =
  'This folder belongs to a repository Shellie knows; it cannot be given by hand.';
const UNREADABLE = 'What to do with the ways of working could not be read.';

const WordsSchema = z.object({
  when: z.string(),
  steps: z.array(WayStepSchema),
  ends: z.string(),
  moment: WayMomentSchema.nullable().optional(),
  example: z.string().nullable().optional(),
});
const KeepSchema = z.array(
  z.object({ id: z.string(), way: z.unknown().optional() }),
);

/** How long git may take in one folder: one on a drive that is gone would hold up the survey for good. */
const GIT_MS = 5_000;
/** How long git's answer on a folder is kept. */
const TOP_KEPT_MS = 10 * 60_000;

type Top = ReturnType<Parameters<typeof placeSessions>[1]['topOf']>;
/** The `origin` of each repository by its git folder, for one look at the sessions: its worktrees share it. */
type Remotes = Map<string, Promise<string | null>>;
type TopOf = (folder: string, remotes?: Remotes) => Top;
type AboutBrain = Pick<
  Brain,
  'id' | 'path' | 'connectionId' | 'project' | 'templatesVersion'
>;

/** Where what waits for a look came from, as `brain.ways.look` names it. */
const SOURCES = {
  finish: 'finish',
  training: 'training',
  review: 'review',
  reflect: 'weekly',
} as const satisfies Record<Staged['from'], string>;
/** The agent's own routes are a source of their own, whatever sessions showed them. */
const OWN = 'own';
/** And so is what Shellie's own reviewer asked. */
const REVIEWER = 'reviewer';
const sourceOf = (
  w: Pick<StagedWay, 'own' | 'byReviewer'>,
  from: Staged['from'],
) => (w.own ? OWN : w.byReviewer ? REVIEWER : SOURCES[from]);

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

/** Asks about a folder for `placeSessions`, git only for what its files do not tell; null when it is in no repository. Throws when git does not say. */
export const gitTopOf =
  (
    git: Pick<GitClient, 'commonDir' | 'remoteUrl'>,
    timeoutMs = GIT_MS,
  ): TopOf =>
  async (folder, remotes) => {
    let commonDir: string;
    try {
      commonDir =
        (await withTimeout(commonDirOf(folder), timeoutMs, () => null)) ??
        (await git.commonDir(folder, { timeoutMs }));
    } catch (e) {
      if (e instanceof GitError && /not a git repository/i.test(e.stderr))
        return null;
      throw e;
    }
    let remote = remotes?.get(commonDir);
    if (!remote) {
      remote = git.remoteUrl(folder, 'origin', { timeoutMs });
      remotes?.set(commonDir, remote);
      // One that failed is asked again from the next folder.
      remote.catch(() => remotes?.delete(commonDir));
    }
    return { commonDir, remote: await remote };
  };

/** Keeps each folder's answer for `TOP_KEPT_MS`; a failure is not kept. */
function keptTops(topOf: TopOf, now: () => Date): TopOf {
  const kept = new Map<string, { at: number; top: Top }>();
  return (folder, remotes) => {
    const at = now().getTime();
    const known = kept.get(folder);
    if (known && at - known.at < TOP_KEPT_MS) return known.top;
    const top = topOf(folder, remotes);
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

/** A way's words as its page holds them, to tell whether two say the same. */
const wordsOf = (w: Pick<WayWords, 'when' | 'steps'>): string =>
  `${wayLine(w.when, WAY_LIMITS.when)}\n${stepsText(w.steps)}`;

/** Whether a person changed the words of a way that waits. */
const isReworded = (sent: WayWords | null | undefined, w: WayWords): boolean =>
  !!sent &&
  (wordsOf(sent) !== wordsOf(w) ||
    wayLine(sent.ends, WAY_LIMITS.ends) !== wayLine(w.ends, WAY_LIMITS.ends));

/** Whether the words of a way that is kept are an agent's own: nobody asked for its route, nor changed the words. */
const isAgents = (sent: WayWords | null | undefined, w: StagedWay): boolean =>
  w.own === true && !isReworded(sent, w);

/** Whether words are enough for a way's page, as `saveWay` writes it. */
const saysEnough = (w: WayWords): boolean =>
  saysWhen(wayLine(w.when, WAY_LIMITS.when)) && stepsText(w.steps) !== '';

/** Words a person sent, as a window gives them; throws when they are none, or say too little to keep. */
function sentWords(v: unknown): WayWords {
  const w = WordsSchema.safeParse(v).data;
  if (!w) throw new Error(UNREADABLE);
  if (!saysEnough(w)) throw new Error(TOO_LITTLE);
  return w;
}

/** The staged way with words of its own that a staged way repeats, or itself; null when that waits no more. */
function rootOf(
  way: StagedWay,
  byKey: ReadonlyMap<string, StagedWay>,
): StagedWay | null {
  const seen = new Set<StagedWay>();
  for (let at = way; !seen.has(at);) {
    seen.add(at);
    if (at.known === null || isWayPath(at.known)) return at;
    const next = byKey.get(at.known);
    if (!next) return null;
    at = next;
  }
  return null;
}
const byStagedKey = (staged: readonly Staged[]): Map<string, StagedWay> =>
  new Map(staged.flatMap((s) => s.ways.map((w) => [stagedKey(w.id), w])));

/**
 * What waits, with each other `when` of a weekly look beside the steps and the end its page has now: only the `when` was
 * proposed, and the page may have changed since. One whose page has no steps to read stays as it was staged.
 */
function onPagesNow(
  staged: Staged[],
  ways: readonly Pick<WayRow, 'page' | 'steps' | 'ends'>[],
): Staged[] {
  const byPage = new Map(ways.map((w) => [w.page, w]));
  return staged.map((s) =>
    s.from !== 'reflect'
      ? s
      : {
          ...s,
          ways: s.ways.map((w) => {
            const now = byPage.get(w.known ?? '');
            return w.steps.length && now?.steps.length
              ? { ...w, steps: now.steps, ends: now.ends }
              : w;
          }),
        },
  );
}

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
    event: Telemetry['event'];
  },
) {
  const event = (action: string, n?: Parameters<typeof waysProps>[1]) =>
    d.event('brain.ways', waysProps(action, n));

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
    const remotes: Remotes = new Map();
    const { placed, notPlaced } = await placeSessions(found, {
      tasks: d.tasks(),
      // All of them: what is another project's is placed there, not offered here.
      repos: d.repos(),
      topOf: (folder) => topOf(folder, remotes),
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
      const now = d.now();
      const { ways, uses, sightings } = await readWaysAndRecords(b.path, now);
      const week = waysWeek(ways, uses, sightings, now);
      const waits = onPagesNow(d.queue.staged(b.id), ways);
      const byKey = byStagedKey(waits);
      const pages = new Set(ways.map((w) => w.page));
      /** Those that say their moment: what was proposed before that is nothing to look at. */
      const says = new Set(ways.flatMap((w) => (w.moment ? [w.page] : [])));
      const staged = waits
        .map((s) => ({
          ...s,
          // What is about a page that is gone, or cannot be read now, is nothing to look at.
          ways: s.ways.filter((w) => {
            const root = rootOf(w, byKey);
            if (momentProposed(w) && says.has(w.known ?? '')) return false;
            return (
              root !== null && (root.known === null || pages.has(root.known))
            );
          }),
        }))
        .filter((s) => s.ways.length > 0);
      const { waiting, done, of } = d.queue.training(b.id);
      const paused = waiting ? d.hooks.paused(b.id) : null;
      const state = paused ? 'paused' : waiting ? 'running' : 'idle';
      const training = {
        state,
        done,
        of,
        reason: paused?.reason ?? null,
      } as const;
      // Only skills that know them are told.
      const notWanted = signalsReady(b) ? d.queue.notWanted(b.id).length : 0;
      const ours = new Set(d.reposOf(b));
      const dirs = d.repos().flatMap((r) => (ours.has(r.id) ? [r.path] : []));
      const rows = await Promise.all(
        ways.map(async (w) =>
          w.example && (await exampleIn(dirs, w.example)) === null
            ? { ...w, exampleGone: true as const }
            : w,
        ),
      );
      return { ready: true, ways: rows, training, staged, week, notWanted };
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
      const waiting = new Set(
        d.queue
          .pending(b.id)
          .flatMap((w) => (workBy(w) === 'person' ? [w.work] : [])),
      );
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
      const work = await d.hooks.train(b.id, works);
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

    /**
     * Puts the kept ways into the brain and takes them and the dropped ones off the list: a proposed change on its
     * page, then the new ways and where all of them were seen in one commit, then the merges. When it fails nothing
     * leaves the list, and accepting again finds what was written by its words. `left`: how many to keep still wait,
     * untouched: what is about a page that cannot be read now, a change that says too little, every change of a page
     * but the first given, an agent's own change of a pinned page, what repeats a way that waits on, and a merge `mergeWays` refuses. A merge counts as a
     * change of the way it keeps.
     */
    accept: async (
      b: AboutBrain,
      keep: { id: string; way?: WayWords }[],
      drop: string[],
    ): Promise<{ ways: number; changes: number; left: number }> => {
      const asked = KeepSchema.safeParse(keep).data;
      if (!asked || !isIds(drop)) throw new Error(UNREADABLE);
      // All of them before anything is written.
      const kept = new Map(
        asked.map((k) => [k.id, k.way === undefined ? null : sentWords(k.way)]),
      );
      await d.queue.load();
      const install = await d.installId();
      const at = d.now();
      const today = dayKey(at);
      const done = await withBrainGit(b.path, async () => {
        const all = await readWayPages(b.path);
        const live = all.filter(isLive);
        const staged = onPagesNow(d.queue.staged(b.id), all);
        const byKey = byStagedKey(staged);
        const ids = staged.flatMap((s) => s.ways.map((w) => w.id));
        const byId = new Map([...byKey.values()].map((w) => [w.id, w]));
        // A way that waits, as it was found: one only seen again has no words. A new one that says too little is
        // refused, a change that does waits on.
        for (const [id, sent] of kept) {
          const w = byId.get(id);
          if (w?.known === null && !sent && !saysEnough(w))
            throw new Error(TOO_LITTLE);
        }
        const states = new Map<
          string,
          Awaited<ReturnType<typeof wayPageState>>
        >();
        for (const { known } of byId.values())
          if (known !== null && isWayPath(known) && !states.has(known))
            states.set(known, await wayPageState(b.path, known));

        const pinned = new Set(
          all.flatMap((w) => (w.state === 'pinned' ? [w.page] : [])),
        );
        /** The ids to keep that wait on. */
        const left = new Set<string>();
        /** Page -> its new words: those of the first given. */
        const changes = new Map<string, { words: WayWords; agents: boolean }>();
        const change = (page: string, sent: WayWords | null, w: StagedWay) => {
          // Nor does an agent's own route change a way that was pinned since.
          if (changes.has(page) || (w.own && pinned.has(page))) left.add(w.id);
          else
            changes.set(page, { words: sent ?? w, agents: isAgents(sent, w) });
        };
        for (const [id, sent] of kept) {
          const w = byId.get(id);
          if (!w || w.merge || momentProposed(w)) continue;
          if (w.known === null) {
            // The brain has these words, but a person says otherwise how it ends well.
            const ends = wayLine(sent?.ends ?? '', WAY_LIMITS.ends);
            const row = live.find((x) => wordsOf(x) === wordsOf(sent ?? w));
            if (sent && row && ends && ends !== row.ends)
              change(row.page, sent, w);
          } else if (states.get(w.known) === 'unreadable') left.add(id);
          else if (states.get(w.known) === 'live' && (sent || w.steps.length)) {
            if (saysEnough(sent ?? w)) change(w.known, sent, w);
            else left.add(id);
          }
        }
        for (const id of kept.keys()) {
          const w = byId.get(id);
          const root = w && rootOf(w, byKey);
          if (!root || root === w) continue;
          const waitsOn = kept.has(root.id)
            ? left.has(root.id)
            : !drop.includes(root.id);
          if (waitsOn) left.add(id);
        }

        const dropped = ids.filter((id) => !kept.has(id) && drop.includes(id));
        const gone = ids.filter(
          (id) => (kept.has(id) && !left.has(id)) || dropped.includes(id),
        );
        if (!gone.length) return { counts: null, looks: [], left: left.size };
        // The page, or the way kept just now, that has these words already.
        const same = new Map(live.map((w) => [wordsOf(w), w.page]));
        const works = staged.flatMap(({ work, title, from, ways }) => {
          // A weekly look is no work a way was seen in: its changes are made, and that is all.
          if (from === 'reflect') return [];
          const chosen = ways.flatMap((w): LearnedWork['ways'] => {
            const sent = kept.get(w.id);
            // A merge is no work a way was seen in.
            if (sent === undefined || left.has(w.id) || w.merge) return [];
            const key = stagedKey(w.id);
            if (w.known !== null) {
              const root = rootOf(w, byKey);
              // Only that it was seen: its words are on the page by now.
              const known =
                root === null || root === w ? w.known : stagedKey(root.id);
              return [{ known, key, when: '', steps: [], ends: '' }];
            }
            const { when, steps, ends } = sent ?? w;
            const moment = sent?.moment === undefined ? w.moment : sent.moment;
            const words = wordsOf({ when, steps });
            const known = same.get(words) ?? null;
            if (known === null) same.set(words, key);
            const setBy =
              sent && !isAgents(sent, w) ? { setBy: 'person' as const } : {};
            const example = sent?.example;
            return [
              { known, key, when, steps, ends, moment, example, ...setBy },
            ];
          });
          return chosen.length ? [{ work, title, from, ways: chosen }] : [];
        });
        for (const [page, { words, agents }] of changes)
          await saveWay(d.git, b.path, page, words, {
            today,
            at: at.toISOString(),
            agents,
          });
        const written = await keepLearnedMany(d.git, b.path, {
          install,
          today,
          at: at.toISOString(),
          works,
        });
        const became = new Map(
          works.flatMap((w, i) =>
            w.ways.flatMap(({ key }, j) => {
              const page = written[i].pages[j];
              return key === undefined || page === null
                ? []
                : [[key, page] as const];
            }),
          ),
        );
        // Last: a page that goes takes no more sightings.
        const merged = new Set<string>();
        for (const id of kept.keys()) {
          const merge = byId.get(id)?.merge;
          if (!merge) continue;
          const isDone = await mergeWays(
            d.git,
            b.path,
            merge.keep,
            merge.drop,
            { today, at: at.toISOString() },
          );
          if (isDone) merged.add(merge.keep);
          else left.add(id);
        }
        // One that got a moment meanwhile keeps that.
        const placed = await setMoments(
          d.git,
          b.path,
          new Map(
            [...kept.keys()].flatMap((id) => {
              const w = byId.get(id);
              const moment = w && !left.has(id) ? momentProposed(w) : null;
              return w?.known && moment ? [[w.known, moment] as const] : [];
            }),
          ),
        );
        const cleared = gone.filter((id) => !left.has(id));
        if (!cleared.length)
          return { counts: null, looks: [], left: left.size };
        // What is about a page that went is dropped by the look itself: nobody said no to it.
        // Nor to a merge that could not be done any more. Of a new way, its `when` is told to the next jobs.
        const rows = new Map(all.map((w) => [w.page, w]));
        const leftOut = dropped.filter((id) => {
          const { known = null, merge } = byId.get(id) ?? {};
          if (merge && !canMerge(merge, rows)) return false;
          const state = known === null ? undefined : states.get(known);
          return state !== 'removed' && state !== 'gone';
        });
        // As it was proposed, and as the person worded it.
        const wanted = cleared.flatMap((id) => {
          const w = byId.get(id);
          if (!w || w.known !== null || !kept.has(id)) return [];
          return [w.when, kept.get(id)?.when ?? []].flat();
        });
        await d.queue.clearStaged(b.id, cleared, became, leftOut, wanted);
        const isTicked = (w: StagedWay) =>
          kept.has(w.id) && cleared.includes(w.id);
        const counts = {
          work: written.filter((w) => w.pages.some((p) => p !== null)).length,
          ways: new Set([...became.values()].filter((p) => !changes.has(p)))
            .size,
          changes: new Set([...changes.keys(), ...merged, ...placed]).size,
          dropped: dropped.length,
          fromReviews: staged
            .filter((s) => s.from === 'review')
            .flatMap((s) => s.ways)
            .filter(isTicked).length,
        };
        const looks = [...Object.values(SOURCES), OWN, REVIEWER].flatMap(
          (source) => {
            const ways = staged.flatMap((s) =>
              s.ways.filter((w) => sourceOf(w, s.from) === source),
            );
            const ticked = ways.filter(isTicked);
            const n = {
              ticked: ticked.length,
              leftOut: ways.filter((w) => leftOut.includes(w.id)).length,
              reworded: ticked.filter((w) => isReworded(kept.get(w.id), w))
                .length,
            };
            return n.ticked || n.leftOut ? [{ source, n }] : [];
          },
        );
        return { counts, looks, left: left.size };
      });
      const { counts, looks, left } = done;
      // Nothing left the list: accepted before, in another window, or all of it waits on.
      if (!counts) return { ways: 0, changes: 0, left };
      event('accepted', counts);
      if (signalsReady(b))
        for (const { source, n } of looks)
          safeEvent(() => d.event('brain.ways.look', { source }, n));
      return { ways: counts.ways, changes: counts.changes, left };
    },

    /** Lets ways be proposed again for the situations whose way a person left out on this computer. */
    forget: async (b: AboutBrain): Promise<void> => {
      await d.queue.forgetNotWanted(b.id);
      event('forget');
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

    save: async (b: AboutBrain, page: string, way: WayWords): Promise<void> => {
      const rel = wayPage(page);
      const words = sentWords(way);
      const at = d.now();
      await withBrainGit(b.path, () =>
        saveWay(d.git, b.path, rel, words, {
          today: dayKey(at),
          at: at.toISOString(),
        }),
      );
      event('changed', { ways: 1 });
    },
  };
}
