import { watch, type FSWatcher } from 'node:fs';
import path from 'node:path';

/** In a git folder: GitDirWatcher follows what matters there. */
const GIT = /(^|\/)\.git(\/|$)/;
const IGNORED = /(^|\/)(node_modules|\.git)(\/|$)/;
/** Changed paths remembered per watcher; past it they are forgotten, and nothing is said about the time before. */
const MAX_PATHS = 2000;

/** A path that changed. `moved`: made, removed or renamed (a rename moves a whole folder in one event). */
export type ChangedPath = { path: string; moved: boolean };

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
      /** Per path, the `ticks` of its last change and of the last time it was made, removed or renamed (0: not seen). */
      paths: Map<string, { at: number; movedAt: number }>;
      /** The tick from which on `paths` has everything. */
      pathsFrom: number;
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
    const started = ++this.ticks;
    const entry = {
      dir,
      seen: started,
      paths: new Map<string, { at: number; movedAt: number }>(),
      pathsFrom: started,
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
    w.on('change', (ev, name) => {
      if (!name) {
        // Too much happened at once to say what (Windows).
        entry.seen = ++this.ticks;
        entry.paths.clear();
        entry.pathsFrom = entry.seen;
        return;
      }
      const rel = String(name).split('\\').join('/');
      if (!GIT.test(rel)) {
        entry.seen = ++this.ticks;
        if (entry.paths.size >= MAX_PATHS) {
          entry.paths.clear();
          entry.pathsFrom = entry.seen - 1;
        }
        // An install changes thousands of files in there: one path stands for them.
        const under = /^(.*?\/)?node_modules(?=\/)/.exec(rel)?.[0] ?? rel;
        const had = entry.paths.get(under)?.movedAt ?? 0;
        entry.paths.set(under, {
          at: entry.seen,
          // For the folder that stands for them it is not known what happened in it.
          movedAt: ev === 'rename' || under !== rel ? entry.seen : had,
        });
      }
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

  /**
   * What changed in `dir` after `since` (a number `seen` gave), outside `.git`; a change in node_modules is that folder.
   * Null when that is not known: nothing watches it, or too much happened.
   */
  changedSince(dir: string, since: number): ChangedPath[] | null {
    for (const e of this.entries.values())
      if (e.dir === dir)
        return since < e.pathsFrom
          ? null
          : [...e.paths]
              .filter(([, c]) => c.at > since)
              .map(([p, c]) => ({ path: p, moved: c.movedAt > since }));
    return null;
  }

  active(taskId: string): boolean {
    return this.entries.has(taskId);
  }
}
