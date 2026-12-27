// src/main/review/GitDirWatcher.ts
import { existsSync, type FSWatcher, watch } from 'node:fs';
import path from 'node:path';

/** Files in a worktree's git dir that change on commit, amend, reset, checkout and staging. */
const WATCHED = new Set(['HEAD', 'index', 'ORIG_HEAD']);
/** How long a target that failed to start is answered without asking git again. */
const RETRY_MS = 30_000;

type Entry = {
  worktree: string;
  /** `ticks` at its start or its last change. */
  seen: number;
  watchers: FSWatcher[];
  count: number;
  timer: NodeJS.Timeout | null;
};

/**
 * Watches the git dir of a worktree (DocsWatcher ignores `.git`), reference-counted per target like
 * DocsWatcher, and reports changes debounced into one call per burst.
 */
export class GitDirWatcher {
  private readonly entries = new Map<string, Entry>();
  /** Counts every change and every start of a watcher, so no two watchers ever stand at the same number. */
  private ticks = 0;
  private readonly starting = new Map<string, Promise<boolean>>();
  /** When a target last failed to start: each review hold asks again, and git is not asked again before the window. */
  private readonly failed = new Map<string, number>();

  constructor(
    private readonly gitDir: (worktree: string) => Promise<string>,
    private readonly emit: (target: string) => void,
    private readonly debounceMs = 300,
    /** A target closed by a watcher error (not by stop); its holders must fall back to polling. */
    private readonly onStopped: (target: string) => void = () => {},
    /** Test seam. */
    private readonly watchFn: typeof watch = watch,
    /** Test seam. */
    private readonly now: () => number = Date.now,
  ) {}

  async start(target: string, worktree: string): Promise<boolean> {
    const e = this.entries.get(target);
    if (e) {
      e.count++;
      return true;
    }
    const pending = this.starting.get(target);
    if (pending) {
      const ok = await pending;
      const now = this.entries.get(target);
      if (ok && now) now.count++;
      return ok && Boolean(now);
    }
    // A worktree that is gone or no longer one stays so for a while: poll, without asking git on every hold (issue #712).
    const at = this.failed.get(target);
    if (at !== undefined && this.now() - at < RETRY_MS) return false;
    const p = this.open(target, worktree);
    this.starting.set(target, p);
    try {
      const ok = await p;
      if (ok) this.failed.delete(target);
      else this.failed.set(target, this.now());
      return ok;
    } finally {
      this.starting.delete(target);
    }
  }

  private async open(target: string, worktree: string): Promise<boolean> {
    let dir: string;
    try {
      dir = await this.gitDir(worktree);
    } catch {
      return false;
    }
    const entry: Entry = {
      worktree,
      seen: ++this.ticks,
      watchers: [],
      count: 1,
      timer: null,
    };
    const fire = () => {
      entry.timer ??= setTimeout(() => {
        entry.timer = null;
        this.emit(target);
      }, this.debounceMs);
    };
    const add = (folder: string, names: Set<string>) => {
      const w = this.watchFn(folder);
      w.on('change', (_ev, name) => {
        if (!name || names.has(String(name))) entry.seen = ++this.ticks;
        if (name && names.has(String(name))) fire();
      });
      w.on('error', () => {
        if (this.close(target)) this.onStopped(target);
      });
      entry.watchers.push(w);
    };
    try {
      add(dir, WATCHED);
      const logs = path.join(dir, 'logs');
      if (existsSync(logs)) add(logs, new Set(['HEAD']));
    } catch {
      for (const w of entry.watchers) w.close();
      return false;
    }
    this.entries.set(target, entry);
    return true;
  }

  /** Releases one hold. A failed start is kept: the renderer releases and holds again on every show of the review. */
  stop(target: string): void {
    const e = this.entries.get(target);
    if (e && --e.count <= 0) this.close(target);
  }

  /** Closes one target whatever its count (its DocsWatcher stopped, so the holders fall back to polling). */
  stopTarget(target: string): void {
    this.failed.delete(target);
    this.close(target);
  }

  stopTask(taskId: string): void {
    const prefix = `${taskId}#`;
    const ofTask = (key: string) => key === taskId || key.startsWith(prefix);
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: `close` deletes from the map
    for (const key of [...this.entries.keys()])
      if (ofTask(key)) this.close(key);
    for (const key of this.failed.keys())
      if (ofTask(key)) this.failed.delete(key);
  }

  stopAll(): void {
    this.failed.clear();
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: `close` deletes from the map
    for (const key of [...this.entries.keys()]) this.close(key);
  }

  /** Where the watcher of a worktree's git dir stands: the same number means no change since. Null: not watched. */
  seen(worktree: string): number | null {
    for (const e of this.entries.values())
      if (e.worktree === worktree) return e.seen;
    return null;
  }

  private close(target: string): boolean {
    const e = this.entries.get(target);
    if (!e) return false;
    if (e.timer) clearTimeout(e.timer);
    for (const w of e.watchers) w.close();
    this.entries.delete(target);
    return true;
  }
}
