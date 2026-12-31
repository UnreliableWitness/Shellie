/**
 * Which work still waits to be learned from, which sessions were read, and the ways that wait for a person's
 * look, the agents' own routes that are held until their work ended good, the work whose end is still to come, and the
 * work whose review is still to be read: one file in Shellie's data folder, so a quit loses nothing. It names
 * sessions by id and never holds what was said in them, nor what a reviewer wrote.
 */
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  type Against,
  joinGiven,
  isClash,
  momentProposed,
  StagedSchema,
  type Staged,
  type StagedWay,
  WAY_FIGURES,
  WayDoneSchema,
  WayStepSchema,
  whenKey,
  SettledPairSchema,
  type SettledPair,
} from '../../../shared/ways';
import { samePath } from '../../paths';
import { JsonFileStore } from '../../usage/JsonFileStore';

export type { Staged };

const SessionAgentSchema = z.enum(['claude', 'opencode']);

const WorkSchema = z.object({
  brainId: z.string(),
  /** `workKey` of the task, or `branchWork`. */
  work: z.string(),
  title: z.string(),
  from: z.enum(['finish', 'training']),
  sessions: z.array(
    z.object({
      agent: SessionAgentSchema,
      id: z.string(),
      /** Set when it is here only because a person gave this folder to the brain (`byHand`, spelled as there). */
      folder: z.string().optional(),
    }),
  ),
  repoIds: z.array(z.string()),
  /** The ways the work was given (`Task.ways`); absent for none, and from before that was kept. */
  given: z
    .array(
      z.object({
        page: z.string(),
        steps: z.number(),
        full: z.literal(true).optional(),
        moment: z.string().optional(),
      }),
    )
    .optional(),
  /**
   * `bot`: the sessions are a bot's. Which of the given ways they followed is looked at and, from skills 27 on, which
   * route the bot took by itself; nothing else, as nobody asked for anything in them. So it is work of its own beside
   * the person's with the same key. Absent is a person's.
   */
  by: z.enum(['person', 'bot']).optional(),
  /** The task it was done in, and the build that task was made for: how it ended is asked of them (`Watched`). */
  taskId: z.string().optional(),
  buildId: z.string().optional(),
});
export type WorkToLearn = z.infer<typeof WorkSchema>;

/**
 * Without the sessions of an agent only a newer Shellie knows: one must not make the whole file count as damaged. Work
 * that had only those leaves the queue, as there is nothing here to read.
 */
function knownSessions(works: unknown): unknown {
  if (!Array.isArray(works)) return works;
  return works.flatMap((w: { sessions?: unknown } | null) => {
    if (!Array.isArray(w?.sessions)) return [w];
    const sessions = w.sessions.filter((s: { agent?: unknown } | null) => {
      const agent = s?.agent;
      return (
        typeof agent !== 'string' || SessionAgentSchema.safeParse(agent).success
      );
    });
    return sessions.length || !w.sessions.length ? [{ ...w, sessions }] : [];
  });
}

const WatchedSchema = z.object({
  brainId: z.string(),
  work: z.string(),
  taskId: z.string().nullable(),
  buildId: z.string().nullable(),
  /** When its use was last kept; before it has one, when its task was given ways. */
  since: z.string(),
  /** A person unticked learning from it at Finish: a use that was kept gets its end, but none is written of it. */
  unasked: z.literal(true).optional(),
});
/** Work a use was kept of, or is to be written of, whose end is not known yet (`ends.ts`). */
export type Watched = z.infer<typeof WatchedSchema>;

const ReviewSchema = z.object({
  brainId: z.string(),
  work: z.string(),
  /** As the use has it, without secrets. */
  title: z.string(),
  taskId: z.string().nullable(),
  buildId: z.string().nullable(),
  /** Whose work it was: on a bot's pull request the words of its author count too. */
  by: z.enum(['person', 'bot']),
  since: z.string(),
});
/** Work that ended after a change was asked, or not accepted: what its reviewers wrote is still to be read. */
export type ReviewWork = z.infer<typeof ReviewSchema>;

const HeldSchema = z.object({
  brainId: z.string(),
  work: z.string(),
  /** That of its `Watched`: the end of another task on the same work says nothing of it. */
  taskId: z.string().nullable(),
  by: z.enum(['person', 'bot']),
  title: z.string(),
  from: StagedSchema.shape.from,
  ways: z.array(StagedSchema.shape.ways.element.omit({ id: true })),
});
type Held = z.infer<typeof HeldSchema>;
/** The agent's own routes that a look back found, to be held until the work ended good. */
type ToHold = Pick<Held, 'title' | 'from' | 'ways'>;

/** The newest merge that said what became of own routes held for a work: no later route is shown for it. */
const UsedMergeSchema = z.object({
  brainId: z.string(),
  work: z.string(),
  taskId: z.string().nullable(),
  mergedAt: z.string(),
});

/** Work a person said at Finish not to learn from. */
const NotAskedSchema = z.object({
  brainId: z.string(),
  work: z.string(),
  taskId: z.string(),
});

/** What a finished task taught: the ids of what was found, never its words, and what became of each. */
const TaughtSchema = z.object({
  brainId: z.string(),
  taskId: z.string(),
  found: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(['way', 'fact']),
      /** `in` stays when it is taken back later; `gone`: a person left it out, or it went with its page. */
      state: z.enum(['open', 'in', 'gone']),
    }),
  ),
});
type TaughtRecord = z.infer<typeof TaughtSchema>;
/** Of so many tasks it is remembered. */
const MAX_TAUGHT = 500;

