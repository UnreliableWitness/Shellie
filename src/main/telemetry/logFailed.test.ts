import { afterEach, describe, expect, it, vi } from 'vitest';
import { GitError } from '../services/GitClient';
import { logFailed } from './logFailed';

afterEach(() => vi.restoreAllMocks());

describe('logFailed', () => {
  const logged = (e: unknown) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    logFailed('[x] it failed', e);
    return log.mock.calls;
  };

  it('says no more of a git or a disk error than its code: they name files', () => {
    expect(
      logged(new GitError(['show', 'HEAD:plan.md'], 'no plan.md', 128)),
    ).toEqual([['[x] it failed: git 128']]);
    vi.restoreAllMocks();
    expect(logged(new GitError(['show', 'plan.md'], '', null))).toEqual([
      ['[x] it failed: git'],
    ]);
    vi.restoreAllMocks();
    expect(
      logged(
        Object.assign(new Error("EACCES: open '/a/plan.md'"), {
          code: 'EACCES',
        }),
      ),
    ).toEqual([['[x] it failed: EACCES']]);
  });

  it('gives any other error whole', () => {
    const e = new TypeError('x is not a function');
    expect(logged(e)).toEqual([['[x] it failed', e]]);
  });
});
