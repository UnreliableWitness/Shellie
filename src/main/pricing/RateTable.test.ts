import { describe, expect, it, vi } from 'vitest';
import type { Rate, UsageEvent } from '../../shared/usage';
import { OFFICIAL_RATES } from './officialRates';
import { normalizeModel, priceEvent, round6, selectRate } from './RateTable';

const ev = (over: Partial<UsageEvent> = {}): UsageEvent => ({
  id: 'r1',
  taskId: 't1',
  tool: 'claude-code',
  sessionId: 's1',
  model: 'claude-opus-5-5',
  at: '2026-10-14T10:00:00.000Z',
  inputTokens: 1000,
  outputTokens: 500,
  cacheReadTokens: 10000,
  cacheWriteTokens: 2000,
  fast: false,
  ...over,
});

describe('normalizeModel', () => {
  it('strips the github-copilot/ prefix', () => {
    expect(normalizeModel('github-copilot/claude-sonnet-4.5')).toBe(
      'claude-sonnet-4-5',
    );
  });
  it('works a name out once', () => {
    const lower = vi.spyOn(String.prototype, 'toLowerCase');
    let calls: number;
    let ids: string[];
    try {
      ids = [1, 2, 3].map(() => normalizeModel('Anthropic/Claude-Once-9.9'));
      calls = lower.mock.calls.length;
    } finally {
      lower.mockRestore();
    }
    expect(new Set(ids).size).toBe(1);
    expect(calls).toBe(1);
  });
  it('maps provider prefixes, dotted versions and date suffixes', () => {
    expect(normalizeModel('claude-opus-5-5')).toBe('claude-opus-5-5');
    expect(normalizeModel('Claude-Sonnet-4.6')).toBe('claude-sonnet-4-6');
    expect(normalizeModel('anthropic.claude-haiku-4-5-20251001')).toBe(
      'claude-haiku-4-5',
    );
    expect(normalizeModel('openai/gpt-5.5')).toBe('gpt-5-5');
    expect(normalizeModel('  gpt-5.4-mini ')).toBe('gpt-5-4-mini');
  });
  it('strips a bracketed context suffix', () => {
    expect(normalizeModel('claude-opus-5-5[1m]')).toBe('claude-opus-5-5');
    expect(normalizeModel('claude-sonnet-4-5-20250929[1m]')).toBe(
      'claude-sonnet-4-5',
    );
  });
});

describe('selectRate', () => {
  it('prices Claude Fable 5.2 and Mythos 5.2 at their own rate, fast mode too', () => {
    for (const model of ['claude-fable-5-2', 'claude-mythos-5-2']) {
      expect(selectRate(OFFICIAL_RATES, model, 1000, false)).toMatchObject({
        id: 'anthropic-fable-5-2',
        inputPerM: 8,
        cachedInputPerM: 0.2,
        cacheWritePerM: 10,
        outputPerM: 40,
      });
      expect(selectRate(OFFICIAL_RATES, model, 1000, true)).toMatchObject({
        id: 'anthropic-fable-5-2-fast',
        inputPerM: 16,
        outputPerM: 80,
      });
    }
    expect(
      selectRate(OFFICIAL_RATES, 'claude-fable-5-1', 1000, false)?.id,
    ).toBe('anthropic-fable-5-1');
  });

  it('prices Claude Opus 5.6 and Sonnet 5.6 at their own rate, fast mode on Opus', () => {
    expect(
      selectRate(OFFICIAL_RATES, 'claude-opus-5-6[1m]', 1000, false),
    ).toMatchObject({
      id: 'anthropic-opus-5-6',
      inputPerM: 4,
      cachedInputPerM: 0.2,
      cacheWritePerM: 5,
      cacheWrite1hPerM: 8,
      outputPerM: 20,
    });
    expect(
      selectRate(OFFICIAL_RATES, 'claude-opus-5-6', 1000, true),
    ).toMatchObject({
      id: 'anthropic-opus-5-6-fast',
      inputPerM: 8,
      cachedInputPerM: 0.4,
      cacheWritePerM: 10,
      outputPerM: 40,
    });
    // Copilot writes the version with a dot.
    expect(
      selectRate(OFFICIAL_RATES, 'claude-sonnet-5.6', 1000, false),
    ).toMatchObject({
      id: 'anthropic-sonnet-5-6',
      inputPerM: 2,
      cachedInputPerM: 0.1,
      cacheWritePerM: 2.5,
      cacheWrite1hPerM: 4,
      outputPerM: 10,
    });
  });

  it('picks the default tier below the threshold and the long-context tier above it', () => {
    expect(
      selectRate(OFFICIAL_RATES, 'claude-haiku-5-5', 99_999, false)?.inputPerM,
    ).toBe(0.1);
    expect(
      selectRate(OFFICIAL_RATES, 'claude-haiku-5-5', 100_000, false)?.inputPerM,
    ).toBe(0.5);
    expect(
      selectRate(OFFICIAL_RATES, 'gpt-5.5', 300_000, false)?.inputPerM,
    ).toBe(10);
  });
  it('uses fast rows only for fast requests', () => {
    expect(
      selectRate(OFFICIAL_RATES, 'claude-opus-5-5', 10, true)?.inputPerM,
    ).toBe(8);
    expect(
      selectRate(OFFICIAL_RATES, 'claude-opus-5-5', 10, false)?.inputPerM,
    ).toBe(4);
  });
  it('returns null for unknown models', () => {
    expect(selectRate(OFFICIAL_RATES, 'some-new-model', 10, false)).toBeNull();
  });
});

