import {
  ASKED_KEPT,
  askedOfYou,
  changeAsked,
  openAsked,
} from '../../../shared/botAsked';
import {
  backAsWas,
  BUILD_LIMITS,
  goOn,
  handedBack,
  holdsLane,
  isEnded,
  personHas,
  type Build,
  type Steer,
} from '../../../shared/botBuild';
import {
  BUILD_REFUSALS,
  YOU_HAVE_IT,
  YOU_STOPPED,
} from '../../../shared/buildView';
import { errorMessage } from '../../../shared/errors';
import { clip } from '../../../shared/text';
import { isUnsettled } from './handOver';
import { countSteered } from './implementTelemetry';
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
const NO_TASK = 'There is no task to take over. Let go of the item.';
const LANE_TAKEN =
  'Another build is going on this computer. Hand it back when that is done.';
const NO_ANSWER =
  'Shellie cannot read the work item now. Try again in a while.';
const PULLS_NO_ANSWER =
  'Shellie cannot read the pull request now. Try again in a while.';
const PULLS_ENDED =
  'Its pull request was merged or closed, so there is nothing to hand back. You can keep it.';

/** The builder's last session, for the tab that goes on with it. */
const lastSession = (b: Build): string | null =>
  b.rounds.findLast((r) => r.session)?.session ?? null;

/** What a person does with a build as they give it back. */
export type HandBack = {
  /** What they wrote for the bot. */
  note: string | null;
  /** Looks whether somebody wrote in the bot's conversation since the take over; null when that cannot be told. */
  wrote: () => Promise<boolean | null>;
  /** Ends the agent in that conversation, and resolves once its process is gone. */
  closeTabs: () => Promise<void>;
};