/** What Shellie did without a yes, with what taking it back needs. */
const DoneSchema = WayDoneSchema.extend({
  /** Of a merge: the pages that went. */
  drop: z.array(z.string()),
  /** Of a change: the words the page had. */
  before: z
    .object({
      when: z.string(),
      steps: z.array(WayStepSchema),
      ends: z.string(),
      person: z.boolean(),
    })
    .nullable(),
  /** What it asked (`proposalKey`), so that it is not proposed again. */
  key: z.string().nullable(),
});
export type Done = z.infer<typeof DoneSchema>;
/** So much of that is remembered per brain. */
const MAX_DONE = 200;

const FileSchema = z.object({
  format: z.literal(1),
  /** `failures`: how often its job failed since it was put here or got a new session. */
  pending: z.preprocess(
    knownSessions,
    z.array(WorkSchema.extend({ failures: z.number() })),
  ),
  /** Work whose job failed too often: not tried again by itself, and its sessions are not read. */
  givenUp: z.preprocess(knownSessions, z.array(WorkSchema)),
  /** Brain id -> the ids of the sessions read for it. */
  read: z.record(z.string(), z.array(z.string())),
  /** Brain id -> what waits for a look; one this Shellie cannot read holds none, and the rest of the file stays. */
  staged: z.record(z.string(), z.array(StagedSchema)).catch({}),
  /** Brain id -> how many pieces of work its training is about, those already read included. */
  trained: z.record(z.string(), z.number()).default({}),
  /** Brain id -> the folders a person said are its project's. */
  byHand: z.record(z.string(), z.array(z.string())).default({}),
  /** One per brain and work. When this Shellie cannot read them it watches none, and the rest of the file stays. */
  watched: z.array(WatchedSchema).catch([]),
  /**
   * One per brain and work. `unread`: how often its comments could not be fetched; `failures`: how often its job
   * failed. None when this Shellie cannot read them.
   */
  reviews: z
    .array(ReviewSchema.extend({ unread: z.number(), failures: z.number() }))
    .catch([]),
  /** Brain id -> the proposals of weekly looks that a person left out (`proposalKey`), the newest last. */
  leftOut: z.record(z.string(), z.array(z.string())).default({}).catch({}),
  /**
   * Brain id -> the `when` of the new ways a person left out, whatever showed them, the newest last: one person's taste,
   * which stays on this computer.
   */
  notWanted: z.record(z.string(), z.array(z.string())).default({}).catch({}),
  /** Brain id -> the findings of Shellie's own reviewer a way was proposed from (`AskedFinding.key`): never again from those. */
  findings: z.record(z.string(), z.array(z.string())).default({}).catch({}),
  /** Brain id -> what a person said of a way beside a rule of a repository, the newest last. */
  settled: z
    .record(z.string(), z.array(SettledPairSchema))
    .default({})
    .catch({}),
  /** Brain id -> the rules the weekly look last compared the ways with, and which ways it had, all by hash. */
  rulesLooked: z
    .record(
      z.string(),
      z.object({ rules: z.string(), ways: z.array(z.string()) }),
    )
    .default({})
    .catch({}),
  /** Brain id -> what Shellie put in without a yes, the newest last. */
  byItself: z.record(z.string(), z.array(DoneSchema)).default({}).catch({}),
  /** Brain id -> how many of those were new ways since they were last looked at together. */
  unmerged: z.record(z.string(), z.number()).default({}).catch({}),
  /** What agents did by themselves in work that is watched: in no look, prompt or brain until that work ended good. */
  held: z.array(HeldSchema).default([]).catch([]),
  /** One per work and task, the newest last. */
  usedMerges: z.array(UsedMergeSchema).default([]).catch([]),
  /** The newest last. A bot's sessions are looked back at all the same, but nothing of them is held. */
  notAsked: z.array(NotAskedSchema).default([]).catch([]),
  /** One per brain and task, the newest last. */
  taught: z.array(TaughtSchema).default([]).catch([]),
});
type File = z.infer<typeof FileSchema>;

/** After this many failed jobs the work is given up: each try costs tokens. */
const MAX_FAILURES = 2;
/** After this many failed fetches of its comments a review is let go of. */
const MAX_UNREAD = 3;

/** So many left out proposals are remembered per brain. */
const MAX_LEFT_OUT = 200;

/** Of so many ways it is remembered that the rules were compared with them. */
const MAX_LOOKED = 2000;

/** So many answers about a way and a rule are remembered per brain. */
const MAX_SETTLED = 500;

/** So much work that was not to be learned from is remembered. */
const MAX_NOT_ASKED = 200;

/** Of so much work the merge that was used is remembered. */
const MAX_USED_MERGES = 200;

/** Whose sessions a piece of work is about. */
export type WorkBy = NonNullable<WorkToLearn['by']>;
export const workBy = (w: Pick<WorkToLearn, 'by'>): WorkBy => w.by ?? 'person';

const isWork =
  (brainId: string, work: string, by: WorkBy) =>
  (w: WorkToLearn): boolean =>
    w.brainId === brainId && w.work === work && workBy(w) === by;

/** The sessions of both, each once. */
const joined = (
  a: WorkToLearn['sessions'],
  b: WorkToLearn['sessions'],
): WorkToLearn['sessions'] => [
  ...a,
  ...b.filter((s) => !a.some((x) => x.agent === s.agent && x.id === s.id)),
];

/**
 * The work with sessions that were not read, without what waits already or was given up, and without the sessions of a
 * folder that was taken back since it was found.
 */
function unreadOf(
  f: File,
  brainId: string,
  works: readonly WorkToLearn[],
): WorkToLearn[] {
  const read = new Set(f.read[brainId]);
  const known = new Set(
    [...f.pending, ...f.givenUp].flatMap((w) =>
      w.brainId === brainId && workBy(w) === 'person' ? [w.work] : [],
    ),
  );
  const given = new Set(f.byHand[brainId]);
  return works.flatMap((w) => {
    const sessions = w.sessions.filter(
      (s) => !read.has(s.id) && (s.folder === undefined || given.has(s.folder)),
    );
    return sessions.length && !known.has(w.work) ? [{ ...w, sessions }] : [];
  });
}

