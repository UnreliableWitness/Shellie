import { describe, expect, it } from 'vitest';
import { marksIn } from './marks';

describe('marksIn', () => {
  const made = (refs: Record<string, string[]>) => {
    const asked: string[] = [];
    const marks = marksIn(
      {
        refsUnder: async (place, repo, prefix) => {
          asked.push(`${place} ${repo} ${prefix}`);
          return refs[repo] ?? [];
        },
      },
      'Shellie',
      'shellie/bots/wiki/',
    );
    return { marks, asked };
  };

  it('asks once per repository, however many refs are looked up', async () => {
    const { marks, asked } = made({
      r1: ['shellie/bots/wiki/pr-1', 'shellie/bots/wiki/pr-2'],
      r2: ['shellie/bots/wiki/pr-9'],
    });
    const answers = await Promise.all([
      marks.has('r1', 'shellie/bots/wiki/pr-1'),
      marks.has('r1', 'shellie/bots/wiki/pr-3'),
      marks.has('r2', 'shellie/bots/wiki/pr-9'),
    ]);
    expect(await marks.has('r1', 'shellie/bots/wiki/pr-2')).toBe(true);
    expect(answers).toEqual([true, false, true]);
    expect(asked).toEqual([
      'Shellie r1 shellie/bots/wiki/',
      'Shellie r2 shellie/bots/wiki/',
    ]);
  });

  it('finds a mark given with refs/, as the mark functions make them', async () => {
    const { marks } = made({ r1: ['shellie/bots/wiki/pr-1'] });
    expect(await marks.has('r1', 'refs/shellie/bots/wiki/pr-1')).toBe(true);
  });

  it('a repository with no marks has none', async () => {
    const { marks } = made({});
    expect(await marks.has('unknown', 'shellie/bots/wiki/pr-1')).toBe(false);
  });

  it('a failed read fails the lookup', async () => {
    const marks = marksIn(
      {
        refsUnder: async () => {
          throw new Error('no network');
        },
      },
      'Shellie',
      'x/',
    );
    await expect(marks.has('r1', 'x/1')).rejects.toThrow('no network');
  });
});
