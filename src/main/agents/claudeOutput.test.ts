import { describe, expect, it } from 'vitest';
import type { BudgetTokens } from '../../shared/budget';
import { priceBook } from '../pricing/priceBook';
import { claudeRunOf, usedOf } from './claudeOutput';

const init = { type: 'system', subtype: 'init', session_id: 's-1' };
const result = (over: Record<string, unknown> = {}) => ({
  type: 'result',
  subtype: 'success',
  is_error: false,
  session_id: 's-1',
  result: 'done',
  modelUsage: {
    'claude-haiku-5-5': {
      inputTokens: 4,
      outputTokens: 1200,
      cacheReadInputTokens: 10_000,
      cacheCreationInputTokens: 5000,
      cacheCreationEphemeral1hInputTokens: 4000,
    },
  },
  ...over,
});
const lines = (...l: unknown[]) => l.map((x) => JSON.stringify(x)).join('\n');

describe('what a Claude Code run says', () => {
  it('its session, and what each model used', () => {
    const r = claudeRunOf(lines(init, { type: 'assistant' }, result()));
    expect(r.failed).toBeNull();
    expect(r.sessionId).toBe('s-1');
    expect(r.byModel).toEqual({
      'claude-haiku-5-5': {
        inputTokens: 4,
        outputTokens: 1200,
        cacheReadTokens: 10_000,
        cacheWrite5mTokens: 1000,
        cacheWrite1hTokens: 4000,
      },
    });
    const used = usedOf(r.requests, r.byModel);
    expect(used.tokens).toBe(16_204);
    expect(used.eur).toBeGreaterThan(0);
  });

  it('a result that names no model is not a run to post', () => {
    for (const modelUsage of [{}, undefined])
      expect(claudeRunOf(lines(init, result({ modelUsage }))).failed).toBe(
        'Claude Code did not say which model answered',
      );
  });

  it('without a result line it counts the messages it printed, each once', () => {
    const said = (id: string, output_tokens: number) => ({
      type: 'assistant',
      session_id: 's-1',
      message: {
        id,
        model: 'claude-haiku-5-5',
        usage: {
          input_tokens: 10,
          output_tokens,
          cache_read_input_tokens: 100,
        },
      },
    });
    const r = claudeRunOf(
      lines(init, said('m1', 5), said('m1', 40), said('m2', 7)) + '\r\n',
    );
    expect(r.failed).toBe('Claude Code stopped');
    expect(usedOf(r.requests, r.byModel).tokens).toBe(150 + 117);
  });

  it('no result line: it stopped', () => {
    expect(claudeRunOf(lines(init)).failed).toBe('Claude Code stopped');
    expect(claudeRunOf('not json').failed).toBe('Claude Code stopped');
  });

  it('an error result carries its words', () => {
    expect(
      claudeRunOf(
        lines(init, result({ is_error: true, result: 'Usage limit reached' })),
      ).failed,
    ).toBe('Claude Code stopped: Usage limit reached');
  });

  it('a model without a price makes the whole run unpriced', () => {
    expect(
      usedOf([], {
        'claude-unknown-9': {
          inputTokens: 1,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWrite5mTokens: 0,
          cacheWrite1hTokens: 0,
        },
      }),
    ).toEqual({ tokens: 2, newTokens: 2, eur: null });
  });
});

