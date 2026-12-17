import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findingKey, TIDY_KINDS, type BrainFinding } from '../../shared/brain';
import {
  countAttempt,
  EMPTY_TIDY,
  mergeTidy,
  prune,
  readTidy,
  sortFindings,
  updateTidy,
  type TidyFile,
} from './tidy';

const f = (
  kind: BrainFinding['kind'],
  page: string,
  detail = 'no frontmatter',
): BrainFinding => ({ kind, page, detail, at: '2026-12-10T10:00:00.000Z' });
const a = f('frontmatter', 'wiki/a.md');
const b = f('broken-link', 'wiki/b.md', 'x.md does not exist');
const file = (findings: TidyFile['findings']): TidyFile => ({
  version: 1,
  findings,
});

describe('sortFindings', () => {
  it('leaves alone a finding whose page or detail could be read as a command or a file to attach', () => {
    const out = sortFindings(
      [
        a,
        {
          ...f('frontmatter', 'wiki/b.md'),
          detail: 'confidence "!`id`" is not low, medium or high',
        },
        f('frontmatter', 'wiki/`x`.md'),
        {
          ...f('broken-link', 'wiki/c.md'),
          detail: '@/etc/passwd does not exist',
        },
      ],
      EMPTY_TIDY,
    );
    expect(out.fixable.map((x) => x.page)).toEqual(['wiki/a.md']);
    expect(out.setAside).toHaveLength(3);
  });

  it('never takes an ontology finding', () => {
    expect(TIDY_KINDS.has('ontology')).toBe(false);
    const out = sortFindings([f('ontology', 'wiki/a.md')], EMPTY_TIDY);
    expect(out).toEqual({ fixable: [], setAside: [] });
  });

  it('takes only the kinds a tidy fixes', () => {
    const out = sortFindings(
      [
        a,
        b,
        f('stale', 'wiki/c.md'),
        f('uncaptured', 'sources/s.md'),
        f('contradiction', 'wiki/d.md'),
        f('picture', 'sources/p.md'),
      ],
      EMPTY_TIDY,
    );
    expect(out.fixable.map((x) => x.page)).toEqual([
      'wiki/a.md',
      'wiki/b.md',
      'wiki/c.md',
    ]);
    expect(out.setAside).toEqual([]);
  });
  it('sets a finding aside after two runs left it standing, and at once when its fix was taken back', () => {
    const out = sortFindings(
      [a, b, f('stale', 'wiki/c.md')],
      file({
        [findingKey(a)]: { attempts: 2 },
        [findingKey(b)]: { attempts: 0, takenBack: true },
        [findingKey(f('stale', 'wiki/c.md'))]: { attempts: 1 },
      }),
    );
    expect(out.setAside.map((x) => x.page)).toEqual(['wiki/a.md', 'wiki/b.md']);
    expect(out.fixable.map((x) => x.page)).toEqual(['wiki/c.md']);
  });
});

describe('countAttempt', () => {
  it('counts one more run for what still stands and forgets what was fixed', () => {
    const before = file({ [findingKey(a)]: { attempts: 1 } });
    const after = countAttempt(
      before,
      [findingKey(a), findingKey(b), 'gone'],
      new Set([findingKey(a), findingKey(b)]),
    );
    expect(after.findings).toEqual({
      [findingKey(a)]: { attempts: 2 },
      [findingKey(b)]: { attempts: 1 },
    });
    expect(before.findings[findingKey(a)].attempts).toBe(1);
  });
});

describe('prune', () => {
  it('drops the findings that are gone and keeps the rest as it was', () => {
    const before = file({
      [findingKey(a)]: { attempts: 2 },
      [findingKey(b)]: { attempts: 0, takenBack: true },
    });
    expect(prune(before, new Set([findingKey(b)])).findings).toEqual({
      [findingKey(b)]: { attempts: 0, takenBack: true },
    });
    // Nothing gone: the same object, so a caller can skip the write.
    expect(prune(before, new Set([findingKey(a), findingKey(b)]))).toBe(before);
  });
});

describe('mergeTidy', () => {
  it('keeps the higher count per finding, and a take back from either side', () => {
    const out = mergeTidy(
      file({
        [findingKey(a)]: { attempts: 2 },
        [findingKey(b)]: { attempts: 0 },
      }),
      file({
        [findingKey(a)]: { attempts: 1, takenBack: true },
        other: { attempts: 1 },
      }),
    );
    expect(out.findings).toEqual({
      [findingKey(a)]: { attempts: 2, takenBack: true },
      [findingKey(b)]: { attempts: 0 },
      other: { attempts: 1 },
    });
  });
});

describe('brain/tidy.json', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-tidy-'));
    await fs.mkdir(path.join(dir, 'brain'));
  });
  afterEach(() => fs.rm(dir, { recursive: true, force: true }));

  it('reads as empty when missing or broken', async () => {
    expect(await readTidy(dir)).toEqual(EMPTY_TIDY);
    await fs.writeFile(path.join(dir, 'brain', 'tidy.json'), '{ nope');
    expect(await readTidy(dir)).toEqual(EMPTY_TIDY);
  });
  it('two changes at once both land', async () => {
    await Promise.all([
      updateTidy(dir, (t) => countAttempt(t, ['x'], new Set(['x']))),
      updateTidy(dir, (t) => countAttempt(t, ['y'], new Set(['x', 'y']))),
    ]);
    expect((await readTidy(dir)).findings).toEqual({
      x: { attempts: 1 },
      y: { attempts: 1 },
    });
  });
});
