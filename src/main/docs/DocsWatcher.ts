import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

/** In a git folder: GitDirWatcher follows what matters there. */
const GIT = /(^|\/)\.git(\/|$)/;
const IGNORED = /(^|\/)(node_modules|\.git)(\/|$)/;

/** One recursive watcher per docs target (a task's workspace worktree), shared by every open Docs tab, with changes debounced into one event. */
export class DocsWatcher {
  /** Counts every change and every start of a watcher, so no two watchers ever stand at the same number. */
  private ticks = 0;
  private readonly entries = new Map<
    string,
    {
      dir: string;
      /** `ticks` at its start or its last change, those `emit` leaves out (node_modules) included. */
      seen: number;
      w: FSWatcher;
      /** The watcher of `also`'s folder, when there is one. */
      extra: FSWatcher | null;
      count: number;
      pending: Set<string>;
      timer: NodeJS.Timeout | null;
      changed: (rel: string) => void;
    }
  >();

  constructor(
    private readonly emit: (taskId: string, paths: string[]) => void,
    private readonly debounceMs = 150,
    /** A watcher stopped by an error or stopTask while holders may still count on it. */
    private readonly onStopped: (taskId: string) => void = () => {},
  ) {}

  /**
   * False when the platform cannot watch the folder; the renderer then polls. `also`: one file outside `dir` reported
   * as the path `as` (a task folder's task.md, listed as `.shellie/task.md`); its folder is watched, so a file written
   * by rename is still seen. A folder that cannot be watched only loses that file's live refresh. A holder that
   * shares the watcher without `also` (the Changes view) and starts it first does not take that file away.
   */
  start(
    taskId: string,
    dir: string,
    also?: { file: string; as: string },
  ): boolean {
    const e = this.entries.get(taskId);
    if (e) {
      e.count++;
      if (also && !e.extra) this.watchAlso(e, also);
      return true;
    }
    let w: FSWatcher;
    try {
      w = watch(dir, { recursive: true });
    } catch {
      return false;
    }
    const entry = {
      dir,
      seen: ++this.ticks,
      w,
      extra: null as FSWatcher | null,
      count: 1,
      pending: new Set<string>(),
      timer: null as NodeJS.Timeout | null,
      changed: (rel: string) => {
        entry.pending.add(rel);
        entry.timer ??= setTimeout(() => {
          entry.timer = null;
          const paths = [...entry.pending];
          entry.pending.clear();
          this.emit(taskId, paths);
        }, this.debounceMs);
      },
    };
    const changed = entry.changed;
    w.on('change', (_ev, name) => {
      if (!name) {
        // Too much happened at once to say what (Windows).
        entry.seen = ++this.ticks;
        return;
      }
      const rel = String(name).split('\\').join('/');
      if (!GIT.test(rel)) entry.seen = ++this.ticks;
      if (IGNORED.test(rel)) return;
      changed(rel);
    });
    w.on('error', () => this.stopTask(taskId));
    if (also) this.watchAlso(entry, also);
    this.entries.set(taskId, entry);
    return true;
  }

  /** Watches `also`'s folder for an entry; a folder that cannot be watched leaves it without. */
  private watchAlso(
    entry: { extra: FSWatcher | null; changed: (rel: string) => void },
    also: { file: string; as: string },
  ): void {
    const base = path.basename(also.file);
    try {
      const extra = watch(path.dirname(also.file));
      entry.extra = extra;
      extra.on('change', (_ev, name) => {
        if (name && path.basename(String(name)) === base)
          entry.changed(also.as);
      });
      extra.on('error', () => {
        extra.close();
        if (entry.extra === extra) entry.extra = null;
      });
    } catch {
      entry.extra = null;
    }
  }

  stop(taskId: string): void {
    const e = this.entries.get(taskId);
    if (e && --e.count <= 0) this.close(taskId);
  }

  /** Stops the task's watcher whatever its count, and reports it so the holders fall back to polling. */
  stopTask(taskId: string): void {
    const prefix = `${taskId}#`;
    for (const key of this.entries.keys())
      if (key === taskId || key.startsWith(prefix))
        if (this.close(key)) this.onStopped(key);
  }

  /** Stops one target's watcher whatever its count, and reports it; other targets of the task stay. */
  stopTarget(target: string): void {
    if (this.close(target)) this.onStopped(target);
  }

  stopAll(): void {
    // oxlint-disable-next-line unicorn/no-useless-spread -- a copy: `close` deletes from the map
    for (const id of [...this.entries.keys()]) this.close(id);
  }

  private close(taskId: string): boolean {
    const e = this.entries.get(taskId);
    if (!e) return false;
    if (e.timer) clearTimeout(e.timer);
    e.w.close();
    e.extra?.close();
    this.entries.delete(taskId);
    return true;
  }

  /** Where the watcher of `dir` stands: the same number means no change since. Null when nothing watches it. */
  seen(dir: string): number | null {
    for (const e of this.entries.values()) if (e.dir === dir) return e.seen;
    return null;
  }

  active(taskId: string): boolean {
    return this.entries.has(taskId);
  }
}
