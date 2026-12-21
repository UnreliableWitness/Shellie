import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

const IGNORED = /(^|\/)(node_modules|\.git)(\/|$)/;

/** One recursive watcher per docs target (a task's workspace worktree), shared by every open Docs tab, with changes debounced into one event. */
export class DocsWatcher {
  private readonly entries = new Map<
    string,
    {
      w: FSWatcher;
      /** The watcher of `also`'s folder, when there is one. */
      extra: FSWatcher | null;
      count: number;
      pending: Set<string>;
      timer: NodeJS.Timeout | null;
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
   * by rename is still seen. A folder that cannot be watched only loses that file's live refresh.
   */
  start(
    taskId: string,
    dir: string,
    also?: { file: string; as: string },
  ): boolean {
    const e = this.entries.get(taskId);
    if (e) {
      e.count++;
      return true;
    }
    let w: FSWatcher;
    try {
      w = watch(dir, { recursive: true });
    } catch {
      return false;
    }
    const entry = {
      w,
      extra: null as FSWatcher | null,
      count: 1,
      pending: new Set<string>(),
      timer: null as NodeJS.Timeout | null,
    };
    const changed = (rel: string) => {
      entry.pending.add(rel);
      entry.timer ??= setTimeout(() => {
        entry.timer = null;
        const paths = [...entry.pending];
        entry.pending.clear();
        this.emit(taskId, paths);
      }, this.debounceMs);
    };
    w.on('change', (_ev, name) => {
      if (!name) return;
      const rel = String(name).split('\\').join('/');
      if (IGNORED.test(rel)) return;
      changed(rel);
    });
    w.on('error', () => this.stopTask(taskId));
    if (also) {
      const base = path.basename(also.file);
      try {
        entry.extra = watch(path.dirname(also.file));
        entry.extra.on('change', (_ev, name) => {
          if (name && path.basename(String(name)) === base) changed(also.as);
        });
        entry.extra.on('error', () => {
          entry.extra?.close();
          entry.extra = null;
        });
      } catch {
        entry.extra = null;
      }
    }
    this.entries.set(taskId, entry);
    return true;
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

  active(taskId: string): boolean {
    return this.entries.has(taskId);
  }
}
