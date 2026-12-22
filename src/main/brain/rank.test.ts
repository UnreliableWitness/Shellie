import { describe, expect, it } from 'vitest';
import { rankPages, rankWords, stem, type RankDoc } from './rank';

const doc = (
  path: string,
  title: string,
  summary = '',
  body = '',
  headings: string[] = [],
): RankDoc => ({ path, title, summary, body, headings });

describe('stem', () => {
  it('cuts common endings and keeps four letters', () => {
    expect(['exports', 'exported', 'exporting'].map(stem)).toEqual([
      'export',
      'export',
      'export',
    ]);
    expect(stem('klanten')).toBe('klant');
    expect(stem('bills')).toBe('bill');
    // Too short to cut.
    expect(stem('uses')).toBe('uses');
  });
});

describe('rankPages', () => {
  it('counts the words of one list of pages once, however many pieces of work it is ranked for', () => {
    let counted = 0;
    const docs = ['Orders', 'Returns'].map((title) => ({
      path: `wiki/${title}.md`,
      title,
      get summary() {
        counted++;
        return `About ${title}`;
      },
    }));
    expect(rankPages(docs, ['orders'], 5)).toEqual(['wiki/Orders.md']);
    expect(rankPages(docs, ['returns'], 5)).toEqual(['wiki/Returns.md']);
    expect(counted).toBe(2);
  });

  it('gives nothing without words or pages', () => {
    expect(rankPages([], ['billing'], 5)).toEqual([]);
    expect(rankPages([doc('wiki/a.md', 'Billing')], [], 5)).toEqual([]);
  });

  it('counts a rare word for more than a word every page holds', () => {
    const docs = [
      doc('wiki/a.md', 'Customer overview', 'All about the customer.'),
      doc('wiki/b.md', 'Customer invoices', 'How the customer is invoiced.'),
      doc('wiki/c.md', 'Customer ledger', 'The customer and the ledger.'),
      doc('wiki/d.md', 'Customer onboarding', 'A new customer.'),
    ];
    expect(rankPages(docs, ['customer', 'ledger'], 5)[0]).toBe('wiki/c.md');
  });

  it('matches whole words by their stem, not a part of another word', () => {
    const docs = [
      doc('wiki/a.md', 'The latest protest', 'Contested.'),
      doc('wiki/b.md', 'Testing the export', 'Exports are tested nightly.'),
    ];
    expect(rankPages(docs, ['test', 'exported'], 5)).toEqual(['wiki/b.md']);
  });

  it('finds a page by a heading or by its body', () => {
    const docs = [
      doc('wiki/a.md', 'Integration platform', 'Moves messages.', '', [
        'Retry policy',
      ]),
      doc(
        'wiki/b.md',
        'Steering committee',
        'Minutes.',
        'The retry policy was discussed. Dead letters go to a queue after the last retry of the policy.',
      ),
      doc('wiki/c.md', 'Glossary', 'Terms.', 'Nothing here.', ['Queue']),
    ];
    const top = rankPages(docs, ['retry', 'policy', 'queue'], 5);
    expect(top).toContain('wiki/a.md');
    // Three of the brain's terms in its text, none in its title.
    expect(top).toContain('wiki/b.md');
  });

  it('leaves out a page that holds one of the words only in its body', () => {
    const docs = [
      doc('wiki/a.md', 'Billing export', 'Nightly.'),
      doc('wiki/b.md', 'Kickoff', 'Minutes.', 'Somebody mentioned billing.'),
    ];
    expect(rankPages(docs, ['billing', 'export'], 5)).toEqual(['wiki/a.md']);
  });

  it('leaves out pages far below the best one', () => {
    const docs = [
      doc('wiki/a.md', 'Billing export', 'The billing export format.'),
      ...Array.from({ length: 6 }, (_, i) =>
        doc(`wiki/n${i}.md`, `Note ${i}`, 'About acme.'),
      ),
    ];
    expect(rankPages(docs, ['billing', 'export', 'acme'], 5)).toEqual([
      'wiki/a.md',
    ]);
  });

  it('does not let a long page win by being long', () => {
    const long =
      'The canonical model is described. '.repeat(3) +
      'filler words everywhere around. '.repeat(400);
    const docs = [
      // Makes the three words terms of this brain; it is not what the test looks at.
      doc('wiki/terms.md', 'Canonical model described'),
      doc('wiki/long.md', 'Meeting notes', 'Minutes.', long),
      doc(
        'wiki/short.md',
        'Notes',
        'Short.',
        'The canonical model is described. The canonical model. Canonical model.',
      ),
    ];
    const top = rankPages(docs, ['canonical', 'model', 'described'], 5);
    expect(top.indexOf('wiki/short.md')).toBeGreaterThan(-1);
    expect(top.indexOf('wiki/short.md')).toBeLessThan(
      top.includes('wiki/long.md') ? top.indexOf('wiki/long.md') : 99,
    );
  });

  it('keeps at most max pages, best first, ties by title', () => {
    const docs = ['d', 'b', 'a', 'c'].map((n) =>
      doc(`wiki/${n}.md`, `Billing ${n}`),
    );
    expect(rankPages(docs, ['billing'], 3)).toEqual([
      'wiki/a.md',
      'wiki/b.md',
      'wiki/c.md',
    ]);
  });

  it('gives no list for work that shares only everyday words with the brain', () => {
    const docs = [
      doc(
        'wiki/kickoff.md',
        'Kickoff meeting',
        'Minutes.',
        'Users need an update. We want to make it only once and must also check each rule.',
      ),
      doc(
        'wiki/vat.md',
        'VAT number',
        'Mapping.',
        'Each user must check it once.',
      ),
      doc('wiki/scope.md', 'Scope', 'Phase one.', 'Only what we need.'),
    ];
    const words = rankWords([
      'Upgrade eslint. Users need the update, we want to make it only once and must also check each rule.',
      'AS A USER I WANT TO upgrade IT',
    ]);
    expect(rankPages(docs, words, 5)).toEqual([]);
  });

  it("takes a two-letter name in capitals only when it is one of the brain's terms", () => {
    expect(rankWords(['Sync from AX to SAP'])).toEqual(['sync', 'ax', 'sap']);
    const docs = [
      doc('wiki/ax.md', 'Dynamics AX', 'The ERP.'),
      doc('wiki/to.md', 'Notes', 'Where to go.', 'To do: as it is.'),
    ];
    expect(rankPages(docs, rankWords(['AS IT IS IN AX TO DO']), 5)).toEqual([
      'wiki/ax.md',
    ]);
  });

  it('ranks a thousand pages for a long task text in well under a second', () => {
    const word = (i: number) =>
      `term${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + ((i * 7) % 26))}`;
    const docs = Array.from({ length: 1000 }, (_, i) =>
      doc(
        `wiki/p${i}.md`,
        `${word(i)} ${word(i + 1)}`,
        `${word(i + 2)}`,
        Array.from({ length: 300 }, (_, k) => word(i + k)).join(' '),
      ),
    );
    const words = Array.from({ length: 300 }, (_, i) => word(i * 3));
    rankPages(docs, words, 5);
    const t = performance.now();
    rankPages(docs, words, 5);
    expect(performance.now() - t).toBeLessThan(500);
  });
});
