import { describe, expect, it } from 'vitest';
import { WAY_LIMITS } from '../../../shared/ways';
import { waysAnswer } from './waysAnswer';

const SAID = 'call it first and look at what comes back';
const sessions = [
  [
    { who: 'Developer', text: `Please ${SAID}, then write the code.` },
    { who: 'Claude', text: 'I will split the change into small commits.' },
    { who: 'Ran', text: 'Bash: npm run the whole suite' },
    { who: 'Developer', text: 'Run `npm test` on @src/a.ts before you stop.' },
  ],
];
const KNOWN = 'wiki/way-ask-the-api.md';
const way = (over: Record<string, unknown> = {}) => ({
  known: null,
  title: 'Ask the API',
  when: 'An API is not in the repository.',
  do: 'Ask it once, then write the code.',
  quote: SAID,
  ...over,
});
const ask = (ways: unknown[]) =>
  waysAnswer({ ways }, { known: new Set([KNOWN, 'staged:ab12']), sessions });

describe('waysAnswer', () => {
  it('keeps a way the person asked for, without the quote', () => {
    expect(ask([way()])).toEqual({
      ways: [
        {
          known: null,
          title: 'Ask the API',
          when: 'An API is not in the repository.',
          do: 'Ask it once, then write the code.',
        },
      ],
      dropped: 0,
    });
  });

  it('drops a way quoted from the agent, from a command, from nowhere, or too short a quote', () => {
    for (const quote of [
      'split the change into small commits',
      'npm run the whole suite',
      'words that nobody typed here',
      'call it',
      undefined,
    ])
      expect(ask([way({ quote })]), String(quote)).toEqual({
        ways: [],
        dropped: 1,
      });
  });

  it('keeps a known page and a waiting way as named; drops one it was not given', () => {
    const r = ask([
      way({ known: KNOWN }),
      way({ known: 'staged:ab12' }),
      way({ known: 'wiki/way-made-up.md' }),
      way({ known: 7 }),
    ]);
    expect(r?.ways.map((w) => w.known)).toEqual([KNOWN, 'staged:ab12']);
    expect(r?.dropped).toBe(2);
  });

  it('drops what is empty or no entry at all, and every way after the third', () => {
    expect(ask([way({ when: ' ' }), way({ do: '' }), 'x', null])).toEqual({
      ways: [],
      dropped: 4,
    });
    const r = ask(Array.from({ length: 8 }, () => way()));
    expect(r?.ways).toHaveLength(WAY_LIMITS.learned);
    expect(r?.dropped).toBe(5);
  });

  it('makes texts one line and cuts them at their limits', () => {
    const w = ask([
      way({
        title: 't'.repeat(200),
        when: `a\n\u200Bb ${'w'.repeat(400)}`,
        do: 'd '.repeat(900),
      }),
    ])!.ways[0];
    expect(w.title).toHaveLength(WAY_LIMITS.title);
    expect(w.when.startsWith('a b w')).toBe(true);
    expect(w.when.length).toBeLessThanOrEqual(WAY_LIMITS.when);
    expect(w.do.length).toBeLessThanOrEqual(WAY_LIMITS.step);
  });

  it('drops a way that repeats the person’s words in any of its texts', () => {
    for (const over of [
      { do: `Always ${SAID.toUpperCase()}.` },
      { when: `They say: ${SAID}` },
      { title: SAID },
      { quote: `"${SAID},"`, do: `Always ${SAID}.` },
      { do: `${'d'.repeat(590)} ${SAID}` },
    ])
      expect(ask([way(over)])?.dropped, JSON.stringify(over)).toBe(1);
  });

  it('drops a way that holds six words in a row of anything the person typed, never for five', () => {
    // Typed: "Run `npm test` on @src/a.ts before you stop.", another sentence than the quote.
    for (const over of [
      { do: 'Always RUN npm  test, on src/a first.' },
      { when: 'It is time to run "npm test" on @\u200Bsrc/a.ts' },
      { title: 'Test on src/a.ts before you leave' },
    ])
      expect(ask([way(over)]), JSON.stringify(over)).toEqual({
        ways: [],
        dropped: 1,
      });
    expect(ask([way({ do: 'Always run npm test on src first.' })])).toEqual({
      ways: [
        expect.objectContaining({ do: 'Always run npm test on src first.' }),
      ],
      dropped: 0,
    });
    // What the agent said is no one's own words.
    expect(
      ask([way({ do: 'I will split the change into small commits.' })])
        ?.dropped,
    ).toBe(0);
  });

  it('finds a quote copied from text that was made safe for the prompt', () => {
    const r = ask([
      way({ quote: "Run 'npm test' on @\u200Bsrc/a.ts before you stop" }),
    ]);
    expect(r?.ways).toHaveLength(1);
  });

  it('is null for a wrong shape', () => {
    const o = { known: new Set<string>(), sessions };
    for (const raw of [null, 'x', [], {}, { ways: 'none' }, { ways: {} }])
      expect(waysAnswer(raw, o)).toBeNull();
    expect(waysAnswer({ ways: [] }, o)).toEqual({ ways: [], dropped: 0 });
  });
});
