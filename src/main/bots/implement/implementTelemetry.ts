/**
 * The Implementer's event (`docs/telemetry.md`): enums and counts only. No item, repository, bot, model, reason or any
 * text of a check ever goes in it.
 */

import type { TelemetryProps } from '../../../shared/telemetry';
import type { BotRun } from '../BotStore';

/** Sends one event; main passes the telemetry client's `event`. */
export type ImplementEvent = (name: string, props: TelemetryProps) => void;

/**
 * `bot.implement` for a check that ended: whose it was (the bot's own, live or practising, or a person's try), and
 * what it came to, or how the run ended when it came to nothing. What is not known is left out, never sent as 0.
 */
export function checkProps(run: BotRun): TelemetryProps {
  const said = run.implement;
  return {
    step: 'clear',
    mode: run.try ? 'try' : run.shadow ? 'practice' : 'live',
    outcome: said?.result ?? run.outcome,
    ...(said ? { round: said.round } : {}),
    ...(run.endedAt
      ? { ms: Date.parse(run.endedAt) - Date.parse(run.startedAt) }
      : {}),
    ...(run.tokens === null ? {} : { tokens: run.tokens }),
  };
}
