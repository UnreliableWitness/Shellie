/**
 * Reading the marker of a folder OneDrive may still have in the cloud: opening it downloads it, which hangs without a
 * network and cannot be stopped. So each wait has a limit, a file is never opened twice at once, and the reads that hang
 * never take all of Node's file threads.
 */
import path from 'node:path';
import { withTimeout } from '../../../async';
import { readMarker, type SharedFolderInfo } from './layout';

/** Reads open at once, hung ones included: Node has four threads for files, and the app needs one left. */
export const MARKER_READS = 3;
/** How long a sync, share, join and take-over wait for a marker. */
export const MARKER_MS = 30_000;

/** The folder's files are not on this computer yet: that says nothing of what is in them. */
export class NotHereYetError extends Error {
  constructor(cause?: unknown) {
    super(
      'OneDrive has not brought the files of this folder to this computer yet. Check that OneDrive is running and online, and try again when it has.',
      { cause },
    );
    this.name = 'NotHereYetError';
  }
}

/**
 * What a failed read or listing means: the system's own errors have a `code` (a cloud-only file while OneDrive is
 * offline), and then the files are not here yet; anything else (damaged, too new) was read, and is passed on.
 */
export const notHereYet = (e: unknown): never => {
  if (typeof (e as { code?: unknown } | null)?.code === 'string')
    throw new NotHereYetError(e);
  throw e;
};

type Read = typeof readMarker;
const SLOW = Symbol('slow');

/** One for the whole app: it knows which reads are still under way. */
export class MarkerReads {
  private readonly under = new Map<string, ReturnType<Read>>();
  private readonly queue: (() => void)[] = [];
  private open = 0;

  constructor(private readonly readFile: Read = readMarker) {}

  /** The folder's marker as `readMarker` gives it; rejects with `NotHereYetError` when it cannot be read now, or after `ms`, the read
   * going on. */
  async read(folder: string, ms: number): Promise<SharedFolderInfo | null> {
    const key = path.resolve(folder);
    let reading = this.under.get(key);
    if (!reading) {
      reading = this.inTurn(() => this.readFile(folder))
        .catch(notHereYet)
        .finally(() => this.under.delete(key));
      // one that fails when nobody waits any more
      reading.catch(() => undefined);
      this.under.set(key, reading);
    }
    const r = await withTimeout<SharedFolderInfo | null | typeof SLOW>(
      reading,
      ms,
      () => SLOW,
    );
    if (r === SLOW) throw new NotHereYetError();
    return r;
  }

  private async inTurn<T>(fn: () => Promise<T>): Promise<T> {
    // a turn is handed over, never given back, so nobody gets in between
    if (this.open >= MARKER_READS)
      await new Promise<void>((resolve) => this.queue.push(resolve));
    else this.open++;
    try {
      return await fn();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.open--;
    }
  }
}
