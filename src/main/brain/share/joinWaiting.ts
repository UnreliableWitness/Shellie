/**
 * The waiting place of the brains being joined (`<userData>/brains-joining/<key>`): a preview clones the brain there
 * to read its project pages, and the join takes that clone out and moves it into `brains/` instead of cloning again.
 * Each clone belongs to the one preview that made it, by its key (`joinKey`): one join screen never removes or reads
 * another's. A screen's preview of another link removes its own clone before, the screen closing removes it, and at
 * start every clone an earlier run left is removed (nothing can ask for it any more).
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../../../shared/errors';
import { pathExists as exists, removeTree } from '../../fsRetry';

/** The folder under the data folder where the clones wait. */
export const WAITING_FOLDER = 'brains-joining';

/** A key from the window is a uuid, never a path. */
const KEY = /^[0-9a-f-]{36}$/;

export class WaitingClones {
  /** Each waiting clone by its key: what it is a clone of (the link and the brain's address) and its folder. */
  private readonly clones = new Map<string, { of: string; dir: string }>();
  /** One step at a time: a join never takes a clone being made, two asks never clone one key twice. */
  private lock: Promise<unknown> = Promise.resolve();

  /** `root`: `<userData>/brains-joining`. */
  constructor(private readonly root: string) {}

  /**
   * The waiting clone of `of` that `key` names, when it is still there; else a new one made by `make` into an empty
   * folder under a new key (the clone `key` named before, of another link or gone, is removed). A `make` that fails
   * leaves no folder.
   */
  get(
    key: string | undefined,
    of: string,
    make: (dir: string) => Promise<void>,
  ): Promise<{ key: string; dir: string }> {
    return this.locked(async () => {
      const was = key === undefined ? undefined : this.clones.get(key);
      if (key !== undefined && was?.of === of && (await exists(was.dir)))
        return { key, dir: was.dir };
      if (key !== undefined) await this.drop(key);
      await fs.mkdir(this.root, { recursive: true });
      const made = randomUUID();
      const dir = path.join(this.root, made);
      try {
        await make(dir);
      } catch (e) {
        await removeTree(dir).catch(() => undefined);
        throw e;
      }
      this.clones.set(made, { of, dir });
      return { key: made, dir };
    });
  }

  /**
   * Takes the clone `key` names out of the waiting place (the join then owns the folder: it moves or removes it);
   * null when there is none of `of` under that key.
   */
  take(key: string | undefined, of: string): Promise<string | null> {
    return this.locked(async () => {
      const was = key === undefined ? undefined : this.clones.get(key);
      if (key === undefined || !was) return null;
      this.clones.delete(key);
      if (was.of === of && (await exists(was.dir))) return was.dir;
      await removeTree(was.dir).catch(() => undefined);
      return null;
    });
  }

  /** The join screen that made the clone closed: its clone goes, and no other. */
  abandon(key: string): Promise<void> {
    return this.locked(() => this.drop(key));
  }

  /** At start: removes every clone an earlier run left (no preview of this run holds it). */
  sweep(): Promise<void> {
    return this.locked(async () => {
      const held = new Set([...this.clones.values()].map((c) => c.dir));
      const names = await fs.readdir(this.root).catch(() => [] as string[]);
      for (const name of names) {
        const dir = path.join(this.root, name);
        if (held.has(dir)) continue;
        await removeTree(dir).catch((e: unknown) =>
          console.warn(
            '[brain] an old waiting clone was not removed',
            errorMessage(e),
          ),
        );
      }
    });
  }

  private async drop(key: string): Promise<void> {
    if (!KEY.test(key)) return;
    const was = this.clones.get(key);
    this.clones.delete(key);
    if (was)
      await removeTree(was.dir).catch((e: unknown) =>
        console.warn(
          '[brain] a waiting clone was not removed',
          errorMessage(e),
        ),
      );
  }

  private locked<T>(f: () => Promise<T>): Promise<T> {
    const run = this.lock.then(f, f);
    this.lock = run.catch(() => undefined);
    return run;
  }
}
