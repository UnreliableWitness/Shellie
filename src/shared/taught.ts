import type { BrainAgent, BrainJob } from './brain';
import type { BrainJobReason } from './brainJobReason';

/** What holds a look back: why its last run failed, or what its next one waits for; null when nothing is known. */
export type TaughtHold =
  | BrainJobReason
  | NonNullable<BrainJob['waitsFor']>
  /** The brain's own work is held, as its skills are too old or too new for this Shellie. */
  | 'held'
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
      /** The agent's own ways, that go in once the work is accepted with no change asked. */
      held: number;
      /** Ways of a shared brain, that go in then too, or once a second task shows them. */
      waits: number;
    }
);
