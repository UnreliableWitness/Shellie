import { goOn, holdsLane, isEnded, type Build } from '../../../shared/botBuild';
import { YOU_STOPPED } from '../../../shared/buildView';
import { errorMessage } from '../../../shared/errors';
import { isUnsettled } from './handOver';
import { giveBack, isHeld, repliesTo, stuck, takeAgain } from './item';
import type { LaneCore } from './lane';
import { openPulls, type OpenedPulls } from './openPulls';

/** How a person's action ended, with the reason in plain words when it did not go. */
export type Acted = { ok: true } | { ok: false; reason: string };

const no = (reason: string) => ({ ok: false as const, reason });
const GONE = 'This build is no longer there.';
const OVER = 'This build has ended.';

/** What a person can do with a build. Each reads the build afresh, and two for one build wait for each other. */
export function createLaneActs(core: LaneCore) {
  const { deps: d, alone, end, stop, taskOf } = core;
  const { builds } = d;

  /** Runs `fn` on the build with its agent stopped; a build that is over, or was never one, is refused. */
  const on = <T>(
    id: string,
    fn: (b: Build) => Promise<T>,
  ): Promise<T | { ok: false; reason: string }> =>
    alone(id, async () => {
      await stop('restart', id);
      const b = builds.get(id);
      if (!b || isUnsettled(b)) return no(GONE);
      if (isEnded(b)) return no(OVER);
      return fn(b).catch((e: unknown) => no(errorMessage(e)));
    });

  const over = (b: Build, state: 'taken-over' | 'let-go', reason: string) =>
    builds.save({
      ...b,
      state,
      waitsFor: null,
      reason,
      endedAt: new Date(d.now()).toISOString(),
    });

  return {
    /** The task is the person's from here on. `session`: the builder's last one, for the tab that goes on with it. */
    takeOver: (
      id: string,
    ): Promise<
      | { ok: true; taskId: string; session: string | null }
      | { ok: false; reason: string }
    > =>
      on(id, async (b) => {
        const task = taskOf(b);
        if (!task || b.state === 'failed')
          return no('There is no task to take over. Let go of the item.');
        const kept = await over(b, 'taken-over', 'A person took it over.');
        await end({ ...kept, taskId: task.id }, 'takenOver');
        const session = b.rounds.findLast((r) => r.session)?.session ?? null;
        return { ok: true as const, taskId: task.id, session };
      }),

    /**
     * The item is new again for every computer. `taskStays`: there is work in the task, so it was not removed; while
     * it is there, no bot on this computer takes the item.
     */
    letGo: (
      id: string,
    ): Promise<
      { ok: true; taskStays: boolean } | { ok: false; reason: string }
    > =>
      on(id, async (b) => {
        const kept = await over(b, 'let-go', 'A person let go of the item.');
        await end(kept, 'letGo');
        return { ok: true as const, taskStays: taskOf(b) !== null };
      }),

    /** Three new rounds, in the same task, with what was answered on the item. */
    tryAgain: (id: string): Promise<Acted> =>
      on(id, async (b) => {
        if (holdsLane(b)) return no('This build is going already.');
        if (core.taken()) return no('Another build is going on this computer.');
        await core.forget(id);
        const item = await d.item(b.project);
        const replies = b.practising ? [] : await repliesTo(item, b);
        if (b.state === 'ready') {
          // It still has its item.
          const held = await isHeld(item, b);
          if (!held.held) return no(held.reason);
        } else {
          const took = await takeAgain(item, b);
          if (!took.ok) return no(took.reason);
        }
        try {
          // A build that failed left its task when there was work in it: its setup runs again.
          const task = b.state === 'failed' ? taskOf(b) : null;
          if (task) await d.setupAgain(task);
          await builds.reopen(id, replies);
        } catch (e) {
          // Its tag is as it was before the press.
          if (b.state === 'stuck') await stuck(item, b);
          if (b.state === 'failed') await giveBack(item, b);
          return no(errorMessage(e));
        }
        core.proceed(id);
        return { ok: true as const };
      }),

    /** Ends the agent. The build keeps what it has and its place, and waits until the person says to go on. */
    stopBuild: (id: string): Promise<Acted> =>
      on(id, async (b) => {
        // It came to its end, or needs the person for a reason of its own, before the agent was gone.
        if (!holdsLane(b) || b.waitsFor === 'person')
          return { ok: true as const };
        await builds.save({
          ...b,
          state: 'waiting',
          waitsFor: 'person',
          reason: YOU_STOPPED,
        });
        return { ok: true as const };
      }),

    /** The person put right what a waiting build waited for. */
    goOn: (id: string): Promise<Acted> =>
      on(id, async (b) => {
        if (!holdsLane(b)) return no('This build does not wait.');
        // Kept as one that a restart cut off, so that it also goes on by itself after a quit.
        await builds.save({
          ...goOn(b),
          state: 'waiting',
          waitsFor: 'restart',
          reason: null,
        });
        core.proceed(id);
        return { ok: true as const };
      }),

    /** Opens the pull requests of a build that is ready, or links those that are there. */
    openPulls: (id: string): Promise<OpenedPulls> =>
      alone(id, async () => {
        const b = builds.get(id);
        if (!b || isUnsettled(b)) return no(GONE);
        // The second of two presses gets what the first one opened.
        if (b.state === 'opened') return { ok: true as const, pulls: b.pulls };
        return openPulls(core, b).catch((e: unknown) => no(errorMessage(e)));
      }),
  };
}