const isTraining =
  (brainId: string) =>
  (w: WorkToLearn): boolean =>
    w.brainId === brainId && w.from === 'training';

/** These sessions of the work were read; it leaves the queue when it has no others. */
function markRead(
  f: File,
  brainId: string,
  work: string,
  sessions: string[],
  by: WorkBy,
): void {
  f.read[brainId] = [...new Set([...(f.read[brainId] ?? []), ...sessions])];
  const it = isWork(brainId, work, by);
  for (const w of f.pending.filter(it))
    w.sessions = w.sessions.filter((s) => !sessions.includes(s.id));
  f.pending = f.pending.filter((w) => !it(w) || w.sessions.length > 0);
}

const isWatch =
  (w: Pick<Watched, 'brainId' | 'work'>) =>
  (x: Pick<Watched, 'brainId' | 'work'>): boolean =>
    x.brainId === w.brainId && x.work === w.work;

/**
 * Watches the work from now on; done again in the same task, its build stays known. That a person said not to learn from
 * the work stays too: only a ticked Finish takes that back (`add`).
 */
function startWatch(f: File, w: Watched | null): void {
  if (!w) return;
  const had = f.watched.find(isWatch(w));
  const buildId = w.buildId ?? (had?.taskId === w.taskId ? had.buildId : null);
  f.watched = [
    ...f.watched.filter((x) => x !== had),
    { ...w, buildId, ...(had?.unasked && { unasked: true }) },
  ];
}

const STAGED = 'staged:';
/** A waiting way as the agent is given it and names it, before it has a page. */
export const stagedKey = (id: string): string => `${STAGED}${id}`;

const shortId = (): string => randomUUID().replaceAll('-', '').slice(0, 12);

type ToStage = Pick<Staged, 'work' | 'title' | 'from'> & {
  ways: Omit<StagedWay, 'id'>[];
};
/** More than one weekly look can be shown (`findings.ts`), many times over. */
const MAX_FINDINGS = 400;
/** Puts ways aside for a look: the entry and each way get an id. Gives those that say something new. */
function stage(f: File, brainId: string, { ways, ...of }: ToStage): string[] {
  if (!ways.length) return [];
  const staged = ways.map((w) => ({ ...w, id: shortId() }));
  (f.staged[brainId] ??= []).push({
    id: shortId(),
    work: of.work,
    title: of.title,
    from: of.from,
    ways: staged,
  });
  // One that was only seen again has no steps of its own.
  return staged.flatMap((w) => (w.steps.length ? w.id : []));
}

/** Adds to what the task taught; without ids that it was looked back at. */
function rememberTaught(
  f: File,
  brainId: string,
  taskId: string | null | undefined,
  ids: readonly string[],
  kind: TaughtRecord['found'][number]['kind'] = 'way',
): void {
  if (!taskId) return;
  const isIt = (t: TaughtRecord) =>
    t.brainId === brainId && t.taskId === taskId;
  const found = f.taught.find(isIt)?.found ?? [];
  f.taught = [
    ...f.taught.filter((t) => !isIt(t)),
    {
      brainId,
      taskId,
      found: [
        ...found,
        ...ids.map((id) => ({ id, kind, state: 'open' as const })),
      ],
    },
  ].slice(-MAX_TAUGHT);
}

/** Keeps what became of these, where a task taught them. */
function settleTaught(
  f: File,
  brainId: string,
  ids: ReadonlySet<string>,
  went: (id: string) => boolean,
): void {
  for (const t of f.taught)
    if (t.brainId === brainId)
      for (const x of t.found)
        if (x.state === 'open' && ids.has(x.id))
          x.state = went(x.id) ? 'in' : 'gone';
}

const stagedIds = (f: File, brainId: string): string[] =>
  (f.staged[brainId] ?? []).flatMap((s) => s.ways.map((w) => w.id));

type TaskWork = Pick<Watched, 'brainId' | 'work' | 'taskId'>;
/** Whether it is the same work, or the same task: a branch may have been renamed since. */
const isTaskWork =
  (w: TaskWork) =>
  (x: TaskWork): boolean =>
    x.brainId === w.brainId &&
    (x.work === w.work || (x.taskId !== null && x.taskId === w.taskId));

const isHeldFor =
  (w: TaskWork) =>
  (h: Held): boolean =>
    isWatch(w)(h) && h.taskId === w.taskId;

/** Whether it is the same task, whose branch may have been renamed since; without a task, the same work. */
const isSameTask =
  (w: TaskWork) =>
  (x: TaskWork): boolean =>
    x.taskId === w.taskId && isTaskWork(w)(x);

/** Remembers that this merge said what became of the own routes held for the work, unless a later one did. */
function rememberMerge(
  f: File,
  { brainId, work, taskId }: TaskWork,
  mergedAt: string,
): void {
  const it = isSameTask({ brainId, work, taskId });
  const had = f.usedMerges.find(it);
  if (had && Date.parse(had.mergedAt) >= Date.parse(mergedAt)) return;
  f.usedMerges = [
    ...f.usedMerges.filter((x) => !it(x)),
    { brainId, work, taskId, mergedAt },
  ].slice(-MAX_USED_MERGES);
}

