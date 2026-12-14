import { describe, expect, it } from 'vitest';
import { COMMON_NAMES, matchPages } from './brainSystemMap';

const page = (
  path: string,
  text: string,
  lastUpdated: string | null = null,
) => ({
  path,
  text,
  lastUpdated,
});

describe('matchPages', () => {
  it('matches a name in running text, ignoring case', () => {
    const r = matchPages(
      ['sb-orders-dev'],
      [
        page('wiki/a.md', 'It uses `sb-orders-dev` for events.'),
        page('wiki/b.md', 'Queue: SB-Orders-Dev.'),
      ],
    );
    expect(r.pagesByResource).toEqual({
      'sb-orders-dev': ['wiki/a.md', 'wiki/b.md'],
    });
    expect(r.resourcesByPage).toEqual({
      'wiki/a.md': ['sb-orders-dev'],
      'wiki/b.md': ['sb-orders-dev'],
    });
  });

  it('matches at the edges of the text', () => {
    const r = matchPages(
      ['sb-orders-dev'],
      [page('wiki/a.md', 'sb-orders-dev')],
    );
    expect(r.pagesByResource['sb-orders-dev']).toEqual(['wiki/a.md']);
  });

  it('does not match inside a longer name', () => {
    const r = matchPages(
      ['sb-orders-dev'],
      [
        page('wiki/a.md', 'sb-orders-dev-old'),
        page('wiki/b.md', 'xsb-orders-dev'),
        page('wiki/c.md', 'sb_orders-dev'),
        page('wiki/d.md', 'sb-orders-dev_2 and sb-orders-dev9'),
      ],
    );
    expect(r).toEqual({ pagesByResource: {}, resourcesByPage: {} });
  });

  it('finds a later whole-word match after an earlier partial one', () => {
    const r = matchPages(
      ['sb-orders-dev'],
      [page('wiki/a.md', 'sb-orders-dev-old, then sb-orders-dev.')],
    );
    expect(r.pagesByResource['sb-orders-dev']).toEqual(['wiki/a.md']);
  });

  it('never matches a name shorter than 6 characters', () => {
    const r = matchPages(
      ['kv-ab', 'kv-abc'],
      [page('wiki/a.md', 'kv-ab kv-abc')],
    );
    expect(Object.keys(r.pagesByResource)).toEqual(['kv-abc']);
  });

  it('never matches a common name', () => {
    expect(COMMON_NAMES).toContain('production');
    const r = matchPages(
      ['production', 'Gateway', 'database'],
      [page('wiki/a.md', 'production gateway database')],
    );
    expect(r.pagesByResource).toEqual({});
  });

  it('lists paths newest first, undated last, then by path', () => {
    const r = matchPages(
      ['sb-orders-dev'],
      [
        page('wiki/z.md', 'sb-orders-dev', '2026-01-01'),
        page('wiki/b.md', 'sb-orders-dev', null),
        page('wiki/a.md', 'sb-orders-dev', null),
        page('wiki/y.md', 'sb-orders-dev', '2026-03-01'),
        page('wiki/x.md', 'sb-orders-dev', '2026-01-01'),
      ],
    );
    expect(r.pagesByResource['sb-orders-dev']).toEqual([
      'wiki/y.md',
      'wiki/x.md',
      'wiki/z.md',
      'wiki/a.md',
      'wiki/b.md',
    ]);
  });

  it('matches regex characters literally', () => {
    const r = matchPages(
      ['a.b(c)xyz'],
      [page('wiki/a.md', 'see a.b(c)xyz here'), page('wiki/b.md', 'aXb(c)xyz')],
    );
    expect(r.pagesByResource['a.b(c)xyz']).toEqual(['wiki/a.md']);
  });

  it('counts the same name from two environments once', () => {
    const r = matchPages(
      ['sb-orders-dev', 'SB-Orders-Dev'],
      [page('wiki/a.md', 'sb-orders-dev')],
    );
    expect(r.resourcesByPage['wiki/a.md']).toEqual(['sb-orders-dev']);
    expect(r.pagesByResource['sb-orders-dev']).toEqual(['wiki/a.md']);
  });

  it('gives resource names as Azure spells them, sorted', () => {
    const r = matchPages(
      ['sb-Orders-dev', 'KV-orders-dev'],
      [page('wiki/a.md', 'kv-orders-dev and sb-orders-dev')],
    );
    expect(r.resourcesByPage['wiki/a.md']).toEqual([
      'KV-orders-dev',
      'sb-Orders-dev',
    ]);
  });
});
