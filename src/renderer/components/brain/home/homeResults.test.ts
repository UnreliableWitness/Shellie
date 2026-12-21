import { describe, expect, it } from 'vitest';
import type { BrainPageRow, BrainSearchHit } from '../../../../shared/brain';
import { skyLayout } from '../sky/skyLayout';
import { enterTakes, homeResults } from './homeResults';

const row = (name: string, over: Partial<BrainPageRow> = {}): BrainPageRow => ({
  path: `wiki/${name}.md`,
  title: name,
  summary: '',
  type: 'subject',
  lastUpdated: null,
  confidence: null,
  verified: null,
  changedSinceVerified: false,
  sources: [],
  linkedFrom: [],
  pictures: [],
  repositories: [],
  repository: null,
  ...over,
});
const hit = (over: Partial<BrainSearchHit>): BrainSearchHit => ({
  path: 'wiki/Terms.md',
  kind: 'page',
  title: 'Terms',
  line: 3,
  text: 'text',
  anchor: null,
  ...over,
});
const ROWS = [
  row('Shipping', { summary: 'Who brings what, returns included' }),
  row('Returns', { summary: 'How a customer sends something back' }),
  row('Terms'),
  row('returns-api', {
    type: 'shellieRepository',
    summary: 'Takes returns in',
    repository: { role: 'work', relations: [] },
  }),
];
const sky = skyLayout(ROWS, null, new Set(), Date.now());
const find = (query: string, hits: BrainSearchHit[] = []) =>
  homeResults(ROWS, sky, query, hits);
const titles = (r: ReturnType<typeof find>) => r.results.map((x) => x.title);

describe('homeResults', () => {
  it('puts a title that is the word, then one that starts with it, before the rest', () => {
    expect(titles(find('returns'))).toEqual([
      'Returns',
      'returns-api',
      'Shipping',
    ]);
    expect(find('returns').results[0].line).toBe(
      'How a customer sends something back',
    );
  });

  it('adds what the search found in the text, each page once, sources too', () => {
    const r = find('returns', [
      hit({ path: 'wiki/Returns.md', title: 'Returns' }),
      hit({ text: '- See [our returns](returns.md) and **more**' }),
      hit({
        path: 'sources/returns-2026.md',
        kind: 'source',
        title: 'returns-2026',
        text: '## Returns in 2026',
      }),
    ]);
    expect(titles(r)).toEqual([
      'Returns',
      'returns-api',
      'Shipping',
      'Terms',
      'returns-2026',
    ]);
    expect(r.results[3].line).toBe('See our returns and more');
    expect(r.results[4]).toMatchObject({
      kind: 'source',
      line: 'Returns in 2026',
    });
  });

  it('shows at most five, and lights the stars and parts of all it found', () => {
    const many = [
      ...Array.from({ length: 8 }, (_, i) => row(`Cost ${i}`)),
      row('cost-api', {
        type: 'shellieRepository',
        repository: { role: 'work', relations: [] },
      }),
    ];
    const s = skyLayout(many, null, new Set(), Date.now());
    const r = homeResults(many, s, 'cost', []);
    expect(r.results).toHaveLength(5);
    expect(r.matches!.size).toBe(8);
    expect([...r.partMatches!]).toEqual([0]);
  });

  it('dims nothing under two characters, or when nothing was found', () => {
    expect(find('r')).toEqual({
      results: [],
      matches: null,
      partMatches: null,
    });
    expect(find('how long may it take?').matches).toBeNull();
  });

  it('says the line the text was found in, not the summary', () => {
    const r = find('parcel', [
      hit({ path: 'wiki/Returns.md', title: 'Returns', text: 'By parcel' }),
    ]);
    expect(r.results[0].line).toBe('By parcel');
  });

  it('does not find pages by the name of their type, which nobody sees here', () => {
    expect(find('subj').results).toEqual([]);
  });

  it('lights a page the search found in its text', () => {
    const r = find('fourteen days', [hit({ path: 'wiki/Terms.md' })]);
    expect([...r.matches!]).toEqual([
      sky.stars.findIndex((x) => x.path === 'wiki/Terms.md'),
    ]);
  });
});

describe('enterTakes', () => {
  it('takes the first result for one word', () => {
    expect(enterTakes('retu', find('retu').results)).toBe('wiki/Returns.md');
    // Found in the text only, or a source: still the first result, never a question.
    expect(enterTakes('brings', find('brings').results)).toBe(
      'wiki/Shipping.md',
    );
    const source = hit({
      path: 'sources/zebra.md',
      kind: 'source',
      title: 'zebra',
    });
    expect(enterTakes('zebra', find('zebra', [source]).results)).toBe(
      'sources/zebra.md',
    );
  });

  it('does nothing for one word that found nothing: one word never asks', () => {
    expect(enterTakes('zebra', find('zebra').results)).toBeNull();
    expect(enterTakes('  zebra ', [])).toBeNull();
    expect(enterTakes('', [])).toBeNull();
  });

  it('asks a text with a space or a question mark', () => {
    expect(enterTakes('returns?', find('returns').results)).toBe('ask');
    expect(enterTakes('returns api', find('returns').results)).toBe('ask');
    expect(enterTakes('why?', [])).toBe('ask');
  });
});