/** Holds own routes for the end of the work that `watch` waits for, each situation once. */
function hold(
  f: File,
  watch: Watched | null,
  by: WorkBy,
  { title, from, ways }: ToHold,
): void {
  if (!watch || f.notAsked.some(isTaskWork(watch))) return;
  const keyOf = (w: ToHold['ways'][number]) =>
    JSON.stringify([w.known, whenKey(w.when)]);
  const had = new Set(
    f.held.filter(isHeldFor(watch)).flatMap((h) => h.ways.map(keyOf)),
  );
  const fresh = ways.filter((w) => !had.has(keyOf(w)));
  if (!fresh.length) return;
  const { brainId, work, taskId } = watch;
  f.held.push({ brainId, work, taskId, by, title, from, ways: fresh });
}

export const isPairOf =
  (page: string | null, a: Against) =>
  (p: Omit<SettledPair, 'answer'>): boolean =>
    p.page === page &&
    p.repoId === a.repoId &&
    p.file === a.file &&
    p.rule === a.rule;

/**
 * A change of a page without the rules a person answered about before: that is asked once. Null when the rule was right:
 * then there is nothing to change.
 */
export function besideSettled<
  W extends { known: string | null; against?: Against[] },
>(w: W, settled: readonly SettledPair[]): W | null {
  if (!w.against || w.known === null) return w;
  const answers = w.against.map(
    (a) => settled.find(isPairOf(w.known, a))?.answer,
  );
  if (answers.includes('rule')) return null;
  const { against, ...rest } = w;
  const left = against.filter((_a, i) => answers[i] === undefined);
  return (left.length ? { ...rest, against: left } : rest) as W;
}

/**
 * The work is let go of: what is held for it of the sessions of `show` waits for a look, the rest is gone; whether any
 * waits. A change of a page that is `pinned` by now is gone too, and one of which a person said that the rule is right.
 */
function letGo(
  f: File,
  w: Watched,
  show: readonly WorkBy[],
  pinned: ReadonlySet<string>,
): boolean {
  const mine = f.held.filter((h) => isHeldFor(w)(h) && show.includes(h.by));
  f.held = f.held.filter((h) => !isWatch(w)(h));
  const no = new Set((f.notWanted[w.brainId] ?? []).map(whenKey));
  let any = false;
  for (const { work, title, from, ways, by } of mine) {
    const left = ways
      .filter((x) =>
        x.known === null ? !no.has(whenKey(x.when)) : !pinned.has(x.known),
      )
      // A person can have answered while it was held.
      .flatMap((x) => besideSettled(x, f.settled[w.brainId] ?? []) ?? []);
    any ||= left.length > 0;
    const ids = stage(f, w.brainId, {
      work,
      title,
      from,
      ways: left.map((x) => ({ ...x, ownBy: by })),
    });
    if (ids.length) rememberTaught(f, w.brainId, w.taskId, ids);
  }
  return any;
}

/** Remembers the new ways among these, which a person left out, each `when` once. */
function rememberNotWanted(
  f: File,
  brainId: string,
  whens: readonly string[],
): void {
  for (const when of whens) {
    const others = (f.notWanted[brainId] ?? []).filter(
      (x) => whenKey(x) !== whenKey(when),
    );
    f.notWanted[brainId] = [...others, when].slice(-WAY_FIGURES.leftOut);
  }
}

/** What a proposal asks: to make one way of these pages, a moment for a page, or this `when` for it. Null for one only seen again. */
export function proposalKey(w: ToStage['ways'][number]): string | null {
  if (w.merge)
    return JSON.stringify([
      'merge',
      w.merge.keep,
      ...[...new Set(w.merge.drop)].sort(),
    ]);
  // Whatever the moment: a person who left one out is not asked about that page again.
  if (momentProposed(w)) return JSON.stringify(['moment', w.known]);
  if (isClash(w))
    return JSON.stringify([
      'clash',
      w.known,
      ...(w.against ?? []).map((a) => a.rule).sort(),
    ]);
  return w.steps.length
    ? JSON.stringify(['when', w.known, whenKey(w.when)])
    : null;
}

export class WaysQueue {
  private readonly store: JsonFileStore<File>;
  /** The page each accepted way became, by its `stagedKey`: a job that began before may still name it so. */
  private readonly became = new Map<string, string>();

  constructor(file: string) {
    this.store = new JsonFileStore<File>(file, FileSchema, () => ({
      format: 1,
      pending: [],
      givenUp: [],
      read: {},
      staged: {},
      trained: {},
      byHand: {},
      watched: [],
      reviews: [],
      leftOut: {},
      notWanted: {},
      findings: {},
      settled: {},
      rulesLooked: {},
      byItself: {},
      unmerged: {},
      held: [],
      usedMerges: [],
      notAsked: [],
      taught: [],
    }));
  }

  /** Reads the file, once; what is asked before that is empty. One that cannot be understood is moved aside. */
  load(): Promise<void> {
    return this.store.loadOnce();
  }

  /** Every change waits for the file to be read, so it is never written over unread. */
  private async change(mutate: (f: File) => void): Promise<void> {
    await this.load();
    await this.store.update(mutate);
  }

  /**
   * Puts work in the queue, also work that was given up, which gets its two tries again. The same work of a brain has
   * its sessions and given ways joined, and what was finished stays so.
   */
  add(w: WorkToLearn): Promise<void> {
    return this.change((f) => {
      const it = isWork(w.brainId, w.work, workBy(w));
      let had = f.pending.find(it);
      if (!had) {
        const before = f.givenUp.find(it);
        f.givenUp = f.givenUp.filter((g) => !it(g));
        had = { ...(before ?? w), title: w.title, failures: 0 };
        f.pending.push(had);
      }
      if (w.from === 'finish') {
        had.from = 'finish';
        for (const x of f.watched.filter(isWatch(w))) delete x.unasked;
        // A bot's sessions come by themselves: nobody said yes by them.
        if (workBy(w) === 'person') {
          const it = isTaskWork({ ...w, taskId: w.taskId ?? null });
          f.notAsked = f.notAsked.filter((x) => !it(x));
        }
      }
      const sessions = joined(had.sessions, w.sessions);
      if (sessions.length > had.sessions.length) had.failures = 0;
      had.sessions = sessions;
      had.repoIds = [...new Set([...had.repoIds, ...w.repoIds])];
      if (w.given) had.given = joinGiven(had.given ?? [], w.given);
      // Done again in another task: that one tells how it ends.
      if (w.taskId !== undefined && w.taskId !== had.taskId) {
        had.taskId = w.taskId;
        had.buildId = w.buildId;
      } else had.buildId = w.buildId ?? had.buildId;
    });
  }