describe('what a run costs', () => {
  const use = (
    cacheReadTokens: number,
    outputTokens: number,
  ): BudgetTokens => ({
    inputTokens: 0,
    outputTokens,
    cacheReadTokens,
    cacheWrite5mTokens: 0,
    cacheWrite1hTokens: 0,
  });
  const HAIKU = 'claude-haiku-5-5';
  const said = (
    id: string,
    read: number,
    output_tokens: number,
    model = HAIKU,
  ) => ({
    type: 'assistant',
    message: {
      id,
      model,
      usage: { cache_read_input_tokens: read, output_tokens },
    },
  });
  const costOf = (...events: object[]) => {
    const r = claudeRunOf(lines(...events));
    return usedOf(r.requests, r.byModel);
  };
  const ended = (read: number, output: number, models = [HAIKU]) =>
    result({
      modelUsage: Object.fromEntries(
        models.map((m) => [
          m,
          { cacheReadInputTokens: read, outputTokens: output },
        ]),
      ),
    });
  /** In euros: Haiku reads for 0.01 and writes for 0.5 dollars a million, over 100K of input for five times that. */
  const eur = (usd: number) => usd * priceBook.usdToEur();

  it('prices every request by its own size, not the run as one large request', () => {
    const used = costOf(
      said('m1', 60_000, 1000),
      said('m2', 70_000, 1000),
      said('m3', 80_000, 1000),
      ended(210_000, 3000),
    );
    expect(used.tokens).toBe(213_000);
    expect(used.eur).toBeCloseTo(eur(0.0021 + 0.0015), 5);
  });

  it('a request that is large has the price of a large one', () => {
    const used = costOf(
      said('m1', 60_000, 1000),
      said('m2', 150_000, 1000),
      ended(210_000, 2000),
    );
    expect(used.eur).toBeCloseTo(
      eur(0.0006 + 0.0005 + 5 * (0.0015 + 0.0005)),
      5,
    );
  });

  it('what only the result tells is spread over the requests', () => {
    // The messages say the output only in part: 2 of the 4000 tokens.
    const used = costOf(
      said('m1', 60_000, 1),
      said('m2', 150_000, 1),
      ended(210_000, 4000),
    );
    expect(used.tokens).toBe(214_000);
    expect(used.eur).toBeCloseTo(eur(0.0006 + 0.001 + 5 * (0.0015 + 0.001)), 5);
  });

  it('a model that only the result names has the price of small requests', () => {
    const used = costOf(ended(210_000, 1000));
    expect(used.tokens).toBe(211_000);
    expect(used.eur).toBeCloseTo(eur(0.0021 + 0.0005), 5);
  });

  it('counts a model once when the result writes its name in another way', () => {
    const used = costOf(
      said('m1', 1000, 10, `${HAIKU}-20260901`),
      ended(1000, 10),
    );
    expect(used.tokens).toBe(1010);
  });

  it('a model that the result has under two names is counted once for each', () => {
    const used = costOf(
      said('m1', 1000, 300),
      result({
        modelUsage: {
          [`${HAIKU}[1m]`]: { cacheReadInputTokens: 600, outputTokens: 1000 },
          [HAIKU]: { cacheReadInputTokens: 400, outputTokens: 800 },
        },
      }),
    );
    expect(used.tokens).toBe(2800);
  });

  it('counts cache writes once when only the messages say how long they are kept', () => {
    const used = costOf(
      {
        type: 'assistant',
        message: {
          id: 'm1',
          model: HAIKU,
          usage: {
            cache_creation_input_tokens: 5000,
            cache_creation: { ephemeral_1h_input_tokens: 5000 },
          },
        },
      },
      result({ modelUsage: { [HAIKU]: { cacheCreationInputTokens: 6000 } } }),
    );
    expect(used.tokens).toBe(6000);
  });

  it('a message Claude Code wrote itself costs nothing', () => {
    expect(
      costOf(
        said('m1', 1000, 10),
        result({
          modelUsage: {
            [HAIKU]: { cacheReadInputTokens: 1000, outputTokens: 10 },
            '<synthetic>': { outputTokens: 0 },
          },
        }),
      ).eur,
    ).toBeGreaterThan(0);
    expect(
      costOf(said('m1', 1000, 10), said('m2', 0, 0, '<synthetic>')).eur,
    ).toBeGreaterThan(0);
  });

  it('a model without a price beside one that has one: no price', () => {
    expect(
      usedOf([
        { model: HAIKU, t: use(1, 1), size: 1 },
        { model: 'claude-unknown-9', t: use(1, 1), size: 1 },
      ]).eur,
    ).toBeNull();
  });
});
