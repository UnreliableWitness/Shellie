import { withoutCopied } from '../look/keptOut';
import {
  ASK_LIMITS,
  ASKED_ROUNDS,
  ASKS_MAX,
  askedOfYou,
  changeAsked,
  openAsked,
  renderAnswer,
  renderAskedPerson,
  type Ask,
  type Asked,
} from '../../../shared/botAsked';
import { holdsLane, personHas, type Build } from '../../../shared/botBuild';
import { errorMessage } from '../../../shared/errors';
import { clip } from '../../../shared/text';
import type { PullsPart } from '../../trackers/Tracker';
import type { LaneCore } from './lane';
import { openPulls } from './openPulls';

const MINUTE = 60_000;
/** Between two looks at the comments of one build's pull requests. */
export const ASKED_EVERY_MS = 10 * MINUTE;
/** So long nobody wrote: a review is often more than one comment, and all of it is one round. */
export const ASKED_QUIET_MS = 10 * MINUTE;
/** A pull request that is open for longer is not looked at any more. */
const LOOKS_MS = 60 * 24 * 60 * MINUTE;
const RETRY_MS = 5 * MINUTE;
const TRIES = 3;

const TWICE = `I changed this ${ASKED_ROUNDS} times after your comments, and you asked for more. That is the most I do.`;
const CHANGED =
  'Somebody else changed the branch, so I do not know what is theirs.';

const NOT_SENT =
  'I made a change for this, but I could not get it onto the pull request.';

/** `PullsPart` on the project's tracker, with the place it is asked in. */
export type AskedPulls = {
  place: string;
  pulls: Pick<PullsPart, 'asks' | 'answer'>;
};