  /** The part of this work the training would read (`unreadOf`). */
  unread(brainId: string, works: readonly WorkToLearn[]): WorkToLearn[] {
    return unreadOf(this.store.value, brainId, works);
  }

  /**
   * Puts the part of this work that `unread` gives in the queue, all in one write, and returns it: a quit leaves all
   * of a training waiting or none, and asked for twice it is queued once.
   */
  async train(
    brainId: string,
    works: readonly WorkToLearn[],
  ): Promise<WorkToLearn[]> {
    let queued: WorkToLearn[] = [];
    await this.change((f) => {
      queued = unreadOf(f, brainId, works);
      if (!queued.length) return;
      // Of a training that has not ended, the work already read still counts. Before the new work is put in.
      const goesOn = f.pending.some(isTraining(brainId));
      f.pending.push(
        ...structuredClone(queued).map((w) => ({ ...w, failures: 0 })),
      );
      f.trained[brainId] =
        (goesOn ? (f.trained[brainId] ?? 0) : 0) + queued.length;
    });
    return queued;
  }

  /** Takes the training's work that still waits out of the queue, and returns it. */
  async stopTraining(brainId: string): Promise<WorkToLearn[]> {
    let gone: WorkToLearn[] = [];
    await this.change((f) => {
      const it = isTraining(brainId);
      gone = f.pending.filter(it);
      f.pending = f.pending.filter((w) => !it(w));
      f.trained[brainId] = Math.max(0, (f.trained[brainId] ?? 0) - gone.length);
    });
    return gone;
  }

  /** How far the brain's training is, in pieces of work. */
  training(brainId: string): { waiting: number; done: number; of: number } {
    const { pending, trained } = this.store.value;
    const waiting = pending.filter(isTraining(brainId)).length;
    const of = Math.max(waiting, trained[brainId] ?? 0);
    return { waiting, done: of - waiting, of };
  }

  /** The folders a person said are this brain's project's. */
  placedByHand(brainId: string): string[] {
    return this.store.value.byHand[brainId] ?? [];
  }

  /** Those of every brain, as `placeSessions` takes them. */
  byHand(): { folder: string; brainId: string }[] {
    return Object.entries(this.store.value.byHand).flatMap(
      ([brainId, folders]) => folders.map((folder) => ({ folder, brainId })),
    );
  }

  /** A person says a folder is this brain's project's; then it is no other brain's. */
  place(brainId: string, folder: string): Promise<void> {
    return this.change((f) => {
      for (const [id, folders] of Object.entries(f.byHand))
        f.byHand[id] = folders.filter((x) => !samePath(x, folder));
      (f.byHand[brainId] ??= []).push(folder);
    });
  }

  /**
   * Takes a folder back, spelled as in `placedByHand`, and its sessions that were not read out of the work that waits
   * or was given up. Returns the waiting work it had sessions of.
   */
  async takeBack(brainId: string, folder: string): Promise<string[]> {
    let had: string[] = [];
    await this.change((f) => {
      f.byHand[brainId] = (f.byHand[brainId] ?? []).filter((x) => x !== folder);
      const without = <W extends WorkToLearn>(works: W[]): W[] =>
        works.flatMap((w) => {
          if (w.brainId !== brainId) return [w];
          const sessions = w.sessions.filter((s) => s.folder !== folder);
          return sessions.length ? [{ ...w, sessions }] : [];
        });
      had = f.pending.flatMap((w) =>
        w.brainId === brainId && w.sessions.some((s) => s.folder === folder)
          ? [w.work]
          : [],
      );
      const before = f.pending.filter(isTraining(brainId)).length;
      f.pending = without(f.pending);
      f.givenUp = without(f.givenUp);
      const gone = before - f.pending.filter(isTraining(brainId)).length;
      f.trained[brainId] = Math.max(0, (f.trained[brainId] ?? 0) - gone);
    });
    return had;
  }

  /** The work that waits, without what was given up. */
  pending(brainId?: string): WorkToLearn[] {
    return this.store.value.pending
      .filter((w) => brainId === undefined || w.brainId === brainId)
      .map(({ failures: _failures, ...w }) => w);
  }

  /** The work whose job failed too often, until it is added again. */
  givenUp(brainId: string): WorkToLearn[] {
    return this.store.value.givenUp.filter((w) => w.brainId === brainId);
  }

  /** The work's job failed: it stays in the queue for one more try, then it is given up. */
  failed(brainId: string, work: string, by: WorkBy = 'person'): Promise<void> {
    return this.change((f) => {
      const it = isWork(brainId, work, by);
      const w = f.pending.find(it);
      if (!w) return;
      const { failures, ...rest } = w;
      w.failures = failures + 1;
      if (w.failures < MAX_FAILURES) return;
      f.pending = f.pending.filter((p) => !it(p));
      f.givenUp.push(rest);
    });
  }

