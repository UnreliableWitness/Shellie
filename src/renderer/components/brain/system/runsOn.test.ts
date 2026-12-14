import { describe, expect, it } from 'vitest';
import type { SystemMap } from '../../../../shared/brainSystemMap';
import { resourceKeyFor, runsOnOf } from './runsOn';

const res = (slug: string, name: string, type: string) => ({
  key: `${slug}/${name}`,
  name,
  type,
});
const map = {
  environments: [
    { slug: 'dev', resources: [res('dev', 'kv-shop', 'a/vaults')] },
    {
      slug: 'prod',
      resources: [
        res('prod', 'kv-shop', 'a/vaults'),
        res('prod', 'sql-x', 'a/servers'),
      ],
    },
  ],
  pagesByResource: {},
  resourcesByPage: { 'wiki/p.md': ['kv-shop', 'sql-x', 'gone'] },
} as unknown as SystemMap;

describe('runsOn', () => {
  it('names each resource of the page with the type of the first of that name', () => {
    expect(runsOnOf(map, 'wiki/p.md')).toEqual([
      { name: 'kv-shop', kindKey: 'a/vaults' },
      { name: 'sql-x', kindKey: 'a/servers' },
      { name: 'gone', kindKey: '' },
    ]);
    expect(runsOnOf(map, 'wiki/none.md')).toEqual([]);
  });

  it('opens the environment last shown when it has the name, else the first that has', () => {
    expect(resourceKeyFor(map, 'kv-shop', 'prod')).toBe('prod/kv-shop');
    expect(resourceKeyFor(map, 'kv-shop', null)).toBe('dev/kv-shop');
    expect(resourceKeyFor(map, 'sql-x', 'dev')).toBe('prod/sql-x');
    expect(resourceKeyFor(map, 'nope', 'dev')).toBeNull();
  });
});
