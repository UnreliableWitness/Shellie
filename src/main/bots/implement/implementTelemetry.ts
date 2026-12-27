/**
 * The Implementer's events (`docs/telemetry.md`): enums and counts only. No item, repository, bot, model, reason or any
 * text of a check ever goes in it.
 */

import { isDeepStrictEqual } from 'node:util';
import {
  failedChecks,
  directionOver,
  isUnderstanding,
  owesDirection,
  mustFix,
  openTidy,
  type Build,
  type Steer,
} from '../../../shared/botBuild';
import type { TelemetryProps } from '../../../shared/telemetry';
import type { BotRun } from '../BotStore';

/** Sends one event; main passes the telemetry client's `event`. */
export type ImplementEvent = (name: string, props: TelemetryProps) => void;

/**
 * `bot.implement` for a check that ended: whose it was (the bot's own, live or practising, or a person's try), and
 * what it came to, or how the run ended when it came to nothing. What is not known is left out, never sent as 0.
 */
export function checkProps(run: BotRun): TelemetryProps {
  // Kept from just before it was said, also when saying it failed.
  const said =
    run.outcome === 'failed' || run.outcome === 'stopped'
      ? undefined
      : run.implement;
  return {
    step: 'clear',
    mode: run.try ? 'try' : run.shadow ? 'practice' : 'live',
    ...(run.wish !== undefined ? { person: true } : {}),
    outcome: said?.result ?? run.outcome,
    ...(said ? { round: said.round } : {}),
    ...(said?.ways ? { ways: said.ways.length } : {}),
    ...(run.endedAt
      ? { ms: Date.parse(run.endedAt) - Date.parse(run.startedAt) }
      : {}),
    ...(run.tokens === null ? {} : { tokens: run.tokens }),
  };
}

/** What one save of a build finished; null when it finished no step. */
function finished(
  was: Build | null,
  now: Build,
): { step: string; outcome: string } | null {
  if (!was || was.step === 'task') {
    if (now.step === 'build') return { step: 'task', outcome: 'ok' };
    return now.state === 'failed' || now.state === 'let-go'
      ? { step: 'task', outcome: now.state }
      : null;
  }
  const at = now.rounds.length - 1;
  const [a, b] = [was.rounds.at(at), now.rounds.at(at)];
  if (!a || !b) return null;
  if (now.looked && !was.looked)
    return { step: 'look', outcome: now.looked.came };
  // Not a step of its own: its time and tokens go with the building after it.
  if (directionOver(was, now)) return null;
  const looked = now.understanding;
  if (looked?.came && !was.understanding?.came)
    return { step: 'understand', outcome: looked.came };
  if (!a.report && b.report)
    return {
      step:
        isUnderstanding(now) && !owesDirection(now) ? 'understand' : 'build',
      outcome: b.report.result,
    };
  if (!a.usedUp && b.usedUp) return { step: 'build', outcome: b.usedUp };
  if (
    !b.review &&
    b.checks.length > 0 &&
    !isDeepStrictEqual(a.checks, b.checks)
  )
    return {
      step: 'check',
      outcome: failedChecks(b).length > 0 ? 'failed' : 'ok',
    };
  if (!a.review && b.review)
    return {
      step: 'review',
      outcome: mustFix(b.review).length > 0 ? 'findings' : 'ok',
    };
  return null;
}

/**
 * `bot.steered`: a person took a build over for a while (`taken`), or that time is over. `b` is the build as they had it:
 * one they keep stops practising.
 */
export function countSteered(
  d: { event?: ImplementEvent; now: () => number },
  b: Pick<Build, 'practising'>,
  s: Pick<Steer, 'from' | 'was'>,
  outcome: 'taken' | 'back' | 'as-was' | 'kept',
): void {
  try {
    d.event?.('bot.steered', {
      outcome,
      from: s.was.state === 'waiting' ? 'going' : s.was.state,
      mode: b.practising ? 'practice' : 'live',
      ...(outcome === 'taken'
        ? {}
        : { ms: Math.max(0, d.now() - Date.parse(s.from)) }),
    });
  } catch {
    /* counting never stops what a person does */
  }
}

const tokensOf = (b: Build): number =>
  b.rounds.reduce((n, r) => n + r.tokens, 0);

/**
 * `bot.implement` for each step of a build that ends, told from its saves. `ms` and `tokens` are since the step before
 * it, or since Shellie went on with the build (`begin`): what a restart cut in two is not added up.
 */
export function stepCounter(d: { event?: ImplementEvent; now: () => number }): {
  begin: (build: Build) => void;
  saved: (was: Build | null, now: Build) => void;
  opened: (build: Build, ok: boolean) => void;
} {
  let since = 0;
  let before = 0;
  const send = (b: Build, props: TelemetryProps) => {
    try {
      d.event?.('bot.implement', {
        mode: b.practising ? 'practice' : 'live',
        ...(b.person ? { person: true } : {}),
        round: b.rounds.length,
        ...props,
      });
    } catch {
      /* counting never stops a build */
    }
  };
  const begin = (b: Build) => {
    since = d.now();
    before = tokensOf(b);
  };
  return {
    begin,
    saved: (was, now) => {
      if (was && openTidy(was)) {
        // It is no step of its own here, and what it took is not the review's.
        if (!openTidy(now)) begin(now);
        return;
      }
      const step = finished(was, now);
      if (!step) return;
      send(now, {
        ...step,
        ms: Math.max(0, d.now() - since),
        tokens: Math.max(0, tokensOf(now) - before),
      });
      begin(now);
    },
    opened: (b, ok) =>
      send(b, {
        step: 'pull-request',
        outcome: ok ? 'ok' : 'failed',
        ...(b.byItself ? { byItself: true } : {}),
      }),
  };
}