  /**
   * These sessions of the work were read, and there is nothing to keep for a look. `watch`: a use of it was kept, or own
   * routes of it are to be held (`own`). `taskId`: the task that was read, as another on the item may be finished since.
   */
  done(
    brainId: string,
    work: string,
    sessions: string[],
    by: WorkBy = 'person',
    watch: Watched | null = null,
    own: ToHold | null = null,
    taskId?: string,
  ): Promise<void> {
    return this.change((f) => {
      const isIt = isWork(brainId, work, by);
      rememberTaught(f, brainId, taskId ?? f.pending.find(isIt)?.taskId, []);
      markRead(f, brainId, work, sessions, by);
      startWatch(f, watch);
      if (own) hold(f, watch, by, own);
    });
  }

  /**
   * Watches work from the setup of the task that was given ways. Work that is watched already stays as it is, unless it
   * is watched for another task that is not `isGoing` on any more.
   */
  async watchGiven(
    w: Watched,
    isGoing: (had: Watched) => boolean,
  ): Promise<void> {
    await this.load();
    const stays = (had: Watched | undefined) =>
      had !== undefined && (had.taskId === w.taskId || isGoing(had));
    if (stays(this.watched().find(isWatch(w)))) return;
    await this.change((f) => {
      if (!stays(f.watched.find(isWatch(w)))) startWatch(f, w);
    });
  }

  /**
   * A person said at Finish not to learn from this work: when it is watched, no use is written of it any more
   * (`Watched.unasked`). What is held of it is gone, and nothing more is held. Also found by its task: its branch may have
   * been renamed since.
   */
  async dontLearn(
    brainId: string,
    work: string,
    taskId: string,
  ): Promise<void> {
    const said = { brainId, work, taskId };
    const it = isTaskWork(said);
    await this.change((f) => {
      for (const w of f.watched.filter(it)) w.unasked = true;
      f.held = f.held.filter((h) => !it(h));
      f.notAsked = [
        ...f.notAsked.filter((x) => !isDeepStrictEqual(x, said)),
        said,
      ].slice(-MAX_NOT_ASKED);
    });
  }

  /** Whether own routes of the work may be held: not when a person said not to learn from it. */
  mayHold(w: TaskWork): boolean {
    return !this.store.value.notAsked.some(isTaskWork(w));
  }

  /** Whose own routes are held for the end of this work, a bot's when any is; null when none are. */
  heldBy(w: TaskWork): WorkBy | null {
    const held = this.store.value.held.filter(isHeldFor(w));
    if (!held.length) return null;
    return held.some((h) => h.by === 'bot') ? 'bot' : 'person';
  }

  /** The newest merge that said what became of own routes held for this work; null when none did. */
  usedMerge(w: TaskWork): string | null {
    return this.store.value.usedMerges.find(isSameTask(w))?.mergedAt ?? null;
  }

  /** The work whose end is still to come. */
  watched(): Watched[] {
    return this.store.value.watched;
  }

  /** Whether exactly this is still watched. */
  isWatched(w: Watched): boolean {
    return this.watched().some((x) => isDeepStrictEqual(x, w));
  }

  /**
   * Stops watching; work that is watched anew since `w` was read stays watched. `review`: its review is to be read,
   * once. In the same write, so it is never asked for twice; a quit after the end was written into the brain and before
   * this loses it: that work is not looked at again. `show`: whose own routes that are held for it wait for a look now,
   * as it ended good; the others are gone. `mergedAt`: the newest merge of the work, kept when any was held (`usedMerge`).
   * `pinned`: the brain's pinned pages, of which no change is shown. Gives whether any waits.
   */
  async unwatch(
    w: Watched,
    review: ReviewWork | null = null,
    show: readonly WorkBy[] = [],
    mergedAt: string | null = null,
    pinned: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    let any = false;
    await this.change((f) => {
      const left = f.watched.filter((x) => !isDeepStrictEqual(x, w));
      if (left.length < f.watched.length) {
        if (mergedAt !== null && f.held.some(isHeldFor(w)))
          rememberMerge(f, w, mergedAt);
        any = letGo(f, w, show, pinned);
      }
      f.watched = left;
      if (review && !f.reviews.some(isWatch(review)))
        f.reviews.push({ ...review, unread: 0, failures: 0 });
    });
    return any;
  }

  /**
   * Drops the reviews and the watched work of brains that are not here any more, and what is held for work that is no
   * longer watched in its task; writes only when there are any.
   */
  async dropUnknown(knows: (brainId: string) => boolean): Promise<void> {
    await this.load();
    const isHere = (w: { brainId: string }) => knows(w.brainId);
    const { reviews, watched, held } = this.store.value;
    const isKeptIn = (of: readonly Watched[]) => (h: Held) =>
      isHere(h) && of.some((w) => isHeldFor(w)(h));
    if (
      reviews.every(isHere) &&
      watched.every(isHere) &&
      held.every(isKeptIn(watched))
    )
      return;
    await this.change((f) => {
      f.reviews = f.reviews.filter(isHere);
      f.held = f.held.filter(isKeptIn(f.watched));
      f.watched = f.watched.filter(isHere);
    });
  }

  /** The work whose review is still to be read. */
  reviews(brainId?: string): ReviewWork[] {
    return this.store.value.reviews
      .filter((r) => brainId === undefined || r.brainId === brainId)
      .map(({ unread: _unread, failures: _failures, ...r }) => r);
  }

  /** The review was read, or there is nothing to read: it goes, and what it showed waits for a look, in one write. */
  reviewDone(
    brainId: string,
    work: string,
    showed: Pick<ToStage, 'title' | 'ways'> = { title: '', ways: [] },
  ): Promise<void> {
    return this.change((f) => {
      const it = isWatch({ brainId, work });
      const taskId = f.reviews.find(it)?.taskId;
      f.reviews = f.reviews.filter((r) => !it(r));
      const ids = stage(f, brainId, { ...showed, work, from: 'review' });
      if (ids.length) rememberTaught(f, brainId, taskId, ids);
    });
  }

