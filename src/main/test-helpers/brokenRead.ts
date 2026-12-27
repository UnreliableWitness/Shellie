import type { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';

/** A `createReadStream` that gives these pieces of the file, and then cannot read on. */
export const brokenRead = (pieces: string[]): typeof createReadStream =>
  (() =>
    Readable.from(
      (async function* () {
        yield* pieces;
        // What was given is read first.
        await new Promise((r) => setTimeout(r, 5));
        throw new Error('EIO: i/o error, read');
      })(),
    )) as unknown as typeof createReadStream;
