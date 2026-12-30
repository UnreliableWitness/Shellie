import { describe, expect, it } from 'vitest';
import { decodeAnchor, hasScheme, isWeb, resolveRelative } from './docLinks';

describe('the kind of a link', () => {
  it('tells web links and other schemes from relative ones', () => {
    expect(isWeb('HTTPS://x.dev')).toBe(true);
    expect(isWeb('mailto:a@x.dev')).toBe(false);
    expect(hasScheme('mailto:a@x.dev')).toBe(true);
    expect(hasScheme('docs/a.md#b:c')).toBe(false);
  });
  it('decodes an anchor, and leaves a broken one', () => {
    expect(decodeAnchor('my%20part')).toBe('my part');
    expect(decodeAnchor('100%')).toBe('100%');
  });
});

describe('resolveRelative', () => {
  it('resolves against the document folder', () => {
    expect(resolveRelative('docs/specs/a.md', '../plans/b.md')).toBe(
      'docs/plans/b.md',
    );
    expect(resolveRelative('docs/a.md', './img/x.png')).toBe('docs/img/x.png');
    expect(resolveRelative('README.md', 'docs/a.md#part')).toBe('docs/a.md');
    expect(resolveRelative('docs/a.md', '/README.md')).toBe('README.md');
  });
  it('returns null when it climbs out of the worktree', () => {
    expect(resolveRelative('a.md', '../../x.md')).toBeNull();
  });
  it('decodes percent-encoding', () => {
    expect(resolveRelative('a.md', 'my%20notes.md')).toBe('my notes.md');
  });
  it('keeps a document outside the worktree absolute, under its root', () => {
    expect(resolveRelative('/x/inv/a.md', 'img/p.png')).toBe(
      '/x/inv/img/p.png',
    );
    expect(resolveRelative('C:/Projects/inv/a.md', './p.png')).toBe(
      'C:/Projects/inv/p.png',
    );
    expect(resolveRelative('C:/Projects/inv/a.md', '../b.md')).toBe(
      'C:/Projects/b.md',
    );
    expect(resolveRelative('C:/a.md', '../b.md')).toBeNull();
    expect(resolveRelative('/a.md', '../b.md')).toBeNull();
  });
});