  /** The review's comments could not be fetched: it stays for the next pass, three times in all. */
  reviewUnread(brainId: string, work: string): Promise<void> {
    return this.reviewTried(brainId, work, 'unread', MAX_UNREAD);
  }

  /** The review's job failed: it stays for one more try. */
  reviewFailed(brainId: string, work: string): Promise<void> {
    return this.reviewTried(brainId, work, 'failures', MAX_FAILURES);
  }

  private reviewTried(
    brainId: string,
    work: string,
    what: 'unread' | 'failures',
    max: number,
  ): Promise<void> {
    return this.change((f) => {
      const review = f.reviews.find(isWatch({ brainId, work }));
      if (!review) return;
      review[what] += 1;
      if (review[what] >= max)
        f.reviews = f.reviews.filter((r) => r !== review);
    });
  }

  wasRead(brainId: string, session: string): boolean {
    return this.store.value.read[brainId]?.includes(session) ?? false;
  }

  /**
   * Keeps the ways these sessions of a person's work showed for a person's look (the entry and each way get an id), and
   * marks the sessions read: one write, so a quit never leaves work staged and still to be read. `watch`, `own` and
   * `taskId` as in `done`.
   */
  async stageDone(
    brainId: string,
    { taskId: ofTask, ...s }: ToStage & { taskId?: string },
    sessions: string[],
    watch: Watched | null = null,
    own: ToHold | null = null,
  ): Promise<void> {
    await this.change((f) => {
      const isIt = isWork(brainId, s.work, 'person');
      const taskId = ofTask ?? f.pending.find(isIt)?.taskId;
      markRead(f, brainId, s.work, sessions, 'person');
      startWatch(f, watch);
      if (own) hold(f, watch, 'person', own);
      rememberTaught(f, brainId, taskId, stage(f, brainId, s));
    });
  }

  /**
   * Puts what a weekly look proposes aside for a person's look, under one entry per week, without what waits already,
   * from any week or work, and what a person left out before; how many were added.
   */
  async stageReflect(
    brainId: string,
    { work, title, ways }: Omit<ToStage, 'from'>,
  ): Promise<number> {
    let added = 0;
    await this.change((f) => {
      const waiting = f.staged[brainId] ?? [];
      const had = new Set<string | null>([
        ...(f.leftOut[brainId] ?? []),
        ...waiting.flatMap((s) => s.ways.map(proposalKey)),
      ]);
      const fresh = ways.filter((w) => !had.has(proposalKey(w)));
      added = fresh.length;
      const week = waiting.find((s) => s.from === 'reflect' && s.work === work);
      if (week) week.ways.push(...fresh.map((w) => ({ ...w, id: shortId() })));
      else stage(f, brainId, { work, title, from: 'reflect', ways: fresh });
    });
    return added;
  }

  /**
   * Puts a new way that Shellie's own reviewer asked for in several work items aside for a person's look: as found in the
   * review of each of them.
   */
  async stageAsked(
    brainId: string,
    {
      way,
      works,
      keys,
    }: {
      way: Omit<StagedWay, 'id'>;
      works: { work: string; title: string }[];
      keys: string[];
    },
  ): Promise<void> {
    await this.change((f) => {
      let first: string | null = null;
      for (const w of works) {
        const again = { known: first, when: '', steps: [], ends: '' };
        stage(f, brainId, {
          ...w,
          from: 'review',
          ways: [{ ...(first === null ? way : again), byReviewer: true }],
        });
        first ??= stagedKey(f.staged[brainId]?.at(-1)?.ways[0].id ?? '');
      }
      f.findings[brainId] = [...(f.findings[brainId] ?? []), ...keys].slice(
        -MAX_FINDINGS,
      );
    });
  }

  /** The findings a way was proposed from before. */
  usedFindings(brainId: string): ReadonlySet<string> {
    return new Set(this.store.value.findings[brainId]);
  }

  staged(brainId: string): Staged[] {
    return this.store.value.staged[brainId] ?? [];
  }

  /** The `when` of the newest new ways a person left out on this computer (`WAY_FIGURES.leftOut`), the newest last. */
  notWanted(brainId: string): string[] {
    return this.store.value.notWanted[brainId] ?? [];
  }

  /** What a person said of ways beside the rules of the repositories. */
  settledPairs(brainId: string): SettledPair[] {
    return this.store.value.settled[brainId] ?? [];
  }

  /** Which ways, by their words, were compared with these rules. */
  rulesLooked(brainId: string, rules: string): ReadonlySet<string> {
    const had = this.store.value.rulesLooked[brainId];
    return new Set(had?.rules === rules ? had.ways : []);
  }

  /** These were compared with these rules; what was compared with others is forgotten. */
  async lookedAtRules(
    brainId: string,
    rules: string,
    ways: readonly string[],
  ): Promise<void> {
    await this.change((f) => {
      const had = f.rulesLooked[brainId];
      const before = had?.rules === rules ? had.ways : [];
      f.rulesLooked[brainId] = {
        rules,
        ways: [...new Set([...before, ...ways])].slice(-MAX_LOOKED),
      };
    });
  }

  /** Keeps what a person said of these; of one pair the last answer. */
  async settlePairs(
    brainId: string,
    pairs: readonly SettledPair[],
  ): Promise<void> {
    if (!pairs.length) return;
    const isPair = (a: SettledPair) => (b: SettledPair) =>
      a.page === b.page &&
      a.repoId === b.repoId &&
      a.file === b.file &&
      a.rule === b.rule;
    await this.change((f) => {
      const others = (f.settled[brainId] ?? []).filter(
        (p) => !pairs.some(isPair(p)),
      );
      f.settled[brainId] = [...others, ...pairs].slice(-MAX_SETTLED);
    });
  }

