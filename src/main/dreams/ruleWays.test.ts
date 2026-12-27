import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { WayPageRow } from '../../shared/ways';
import { pinnedWays, writeRuleWays } from './ruleWays';

const row = (over: Partial<WayPageRow>): WayPageRow => ({
  page: 'wiki/way-a.md',
  title: 'A',
  when: 'a',
  steps: [{ do: 'Do it.', needs: '', outside: false }],
  ends: '',
  state: 'pinned',
  changed: null,
  setByPerson: false,
  into: null,
  merged: [],
  loose: false,
  ...over,
});

describe('pinnedWays', () => {
  it('gives only ways a person pinned, with steps that can be read', () => {
    const ways = [
      row({}),
      row({ page: 'wiki/way-idea.md', state: null }),
      row({ page: 'wiki/way-gone.md', state: 'removed' }),
      row({ page: 'wiki/way-loose.md', loose: true }),
      row({ page: 'wiki/way-empty.md', steps: [] }),
    ];
    expect(pinnedWays(ways).map((w) => w.page)).toEqual(['wiki/way-a.md']);
  });

  it('says which rule here a person found wrong beside a way, once, and of no other repository', async () => {
    const settled = (over: object) => ({
      page: 'wiki/way-a.md',
      repoId: 'r1',
      file: 'CLAUDE.md',
      rule: 'f00d',
      answer: 'way' as const,
      ...over,
    });
    const ways = pinnedWays([row({}), row({ page: 'wiki/way-b.md' })], 'r1', [
      settled({}),
      settled({ rule: 'beef' }),
      settled({ file: 'AGENTS.md', repoId: 'r2' }),
      settled({ file: 'both.md', answer: 'both' }),
    ]);
    expect(ways.map((w) => w.against)).toEqual([
      [
        { file: 'CLAUDE.md', rule: 'f00d' },
        { file: 'CLAUDE.md', rule: 'beef' },
      ],
      undefined,
    ]);
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'shellie-ways-'));
    try {
      await writeRuleWays(dir, ways, '2026-12-27T10:00:00.000Z');
      const text = await fs.readFile(path.join(dir, 'ways.md'), 'utf8');
      expect(text.match(/A person chose it over a rule here/g)).toHaveLength(1);
      expect(text).toContain('`CLAUDE.md`');
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
