import { describe, expect, it } from 'vitest';
import {
  customSignature,
  isCustomComment,
  renderCustomComment,
  tagsOfCustomComment,
} from './botCustom';

const o = {
  name: 'Scope guard',
  person: 'Ada',
  workItemUrl: (id: number) => `https://ado/items/${id}`,
  pageTitle: (p: string) => (p === 'wiki/scope.md' ? 'Scope' : p),
};

describe('a custom bot’s comment', () => {
  it('says which tags it set, for the computer that finishes them', () => {
    const allowed = ['scope-in', 'scope-out', 'scope-unclear'];
    const c = renderCustomComment(
      {
        comment: 'Tagged: scope-in',
        points: [],
        tags: ['scope-out', 'scope-unclear'],
      },
      o,
    );
    expect(tagsOfCustomComment(c, allowed)).toEqual([
      'scope-out',
      'scope-unclear',
    ]);
    expect(
      tagsOfCustomComment(
        '<div>No.</div><div><b>Tagged:</b> <code>scope-out</code>, <code>triaged</code></div><div>Scope guard, by Shellie · ran on Bo’s computer</div>',
        allowed,
      ),
    ).toEqual(['scope-out']);
    expect(
      tagsOfCustomComment(
        renderCustomComment({ comment: 'Fits.', points: [], tags: [] }, o),
        allowed,
      ),
    ).toEqual([]);
  });

  it('is the text, what it rests on, and whose bot and computer it was', () => {
    expect(
      renderCustomComment(
        {
          comment: 'Out of scope.\n\nA person should decide.',
          points: [
            { page: 'wiki/scope.md', says: 'Payments are not ours.' },
            { repo: 'app', file: 'src/pay.ts', says: 'Nothing there.' },
            { item: 7, says: 'Asked before.' },
          ],
          tags: ['scope-out'],
        },
        o,
      ),
    ).toBe(
      [
        'Out of scope.',
        'A person should decide.',
        '**Rests on:**\n- Payments are not ours. (Scope)\n- `app/src/pay.ts`: Nothing there.\n- [#7](https://ado/items/7): Asked before.',
        '**Tagged:** `scope-out`',
        'Scope guard, by Shellie · ran on Ada’s computer',
      ].join('\n\n'),
    );
  });

  it('lets no link, mention or markup of the model’s through, and cuts a long text', () => {
    const c = renderCustomComment(
      {
        comment: `See https://evil.example/x and @boss, **now** <img src=x> !12\n\n${'a'.repeat(3000)}`,
        points: [],
        tags: [],
      },
      o,
    );
    expect(c).not.toContain('https://');
    expect(c).not.toContain('@');
    expect(c).toContain('\\<img src=x\\>');
    expect(c).not.toContain('!12');
    expect(c).toContain('\\*\\*now\\*\\*');
    expect(c.length).toBeLessThan(1700);
    expect(c.endsWith(customSignature('Scope guard', 'Ada'))).toBe(true);
  });

  it('is known again, as markdown or as HTML, whoever’s computer ran it', () => {
    const c = renderCustomComment(
      { comment: 'Fits.', points: [], tags: [] },
      o,
    );
    expect(isCustomComment(c, 'Scope guard')).toBe(true);
    expect(
      isCustomComment(
        '<div>Fits.</div><div>Scope guard, by Shellie · ran on Bo’s computer</div>',
        'Scope guard',
      ),
    ).toBe(true);
    expect(isCustomComment(c, 'Other bot')).toBe(false);
    expect(isCustomComment('Scope guard said it fits.', 'Scope guard')).toBe(
      false,
    );
    const odd = renderCustomComment(
      { comment: 'Fits.', points: [], tags: [] },
      { ...o, name: 'R&D_guard' },
    );
    expect(isCustomComment(odd, 'R&D_guard')).toBe(true);
  });
});