  /** New ways may be proposed again for what a person left out. */
  forgetNotWanted(brainId: string): Promise<void> {
    return this.change((f) => {
      delete f.notWanted[brainId];
    });
  }

  /** What Shellie put in without a yes, the newest last. */
  byItself(brainId: string): readonly Done[] {
    return this.store.value.byItself[brainId] ?? [];
  }
  /** Keeps what was just put in without a yes. */
  didByItself(brainId: string, done: Done[]): Promise<void> {
    return this.change((f) => {
      f.byItself[brainId] = [...(f.byItself[brainId] ?? []), ...done].slice(
        -MAX_DONE,
      );
      f.unmerged[brainId] =
        (f.unmerged[brainId] ?? 0) +
        done.filter((x) => x.kind === 'new').length;
    });
  }
  /** One of them was taken back: it is not proposed again. */
  tookBack(brainId: string, done: Done): Promise<void> {
    return this.change((f) => {
      f.byItself[brainId] = (f.byItself[brainId] ?? []).filter(
        (x) => x.id !== done.id,
      );
      if (done.kind === 'new') rememberNotWanted(f, brainId, [done.when]);
      else if (done.key !== null)
        f.leftOut[brainId] = [
          ...new Set([...(f.leftOut[brainId] ?? []), done.key]),
        ].slice(-MAX_LEFT_OUT);
    });
  }
  /** How many new ways went in without a yes since they were last looked at together. */
  unmerged(brainId: string): number {
    return this.store.value.unmerged[brainId] ?? 0;
  }
  setUnmerged(brainId: string, n: number): Promise<void> {
    return this.change((f) => {
      f.unmerged[brainId] = n;
    });
  }

  /** What a task taught; null when it was not looked back at. */
  taught(brainId: string, taskId: string): TaughtRecord | null {
    return (
      this.store.value.taught.find(
        (t) => t.brainId === brainId && t.taskId === taskId,
      ) ?? null
    );
  }

  /** The task taught these things to know (`LessonStore`), which wait for a yes. */
  foundFacts(brainId: string, taskId: string, ids: string[]): Promise<void> {
    return this.change((f) => rememberTaught(f, brainId, taskId, ids, 'fact'));
  }

  /** A person answered these things to know: they are in the brain, or left out. */
  settled(brainId: string, ids: string[], went: boolean): Promise<void> {
    return this.change((f) =>
      settleTaught(f, brainId, new Set(ids), () => went),
    );
  }

  /** How many ways of this task go in, or wait for an answer, only once its work ended good. */
  heldFor(brainId: string, taskId: string): number {
    return this.store.value.held
      .filter((h) => h.brainId === brainId && h.taskId === taskId)
      .flatMap((h) => h.ways.filter((w) => w.steps.length)).length;
  }

  /** The page an accepted way became, by its `stagedKey`, since Shellie was started. */
  becamePage(key: string): string | undefined {
    return this.became.get(key);
  }

  /**
   * Takes out the ways with these ids, or all of an entry's by its id; an entry without ways goes too. `pages`: the
   * page each kept way became, by its `stagedKey`, for those still waiting that say the same. One that only says a way
   * was seen again goes with that way when it became no page. `leftOut`: those of them a person said no to; what a
   * weekly look proposed is not put aside again then, and the `when` of a new way is kept (`notWanted`). `wanted`:
   * the `when` of the new ways that were put in, which are no longer among those. `went`: the ids of all that was put in.
   */
  async clearStaged(
    brainId: string,
    ids: string[],
    pages: ReadonlyMap<string, string> = new Map(),
    leftOut: string[] = [],
    wanted: string[] = [],
    went: string[] = [],
  ): Promise<void> {
    await this.change((f) => {
      const before = stagedIds(f, brainId);
      rememberNotWanted(
        f,
        brainId,
        (f.staged[brainId] ?? []).flatMap((s) =>
          s.ways.flatMap((w) =>
            leftOut.includes(w.id) && w.known === null && !w.merge
              ? w.when
              : [],
          ),
        ),
      );
      const now = new Set(wanted.map(whenKey));
      if (now.size && f.notWanted[brainId])
        f.notWanted[brainId] = f.notWanted[brainId].filter(
          (when) => !now.has(whenKey(when)),
        );
      const no = (f.staged[brainId] ?? [])
        .filter((s) => s.from === 'reflect')
        .flatMap((s) => s.ways.filter((w) => leftOut.includes(w.id)))
        .flatMap((w) => proposalKey(w) ?? []);
      if (no.length)
        f.leftOut[brainId] = [
          ...new Set([...(f.leftOut[brainId] ?? []), ...no]),
        ].slice(-MAX_LEFT_OUT);
      const waiting = new Set<string>();
      f.staged[brainId] = (f.staged[brainId] ?? [])
        .filter((s) => !ids.includes(s.id))
        .map((s) => ({
          ...s,
          ways: s.ways.flatMap((w) => {
            if (ids.includes(w.id)) return [];
            const known = (w.known !== null && pages.get(w.known)) || w.known;
            // What it repeats was staged before it, so that is judged by now.
            if (
              !w.steps.length &&
              known?.startsWith(STAGED) &&
              !waiting.has(known)
            )
              return [];
            waiting.add(stagedKey(w.id));
            return [{ ...w, known }];
          }),
        }))
        .filter((s) => s.ways.length > 0);
      const left = new Set(stagedIds(f, brainId));
      settleTaught(
        f,
        brainId,
        new Set(before.filter((id) => !left.has(id))),
        (id) => went.includes(id),
      );
    });
    for (const [key, page] of pages) this.became.set(key, page);
  }
}
