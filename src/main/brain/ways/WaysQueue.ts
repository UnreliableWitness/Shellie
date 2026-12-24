/**
 * Which work still waits to be learned from, which sessions were read, and the ways the training found that wait for a
 * person's look: one file in Shellie's data folder, so a quit loses nothing. It names sessions by id and never holds
 * what was said in them.
 */
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { JsonFileStore } from '../../usage/JsonFileStore';
import type { LearnedWay } from './waysAnswer';

const WorkSchema = z.object({
  brainId: z.string(),
  /** `item-<id>` for a work item, else `branch-<slug>`. */
  work: z.string(),
  title: z.string(),
  from: z.enum(['finish', 'training']),
  sessions: z.array(
    z.object({ agent: z.enum(['claude', 'opencode']), id: z.string() }),
  ),
  repoIds: z.array(z.string()),
});
export type WorkToLearn = z.infer<typeof WorkSchema>;

const StagedSchema = z.object({
  id: z.string(),
  work: z.string(),
  title: z.string(),
  ways: z.array(
    z.object({
      id: z.string(),
      known: z.string().nullable(),
      title: z.string(),
      when: z.string(),
      do: z.string(),
    }),
  ),
});
/** What one piece of work showed, waiting for a person's look. */
export type Staged = z.infer<typeof StagedSchema>;

const FileSchema = z.object({
  format: z.literal(1),
  /** `failures`: how often its job failed since it was put here or got a new session. */
  pending: z.array(WorkSchema.extend({ failures: z.number() })),
  /** Work whose job failed too often: not tried again by itself, and its sessions are not read. */
  givenUp: z.array(WorkSchema),
  /** Brain id -> the ids of the sessions read for it. */
  read: z.record(z.string(), z.array(z.string())),
  /** Brain id -> what waits for a look. */
  staged: z.record(z.string(), z.array(StagedSchema)),
});
type File = z.infer<typeof FileSchema>;

/** After this many failed jobs the work is given up: each try costs tokens. */
const MAX_FAILURES = 2;

const isWork =
  (brainId: string, work: string) =>
  (w: WorkToLearn): boolean =>
    w.brainId === brainId && w.work === work;

/** These sessions of the work were read; it leaves the queue when it has no others. */
function markRead(
  f: File,
  brainId: string,
  work: string,
  sessions: string[],
): void {
  f.read[brainId] = [...new Set([...(f.read[brainId] ?? []), ...sessions])];
  const it = isWork(brainId, work);
  for (const w of f.pending.filter(it))
    w.sessions = w.sessions.filter((s) => !sessions.includes(s.id));
  f.pending = f.pending.filter((w) => !it(w) || w.sessions.length > 0);
}

/** A waiting way as the agent is given it and names it, before it has a page. */
export const stagedKey = (id: string): string => `staged:${id}`;

const shortId = (): string => randomUUID().replaceAll('-', '').slice(0, 12);

export class WaysQueue {
  private readonly store: JsonFileStore<File>;
  private loaded: Promise<void> | null = null;

  constructor(file: string) {
    this.store = new JsonFileStore<File>(file, FileSchema, () => ({
      format: 1,
      pending: [],
      givenUp: [],
      read: {},
      staged: {},
    }));
  }

  /** Reads the file, once; what is asked before that is empty. One that cannot be understood is moved aside. */
  load(): Promise<void> {
    this.loaded ??= this.store.load().then(
      () => undefined,
      (e: unknown) => {
        this.loaded = null;
        throw e;
      },
    );
    return this.loaded;
  }

  /** Every change waits for the file to be read, so it is never written over unread. */
  private async change(mutate: (f: File) => void): Promise<void> {
    await this.load();
    await this.store.update(mutate);
  }

  /**
   * Puts work in the queue, also work that was given up. The same work of a brain has its sessions joined, and what was
   * finished stays so.
   */
  add(w: WorkToLearn): Promise<void> {
    return this.change((f) => {
      const it = isWork(w.brainId, w.work);
      f.givenUp = f.givenUp.filter((g) => !it(g));
      const had = f.pending.find(it);
      if (!had) {
        f.pending.push({ ...structuredClone(w), failures: 0 });
        return;
      }
      if (w.from === 'finish') had.from = 'finish';
      for (const s of w.sessions)
        if (!had.sessions.some((x) => x.agent === s.agent && x.id === s.id)) {
          had.sessions.push({ ...s });
          had.failures = 0;
        }
      had.repoIds = [...new Set([...had.repoIds, ...w.repoIds])];
    });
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
  failed(brainId: string, work: string): Promise<void> {
    return this.change((f) => {
      const it = isWork(brainId, work);
      const w = f.pending.find(it);
      if (!w) return;
      const { failures, ...rest } = w;
      w.failures = failures + 1;
      if (w.failures < MAX_FAILURES) return;
      f.pending = f.pending.filter((p) => !it(p));
      f.givenUp.push(rest);
    });
  }

  /** These sessions of the work were read, and there is nothing to keep for a look. */
  done(brainId: string, work: string, sessions: string[]): Promise<void> {
    return this.change((f) => markRead(f, brainId, work, sessions));
  }

  wasRead(brainId: string, session: string): boolean {
    return this.store.value.read[brainId]?.includes(session) ?? false;
  }

  /**
   * Keeps the ways these sessions of the work showed for a person's look (the entry and each way get an id), and marks
   * the sessions read: one write, so a quit never leaves work staged and still to be read.
   */
  stageDone(
    brainId: string,
    s: { work: string; title: string; ways: LearnedWay[] },
    sessions: string[],
  ): Promise<void> {
    return this.change((f) => {
      markRead(f, brainId, s.work, sessions);
      if (!s.ways.length) return;
      (f.staged[brainId] ??= []).push({
        id: shortId(),
        work: s.work,
        title: s.title,
        ways: s.ways.map((w) => ({ ...w, id: shortId() })),
      });
    });
  }

  staged(brainId: string): Staged[] {
    return this.store.value.staged[brainId] ?? [];
  }

  /** Takes out the ways with these ids, or all of an entry's by its id; an entry without ways goes too. */
  clearStaged(brainId: string, ids: string[]): Promise<void> {
    return this.change((f) => {
      f.staged[brainId] = (f.staged[brainId] ?? [])
        .filter((s) => !ids.includes(s.id))
        .map((s) => ({ ...s, ways: s.ways.filter((w) => !ids.includes(w.id)) }))
        .filter((s) => s.ways.length > 0);
    });
  }
}
