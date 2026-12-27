import { describe, expect, it } from 'vitest';
import {
  aBuild,
  aCheck,
  aDone,
  aFinding,
  aReview,
  aRound,
  aSteer,
} from '../../test-helpers/build';
import { PR_DESCRIPTION_MAX, prDescription } from '../../services/azureRepos';
import { pullBody } from './pullBody';

const MADE_BY = 'Made by the Implementer, by Shellie.';

describe('the text of a build’s pull request', () => {
  it('says what changed, how each criterion was checked, and what is open', () => {
    const text = pullBody(
      aBuild({
        rounds: [
          aRound({
            report: aDone({ unchecked: ['The page on a phone.'] }),
            checks: [
              aCheck({
                state: 'as-before',
                redBefore: true,
                says: 'The tests were red before the change too.',
              }),
            ],
            review: aReview([
              aFinding({ kind: 'note', says: 'The name is long.' }),
            ]),
          }),
        ],
      }),
    );
    for (const part of [
      'The basket keeps its code.',
      '- **The total is right.**\n  Checked: A new test.\n  Review: It does.',
      '## Not checked\n- The page on a phone.',
      'shop-api: The tests were red before the change too.',
      'src/basket.ts line 12: The name is long.',
    ])
      expect(text).toContain(part);
    expect(text.endsWith(MADE_BY)).toBe(true);
    expect(text).not.toContain('changed after the last check');
  });

  it('keeps every criterion and its own end within what a pull request may hold', () => {
    const long = 'word '.repeat(200);
    const criteria = Array.from({ length: 8 }, (_, i) => ({
      text: `Criterion ${i + 1} ${long}`,
      from: 'the item',
    }));
    const text = pullBody(
      aBuild({
        criteria,
        rounds: [
          aRound({
            report: aDone({
              summary: long,
              criteria: criteria.map((_, i) => ({
                criterion: i + 1,
                did: long,
                proof: long,
              })),
              unchecked: Array.from({ length: 10 }, () => long),
            }),
            review: aReview(
              Array.from({ length: 20 }, () =>
                aFinding({ kind: 'note', says: long }),
              ),
            ),
          }),
        ],
      }),
      { changedSince: true },
    );
    for (let i = 1; i <= 8; i += 1) expect(text).toContain(`Criterion ${i} `);
    expect(text).toContain('changed after the last check');
    const whole = prDescription({
      heading: `Bug 7: ${'t'.repeat(255)}`,
      commits: [],
      commitCount: 0,
      workItemUrl: `https://tracker.example/${'p'.repeat(150)}/7`,
      summary: text,
    });
    expect(whole.length).toBeLessThanOrEqual(PR_DESCRIPTION_MAX);
    expect(whole).toContain(MADE_BY);
  });

  it('says what was run and what was seen', () => {
    const body = pullBody(aBuild({ rounds: [aRound({ report: aDone() })] }));
    expect(body).toContain('## What was run and seen');
    expect(body).toContain('- npm test: All 4 tests pass.');
    expect(
      pullBody(
        aBuild({ rounds: [aRound({ report: aDone({ evidence: [] }) })] }),
      ),
    ).not.toContain('What was run');
  });

  const over = { until: 'x', told: true };
  it('names the last direction a person gave, under the summary, and never their note', () => {
    const text = pullBody(
      aBuild({
        rounds: [aRound({ report: aDone() })],
        steers: [
          aSteer({ ...over, direction: 'The new exporter.' }),
          aSteer({
            ...over,
            direction: 'The old exporter.\nKeep the columns.',
            note: 'NOTE for you',
          }),
          aSteer({ ...over, note: 'NOTE again' }),
        ],
      }),
    );
    expect(text).toContain(
      'The basket keeps its code.\n\nSteered by a person: The old exporter. Keep the columns.\n\n## Done means',
    );
    expect(text).not.toMatch(/NOTE|new exporter/);
  });

  it('keeps that to one line of 260 characters, as text only', () => {
    const direction = `See https://bad.example and @someone ${'word '.repeat(110)}`;
    const line = pullBody(aBuild({ steers: [aSteer({ ...over, direction })] }))
      .split('\n')
      .find((l) => l.startsWith('Steered by a person: '));
    expect(line).toHaveLength(260);
    expect(line).not.toMatch(/https:|@/);
  });

  it.each([
    ['nobody steered it', undefined],
    ['they only wrote a note', [aSteer({ ...over, note: 'NOTE' })]],
    ['a person still has it', [aSteer()]],
  ])('names no direction when %s', (_, steers) => {
    const text = pullBody(aBuild({ steers }));
    expect(text).not.toMatch(/Steered|NOTE/);
  });

  it('takes what an agent wrote as text only', () => {
    const text = pullBody(
      aBuild({
        rounds: [
          aRound({
            report: aDone({
              summary: 'See https://bad.example and @someone <b>now</b>',
            }),
          }),
        ],
      }),
    );
    expect(text).not.toMatch(/https:|@|<b>/);
  });
});