describe('priceEvent', () => {
  it('prices all four token kinds and snapshots the rate', () => {
    const p = priceEvent(OFFICIAL_RATES, ev());
    // opus 5.5: 1000*4 + 10000*0.2 + 2000*5 + 500*20 = 4000+2000+10000+10000 = 26000 per 1e6
    expect(p.costUsd).toBe(0.026);
    expect(p.rate).toMatchObject({
      inputPerM: 4,
      cachedInputPerM: 0.2,
      cacheWritePerM: 5,
      outputPerM: 20,
    });
    expect(p.rateId).toBeTruthy();
  });
  it('leaves unknown models unpriced', () => {
    expect(priceEvent(OFFICIAL_RATES, ev({ model: 'mystery-1' }))).toEqual({
      costUsd: null,
      rateId: null,
      rate: null,
    });
  });
  it('rounds to 6 decimals', () => {
    expect(round6(0.1234567)).toBe(0.123457);
  });
  it('prices a Copilot model by its normalised name', () => {
    const rates: Rate[] = [
      {
        id: 'x',
        label: 'GPT-5.5',
        match: ['gpt-5-5'],
        minInputTokens: 0,
        fast: false,
        inputPerM: 5,
        cachedInputPerM: 0.5,
        cacheWritePerM: 0,
        outputPerM: 30,
      },
    ];
    expect(
      priceEvent(
        rates,
        ev({
          tool: 'copilot-cli',
          model: 'gpt-5.5',
          inputTokens: 1_000_000,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
      ).costUsd,
    ).toBe(5);
  });
});

describe('OFFICIAL_RATES', () => {
  it('has unique ids and non-negative prices', () => {
    expect(new Set(OFFICIAL_RATES.map((r) => r.id)).size).toBe(
      OFFICIAL_RATES.length,
    );
    for (const r of OFFICIAL_RATES)
      for (const k of [
        'inputPerM',
        'cachedInputPerM',
        'cacheWritePerM',
        'outputPerM',
      ] as const)
        expect(r[k]).toBeGreaterThanOrEqual(0);
  });
});

/** OpenAI's price list, read 2026-12-26: [input, cached, written, output] per million tokens. */
describe('OpenAI prices', () => {
  const at = (model: string, input: number, fast = false) => {
    const r = selectRate(OFFICIAL_RATES, model, input, fast)!;
    return [r.inputPerM, r.cachedInputPerM, r.cacheWritePerM, r.outputPerM];
  };
  it.each([
    ['gpt-6.3-astra', [8, 0.4, 10, 40], [16, 0.8, 20, 60]],
    ['gpt-6.2-astra', [8, 0.4, 10, 40], [16, 0.8, 20, 60]],
    ['gpt-6-astra', [10, 1, 12.5, 50], [20, 2, 25, 75]],
    ['gpt-6.2-sol', [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]],
    ['gpt-6.1-sol', [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]],
    ['gpt-6-sol', [2, 0.2, 2.5, 10], [4, 0.4, 5, 15]],
    ['gpt-6.1-terra', [1, 0.05, 1.25, 5], [2, 0.1, 2.5, 7.5]],
    ['gpt-6-luna', [0.1, 0.01, 0.125, 0.5], [0.2, 0.02, 0.25, 0.75]],
  ])('%s, also above 272,000 tokens and in fast mode', (model, short, long) => {
    const twice = (p: number[]) => p.map((x) => Math.round(x * 2e6) / 1e6);
    expect(at(model, 271_999)).toEqual(short);
    expect(at(model, 272_001)).toEqual(long);
    expect(at(model, 1000, true)).toEqual(twice(short));
    expect(at(model, 300_000, true)).toEqual(twice(long));
  });
});

describe('OpenAI fast mode and flex, for models Copilot lists too', () => {
  const at = (model: string, input: number, fast = false) => {
    const r = selectRate(OFFICIAL_RATES, model, input, fast)!;
    return [r.inputPerM, r.cachedInputPerM, r.cacheWritePerM, r.outputPerM];
  };
  it.each([
    ['gpt-5.6-sol', [10, 1, 12.5, 60], [20, 2, 25, 90]],
    ['gpt-5.6-terra', [4, 0.4, 5, 24], [8, 0.8, 10, 36]],
    ['gpt-5.6-luna', [0.4, 0.04, 0.5, 2.4], [0.8, 0.08, 1, 3.6]],
    ['gpt-5.5', [12.5, 1.25, 0, 75], [12.5, 1.25, 0, 75]],
    ['gpt-5.4', [5, 0.5, 0, 30], [5, 0.5, 0, 30]],
    ['gpt-5.4-mini', [1.5, 0.15, 0, 9], [1.5, 0.15, 0, 9]],
    ['gpt-5.3-codex', [3.5, 0.35, 0, 28], [3.5, 0.35, 0, 28]],
  ])('%s in fast mode', (model, short, long) => {
    expect(at(model, 1000, true)).toEqual(short);
    expect(at(model, 300_000, true)).toEqual(long);
  });
  it.each([
    ['gpt-6-astra', [5, 0.5, 6.25, 25], [10, 1, 12.5, 37.5]],
    ['gpt-6.1-sol', [1, 0.05, 1.25, 5], [2, 0.1, 2.5, 7.5]],
    ['gpt-6-sol', [1, 0.1, 1.25, 5], [2, 0.2, 2.5, 7.5]],
    ['gpt-6.1-terra', [0.5, 0.025, 0.625, 2.5], [1, 0.05, 1.25, 3.75]],
    ['gpt-6-luna', [0.05, 0.005, 0.0625, 0.25], [0.1, 0.01, 0.125, 0.375]],
    ['gpt-5.6-sol', [2.5, 0.25, 3.125, 15], [5, 0.5, 6.25, 22.5]],
    ['gpt-5.6-terra', [1, 0.1, 1.25, 6], [2, 0.2, 2.5, 9]],
    ['gpt-5.6-luna', [0.1, 0.01, 0.125, 0.6], [0.2, 0.02, 0.25, 0.9]],
    ['gpt-5.5', [2.5, 0.25, 0, 15], [5, 0.5, 0, 22.5]],
    ['gpt-5.4', [1.25, 0.13, 0, 7.5], [2.5, 0.25, 0, 11.25]],
    ['gpt-5.4-mini', [0.375, 0.0375, 0, 2.25], [0.375, 0.0375, 0, 2.25]],
  ])('%s with flex', (model, short, long) => {
    expect(at(`${model}-flex`, 1000)).toEqual(short);
    expect(at(`${model}-flex`, 300_000)).toEqual(long);
  });
  it('has no flex price for a model that OpenAI does not list one for', () => {
    expect(
      selectRate(OFFICIAL_RATES, 'gpt-6.2-sol-flex', 1000, false),
    ).toBeNull();
  });
});

describe('1-hour cache writes', () => {
  it('prices every Anthropic rate at twice its input price', () => {
    const anthropic = OFFICIAL_RATES.filter((r) =>
      r.id.startsWith('anthropic-'),
    );
    expect(anthropic.length).toBeGreaterThan(5);
    for (const r of anthropic)
      expect(r.cacheWrite1hPerM).toBeCloseTo(r.inputPerM * 2, 6);
  });
  it('leaves other providers without a 1-hour price', () => {
    const other = OFFICIAL_RATES.filter((r) => !r.id.startsWith('anthropic-'));
    expect(other.length).toBeGreaterThan(0);
    for (const r of other) expect(r.cacheWrite1hPerM).toBeUndefined();
  });
});
