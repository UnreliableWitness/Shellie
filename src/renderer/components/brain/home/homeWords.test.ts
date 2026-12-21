import { describe, expect, it } from 'vitest';
import type { BrainActivityEntry } from '../../../../shared/brainShare';
import { homeActivityText } from './homeWords';

const entry = (
  kind: BrainActivityEntry['kind'],
  over: Partial<BrainActivityEntry> = {},
): BrainActivityEntry => ({
  id: 'c',
  at: '2026-12-20T10:00:00.000Z',
  who: 'Anna',
  me: false,
  kind,
  subject: null,
  pages: [],
  morePages: 0,
  ...over,
});
const pages = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    path: `wiki/p${i}.md`,
    added: false,
  }));

describe('homeActivityText', () => {
  it('says repair, question, what it keeps track of, and secret, never wiki for the brain', () => {
    const cases: [BrainActivityEntry, string][] = [
      [
        entry('fixed', { pages: pages(4) }),
        'repaired small mistakes on 4 pages',
      ],
      [entry('fixed'), 'repaired small mistakes'],
      [entry('tookback'), 'took a repair back'],
      [
        entry('tidied', { pages: pages(6), morePages: 2 }),
        // A refresh of the team's wiki and a check both make this entry: the words fit both.
        'brought 8 pages up to date',
      ],
      [entry('tidied'), 'brought pages up to date'],
      [entry('settled'), 'answered a question'],
      [entry('answered'), 'brought an answer to a question'],
      [entry('scrubbed'), 'removed a secret from everything'],
      [entry('digest'), 'wrote the weekly summary'],
      [entry('ontologyProposed'), 'suggested what to keep track of'],
      [entry('ontologyAccepted'), 'chose what to keep track of'],
      [entry('ontologyEdited'), 'changed what it keeps track of'],
      [
        entry('ontologyDismissed'),
        'said no to what was suggested to keep track of',
      ],
      [
        entry('ontologyAskedAgain'),
        'asked for another suggestion of what to keep track of',
      ],
      [
        entry('ontologyTagged', { subject: '12 pages' }),
        'marked 12 pages by kind',
      ],
      [entry('ontologyTagged'), 'marked pages by kind'],
      [entry('ontologyTakenBack'), 'took back what it keeps track of'],
      [
        entry('captured', { subject: 'returns.pdf', pages: pages(2) }),
        'read returns.pdf and updated 2 pages',
      ],
      [entry('captured', { subject: 'returns.pdf' }), 'read returns.pdf'],
    ];
    for (const [e, text] of cases)
      expect(homeActivityText(e), e.kind).toBe(text);
    for (const [e] of cases)
      expect(homeActivityText(e)).not.toMatch(
        /wiki|conflict|ontology|tidy|scrub/i,
      );
  });

  it('keeps the words that are already plain', () => {
    expect(homeActivityText(entry('source', { subject: 'a.pdf' }))).toBe(
      'added a.pdf',
    );
    expect(homeActivityText(entry('projectDescribed'))).toBe(
      'described the project',
    );
  });
});
