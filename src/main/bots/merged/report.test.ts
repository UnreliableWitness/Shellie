import { describe, expect, it } from 'vitest';
import { WIKI_LIMITS } from '../../../shared/botWiki';
import { checkWikiReport, isWikiReport } from './report';

describe('what a wiki bot hands back', () => {
  it('nothing, or exactly one change to one page', () => {
    expect(checkWikiReport({ nothing: true })).toEqual({ nothing: true });
    expect(
      checkWikiReport({
        page: 'Setup/Local run',
        find: ' twice ',
        replace: 'three times',
        why: 'The pull request made it three.',
      }),
    ).toEqual({
      nothing: false,
      change: {
        page: '/Setup/Local run',
        kind: 'replace',
        find: 'twice',
        text: 'three times',
        why: 'The pull request made it three.',
      },
    });
    expect(
      checkWikiReport({ page: '/A', append: 'More.', why: 'w' }),
    ).toMatchObject({ change: { kind: 'append', find: null, text: 'More.' } });
    expect(
      checkWikiReport({ page: '/A/B', new: true, content: '# B', why: 'w' }),
    ).toMatchObject({ change: { kind: 'new', page: '/A/B', text: '# B' } });
  });

  it('is refused when it is not one change, has no page or reason, or is too long', () => {
    const failed = (r: unknown) => {
      const c = checkWikiReport(r);
      return 'failed' in c ? c.failed : null;
    };
    expect(failed('text')).toBe('no report');
    expect(failed({ page: '/a/../b', append: 'x', why: 'w' })).toMatch(/page/);
    expect(failed({ page: '/A', append: 'x' })).toMatch(/reason/);
    expect(failed({ page: '/A', why: 'w' })).toMatch(/one change/);
    expect(
      failed({ page: '/A', append: 'x', find: 'a', replace: 'b', why: 'w' }),
    ).toMatch(/one change/);
    expect(failed({ page: '/A', find: 'a', why: 'w' })).toMatch(/replaces it/);
    expect(failed({ page: '/A', content: 'x', why: 'w' })).toMatch(/new page/);
    expect(
      failed({
        page: '/A',
        append: 'x'.repeat(WIKI_LIMITS.text + 1),
        why: 'w',
      }),
    ).toMatch(/too long/);
    expect(
      failed({
        page: '/A',
        find: 'x'.repeat(WIKI_LIMITS.find + 1),
        replace: 'y',
        why: 'w',
      }),
    ).toMatch(/too long/);
  });

  it('is known from other JSON a model may print', () => {
    expect(isWikiReport({ nothing: true })).toBe(true);
    expect(isWikiReport({ page: '/A' })).toBe(true);
    expect(isWikiReport({ comment: 'hello' })).toBe(false);
  });
});
