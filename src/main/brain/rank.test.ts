import { describe, expect, it } from 'vitest';
import { rankPages, stem, type RankDoc } from './rank';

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
      doc('wiki/c.md', 'Glossary', 'Terms.', 'Nothing here.'),
    ];
    expect(rankPages(docs, ['retry', 'policy', 'queue'], 5).sort()).toEqual([
      'wiki/a.md',
      'wiki/b.md',
    ]);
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
      doc('wiki/long.md', 'Meeting notes', 'Minutes.', long),
      doc(
        'wiki/short.md',
        'Notes',
        'Short.',
        'The canonical model is described. The canonical model. Canonical model.',
      ),
    ];
    expect(rankPages(docs, ['canonical', 'model', 'described'], 5)[0]).toBe(
      'wiki/short.md',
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
});
