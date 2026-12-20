/** What follows a sync of a folder brain that worked: the shared facts, lost jobs run again, notes and sources captured. */
import { errorMessage } from '../../../../shared/errors';
import { captureNotes, copySharedFacts, pickUpUncaptured } from '../afterSync';
import type { FolderBrain } from './changeFiles';
import type { SyncResult } from './exchange';
import type { FolderSyncDeps } from './FolderSync';
import { ownNotes } from './notes';
import type { Redo } from './redo';

export class FollowUp {
  /** Per brain, when (milliseconds) each uncaptured source was first seen here. */
  private readonly firstSeen = new Map<string, Map<string, number>>();

  constructor(
    private readonly d: FolderSyncDeps,
    private readonly redo: Redo,
    private readonly now: () => Date,
  ) {}

  /**
   * `from`: HEAD before the sync. Returns how many lost jobs were left, and whether every step worked: one that fails
   * never hides the sync or the other steps.
   */
  async run(
    id: string,
    b: FolderBrain,
    from: string,
    r: SyncResult,
  ): Promise<{ left: number; ok: boolean }> {
    const out = { left: 0, ok: true };
    const step = (what: string, fn: () => Promise<void>) =>
      fn().catch((e: unknown) => {
        out.ok = false;
        console.error(`[brain] ${what}`, errorMessage(e));
      });
    await step('shared facts', () => copySharedFacts(this.d, id, b.dir));
    await step('lost jobs', async () => {
      out.left = await this.redo.start(id, b.dir, r.losses);
    });
    const { line } = r;
    const me = this.d.installId;
    if (r.moved && line && me)
      await step('kept notes', async () =>
        captureNotes(
          this.d.runner(),
          id,
          await ownNotes(b.git, b.dir, from, line, me),
        ),
      );
    await step('uncaptured sources', () => this.pickUp(id, b.dir));
    return out;
  }

  /**
   * The keeper captures a colleague's source left uncaptured, an hour after this Shellie first saw it: a commit can
   * be days old when its file arrives, and its own machine then has the capture under way.
   */
  pickUp(id: string, dir: string): Promise<void> {
    const now = this.now();
    return pickUpUncaptured(this.d, id, dir, now, (waiting) => {
      const was = this.firstSeen.get(id);
      const seen = new Map(
        waiting.map((p) => [p, was?.get(p) ?? now.getTime()]),
      );
      this.firstSeen.set(id, seen);
      return seen;
    });
  }
}
