import { describe, expect, it } from 'vitest';
import type { ReviewRepo } from '../../shared/review';
import { isFolded, repoSignature } from './repoGroups';

const repo = (hashes: Record<string, string>): ReviewRepo => ({
  workspaceId: 'w2',
  name: 'api',
  base: 'b'.repeat(40),
  commits: [],
  uncommitted: 0,
  collapse: [],
  files: Object.entries(hashes).map(([path, hash]) => ({
    path,
    status: 'M',
    added: 1,
    removed: 0,
    binary: false,
    hash,
  })),
});
describe('repo groups', () => {
  it('is open until it is folded by hand', () => {
    expect(isFolded(repo({ 'a.ts': 'h1' }), undefined)).toBe(false);
    expect(isFolded(repo({}), undefined)).toBe(false);
  });

  it('keeps a fold made by hand until a file changes', () => {
    const r = repo({ 'a.ts': 'h1' });
    const closed = { how: 'closed' as const, at: repoSignature(r) };
    expect(isFolded(r, closed)).toBe(true);
    const open = { how: 'open' as const, at: repoSignature(r) };
    expect(isFolded(r, open)).toBe(false);
    // a.ts changed: open again.
    expect(isFolded(repo({ 'a.ts': 'h2' }), closed)).toBe(false);
  });
});