/** What a person can do with a build. Each reads the build afresh, and two for one build wait for each other. */
export function createLaneActs(core: LaneCore) {
  const { deps: d, alone, end, stop, taskOf } = core;
  const { builds } = d;

  const nowAt = () => new Date(d.now()).toISOString();

  /**
   * Runs `fn` on the build with its agent stopped; a build that is over, or was never one, is refused. `refuses` says
   * no before the agent is stopped for nothing.
   */
  const on = <T>(
    id: string,
    fn: (b: Build) => Promise<T>,
    refuses: (b: Build) => string | null = () => null,
  ): Promise<T | { ok: false; reason: string }> =>
    alone(id, async () => {
      const at = builds.get(id);
      const why = at && refuses(at);
      if (why) return no(why);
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
      endedAt: nowAt(),
    });

  /** Says no to what is only for a build that the bot has. */
  const ifPersons = (b: Build): string | null =>
    personHas(b) ? BUILD_REFUSALS.has : null;

  /**
   * Makes the item the build's to go on with, for one that is handed back. `back` puts the item as it was, for when the
   * build does not go on after all.
   */
  const itemFor = async (
    b: Build,
  ): Promise<
    { ok: true; back: () => Promise<void> } | { ok: false; reason: string }
  > => {
    const nothing = async () => undefined;
    // One that changes its open pull request holds no item any more.
    if (openAsked(b)) {
      const at = d.connected(b.project) ? d.askedPulls(b.project) : null;
      if (!at) return no(PULLS_NO_ANSWER);
      const read = await Promise.all(
        b.pulls.map((p) => at.pulls.asks(at.place, p.repositoryId, p.id)),
      ).catch(() => null);
      if (!read) return no(PULLS_NO_ANSWER);
      return read.every((p) => p.status === 'active')
        ? { ok: true, back: nothing }
        : no(PULLS_ENDED);
    }
    try {
      const item = await d.item(b.project);
      if (b.state !== 'stuck') {
        const held = await isHeld(item, b);
        return held.held ? { ok: true, back: nothing } : no(held.reason);
      }
      const back = async () => void (await end(b, 'stuck'));
      await core.quiet();
      const took = await takeAgain(item, b);
      if (took.ok) return { ok: true, back };
      // Not known whether the tracker wrote it.
      if (!took.lost) await back();
      return no(took.reason);
    } catch (e) {
      console.warn('[builds] an item was not read', errorMessage(e));
      return no(NO_ANSWER);
    }
  };

  /** Without the connection the act is done here all the same, and the person hears what is not. */
  const noteOf = (b: Build): { note?: string } =>
    b.practising || d.connected(b.project) ? {} : { note: NOT_SAID };

  return {
    /** The build is the person's for a while, and so is the bot's conversation. Asked again, it changes nothing. */
    takeOver: (
      id: string,
    ): Promise<
      | { ok: true; taskId: string; session: string | null }
      | { ok: false; reason: string }
    > =>
      on(
        id,
        async (b) => {
          const task = taskOf(b);
          if (!task || b.state === 'failed') return no(NO_TASK);
          const taken = {
            ok: true as const,
            taskId: task.id,
            session: lastSession(b),
          };
          if (personHas(b)) return taken;
          const holds = holdsLane(b);
          const was = {
            state: b.state === 'stuck' ? b.state : ('ready' as const),
            waitsFor: b.waitsFor,
            reason: b.reason,
          };
          const from = nowAt();
          const left = await d.steps.tidy.left(b, new AbortController().signal);
          const kept = await builds.save({
            ...b,
            ...(holds && {
              state: 'waiting',
              waitsFor: 'person',
              reason: YOU_HAVE_IT,
            }),
            steers: [
              ...(b.steers ?? []),
              {
                from,
                until: null,
                // One that a crash left as running was cut off.
                was: holds
                  ? {
                      ...was,
                      state: 'waiting',
                      ...(b.state === 'running' && { waitsFor: 'restart' }),
                    }
                  : was,
                left,
                note: null,
                commits: [],
                files: [],
                changed: false,
                told: false,
                refused: null,
                direction: null,
              },
            ],
          });
          const now = personHas(kept);
          if (now) countSteered(d, b, now, 'taken');
          return taken;
        },
        // Before the first round there is no conversation, and the tests before the change need untouched code.
        (b) =>
          holdsLane(b) && b.step === 'task' ? BUILD_REFUSALS.making : null,
      ),

    /** Remembers a terminal that was opened for a person who has the build: Hand back closes it. */
    tabOpened: (
      id: string,
      tab: NonNullable<Steer['tabs']>[number],
    ): Promise<void> =>
      alone(id, async () => {
        const b = builds.get(id);
        if (!b || !personHas(b)) return;
        await builds.save({
          ...b,
          steers: b.steers?.map((s) =>
            s.until === null
              ? {
                  ...s,
                  tabs: [...(s.tabs ?? []).filter((t) => t.id !== tab.id), tab],
                }
              : s,
          ),
        });
      }),

    /**
     * The bot goes on with a build that a person had, by what they said and changed. `asWas`: that is nothing, so it is
     * again what it was. When it is refused the person still has it.
     */
    handBack: (
      id: string,
      o: HandBack,
    ): Promise<{ ok: true; asWas: boolean } | { ok: false; reason: string }> =>
      alone(id, async () => {
        const b = builds.get(id);
        const has = b && personHas(b);
        if (!b || !has) return no(BUILD_REFUSALS.notYours);
        const look = () =>
          d.steps.since(b, has.left, new AbortController().signal);
        const note = clip(o.note?.trim() ?? '', BUILD_LIMITS.note) || null;
        let back = async () => {};
        let free = () => {};
        /** Its agent may have worked until it was gone, so this is what counts. */
        const closed = async () => {
          await o.closeTabs();
          const did = await look();
          if (did.problem !== null) throw new Error(did.problem);
          return did;
        };
        try {
          const first = await look();
          if (first.problem !== null) return no(first.problem);
          let did: Awaited<ReturnType<typeof closed>> | null = null;
          if (first.same && note === null && (await o.wrote()) === false) {
            // A stuck one does not hold its item.
            const isLoose = b.state === 'stuck' && !openAsked(b);
            const item = isLoose ? null : await itemFor(b);
            if (item && !item.ok) return item;
            did = await closed();
            if (did.same && (await o.wrote()) === false) {
              await builds.save(backAsWas(b, nowAt()));
              countSteered(d, b, has, 'as-was');
              // After a restart nothing else knows that its item may not say yet that it is stuck.
              if (isLoose) core.doubt(b.project);
              if (holdsLane(b)) core.proceed(id);
              return { ok: true as const, asWas: true };
            }
            // Something was said or changed until the tab was gone: the bot has to hear of it after all.
          }
          if (!holdsLane(b)) {
            // It would take the lane and the item, and then stand still with them.
            if ((await d.blocked(b))?.wait === 'practising')
              return no(PRACTISES);
            const lane = core.reserve(id);
            if (!lane) return no(LANE_TAKEN);
            free = lane;
          }
          const item = await itemFor(b);
          if (!item.ok) return item;
          back = item.back;
          const { commits, files, same } = did ?? (await closed());
          await builds.handBack(id, (now) =>
            handedBack(
              now,
              {
                note,
                commits: commits.slice(0, BUILD_LIMITS.steered),
                files: files.slice(0, BUILD_LIMITS.steered),
                changed: !same,
              },
              nowAt(),
            ),
          );
          countSteered(d, b, has, 'back');
        } catch (e) {
          await back();
          return no(errorMessage(e));
        } finally {
          free();
        }
        await core.forget(id);
        core.askedAgain(id);
        core.proceed(id);
        return { ok: true as const, asWas: false };
      }),

    /** The task is the person's from here on. `session`: the builder's last one, for the tab that goes on with it. */
    keep: (
      id: string,
    ): Promise<
      | { ok: true; taskId: string; session: string | null; note?: string }
      | { ok: false; reason: string }
    > => {
      const had = (b: Build | null) => (b && personHas(b)?.from) ?? null;
      const pressed = had(builds.get(id));
      return on(
        id,
        async (b) => {
          const task = taskOf(b);
          if (!task || b.state === 'failed') return no(NO_TASK);
          const session = lastSession(b);
          const has = personHas(b);
          if (openAsked(b)) {
            await core.askedToPerson(b, ASKED_KEPT);
            if (has) countSteered(d, b, has, 'kept');
            return { ok: true as const, taskId: task.id, session };
          }
          const kept = await over(
            { ...b, ...(await countUsed(d, b, task)) },
            'taken-over',
            'A person took it over.',
          );
          if (has) countSteered(d, b, has, 'kept');
          await end({ ...kept, taskId: task.id }, 'takenOver');
          return {
            ok: true as const,
            taskId: task.id,
            session,
            ...noteOf(kept),
          };
        },
        // It was handed back while this press waited.
        (b) =>
          pressed !== null && had(b) !== pressed && !isEnded(b)
            ? BUILD_REFUSALS.notYours
            : null,
      );
    },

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
      on(
        id,
        async (b) => {
          if (holdsLane(b)) return no('This build is going already.');
          if (openAsked(b)) return no('Its pull requests are open already.');
          const free = core.reserve(id);
          if (!free) return no('Another build is going on this computer.');
          try {
            // It would take the item again, and then stand still with it.
            if ((await d.blocked(b))?.wait === 'practising')
              return no(PRACTISES);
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
          } finally {
            free();
          }
          await core.forget(id);
          core.proceed(id);
          return { ok: true as const };
        },
        ifPersons,
      ),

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
      on(
        id,
        async (b) => {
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
        },
        ifPersons,
      ),

    /** The person put right what a waiting build waited for. */
    goOn: (id: string): Promise<Acted> =>
      on(
        id,
        async (b) => {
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
        },
        ifPersons,
      ),

    /** Opens the pull requests of a build that is ready, or links those that are there. */
    openPulls: (id: string): Promise<OpenedPulls> =>
      alone(id, async () => {
        const b = builds.get(id);
        if (!b || isUnsettled(b)) return no(GONE);
        // The second of two presses gets what the first one opened.
        if (b.state === 'opened') return { ok: true as const, pulls: b.pulls };
        if (personHas(b)) return no(BUILD_REFUSALS.has);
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
