import { describe, expect, it } from 'vitest';
import type { BrainFinding } from '../../../shared/brain';
import { findingSentence, pageName, tidyCount } from './findingWords';

const f = (
  kind: BrainFinding['kind'],
  page: string,
  detail: string,
  conflict?: unknown,
): BrainFinding => ({ kind, page, detail, at: 't', conflict });

describe('findingSentence', () => {
  it.each([
    [
      f('frontmatter', 'wiki/component-order-model.md', 'no frontmatter'),
      'component-order-model has no title or summary',
    ],
    [f('frontmatter', 'wiki/a.md', 'missing summary'), 'a has no summary'],
    [
      f('frontmatter', 'wiki/a.md', 'missing title, summary, sources'),
      'a has no title, summary or sources',
    ],
    [
      f(
        'frontmatter',
        'wiki/a.md',
        'confidence is not high, medium or low: sure',
      ),
      'a says how sure it is in a way Shellie cannot read (sure)',
    ],
    [
      f(
        'frontmatter',
        'wiki/a.md',
        'last_updated is not a date (yyyy-mm-dd): May',
      ),
      'a has a date Shellie cannot read (May)',
    ],
    [
      f(
        'frontmatter',
        'wiki/a.md',
        'verified is not a date (yyyy-mm-dd): soon',
      ),
      'a has a date Shellie cannot read (soon)',
    ],
    [
      f('broken-link', 'wiki/order-flow.md', 'ax-mapping.md does not exist'),
      'order-flow links to a page that does not exist (ax-mapping.md)',
    ],
    [
      f('broken-link', 'index.md', '../x.md points outside the brain'),
      'index links to something outside the brain (../x.md)',
    ],
    [
      f(
        'stale',
        'wiki/a.md',
        'updated 2026-11-02, cites sources/d.md ingested 2026-11-03',
      ),
      'a is older than a source it rests on',
    ],
    [
      f('uncaptured', 'sources/2026-12-01-workshop-notes.md', 'not captured'),
      '2026-12-01-workshop-notes has not been read yet',
    ],
    [
      f('contradiction', 'wiki/a.md', 'dates differ', {
        question: 'When does it ship?',
      }),
      'When does it ship?',
    ],
    [f('scope-change', 'wiki/scope-x.md', 'CRM asked'), 'scope-x: CRM asked'],
    [f('picture', 'sources/d.md', '2 not interpreted'), 'd: 2 not interpreted'],
  ])('%#', (finding, sentence) => {
    expect(findingSentence(finding)).toBe(sentence);
  });

  it('never says frontmatter, and never shows wiki/ or .md of the page', () => {
    for (const detail of [
      'no frontmatter',
      'missing sources',
      'something new',
    ]) {
      const s = findingSentence(f('frontmatter', 'wiki/deep/a.md', detail));
      expect(s).not.toMatch(/frontmatter|wiki\/|a\.md/);
    }
  });
});

describe('names and counts', () => {
  it('names a page as people say it', () => {
    expect(pageName('wiki/digests/2026-w44.md')).toBe('digests/2026-w44');
    expect(pageName('index.md')).toBe('index');
  });
  it('counts small things', () => {
    expect(tidyCount(1)).toBe('1 small thing');
    expect(tidyCount(21)).toBe('21 small things');
  });

  it('a broken map line reads as a sentence about the component', () => {
    expect(
      findingSentence({
        kind: 'map',
        page: 'wiki/component-website.md',
        detail: 'is part of a page that is not there: component-gone',
        at: '2026-12-10T10:00:00.000Z',
      }),
    ).toBe(
      'component-website is part of a page that is not there: component-gone',
    );
  });
});
