import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { emptyAudit } from '../../../shared/botAudit';
import { AuditUnreadable, createAuditStore } from './AuditStore';

let root: string;
const fileOf = (project: string) => path.join(root, project, 'audit.json');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'audit-'));
});
afterEach(() => fs.rm(root, { recursive: true, force: true }));

describe('the audit on disk', () => {
  it('is empty while there is no file, and reading makes none', async () => {
    expect(await createAuditStore(root).read('p1')).toEqual(emptyAudit());
    await expect(fs.access(fileOf('p1'))).rejects.toThrow();
  });

  it('keeps a change, per project', async () => {
    const store = createAuditStore(root);
    const out = await store.change('p1', (a) => ({ ...a, every: 'day' }));
    expect(out.every).toBe('day');
    expect((await createAuditStore(root).read('p1')).every).toBe('day');
    expect((await store.read('p2')).every).toBe('week');
  });

  it('keeps both of two changes at once', async () => {
    const store = createAuditStore(root);
    const add = (folder: string) =>
      store.change('p1', (a) => ({
        ...a,
        uncovered: [...a.uncovered, { repo: 'api', folder, files: 1 }],
      }));
    await Promise.all([add('one'), add('two')]);
    expect((await store.read('p1')).uncovered.map((u) => u.folder)).toEqual([
      'one',
      'two',
    ]);
  });

  it('goes on after a change that threw', async () => {
    const store = createAuditStore(root);
    const failed = store.change('p1', () => {
      throw new Error('no');
    });
    const next = store.change('p1', (a) => ({ ...a, round: 4 }));
    await expect(failed).rejects.toThrow('no');
    expect((await next).round).toBe(4);
  });

  const untitled = {
    id: 'a',
    severity: 'low',
    repo: 'api',
    file: 'x.ts',
    line: 1,
    wrong: 'w',
    fix: 'f',
    state: 'open',
    foundAt: '2027-03-01T12:00:00.000Z',
    seenAt: '2027-03-01T12:00:00.000Z',
  };

  it('keeps what a later Shellie added, through a change', async () => {
    const extra = {
      ...emptyAudit(),
      later: 1,
      findings: [{ ...untitled, title: 't', later: 2 }],
    };
    await fs.mkdir(path.dirname(fileOf('p1')), { recursive: true });
    await fs.writeFile(fileOf('p1'), JSON.stringify(extra));
    await createAuditStore(root).change('p1', (a) => ({ ...a, round: 1 }));
    expect(JSON.parse(await fs.readFile(fileOf('p1'), 'utf8'))).toEqual({
      ...extra,
      round: 1,
    });
  });

  it.each([
    '{',
    JSON.stringify({ ...emptyAudit(), format: 2 }),
    'null',
    '{"format":1}',
    JSON.stringify({ ...emptyAudit(), findings: [untitled] }),
  ])('leaves a file it cannot read as it was: %s', async (text) => {
    await fs.mkdir(path.dirname(fileOf('p1')), { recursive: true });
    await fs.writeFile(fileOf('p1'), text);
    const store = createAuditStore(root);
    await expect(store.read('p1')).rejects.toThrow(AuditUnreadable);
    await expect(store.change('p1', (a) => a)).rejects.toThrow(AuditUnreadable);
    expect(await fs.readFile(fileOf('p1'), 'utf8')).toBe(text);
    expect(await fs.readdir(path.dirname(fileOf('p1')))).toEqual([
      'audit.json',
    ]);
  });

  it('says so of a folder in its place, and of its own folder that is a file', async () => {
    await fs.mkdir(fileOf('p1'), { recursive: true });
    await fs.writeFile(path.join(root, 'p2'), '');
    const store = createAuditStore(root);
    for (const project of ['p1', 'p2']) {
      const error = await store.read(project).catch((e: unknown) => e);
      if (process.platform === 'win32' && project === 'p2') continue;
      expect(error).toBeInstanceOf(AuditUnreadable);
      expect((error as AuditUnreadable).file).toBe(fileOf(project));
    }
  });

  // Windows has no such modes, and root reads everything.
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'says so of a file it may not read, and leaves it',
    async () => {
      await fs.mkdir(path.dirname(fileOf('p1')), { recursive: true });
      const text = JSON.stringify(emptyAudit());
      await fs.writeFile(fileOf('p1'), text);
      await fs.chmod(fileOf('p1'), 0);
      const store = createAuditStore(root, async () => undefined);
      await expect(store.read('p1')).rejects.toThrow(AuditUnreadable);
      await expect(store.change('p1', (a) => a)).rejects.toThrow(
        AuditUnreadable,
      );
      await fs.chmod(fileOf('p1'), 0o600);
      expect(await fs.readFile(fileOf('p1'), 'utf8')).toBe(text);
    },
  );

  it('writes nothing that it could not read again', async () => {
    const store = createAuditStore(root);
    const bad = (a: object) => ({ ...a, round: 'two' }) as never;
    await expect(store.change('p1', bad)).rejects.toThrow('does not fit');
    await expect(fs.access(fileOf('p1'))).rejects.toThrow();
    await store.change('p1', (a) => ({ ...a, round: 3 }));
    const text = await fs.readFile(fileOf('p1'), 'utf8');
    await expect(store.change('p1', bad)).rejects.toThrow('does not fit');
    expect(await fs.readFile(fileOf('p1'), 'utf8')).toBe(text);
    // The next change is not held by it.
    expect((await store.change('p1', (a) => a)).round).toBe(3);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'waits for a file that another program holds for a moment',
    async () => {
      await createAuditStore(root).change('p1', (a) => ({ ...a, round: 3 }));
      await fs.chmod(fileOf('p1'), 0);
      let waits = 0;
      const store = createAuditStore(root, async () => {
        waits += 1;
        if (waits === 2) await fs.chmod(fileOf('p1'), 0o600);
      });
      expect((await store.read('p1')).round).toBe(3);
      expect(waits).toBe(2);
    },
  );

  it.each(['', '..', '../x', 'a/b', 'a\\b'])(
    'refuses the project id %j',
    async (project) => {
      const store = createAuditStore(root);
      await expect(store.read(project)).rejects.toThrow('project');
      await expect(store.change(project, (a) => a)).rejects.toThrow('project');
    },
  );
});
