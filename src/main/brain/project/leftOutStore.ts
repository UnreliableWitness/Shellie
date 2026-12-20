/**
 * The repositories a person left out of a brain's project on this computer, by brain and by the repository's identity
 * (`remoteIdentity`), so another clone of the same repository stays left out. Kept in the data folder
 * (`project-left-out.json`), never in the brain: a colleague's computer still proposes and fetches them. The Project
 * view and the join both use it; the window's own list from before (localStorage) is taken in on its first read.
 */
import fs from 'node:fs/promises';
import { z } from 'zod';
import { errorMessage } from '../../../shared/errors';
import { writeJsonAtomic } from '../../fsRetry';

export const LEFT_OUT_FILE = 'project-left-out.json';

const FileSchema = z.object({
  brains: z.record(z.string(), z.array(z.string())).default({}),
});

const sorted = (ids: Iterable<string>) => [...new Set(ids)].sort();

export class LeftOutStore {
  private brains: Record<string, string[]> | null = null;
  /** Reads and writes one at a time, in the order asked. */
  private lock: Promise<unknown> = Promise.resolve();

  constructor(private readonly file: string) {}

  /**
   * The identities left out of the brain here. `fromWindow`: what the window kept before this store existed; taken in
   * only when the store has nothing for the brain yet.
   */
  get(brainId: string, fromWindow?: readonly string[]): Promise<string[]> {
    return this.locked(async (brains) => {
      if (!(brainId in brains) && fromWindow?.length) {
        brains[brainId] = sorted(fromWindow);
        await this.save(brains);
      }
      return [...(brains[brainId] ?? [])];
    });
  }

  /** Leaves a repository out (`out`) or proposes it again; the list as it is now. */
  set(brainId: string, identity: string, out: boolean): Promise<string[]> {
    return this.locked(async (brains) => {
      const ids = new Set(brains[brainId] ?? []);
      if (out) ids.add(identity);
      else ids.delete(identity);
      brains[brainId] = sorted(ids);
      await this.save(brains);
      return [...brains[brainId]];
    });
  }

  /** Leaves these repositories out of the brain as well (a join's unticked rows). */
  add(brainId: string, identities: readonly string[]): Promise<void> {
    return this.locked(async (brains) => {
      if (!identities.length) return;
      brains[brainId] = sorted([...(brains[brainId] ?? []), ...identities]);
      await this.save(brains);
    });
  }

  /** The brain is gone: its list goes too. */
  remove(brainId: string): Promise<void> {
    return this.locked(async (brains) => {
      if (!(brainId in brains)) return;
      delete brains[brainId];
      await this.save(brains);
    });
  }

  private async load(): Promise<Record<string, string[]>> {
    if (this.brains) return this.brains;
    let text: string | null;
    try {
      text = await fs.readFile(this.file, 'utf8');
    } catch {
      text = null;
    }
    try {
      this.brains =
        text === null ? {} : FileSchema.parse(JSON.parse(text)).brains;
    } catch (e) {
      console.warn(
        `[brain] the left-out list could not be read; it starts empty (${errorMessage(e)})`,
      );
      this.brains = {};
    }
    return this.brains;
  }

  private save(brains: Record<string, string[]>): Promise<void> {
    return writeJsonAtomic(this.file, { brains });
  }

  private locked<T>(
    f: (brains: Record<string, string[]>) => Promise<T>,
  ): Promise<T> {
    const run = this.lock.then(async () => f(await this.load()));
    this.lock = run.catch(() => undefined);
    return run;
  }
}
