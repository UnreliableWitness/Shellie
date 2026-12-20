/**
 * The waiting place of a brain being joined (`<userData>/brains-joining/<id>`): the preview clones the brain there to
 * read its project pages, and the join moves that clone into `brains/` instead of cloning again. One clone waits at a
 * time: a preview of another link removes the one before, the person stopping removes it, and a clone left by an
 * earlier run of the app is removed at start when it is older than a day.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { errorMessage } from '../../../shared/errors';
import { pathExists as exists, removeTree } from '../../fsRetry';

/** The folder under the data folder where the clones wait. */
export const WAITING_FOLDER = 'brains-joining';
const DAY_MS = 24 * 60 * 60_000;

export class WaitingClones {
  private current: { key: string; dir: string } | null = null;
  /** One step at a time: two previews of a link never clone it twice, a join never takes a clone being made. */
  private lock: Promise<unknown> = Promise.resolve();

  /** `root`: `<userData>/brains-joining`. */
  constructor(private readonly root: string) {}

  /**
   * The waiting clone of `key` (the link and the brain's address), made by `make` into an empty new folder when there
   * is none. Another key's clone is removed first. A `make` that fails leaves no folder.
   */
  get(key: string, make: (dir: string) => Promise<void>): Promise<string> {
    return this.locked(async () => {
      if (this.current?.key === key) {
        if (await exists(this.current.dir)) return this.current.dir;
        this.current = null;
      }
      await this.drop();
      await fs.mkdir(this.root, { recursive: true });
      const dir = path.join(this.root, randomUUID());
      try {
        await make(dir);
      } catch (e) {
        await removeTree(dir).catch(() => undefined);
        throw e;
      }
      this.current = { key, dir };
      return dir;
    });
  }

  /** Takes the waiting clone of `key` away from the waiting place (the join moves it); null when there is none. */
  take(key: string): Promise<string | null> {
    return this.locked(async () => {
      if (this.current?.key !== key) return null;
      const { dir } = this.current;
      this.current = null;
      return (await exists(dir)) ? dir : null;
    });
  }

  /** The person stopped, or the join of `key` failed (then only that link's clone): the waiting clone goes. */
  abandon(key?: string): Promise<void> {
    return this.locked(async () => {
      if (key === undefined || this.current?.key === key) await this.drop();
    });
  }

  /** At start: removes the clones an earlier run left that are older than a day. */
  sweep(now: number = Date.now()): Promise<void> {
    return this.locked(async () => {
      const names = await fs.readdir(this.root).catch(() => [] as string[]);
      for (const name of names) {
        const dir = path.join(this.root, name);
        if (dir === this.current?.dir) continue;
        const at = await fs.stat(dir).then(
          (s) => s.mtimeMs,
          () => null,
        );
        if (at !== null && now - at > DAY_MS)
          await removeTree(dir).catch((e: unknown) =>
            console.warn(
              '[brain] an old waiting clone was not removed',
              errorMessage(e),
            ),
          );
      }
    });
  }

  private async drop(): Promise<void> {
    const was = this.current;
    this.current = null;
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
