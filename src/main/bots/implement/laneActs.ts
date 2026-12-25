import { askedOfYou, changeAsked, openAsked } from '../../../shared/botAsked';
import { goOn, holdsLane, isEnded, type Build } from '../../../shared/botBuild';
import { YOU_STOPPED } from '../../../shared/buildView';
import { errorMessage } from '../../../shared/errors';
import { isUnsettled } from './handOver';
import { isHeld, repliesTo, takeAgain } from './item';
import type { LaneCore } from './lane';
import { openPulls, type OpenedPulls } from './openPulls';
import { countUsed } from './used';

/** How a person's action ended, with the reason in plain words when it did not go. */
export type Acted = { ok: true } | { ok: false; reason: string };

const no = (reason: string) => ({ ok: false as const, reason });
const GONE = 'This build is no longer there.';
const OVER = 'This build has ended.';
const PRACTISES =
  'The bot is back to practising, and this build is a real one. Let the bot go live again first.';
const NOT_SAID =
  'The project’s connection is not in Shellie any more, so nothing was changed on the work item.';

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

  /** Without the connection the act is done here all the same, and the person hears what is not. */
  const noteOf = (b: Build): { note?: string } =>
    b.practising || d.connected(b.project) ? {} : { note: NOT_SAID };

  return {
    /** The task is the person's from here on. `session`: the builder's last one, for the tab that goes on with it. */
    takeOver: (
      id: string,
    ): Promise<
      | { ok: true; taskId: string; session: string | null; note?: string }
      | { ok: false; reason: string }
    > =>
      on(id, async (b) => {
        const task = taskOf(b);
        if (!task || b.state === 'failed')
          return no('There is no task to take over. Let go of the item.');
        if (openAsked(b)) {
          await core.askedToPerson(b, 'A person took it over.');
          return {
            ok: true as const,
            taskId: task.id,
            session: b.rounds.findLast((r) => r.session)?.session ?? null,
          };
        }
        const kept = await over(
          { ...b, ...(await countUsed(d, b, task)) },
          'taken-over',
          'A person took it over.',
        );
        await end({ ...kept, taskId: task.id }, 'takenOver');
        const session = b.rounds.findLast((r) => r.session)?.session ?? null;
        return {
          ok: true as const,
          taskId: task.id,
          session,
          ...noteOf(kept),
        };
      }),

    /**
     * The item is new again for every computer. `taskStays`: there is work in the task, or that cannot be told, so it
     * is the person's now; while it is there, no bot on this computer takes the item. `removedLater`: its setup still
     * runs or the tracker does not answer, and it goes by itself after that, if there is nothing in it then.
     */
    letGo: (
      id: string,
    ): Promise<
      | {
          ok: true;
          taskStays: boolean;
          removedLater: boolean;
          note?: string;
        }
      | { ok: false; reason: string }
    > =>
      on(id, async (b) => {
        if (openAsked(b)) {
          await core.askedToPerson(b, 'A person stopped it.');
          return { ok: true as const, taskStays: true, removedLater: false };
        }
        const kept = await over(b, 'let-go', 'A person let go of the item.');
        await end(kept, 'letGo');
        const isThere = taskOf(b) !== null;
        const later = core.owes(id) || builds.get(id)?.taskLeaves === true;
        return {
          ok: true as const,
          taskStays: isThere && !later,
          removedLater: isThere && later,
          ...noteOf(b),
        };
      }),

    /** Three new rounds, in the same task, with what was answered on the item. */
    tryAgain: (id: string): Promise<Acted> =>
      on(id, async (b) => {
        if (holdsLane(b)) return no('This build is going already.');
        if (openAsked(b)) return no('Its pull requests are open already.');
        if (core.taken()) return no('Another build is going on this computer.');
        // It would take the item again, and then stand still with it.
        if ((await d.blocked(b))?.wait === 'practising') return no(PRACTISES);
        // What an earlier end still has to do stays to be done until the build goes on again.
        await core.quiet();
        const item = await d.item(b.project);
        const replies = b.practising ? [] : await repliesTo(item, b);
        /** The item as it was before the press, now or when the tracker answers. */
        const back = async () => {
          if (b.state === 'stuck') await end(b, 'stuck');
          if (b.state === 'failed') await end(b, 'giveBack');
        };
        if (b.state === 'ready') {
          // It still has its item.
          const held = await isHeld(item, b);
          if (!held.held) return no(held.reason);
        } else {
          const took = await takeAgain(item, b);
          if (!took.ok) {
            // Not known whether the tracker wrote it.
            if (!took.lost) await back();
            return no(took.reason);
          }
        }
        try {
          // A build that failed left its task when there was work in it: its setup runs again.
          const task = b.state === 'failed' ? taskOf(b) : null;
          if (task) await d.setupAgain(task);
          await builds.reopen(id, replies);
        } catch (e) {
          await back();
          return no(errorMessage(e));
        }
        await core.forget(id);
        core.proceed(id);
        return { ok: true as const };
      }),

    /** A person saw that a comment on its pull requests needs them. */
    askedSeen: (id: string): Promise<Acted> =>
      alone(id, async () => {
        const b = builds.get(id);
        if (!b) return no(GONE);
        if (askedOfYou(b))
          await builds.save({
            ...b,
            asked: changeAsked(b.asked ?? [], { seen: true }),
          });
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
        d.live?.phase(b, { what: 'pulls' });
        const r = await openPulls(core, b).catch((e: unknown) =>
          no(errorMessage(e)),
        );
        d.live?.came(
          b,
          r.ok
            ? { tone: 'good' }
            : {
                text: `The pull requests were not opened: ${r.reason}`,
                tone: 'bad',
              },
        );
        return r;
      }),
  };
}
