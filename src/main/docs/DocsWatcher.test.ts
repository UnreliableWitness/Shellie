import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DocsWatcher } from './DocsWatcher';

/**
 * Does `write` until `cond` holds, at most 10 s: a watcher that has just started can miss a change made before it
 * really listens (FSEvents under load), so one write and a fixed wait is not enough.
 */
const writeUntil = async (write: () => unknown, cond: () => boolean) => {
  const end = Date.now() + 10_000;
  while (!cond() && Date.now() < end) {
    await write();
    for (let i = 0; i < 12 && !cond(); i++)
      await new Promise((r) => setTimeout(r, 25));
  }
};

describe('DocsWatcher', () => {
  it('debounces changes into one event with / paths and ignores node_modules', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    mkdirSync(path.join(dir, 'docs'));
    mkdirSync(path.join(dir, 'node_modules'));
    const events: { taskId: string; paths: string[] }[] = [];
    const w = new DocsWatcher(
      (taskId, paths) => events.push({ taskId, paths }),
      50,
    );
    expect(w.start('t1', dir)).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    // FSEvents may replay the folder creation first, so wait for the file itself.
    let n = 0;
    await writeUntil(
      () => {
        writeFileSync(path.join(dir, 'node_modules', 'x.md'), `${++n}`);
        writeFileSync(path.join(dir, 'docs', 'a.md'), `${n}`);
      },
      () => events.some((e) => e.paths.includes('docs/a.md')),
    );
    w.stopAll();
    expect(events[0].taskId).toBe('t1');
    expect(events.flatMap((e) => e.paths)).toContain('docs/a.md');
    expect(
      events.flatMap((e) => e.paths).some((p) => p.startsWith('node_modules')),
    ).toBe(false);
  });
  it("reports a task folder's task.md outside the worktree as its listed path when it is rewritten", async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const home = path.join(folder, 'web');
    mkdirSync(home);
    mkdirSync(path.join(folder, '.shellie'));
    const file = path.join(folder, '.shellie', 'task.md');
    writeFileSync(file, '# old');
    const events: string[][] = [];
    const w = new DocsWatcher((_t, paths) => events.push(paths), 50);
    expect(w.start('t1', home, { file, as: '.shellie/task.md' })).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    // As writeBrief writes it.
    let n = 0;
    await writeUntil(
      () => fs.writeFile(file, `# new ${++n}`, 'utf8'),
      () => events.flat().includes('.shellie/task.md'),
    );
    w.stopAll();
    expect(events.flat()).toContain('.shellie/task.md');
  });

  it('reports no other file of that folder', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const file = path.join(folder, 'task.md');
    writeFileSync(file, '# old');
    const home = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const events: string[][] = [];
    const w = new DocsWatcher((_t, paths) => events.push(paths), 10);
    w.start('t1', home, { file, as: '.shellie/task.md' });
    const { extra } = (
      w as unknown as {
        entries: Map<
          string,
          { extra: { emit(...a: unknown[]): void; close(): void } }
        >;
      }
    ).entries.get('t1')!;
    // Only what is said here, not what the system says of its own.
    extra.close();
    extra.emit('change', 'change', 'other.txt');
    extra.emit('change', 'change', 'task.md');
    await vi.waitFor(() => expect(events.flat()).toContain('.shellie/task.md'));
    w.stopAll();
    expect(events.flat().filter((p) => p.includes('other'))).toEqual([]);
  });

  it('follows task.md also when the Changes view started the shared watcher first, without it', async () => {
    const folder = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const home = path.join(folder, 'web');
    mkdirSync(home);
    mkdirSync(path.join(folder, '.shellie'));
    const file = path.join(folder, '.shellie', 'task.md');
    writeFileSync(file, '# old');
    const events: string[][] = [];
    const w = new DocsWatcher((_t, paths) => events.push(paths), 50);
    // review:watch first, then docs:watch on the same target.
    expect(w.start('t1', home)).toBe(true);
    expect(w.start('t1', home, { file, as: '.shellie/task.md' })).toBe(true);
    await new Promise((r) => setTimeout(r, 100));
    let n = 0;
    await writeUntil(
      () => fs.writeFile(file, `# new ${++n}`, 'utf8'),
      () => events.flat().includes('.shellie/task.md'),
    );
    w.stopAll();
    expect(events.flat()).toContain('.shellie/task.md');
  });

  it('stopTask stops every target of the task and no other', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const stopped: string[] = [];
    const w = new DocsWatcher(
      () => undefined,
      10,
      (id) => stopped.push(id),
    );
    w.start('t', dir);
    w.start('t#w2', dir);
    w.start('t2#w2', dir);
    w.stopTask('t');
    expect(w.active('t')).toBe(false);
    expect(w.active('t#w2')).toBe(false);
    expect(w.active('t2#w2')).toBe(true);
    expect(stopped.sort()).toEqual(['t', 't#w2']);
    w.stopAll();
  });
  it('says where the watcher of a folder stands: moved by any change but one in .git', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const w = new DocsWatcher(() => undefined, 10);
    expect(w.seen(dir)).toBeNull();
    w.start('t', dir);
    const emit = (name: string | null) =>
      (
        w as unknown as {
          entries: Map<string, { w: { emit(...a: unknown[]): void } }>;
        }
      ).entries
        .get('t')!
        .w.emit('change', 'rename', name);
    const at = () => w.seen(dir)!;
    let was = at();
    emit('.git/index.lock');
    expect(at()).toBe(was);
    // A burst Windows could not name, and a folder `emit` leaves out.
    for (const name of [null, 'node_modules/a.js', 'src\\a.ts']) {
      was = at();
      emit(name);
      expect(at()).toBeGreaterThan(was);
    }
    was = at();
    w.stop('t');
    expect(w.seen(dir)).toBeNull();
    // Started again: changes in between were not seen.
    w.start('t', dir);
    expect(at()).toBeGreaterThan(was);
    w.stopAll();
  });

  it('says what changed since a moment, and nothing when it cannot know', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const w = new DocsWatcher(() => undefined, 10);
    w.start('t', dir);
    const emit = (ev: string, name: string | null) =>
      (
        w as unknown as {
          entries: Map<string, { w: { emit(...a: unknown[]): void } }>;
        }
      ).entries
        .get('t')!
        .w.emit('change', ev, name);
    const start = w.seen(dir)!;
    expect(w.changedSince(dir, start)).toEqual([]);
    emit('rename', 'src\\a.ts');
    emit('change', 'src');
    emit('change', '.git/index');
    const later = w.seen(dir)!;
    emit('change', 'src/a.ts');
    emit('rename', 'web/node_modules/x/1.js');
    emit('rename', 'web/node_modules/x/2.js');
    expect(w.changedSince(dir, later)).toEqual([
      { path: 'src/a.ts', moved: false },
      { path: 'web/node_modules', moved: true },
    ]);
    expect(w.changedSince(dir, start)).toContainEqual({
      path: 'src/a.ts',
      moved: true,
    });
    // More than is remembered: only what came after is known.
    for (let i = 0; i < 2000; i++) emit('rename', `out/${i}`);
    expect(w.changedSince(dir, later)).toBeNull();
    const now = w.seen(dir)!;
    emit('change', 'src/a.ts');
    expect(w.changedSince(dir, now)).toHaveLength(1);
    // A burst Windows could not name.
    emit('change', null);
    expect(w.changedSince(dir, now)).toBeNull();
    expect(w.changedSince(dir, w.seen(dir)!)).toEqual([]);
    w.stopAll();
    expect(w.changedSince(dir, start)).toBeNull();
  });

  it('is reference-counted, and stopTask closes regardless', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const w = new DocsWatcher(() => undefined, 10);
    w.start('t', dir);
    w.start('t', dir);
    w.stop('t');
    expect(w.active('t')).toBe(true);
    w.stopTask('t');
    expect(w.active('t')).toBe(false);
  });

  it('reports a watcher stopped by an error or by stopTask, not one released by its holders', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const stopped: string[] = [];
    const w = new DocsWatcher(
      () => undefined,
      10,
      (id) => stopped.push(id),
    );
    w.start('a', dir);
    w.stop('a');
    expect(w.active('a')).toBe(false);
    expect(stopped).toEqual([]);
    w.start('b', dir);
    w.stopTask('b');
    expect(stopped).toEqual(['b']);
    w.start('c', dir);
    const entry = (
      w as unknown as {
        entries: Map<string, { w: { emit(e: string, x: unknown): void } }>;
      }
    ).entries.get('c')!;
    entry.w.emit('error', new Error('EMFILE'));
    expect(w.active('c')).toBe(false);
    expect(stopped).toEqual(['b', 'c']);
    w.stopTask('c');
    w.stopAll();
    expect(stopped).toEqual(['b', 'c']);
  });

  it('stopTarget closes one key, reports it and leaves other keys of the task', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'shellie-watch-'));
    const stopped: string[] = [];
    const w = new DocsWatcher(
      () => undefined,
      50,
      (t) => stopped.push(t),
    );
    w.start('t1', dir);
    w.start('t1#ws2', dir);
    w.stopTarget('t1#ws2');
    w.stopTarget('t1#ws2');
    expect(stopped).toEqual(['t1#ws2']);
    expect(w.active('t1')).toBe(true);
    expect(w.active('t1#ws2')).toBe(false);
    w.stopAll();
  });
});
