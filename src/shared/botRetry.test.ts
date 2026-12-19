import { describe, expect, it } from 'vitest';
import { NEWER_DONE, NEWER_GOING, newerRun } from './botRetry';

const run = (
  outcome: string,
  over: Partial<{
    botId: string;
    itemId: number;
    repo: string;
    wiki: object;
  }> = {},
) => ({ botId: 'triage', itemId: 3, outcome, ...over });
const at = { botId: 'triage', itemId: 3, repo: null };

describe('whether a newer run took care of a failed one', () => {
  it('posted or running since: yes; failed last, or nothing else: no', () => {
    expect(newerRun([run('posted'), run('failed')], at)).toBe(NEWER_DONE);
    expect(newerRun([run('running'), run('failed')], at)).toBe(NEWER_GOING);
    expect(newerRun([run('failed'), run('posted')], at)).toBeNull();
    expect(newerRun([run('failed')], at)).toBeNull();
    // A try or a stopped run settles nothing.
    expect(
      newerRun([run('tried'), run('stopped'), run('failed')], at),
    ).toBeNull();
    expect(newerRun([run('stopped'), run('posted'), run('failed')], at)).toBe(
      NEWER_DONE,
    );
  });

  it('only the same bot, number and repository count', () => {
    for (const other of [{ botId: 'guard' }, { itemId: 4 }, { repo: 'web' }])
      expect(newerRun([run('posted', other), run('failed')], at)).toBeNull();
    expect(
      newerRun([run('posted', { repo: 'web' })], { ...at, repo: 'web' }),
    ).toBe(NEWER_DONE);
  });

  it('a merged pull request that was read is never read again, whatever failed after', () => {
    const wiki = { pr: {} };
    expect(
      newerRun([run('failed', { wiki }), run('posted', { wiki })], at),
    ).toBe(NEWER_DONE);
  });
});
