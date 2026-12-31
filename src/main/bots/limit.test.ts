import { describe, expect, it } from 'vitest';
import { botLimit, botModelPriced } from './limit';

it('knows whether a model has a price, whichever agent it is of', () => {
  expect(botModelPriced('claude-code:sonnet')).toBe(true);
  expect(botModelPriced('codex:gpt-6.3-astra')).toBe(true);
  expect(botModelPriced('codex:gpt-nobody-knows')).toBe(false);
  expect(botModelPriced('nobody/knows')).toBe(false);
});

describe('this computer’s limit for all projects', () => {
  const reader = (byProject: Record<string, number>) => ({
    dreamTokens: (_since: number, _until: number, prefix = '') => {
      const project = Object.keys(byProject).find((p) => prefix.includes(p));
      return { tokens: project ? byProject[project] : 0, requests: [] };
    },
  });

  it('adds up every project’s bots, also what Claude Code runs reported, and stops them all at the limit', async () => {
    const l = botLimit({
      reader: reader({ c1: 300_000, c2: 450_000 }),
      reported: (project) =>
        project === 'c2'
          ? { tokens: 250_000, eur: null }
          : { tokens: 0, eur: 0 },
      limit: () => ({ kind: 'tokens', perDay: 500_000 }),
      computer: {
        projects: () => ['c1', 'c2'],
        limit: () => ({ kind: 'tokens', perDay: 1_000_000 }),
      },
      now: () => Date.parse('2026-12-07T12:00:00Z'),
    });
    expect(await l.computerUsage()).toEqual({ tokens: 1_000_000, eur: null });
    expect(await l.computerHasRoom()).toBe(false);
    // The project's own limit still says what it says: c1 has room of its own.
    expect(await l.hasRoom('c1')).toBe(true);
  });

  it('under the limit there is room; without one, nothing holds the computer', async () => {
    const l = botLimit({
      reader: reader({ c1: 10 }),
      limit: () => null,
      computer: {
        projects: () => ['c1'],
        limit: () => ({ kind: 'tokens', perDay: 1_000_000 }),
      },
      now: Date.now,
    });
    expect(await l.computerHasRoom()).toBe(true);
    const free = botLimit({
      reader: reader({}),
      limit: () => null,
      now: Date.now,
    });
    expect(await free.computerHasRoom()).toBe(true);
  });
});
