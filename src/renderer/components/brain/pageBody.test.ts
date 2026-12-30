import { describe, expect, it } from 'vitest';
import { bodyWithoutLead, titleOf, writtenSummary } from './pageBody';

it('names a page by its title, or by its path when it is not there', () => {
  const rows = [{ path: 'wiki/cart.md', title: 'Cart' }];
  expect(titleOf(rows, 'wiki/cart.md')).toBe('Cart');
  expect(titleOf(rows, 'wiki/gone.md')).toBe('wiki/gone.md');
});

const row = { title: 'Cart', summary: 'The cart holds the items.' };

describe('a page body under a header that already shows its title and summary', () => {
  it('drops the title and the summary the body repeats', () => {
    expect(
      bodyWithoutLead(
        '# Cart\n\nThe cart holds the items.\n\n## Details\n\nMore.',
        row,
      ),
    ).toBe('## Details\n\nMore.');
  });

  it('drops only the title when the first paragraph is something else', () => {
    expect(bodyWithoutLead('# Cart\n\nSomething else.\n', row)).toBe(
      'Something else.\n',
    );
  });

  it('keeps a first heading that is not the title, and the summary under it', () => {
    const body = '# Shopping cart\n\nThe cart holds the items.\n';
    expect(bodyWithoutLead(body, row)).toBe(body);
  });

  it('keeps a title that is not the first thing in the body', () => {
    const body = 'Intro.\n\n# Cart\n';
    expect(bodyWithoutLead(body, row)).toBe(body);
  });

  it('drops a summary that opens the body without a title above it', () => {
    expect(bodyWithoutLead('The cart holds the items.\n\nRest.', row)).toBe(
      'Rest.',
    );
  });

  it('compares without case, outer spaces or a final full stop', () => {
    expect(
      bodyWithoutLead('\n# cart \n\nthe cart holds the items\n\nRest.', row),
    ).toBe('Rest.');
  });

  it('takes a summary wrapped over lines as one paragraph', () => {
    expect(
      bodyWithoutLead('# Cart\n\nThe cart holds\nthe items.\n\nRest.', row),
    ).toBe('Rest.');
  });

  it('changes nothing without a row or without a summary', () => {
    expect(bodyWithoutLead('# Cart\n', undefined)).toBe('# Cart\n');
    expect(
      bodyWithoutLead('# Cart\n\nText.', { title: 'Cart', summary: null }),
    ).toBe('Text.');
  });
});

describe('the summary a page was given in its frontmatter', () => {
  it("is the row's summary when the frontmatter has one", () => {
    expect(
      writtenSummary(
        '---\ntitle: Cart\nsummary: The cart.\n---\n\n# Cart\n',
        'The cart.',
      ),
    ).toBe('The cart.');
    expect(
      writtenSummary(
        '---\r\ntitle: Cart\r\nsummary: "The cart."\r\n---\r\nText',
        'The cart.',
      ),
    ).toBe('The cart.');
  });

  it('is null when the list made the summary up from the first line of the body', () => {
    // No frontmatter, or one without a summary: the row's "summary" is the opening paragraph itself.
    expect(writtenSummary('# Cart\n\nThe cart.\n', 'The cart.')).toBeNull();
    expect(
      writtenSummary(
        '---\ntitle: Cart\n---\n\nsummary: not this\n',
        'summary: not this',
      ),
    ).toBeNull();
    expect(
      writtenSummary('---\ntitle: Cart\nsummary:\n---\nText', 'Text'),
    ).toBeNull();
  });
});
