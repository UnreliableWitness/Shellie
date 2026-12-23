import type { BotRun } from '../BotStore';

/**
 * One run per target across computers. Azure DevOps is the only thing the colleagues' computers share, so a claim
 * is something written there that only one computer can win. Three mechanisms sit behind this one shape:
 *
 *   work item     tags behind the item's revision, with a mark of this computer's own (`itemLock.ts`)
 *   pull request  a status per bot and pushed version; the lowest-numbered claim wins (`pr/lock.ts`)
 *   failed build  a git ref that can be made only once (`fix/lock.ts`)
 *
 * What a lock writes is its own; the run driver (`driver.ts`) only says when to claim, finish, give back or fail.
 */
export type Lock<T> = {
  /** A random wait of at most this long before the claim, so computers that look in the same second claim apart. */
  jitterMs: number;
  /**
   * Puts this computer's claim on the target; null when another computer (or a person) holds it, or it is done or
   * left alone. `takeOver`: a claim nobody finished may be taken. `posting`: the claim is for posting a try a person
   * asked for, not for a run the scheduler found. `person`: a person started the run, also on a target that failed.
   * `own`: the marks of this computer's earlier claims on it, which it need not wait for. `token`: the mark to write.
   */
  claim: (
    target: T,
    o: {
      takeOver: boolean;
      posting: boolean;
      person?: boolean;
      own?: readonly string[];
      token?: string;
    },
  ) => Promise<Held | null>;
};

/** A claim this computer holds. Every step but `done` never throws: a claim that stays is taken over in time. */
export type Held = {
  /** What the run record keeps of the claim (a work item's revision right after it). */
  record?: Partial<BotRun>;
  /** The target is finished: the done mark goes on and the claim comes off. Left out when the post sets the mark. */
  done?: () => Promise<void>;
  /**
   * Gives the claim back after a stop, or a failure that is not the target's own. `wrote`: the bot already wrote
   * something, which may have moved the target since the claim.
   */
  release: (wrote: boolean) => Promise<void>;
  /**
   * The target's own failure, the `count`th on this computer: the claim comes off, and what the lock leaves on the
   * target says how often computers may still try it.
   */
  failed: (count: number) => Promise<void>;
};
