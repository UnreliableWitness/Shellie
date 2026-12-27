import fs from 'node:fs/promises';
import { personHas, type Build } from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import type { Task } from '../../../shared/types';
import {
  discarded,
  giveBack,
  letGo,
  opened,
  stuck,
  takenOver,
  type ItemDeps,
  type ItemStart,
  type Put,
} from './item';
import type { BuildStore } from './BuildStore';
import type { BuildTeller } from './buildLive';
import type { TaskRemoval } from './laneTasks';
import { buildDir } from './steps';

const WRITES = {
  giveBack,
  /** The item only: the build is as it was before it took the item, and keeps its task. */
  release: giveBack,
  stuck,
  opened,
  takenOver,
  letGo,
  discarded,
} satisfies Record<
  string,
  (d: ItemDeps, b: Build, start: ItemStart | null) => Promise<Put>
>;
/** What is done on the item when a build ends (`item.ts`). */
export type End = keyof typeof WRITES;

type Owed = {
  build: Build;
  end: End;
  start: ItemStart | null;
  at: number;
  reason: string;
  /** The bot practises now, so it does not write this by itself. */
  silent?: true;
};

const SILENT = 'The bot is back to practising, so it writes nothing there now.';

/** Before the tracker is asked again for what an end still has to do on the item. */
const OWED_RETRY_MS = 5 * 60_000;

/** The ends of builds: on the item, and with it the bot's own task and folders. What fails is kept and tried again. */
export function createLaneEnds(d: {
  item: (project: string) => Promise<ItemDeps>;
  taskOf: (build: Build) => Task | null;
  builds: Pick<BuildStore, 'get' | 'save'>;
  removeTask: (task: Task) => Promise<TaskRemoval>;
  live?: BuildTeller;
  root: string;
  /** `LaneDeps.connected`. */
  connected: (project: string) => boolean;
  /** Whether the bot was put back to practising since: a build that is stuck then says so once it is live again. */
  isPractising: (build: Build) => Promise<boolean>;
  /** An end that failed before is done now. */
  recovered: (project: string) => void;
  changed: () => void;
  now: () => number;
}) {
  const owed = new Map<string, Owed>();
  /** What is still to be done waits until the person hands the build back or ends it. */
  const isPersons = (id: string): boolean => {
    const b = d.builds.get(id);
    return b !== null && personHas(b) !== null;
  };

  /**
   * Takes the bot's own task away when there is nothing in it; else it stays, an ordinary task of the person. What
   * cannot be done now is kept on the build (`taskLeaves`), so that it is also done after a restart.
   */
  const leave = async (b: Build): Promise<void> => {
    const keep = async (taskLeaves: true | undefined) => {
      const now = d.builds.get(b.id);
      if (now && now.taskLeaves !== taskLeaves)
        await d.builds.save({ ...now, taskLeaves });
    };
    try {
      const task = d.taskOf(b);
      if (task) await keep(true);
      if (!task || (await d.removeTask(task)) !== 'later')
        await keep(undefined);
    } catch (e) {
      console.warn('[builds] a task was not removed', errorMessage(e));
      await keep(undefined).catch(() => undefined);
    }
  };

  const settle = async (o: Omit<Owed, 'at' | 'reason'>): Promise<boolean> => {
    const { build: b, end, start } = o;
    if (end === 'stuck' && (await d.isPractising(b))) {
      owed.set(b.id, { ...o, at: d.now(), reason: SILENT, silent: true });
      d.changed();
      return false;
    }
    // Without its connection there is no item to write on any more; the task and the folders are here.
    const put: Put = !d.connected(b.project)
      ? { ok: true }
      : await (async () =>
          WRITES[end](await d.item(b.project), b, start))().catch(
          (e: unknown): Put => ({ ok: false, reason: errorMessage(e) }),
        );
    if (!put.ok && !put.lost) {
      owed.set(b.id, { ...o, at: d.now(), reason: put.reason });
      d.changed();
      return false;
    }
    if (owed.delete(b.id)) d.recovered(b.project);
    // Not before: what the start set on the item is known by the task.
    if (end === 'letGo' || end === 'giveBack') await leave(b);
    if (end !== 'stuck' && end !== 'release')
      await fs
        .rm(buildDir(d.root, b.id), { recursive: true, force: true })
        .catch(() => undefined);
    if (end === 'discarded') await d.live?.removed(b);
    d.changed();
    return true;
  };

  /** A retry that is under way is waited for, so that it cannot land after what follows. */
  let paying: Promise<unknown> = Promise.resolve();
  const pay = async (isDue: (o: Owed) => boolean): Promise<void> => {
    for (const o of Array.from(owed.values()))
      if (owed.get(o.build.id) === o && isDue(o)) {
        paying = settle(o);
        await paying;
      }
  };

  return {
    /** True when it is done, or no use any more; false when it is tried again later. */
    end: async (build: Build, end: End): Promise<boolean> => {
      await paying;
      return settle({ build, end, start: d.taskOf(build)?.itemStart ?? null });
    },
    /** Looks again whether the task of a build that is over can go (`taskLeaves`). */
    leave,
    /** Waits for a retry that is under way. */
    quiet: async (): Promise<void> => {
      await paying;
    },
    /** Tries again what is still to be done and waited long enough, but for the builds `skip` names. */
    pay: (skip: (id: string) => boolean): Promise<void> =>
      pay(
        (o) =>
          d.now() - o.at >= OWED_RETRY_MS &&
          !isPersons(o.build.id) &&
          !skip(o.build.id),
      ),
    /** The same for one project, at once: its connection is about to go. */
    payFor: async (project: string): Promise<void> => {
      await paying;
      await pay((o) => o.build.project === project && !isPersons(o.build.id));
    },
    /** A build of the project that may not say on its item yet that it is stuck, or not while a person has it. */
    silentIn: (project: string): Build | null =>
      [...owed.values()].find(
        (o) =>
          (o.silent || isPersons(o.build.id)) && o.build.project === project,
      )?.build ?? null,
    /** The build goes on again: what its last end still had to do on the item would now take it from the build. */
    forget: async (id: string): Promise<void> => {
      await paying;
      owed.delete(id);
    },
    owes: (id: string): boolean => owed.has(id),
    owesIn: (project: string): boolean =>
      [...owed.values()].some(
        (o) =>
          !o.silent && o.build.project === project && !isPersons(o.build.id),
      ),
    list: () =>
      [...owed.values()].map((o) => ({
        id: o.build.id,
        project: o.build.project,
        reason: o.reason,
      })),
  };
}