/** What people ask on the bot's own pull requests: it starts a round of it, and ends one that came to something. */
export function createLaneAsked(core: LaneCore, isOff: () => boolean) {
  const { deps: d, alone } = core;
  const { builds } = d;
  const notBefore = new Map<string, number>();
  const isDue = (id: string) => (notBefore.get(id) ?? 0) <= d.now();

  /** The round is over and the build is what it was before: one whose pull requests are open. */
  const close = async (
    b: Build,
    change: Partial<Asked> & Pick<Asked, 'end'>,
  ): Promise<Build> => {
    const kept = await builds.save({
      ...b,
      state: 'opened',
      step: 'pull-request',
      waitsFor: null,
      // What went wrong is for the person at this computer, not for the pull request.
      reason: change.end === 'person' ? b.reason : null,
      stuck: null,
      endedAt: new Date(d.now()).toISOString(),
      asked: changeAsked(b.asked ?? [], change),
    });
    d.event?.('bot.asked', {
      outcome: change.end ?? 'answered',
      round: b.asked?.length ?? 0,
      comments: b.asked?.at(-1)?.asks.length ?? 0,
    });
    // The folder of its agents goes; its item was done before.
    await core.end(kept, 'opened');
    return kept;
  };

  /** Posts for every ask that has none yet; what was posted is kept each time. */
  const post = async (
    b: Build,
    { place, pulls }: AskedPulls,
    textOf: (
      ask: Ask,
      i: number,
    ) => { text: string; thread: number | null } | null,
  ): Promise<Build> => {
    let kept = b;
    for (const [i, ask] of (openAsked(b)?.asks ?? []).entries()) {
      if (ask.said) continue;
      const says = textOf(ask, i);
      if (says)
        await pulls.answer(
          place,
          ask.repositoryId,
          ask.pull,
          says.thread,
          withoutCopied(says.text, b.looked?.found),
        );
      const all = kept.asked ?? [];
      const asks = all.at(-1)!.asks.with(i, { ...ask, said: true });
      kept = await builds.save({ ...kept, asked: changeAsked(all, { asks }) });
    }
    return kept;
  };

  const leave = async (b: Build, at: AskedPulls, reason: string) => {
    const told = new Set<string>();
    const kept = await post(b, at, (ask) => {
      const pull = `${ask.repositoryId} ${ask.pull}`;
      if (told.has(pull)) return null;
      told.add(pull);
      return { text: renderAskedPerson(reason), thread: null };
    });
    // Somebody works on that branch now, so the bot stays away from it.
    await close(kept, { end: 'person', reason, taken: reason === CHANGED });
  };

  const answer = async (b: Build, at: AskedPulls): Promise<void> => {
    let kept = b;
    if (b.state === 'ready') {
      const standing = await Promise.all(
        b.pulls.map((p) => at.pulls.asks(at.place, p.repositoryId, p.id)),
      );
      // A push would bring the branch of a merged one back.
      if (standing.some((s) => s.status !== 'active')) {
        await close(b, {
          end: 'person',
          reason: 'The pull request ended before the bot was done.',
          seen: true,
        });
        return;
      }
      if (!(await d.steps.unchanged(b, new AbortController().signal)))
        return leave(b, at, CHANGED);
      const done = await openPulls(core, b);
      if (!done.ok) throw new Error(done.reason);
      kept = builds.get(b.id) ?? b;
    }
    const report = kept.rounds.at(-1)?.report;
    const said = report?.result === 'done' ? report.asked : [];
    kept = await post(kept, at, (ask, i) => {
      const says = said.find((s) => s.ask === i + 1)?.says;
      return says
        ? { text: renderAnswer(ask, says), thread: ask.thread }
        : null;
    });
    await close(kept, { end: 'answered' });
  };

  /** Ends the round of a build that came to its end: pushed and answered, or left to a person. */
  const settle = (id: string): Promise<void> =>
    alone(id, async () => {
      const b = builds.get(id);
      const asked = b && openAsked(b);
      if (!b || !asked || holdsLane(b) || personHas(b)) return;
      if (!isDue(id) || isOff()) return;
      const at = d.connected(b.project) ? d.askedPulls(b.project) : null;
      if (!at) {
        notBefore.set(id, d.now() + RETRY_MS);
        return;
      }
      try {
        const why =
          asked.reason ??
          (b.state === 'stuck'
            ? (b.stuck?.question ?? b.stuck?.reason ?? 'I got stuck on it.')
            : null);
        await (why === null ? answer(b, at) : leave(b, at, why));
        notBefore.delete(id);
      } catch (e) {
        console.warn('[builds] a comment was not answered', errorMessage(e));
        const now = builds.get(id);
        const last = now && openAsked(now);
        if (!now || !last) return;
        const tries = last.tries + 1;
        notBefore.set(id, d.now() + RETRY_MS * tries);
        if (tries < TRIES)
          await builds.save({
            ...now,
            asked: changeAsked(now.asked ?? [], { tries }),
          });
        // Not even that a person is needed can be said there. Shellie says it.
        else if (last.reason !== null || now.state === 'stuck')
          await close(now, {
            end: 'person',
            reason: last.reason ?? now.stuck?.reason ?? null,
          });
        else
          await builds.save({
            ...now,
            asked: changeAsked(now.asked ?? [], {
              tries: 0,
              reason: NOT_SENT,
            }),
            reason: errorMessage(e),
          });
      }
    });

  /** What is new on the build's pull requests; null when nothing is to be done with it now. */
  const freshOf = async (b: Build, since: string): Promise<Ask[] | null> => {
    const at = d.askedPulls(b.project);
    if (!at) return null;
    const read = await Promise.all(
      b.pulls.map(async (p) => ({
        p,
        ...(await at.pulls.asks(at.place, p.repositoryId, p.id)),
      })),
    );
    if (read.some((r) => r.status !== 'active')) {
      notBefore.set(b.id, Infinity);
      if (askedOfYou(b))
        await builds.save({
          ...b,
          asked: changeAsked(b.asked ?? [], { seen: true }),
        });
      return null;
    }
    const known = new Set(
      (b.asked ?? []).flatMap((a) => a.asks.map((x) => x.id)),
    );
    const fresh = read.flatMap(({ p, asks }) =>
      asks
        .filter((a) => Date.parse(a.at) > Date.parse(since))
        .map((a) => ({ ...a, id: `${p.repositoryId} ${p.id} ${a.id}`, p }))
        .filter((a) => !known.has(a.id)),
    );
    if (fresh.length === 0) return null;
    const quietAt =
      Math.max(...fresh.map((a) => Date.parse(a.at))) + ASKED_QUIET_MS;
    if (quietAt > d.now()) {
      notBefore.set(b.id, quietAt);
      return null;
    }
    return fresh.slice(0, ASKS_MAX).map(({ p, ...a }) => ({
      id: a.id,
      repositoryId: p.repositoryId,
      pull: p.id,
      thread: a.thread,
      text: clip(a.text, ASK_LIMITS.text),
      file: a.file,
      line: a.line,
      earlier: a.earlier
        .slice(-ASK_LIMITS.earlier)
        .map((t) => clip(t, ASK_LIMITS.text)),
      said: false,
    }));
  };

  /** Looks what was asked on the pull requests of this build, and lets it go on with that. */
  const ask = async (b: Build): Promise<void> => {
    const since = d.answersSince(b.project, b.bot);
    if (since === null || b.practising || b.pulls.length === 0) return;
    if (!isDue(b.id) || !d.connected(b.project)) return;
    if (d.now() - Date.parse(b.startedAt) > LOOKS_MS) return;
    const rounds = b.asked?.length ?? 0;
    const isTaken = b.asked?.at(-1)?.taken === true;
    // It said that a person is needed: looked at only to see when the pull request ends.
    const isOver = isTaken || rounds > ASKED_ROUNDS;
    if (isOver && !askedOfYou(b)) return;
    const task = core.taskOf(b);
    if (!task || task.status === 'done') return;
    if (await d.blocked(b)) return;
    // A colleague asked, not the person at this computer.
    if (!b.person && d.budgetStops?.(b.model)) return;
    notBefore.set(b.id, d.now() + ASKED_EVERY_MS);
    const asks = await freshOf(b, since);
    if (!asks || isOver || isOff()) return;
    const isSame = await d.steps.unchanged(b, new AbortController().signal);
    const why = rounds === ASKED_ROUNDS ? TWICE : isSame ? null : CHANGED;
    await alone(b.id, async () => {
      const now = builds.get(b.id);
      if (now?.state !== 'opened' || openAsked(now)) return;
      if (why !== null) {
        const at = new Date(d.now()).toISOString();
        await builds.save({
          ...now,
          asked: [
            ...(now.asked ?? []),
            {
              at,
              asks,
              end: null,
              reason: why,
              tries: 0,
              seen: false,
              taken: false,
            },
          ],
        });
        notBefore.delete(b.id);
        return;
      }
      // Another build was faster: this one is looked at again in a minute.
      const free = core.reserve(b.id);
      if (!free) {
        notBefore.delete(b.id);
        return;
      }
      await builds.reopenAsked(b.id, asks).finally(free);
      // That was for the next look at the comments; the end of this round does not wait for it.
      notBefore.delete(b.id);
      d.event?.('bot.asked', {
        outcome: 'begun',
        round: rounds + 1,
        comments: asks.length,
      });
      core.proceed(b.id);
    });
  };

  return {
    settle,
    /** What failed before no longer counts: the end of its round does not wait for the next try. */
    again: (id: string): void => void notBefore.delete(id),
    /** The person has it from here on: the build is over, and its pull requests are as they were last pushed. */
    toPerson: (b: Build, reason: string): Promise<Build> =>
      close(b, { end: 'person', reason, seen: true, taken: true }),
    look: async (skip: (id: string) => boolean): Promise<void> => {
      for (const { id } of d.projects().flatMap((p) => builds.all(p))) {
        const b = builds.get(id);
        if (!b || skip(id) || isOff() || holdsLane(b) || personHas(b)) continue;
        // `alone` asks for another look when it ends: only for what is due, or that never stops.
        if (openAsked(b)) {
          if (isDue(id) && d.connected(b.project)) await settle(id);
        } else if (b.state === 'opened' && !core.taken())
          await ask(b).catch((e: unknown) =>
            console.warn(
              '[builds] the comments were not read',
              errorMessage(e),
            ),
          );
      }
    },
  };
}
