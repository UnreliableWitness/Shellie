import { describe, expect, it } from 'vitest';
import { githubRepoName } from './githubRepoName';

describe('githubRepoName', () => {
  it('turns each run of characters GitHub does not take into one dash', () => {
    expect(githubRepoName('Harbor Goods brain')).toBe('Harbor-Goods-brain');
    expect(githubRepoName('  Harbor & Goods!  ')).toBe('Harbor-Goods');
    expect(githubRepoName('my_repo.v2')).toBe('my_repo.v2');
  });

  it('drops accents and keeps the letters', () => {
    expect(githubRepoName('Café & Co.')).toBe('Cafe-Co.');
  });

  it('gives nothing when nothing usable is left', () => {
    for (const text of ['  ', '.', '..', '&&&', '.git'])
      expect(githubRepoName(text)).toBe('');
  });

  it('keeps at most 100 characters, and no dash where it was cut', () => {
    expect(githubRepoName('a'.repeat(120))).toBe('a'.repeat(100));
    expect(githubRepoName(`${'a'.repeat(99)} bc`)).toBe('a'.repeat(99));
  });

  it('removes a trailing .git, which GitHub would cut off itself', () => {
    expect(githubRepoName('brain.git')).toBe('brain');
    expect(githubRepoName('brain.GIT ')).toBe('brain');
  });
});
