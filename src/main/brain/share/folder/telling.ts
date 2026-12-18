/** What a folder brain's sync tells: the brain's `sharing` record, one `brain.sync` event and the brain's run log. */
import type { BrainSharing } from '../../../../shared/brain';
import { isFolderHome } from '../../../../shared/brainShare';
import { dayKey } from '../../../../shared/time';
import { recordRun } from '../../runRecorder';
import type { FolderSyncDeps } from './FolderSync';

export type Folder = NonNullable<BrainSharing['folder']>;
export type Outcome =
  | 'sent'
  | 'read'
  | 'idle'
  | 'held'
  | 'dirty'
  | 'noFolder'
  | 'noOneDrive'
  | 'newer'
  | 'failed';

/** When a sync began, and whether a person asked for it. */
export type Begun = { startedAt: string; byHand: boolean };

/** Told once a day while it lasts, as the same trouble comes back with every sync. */
const TROUBLE: ReadonlySet<Outcome> = new Set<Outcome>([
  'held',
  'dirty',
  'noFolder',
  'noOneDrive',
  'newer',
  'failed',
]);

export class Telling {
  /** `<id> <what>` to the local day it was last told. */
  private readonly toldOn = new Map<string, string>();

  constructor(
    private readonly d: Pick<
      FolderSyncDeps,
      'brains' | 'changed' | 'event' | 'runs' | 'oneDrive'
    >,
    private readonly now: () => Date,
  ) {}

  /** Nothing syncs without OneDrive: it says so whatever the brain itself would say. */
  async statusOf(status: 'ok' | 'pending'): Promise<BrainSharing['status']> {
    // not known counts as running: a question that failed says nothing of OneDrive
    return (await this.d.oneDrive()).running === false ? 'noOneDrive' : status;
  }

  /** Changes the brain's record, and tells the windows once, when something differs. */
  async patch(
    id: string,
    change: Partial<BrainSharing>,
    folder: Partial<Folder> = {},
  ): Promise<void> {
    const sharing = this.d.brains.get(id)?.sharing;
    if (!sharing?.folder || !isFolderHome(sharing)) return;
    const next: BrainSharing = {
      ...sharing,
      ...change,
      folder: { ...sharing.folder, ...folder },
    };
    const keys = Object.keys(next) as (keyof BrainSharing)[];
    if (
      keys.every((k) => JSON.stringify(next[k]) === JSON.stringify(sharing[k]))
    )
      return;
    await this.d.brains.patch(id, { sharing: next });
    this.d.changed(id);
  }

  /** Whether `what` was not told yet today for this brain. */
  private firstToday(id: string, what: string): boolean {
    const day = dayKey(this.now());
    const key = `${id} ${what}`;
    if (this.toldOn.get(key) === day) return false;
    this.toldOn.set(key, day);
    return true;
  }

  /** One `brain.sync` event: no names, paths or channel. */
  event(id: string, r: { outcome: Outcome; waiting: number }): void {
    if (TROUBLE.has(r.outcome) && !this.firstToday(id, r.outcome)) return;
    this.d.event?.('brain.sync', { home: 'folder', ...r });
  }

  /** A sync that sent or read, in the brain's run log. */
  ran(id: string, o: Begun, r: { sent: number; read: number }): void {
    if (!r.sent && !r.read) return;
    recordRun(this.d.runs, {
      brainId: id,
      channel: 'team',
      outcome: 'changed',
      ...o,
      counts: {
        ...(r.sent && { sent: r.sent }),
        // one time received, whatever it brought, as the git way counts it
        ...(r.read && { received: 1 }),
      },
    });
  }

  /** A failed sync in the run log, once a day, under an id of that day so a restart does not add one. */
  failed(id: string, o: Begun): void {
    if (!this.firstToday(id, 'run log')) return;
    recordRun(this.d.runs, {
      id: `team-sync-failed-${id}-${dayKey(this.now())}`,
      brainId: id,
      channel: 'team',
      outcome: 'failed',
      ...o,
      counts: {},
    });
  }
}
