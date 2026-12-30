import { OWN_WORK_SHARE } from '../../shared/brain';
import { dayKey } from '../../shared/budget';
import { addUsed, usedOf, type Used } from '../../shared/dayLimit';
import type { DreamLimit, DreamsWith, DreamUsage } from '../../shared/dreams';
import { priceBook } from '../pricing/priceBook';
import type { OpenCodeReader } from '../budget/openCode';
import type { OpenCodeAsk } from '../budget/openCodeRemote';
import { selectRate } from '../pricing/RateTable';
import {
  eurOf,
  modelOf,
  priceEur as defaultPrice,
  type PriceEur,
} from '../pricing/requests';
import { dreamTitlePrefix } from './opencodeDream';

/** The local calendar day of `now`: its key and [since, until) in epoch ms. */
export function dayWindow(now: number): {
  day: string;
  since: number;
  until: number;
} {
  const d = new Date(now);
  const y = d.getFullYear();
  const m = d.getMonth();
  const date = d.getDate();
  return {
    day: dayKey(d),
    since: new Date(y, m, date).getTime(),
    until: new Date(y, m, date + 1).getTime(),
  };
}

/** What a project's dreams used in the local day of `now`; the tokens are counted the way the ledger counts them. */
export async function usageToday(
  reader: Pick<OpenCodeAsk, 'dreamTokens'>,
  priceEur: PriceEur,
  now: number,
  project: string,
): Promise<DreamUsage> {
  return dayUse(
    await reader.dreamTokens(...dayOf(now, project)),
    priceEur,
    now,
  );
}

/** What to ask `dreamTokens` for a project's dreams of the local day of `now`. */
const dayOf = (now: number, project: string) => {
  const w = dayWindow(now);
  return [w.since, w.until, dreamTitlePrefix(project)] as const;
};
const dayUse = (
  read: ReturnType<OpenCodeReader['dreamTokens']>,
  priceEur: PriceEur,
  now: number,
): DreamUsage => ({
  day: dayWindow(now).day,
  tokens: read.tokens,
  eur: eurOf(read.requests, priceEur),
});

/** True when no more may be spent in the window the usage was measured for. A euro limit that cannot be measured stops dreaming. */
export function overLimit(limit: DreamLimit, usage: DreamUsage): boolean {
  if (limit.kind === 'none') return false;
  if (limit.kind === 'tokens') return usage.tokens >= limit.perDay;
  return usage.eur === null || usage.eur >= limit.perDay;
}

/** Whether the model has a rate, official or the person's own; a euro limit is offered only then. */
export function hasPrice(model: string): boolean {
  return selectRate(priceBook.rates(), modelOf(model), 0, false) !== null;
}

/** A dream that starts by itself leaves the brain at least this share of its day. */
const START_SHARE = 0.5;

/**
 * The day's use and limit of the brain a project dreams for: what the brain's own runs used and what the dreams
 * of its projects did, on either agent, against one limit. OpenCode's use is read from its database; Claude Code says its own
 * (`onUsed`), kept in `reported` once a run ended and here while it runs.
 */
export function limitChecks(deps: {
  reader: Pick<OpenCodeAsk, 'dreamTokens'>;
  /** The same database read at once, for the brain's jobs, which cannot wait (`dreamsToday`). */
  readerNow: Pick<OpenCodeReader, 'dreamTokens'>;
  priceEur?: PriceEur;
  /** The brain the project dreams for; null without one. */
  dreamsWith: (project: string) => DreamsWith | null;
  /** The projects the brain is the brain of: the dreams of all of them count. */
  projectsOf: (brainId: string) => string[];
  /** What the brain's own runs used on the local day of a time, without any dream. */
  brainUsed: (brainId: string, at: number) => Used;
  /** What the project's Claude Code dreams used on a day, of the runs that ended. */
  reported: (project: string, day: string) => Used;
  now: () => number;
}) {
  const price = deps.priceEur ?? defaultPrice;
  /** What the Claude Code run under way used so far, by project: one dream runs at a time, an ask may run beside it. */
  const running = new Map<string, Used>();
  /** What the project's dreams used in a local day, `u` of it on OpenCode. */
  const withClaude = (project: string, u: DreamUsage): Used => {
    const ended = addUsed(
      { tokens: u.tokens, eur: u.eur },
      deps.reported(project, u.day),
    );
    const now = running.get(project);
    return now ? addUsed(ended, now) : ended;
  };
  const dreams = async (project: string, t: number): Promise<Used> =>
    withClaude(project, await usageToday(deps.reader, price, t, project));
  const sum = (all: Used[]): Used => all.reduce(addUsed, { tokens: 0, eur: 0 });
  /** What the dreams of all the brain's projects used in the local day of `t`. */
  const brainDreams = async (brainId: string, t: number): Promise<Used> =>
    sum(await Promise.all(deps.projectsOf(brainId).map((p) => dreams(p, t))));
  const usageAt = async (project: string, t: number): Promise<DreamUsage> => {
    const by = deps.dreamsWith(project);
    return {
      day: dayWindow(t).day,
      ...(by
        ? addUsed(
            await brainDreams(by.brainId, t),
            deps.brainUsed(by.brainId, t),
          )
        : await dreams(project, t)),
    };
  };
  const over = async (
    project: string,
    t: number,
    share: number,
  ): Promise<boolean> => {
    if (deps.dreamsWith(project) === null) return true;
    const used = await usageAt(project, t);
    // As it is set now: a person can lower it while the use is read.
    const by = deps.dreamsWith(project);
    return by === null || usedOf(by.limit, used) >= by.limit.perDay * share;
  };
  return {
    usage: (project: string): Promise<DreamUsage> =>
      usageAt(project, deps.now()),
    /** What the dreams of the brain's projects used today: its own runs count it against the same limit. */
    dreamsToday(brainId: string): Used {
      const t = deps.now();
      return sum(
        deps
          .projectsOf(brainId)
          .map((p) =>
            withClaude(
              p,
              dayUse(deps.readerNow.dreamTokens(...dayOf(t, p)), price, t),
            ),
          ),
      );
    },
    /** `dreamsToday` for who can wait. */
    dreamsTodayLater: (brainId: string): Promise<Used> =>
      brainDreams(brainId, deps.now()),
    /** For the scheduler: may a new dream of the project start now? One a person asked for may use what is left. */
    hasRoom: async (project: string, asked = false): Promise<boolean> =>
      !(await over(project, deps.now(), asked ? 1 : START_SHARE)),
    /**
     * For the runner: measured in the day the dream started in, also after midnight. One that started by itself
     * leaves the person's share of the day (`OWN_WORK_SHARE`).
     */
    overLimitFor: (
      project: string,
      startedAt: number,
      asked = false,
    ): Promise<boolean> => over(project, startedAt, asked ? 1 : OWN_WORK_SHARE),
    /** For `DreamRunnerDeps.dreamTokens`: OpenCode's. */
    tokens: async (
      project: string,
      since: number,
      until: number,
    ): Promise<number> =>
      (await deps.reader.dreamTokens(since, until, dreamTitlePrefix(project)))
        .tokens,
    /** What a Claude Code run used so far; forgotten here once it ended, when `reported` has it. */
    using(project: string, used: Used | null): void {
      if (used) running.set(project, used);
      else running.delete(project);
    },
  };
}
