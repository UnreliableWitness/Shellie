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
/** How many of them a look may take: the guide asks every few seconds, and its hung reads must not starve the syncer. */
const LOOK_READS = MARKER_READS - 1;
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

/** A file being read, or waiting for its turn. */
type Under = {
  reading: ReturnType<Read>;
  /** Asked for by more than a look: it may take every place, before the looks that wait. */
  first: boolean;
  /** Starts the read; null once it did. */
  begin: (() => void) | null;
};

/** One for the whole app: it knows which reads are still under way. */
export class MarkerReads {
  private readonly under = new Map<string, Under>();
  /** Those that wait, in the order they asked. */
  private queue: Under[] = [];
  private open = 0;
  private looksOpen = 0;

  constructor(private readonly readFile: Read = readMarker) {}

  /**
   * The folder's marker as `readMarker` gives it; rejects with `NotHereYetError` when it cannot be read now, or after
   * `ms`, the read going on. `first`: for a sync, share, join or take-over, which go before the looks of a guide.
   */
  async read(
    folder: string,
    ms: number,
    o: { first?: boolean } = {},
  ): Promise<SharedFolderInfo | null> {
    const key = path.resolve(folder);
    const first = o.first ?? false;
    let under = this.under.get(key);
    if (!under) {
      under = this.ask(folder, key, first);
      this.under.set(key, under);
      this.queue.push(under);
    } else if (first && !under.first && under.begin) {
      // a look waits for the same file: it goes forward, behind others like it
      under.first = true;
      this.queue = [...this.queue.filter((u) => u !== under), under];
    }
    this.next();
    const r = await withTimeout<SharedFolderInfo | null | typeof SLOW>(
      under.reading,
      ms,
      () => SLOW,
    );
    if (r === SLOW) throw new NotHereYetError();
    return r;
  }

  /** A read that waits for `begin`. */
  private ask(folder: string, key: string, first: boolean): Under {
    let begin = () => {};
    const reading = new Promise<SharedFolderInfo | null>((resolve) => {
      // in a promise, so a reader that throws at once rejects like any other
      begin = () => resolve((async () => this.readFile(folder))());
    })
      .catch(notHereYet)
      .finally(() => {
        this.under.delete(key);
        this.open--;
        if (!u.first) this.looksOpen--;
        this.next();
      });
    // one that fails when nobody waits any more
    reading.catch(() => undefined);
    const u: Under = { reading, first, begin };
    return u;
  }

  /** Starts those whose turn it is. */
  private next(): void {
    while (this.open < MARKER_READS) {
      const u =
        this.queue.find((x) => x.first) ??
        (this.looksOpen < LOOK_READS ? this.queue[0] : undefined);
      if (!u) return;
      this.queue = this.queue.filter((x) => x !== u);
      this.open++;
      if (!u.first) this.looksOpen++;
      const begin = u.begin;
      u.begin = null;
      begin?.();
    }
  }
}
