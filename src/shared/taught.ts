import type { BrainAgent, BrainJob } from './brain';
import type { BrainJobReason } from './brainJobReason';

/** What holds a look back: why its last run failed, or what its next one waits for; null when nothing is known. */
export type TaughtHold =
  | BrainJobReason
  | NonNullable<BrainJob['waitsFor']>
  | null;

/** What looking back at a finished task gave its project's brain. */
export type Taught = { brainId: string } & (
  | { state: 'looking' }
  /** It failed too often, and is not tried again. */
  | { state: 'failed' }
  | { state: 'stopped'; why: TaughtHold; agent: BrainAgent | null }
  | {
      state: 'done';
      /** Ways of working and things to know that went in, also what was taken back since. */
      ways: number;
      facts: number;
      /** How many of both wait for a person's answer. */
      asks: number;
      /** Ways that go in once the work is accepted. */
      held: number;
    }
);
