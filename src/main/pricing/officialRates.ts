import type { Rate } from '../../shared/usage';

export const OFFICIAL_RATES_AS_OF = '2026-10-14';

const r = (
  id: string,
  label: string,
  match: string[],
  p: [number, number, number, number],
  extra: Partial<Rate> = {},
): Rate => ({
  id,
  label,
  match,
  minInputTokens: 0,
  fast: false,
  inputPerM: p[0],
  cachedInputPerM: p[1],
  cacheWritePerM: p[2],
  outputPerM: p[3],
  ...extra,
});

/** Source: https://platform.claude.com/docs/en/about-claude/pricing (2026-10-14). [input, cache hit, 5m cache write, output] */
const ANTHROPIC: Rate[] = [
  // Claude Fable 5.2 / Mythos 5.2: $8 / $40, cache hit $0.20, 5m write 1.25x input; fast mode $16 / $80 (prices as of 2026-11-03).
  r(
    'anthropic-fable-5-2',
    'Claude Fable 5.2',
    ['claude-fable-5-2', 'claude-mythos-5-2'],
    [8, 0.2, 10, 40],
  ),
  r(
    'anthropic-fable-5-2-fast',
    'Claude Fable 5.2 (fast)',
    ['claude-fable-5-2', 'claude-mythos-5-2'],
    [16, 0.4, 20, 80],
    { fast: true },
  ),
  r(
    'anthropic-fable-5-1',
    'Claude Fable 5.1',
    ['claude-fable-5-1', 'claude-mythos-5-1'],
    [10, 0.25, 12.5, 50],
  ),
  r(
    'anthropic-fable-5',
    'Claude Fable 5',
    ['claude-fable-5', 'claude-mythos-5'],
    [10, 1, 12.5, 50],
  ),
  // Claude Opus 5.6 / Sonnet 5.6: the prices of the 5.5 models, fast mode on Opus too (pricing page, 2026-12-22).
  r(
    'anthropic-opus-5-6',
    'Claude Opus 5.6',
    ['claude-opus-5-6'],
    [4, 0.2, 5, 20],
  ),
  r(
    'anthropic-opus-5-6-fast',
    'Claude Opus 5.6 (fast)',
    ['claude-opus-5-6'],
    [8, 0.4, 10, 40],
    { fast: true },
  ),
  r(
    'anthropic-opus-5-5',
    'Claude Opus 5.5',
    ['claude-opus-5-5'],
    [4, 0.2, 5, 20],
  ),
  // Fast mode: $8 / $40; caching multipliers apply on top (Opus 5.5 hit = 0.05x input, 5m write = 1.25x).
  r(
    'anthropic-opus-5-5-fast',
    'Claude Opus 5.5 (fast)',
    ['claude-opus-5-5'],
    [8, 0.4, 10, 40],
    { fast: true },
  ),
  r('anthropic-opus-5', 'Claude Opus 5', ['claude-opus-5'], [5, 0.5, 6.25, 25]),
  r(
    'anthropic-opus-5-fast',
    'Claude Opus 5 (fast)',
    ['claude-opus-5'],
    [10, 1, 12.5, 50],
    { fast: true },
  ),
  r(
    'anthropic-opus-4-8',
    'Claude Opus 4.8',
    ['claude-opus-4-8'],
    [5, 0.5, 6.25, 25],
  ),
  r(
    'anthropic-opus-4-8-fast',
    'Claude Opus 4.8 (fast)',
    ['claude-opus-4-8'],
    [10, 1, 12.5, 50],
    { fast: true },
  ),
  r(
    'anthropic-opus-4-7',
    'Claude Opus 4.7 / 4.6 / 4.5',
    ['claude-opus-4-7', 'claude-opus-4-6', 'claude-opus-4-5'],
    [5, 0.5, 6.25, 25],
  ),
  r(
    'anthropic-opus-4-1',
    'Claude Opus 4.1 / 4',
    ['claude-opus-4-1', 'claude-opus-4'],
    [15, 1.5, 18.75, 75],
  ),
  r(
    'anthropic-sonnet-5-6',
    'Claude Sonnet 5.6',
    ['claude-sonnet-5-6'],
    [2, 0.1, 2.5, 10],
  ),
  r(
    'anthropic-sonnet-5-5',
    'Claude Sonnet 5.5',
    ['claude-sonnet-5-5'],
    [2, 0.1, 2.5, 10],
  ),
  r(
    'anthropic-sonnet-5',
    'Claude Sonnet 5',
    ['claude-sonnet-5'],
    [2, 0.2, 2.5, 10],
  ),
  r(
    'anthropic-sonnet-4-6',
    'Claude Sonnet 4.6 / 4.5 / 4',
    ['claude-sonnet-4-6', 'claude-sonnet-4-5', 'claude-sonnet-4'],
    [3, 0.3, 3.75, 15],
  ),
  r(
    'anthropic-haiku-5-5',
    'Claude Haiku 5.5',
    ['claude-haiku-5-5'],
    [0.1, 0.01, 0.125, 0.5],
  ),
  r(
    'anthropic-haiku-5-5-long',
    'Claude Haiku 5.5 (>100K input)',
    ['claude-haiku-5-5'],
    [0.5, 0.05, 0.625, 2.5],
    { minInputTokens: 100_000 },
  ),
  r(
    'anthropic-haiku-4-5',
    'Claude Haiku 4.5',
    ['claude-haiku-4-5'],
    [1, 0.1, 1.25, 5],
  ),
  r(
    'anthropic-haiku-3-5',
    'Claude Haiku 3.5',
    ['claude-3-5-haiku', 'claude-haiku-3-5'],
    [0.8, 0.08, 1, 4],
  ),
];

/** Source: https://docs.github.com/en/copilot/reference/copilot-billing/models-and-pricing (2026-10-14). [input, cached input, cache write, output]. Anthropic models via Copilot share the ids above, so only non-Anthropic models are listed here; Anthropic rows apply to both tools. */
const COPILOT: Rate[] = [
  r('copilot-gpt-5-mini', 'GPT-5 mini', ['gpt-5-mini'], [0.25, 0.025, 0, 2]),
  r(
    'copilot-gpt-5-3-codex',
    'GPT-5.3-Codex',
    ['gpt-5-3-codex'],
    [1.75, 0.175, 0, 14],
  ),
  r('copilot-gpt-5-4', 'GPT-5.4', ['gpt-5-4'], [2.5, 0.25, 0, 15]),
  r(
    'copilot-gpt-5-4-long',
    'GPT-5.4 (>272K input)',
    ['gpt-5-4'],
    [5, 0.5, 0, 22.5],
    { minInputTokens: 272_000 },
  ),
  r(
    'copilot-gpt-5-4-mini',
    'GPT-5.4 mini',
    ['gpt-5-4-mini'],
    [0.75, 0.075, 0, 4.5],
  ),
  r(
    'copilot-gpt-5-4-nano',
    'GPT-5.4 nano',
    ['gpt-5-4-nano'],
    [0.2, 0.02, 0, 1.25],
  ),
  r('copilot-gpt-5-5', 'GPT-5.5', ['gpt-5-5'], [5, 0.5, 0, 30]),
  r(
    'copilot-gpt-5-5-long',
    'GPT-5.5 (>272K input)',
    ['gpt-5-5'],
    [10, 1, 0, 45],
    { minInputTokens: 272_000 },
  ),
  r(
    'copilot-gpt-5-6-luna',
    'GPT-5.6 Luna',
    ['gpt-5-6-luna'],
    [0.2, 0.02, 0.25, 1.2],
  ),
  r(
    'copilot-gpt-5-6-luna-long',
    'GPT-5.6 Luna (>200K input)',
    ['gpt-5-6-luna'],
    [0.4, 0.04, 0.5, 1.8],
    { minInputTokens: 200_000 },
  ),
  r('copilot-gpt-5-6-sol', 'GPT-5.6 Sol', ['gpt-5-6-sol'], [4, 0.4, 5, 20]),
  r(
    'copilot-gpt-5-6-sol-long',
    'GPT-5.6 Sol (>272K input)',
    ['gpt-5-6-sol'],
    [8, 0.8, 10, 30],
    { minInputTokens: 272_000 },
  ),
  r(
    'copilot-gpt-5-6-terra',
    'GPT-5.6 Terra',
    ['gpt-5-6-terra'],
    [2, 0.2, 2.5, 12],
  ),
  r(
    'copilot-gpt-5-6-terra-long',
    'GPT-5.6 Terra (>272K input)',
    ['gpt-5-6-terra'],
    [4, 0.4, 5, 18],
    { minInputTokens: 272_000 },
  ),
  r('copilot-gpt-6-astra', 'GPT-6 Astra', ['gpt-6-astra'], [10, 1, 12.5, 50]),
  r(
    'copilot-gpt-6-astra-long',
    'GPT-6 Astra (>272K input)',
    ['gpt-6-astra'],
    [20, 2, 25, 75],
    { minInputTokens: 272_000 },
  ),
  r(
    'copilot-gpt-6-luna',
    'GPT-6 Luna',
    ['gpt-6-luna'],
    [0.1, 0.01, 0.125, 0.5],
  ),
  r(
    'copilot-gpt-6-luna-long',
    'GPT-6 Luna (>272K input)',
    ['gpt-6-luna'],
    [0.2, 0.02, 0.25, 0.75],
    { minInputTokens: 272_000 },
  ),
  r('copilot-gpt-6-sol', 'GPT-6 Sol', ['gpt-6-sol'], [2, 0.2, 2.5, 10]),
  r(
    'copilot-gpt-6-sol-long',
    'GPT-6 Sol (>272K input)',
    ['gpt-6-sol'],
    [4, 0.4, 5, 15],
    { minInputTokens: 272_000 },
  ),
  r('copilot-gpt-6-1-sol', 'GPT-6.1 Sol', ['gpt-6-1-sol'], [2, 0.1, 2.5, 10]),
  r(
    'copilot-gpt-6-1-sol-long',
    'GPT-6.1 Sol (>272K input)',
    ['gpt-6-1-sol'],
    [4, 0.2, 5, 15],
    { minInputTokens: 272_000 },
  ),
  r(
    'copilot-gemini-3-7-flash',
    'Gemini 3.7 Flash (promo to 2026-12-31)',
    ['gemini-3-7-flash'],
    [0.75, 0.075, 0, 3.75],
  ),
  r(
    'copilot-gemini-3-8-flash',
    'Gemini 3.8 Flash (promo to 2026-12-31)',
    ['gemini-3-8-flash'],
    [0.75, 0.075, 0, 3.75],
  ),
  r(
    'copilot-gemini-4-argon',
    'Gemini 4 Argon (promo to 2026-12-01)',
    ['gemini-4-argon'],
    [2, 0.1, 0, 10],
  ),
  r(
    'copilot-mai-code-1-1-flash',
    'MAI-Code-1.1-Flash',
    ['mai-code-1-1-flash'],
    [0.2, 0.02, 0, 1.2],
  ),
  r(
    'copilot-grok-4-5',
    'Grok 4.5 / 4.6 / 4.7',
    ['grok-4-5', 'grok-4-6', 'grok-4-7'],
    [2, 0.5, 0, 6],
  ),
  r(
    'copilot-grok-4-5-long',
    'Grok 4.5 / 4.6 / 4.7 (>200K input)',
    ['grok-4-5', 'grok-4-6', 'grok-4-7'],
    [4, 1, 0, 12],
    { minInputTokens: 200_000 },
  ),
  r('copilot-kimi-k3', 'Kimi K3', ['kimi-k3'], [3, 0.3, 0, 15]),
];

type Four = [number, number, number, number];
const twice = (p: Four) => p.map((x) => Math.round(x * 2e6) / 1e6) as Four;
/** The fast rows of a model, at double its prices, as OpenAI lists them. */
const fastOf = (id: string, label: string, short: Four, long: Four): Rate[] => [
  r(`openai-${id}-fast`, `${label} (fast)`, [id], twice(short), { fast: true }),
  r(
    `openai-${id}-fast-long`,
    `${label} (fast, >272K input)`,
    [id],
    twice(long),
    { fast: true, minInputTokens: 272_000 },
  ),
];
/** The rows for flex, slower at half the price. Codex's reader calls such a request `<model>-flex`. */
const flexOf = (
  id: string,
  label: string,
  short: Four,
  long?: Four,
): Rate[] => [
  r(`openai-${id}-flex`, `${label} (flex)`, [`${id}-flex`], short),
  ...(long
    ? [
        r(
          `openai-${id}-flex-long`,
          `${label} (flex, >272K input)`,
          [`${id}-flex`],
          long,
          { minInputTokens: 272_000 },
        ),
      ]
    : []),
];
const openai = (id: string, label: string, short: Four, long: Four): Rate[] => [
  r(`openai-${id}`, label, [id], short),
  r(`openai-${id}-long`, `${label} (>272K input)`, [id], long, {
    minInputTokens: 272_000,
  }),
  ...fastOf(id, label, short, long),
];

/**
 * Source: https://developers.openai.com/api/docs/pricing (2026-12-26). [input, cached input, 30-minute cache write,
 * output]. A model that Copilot also lists has its standard prices above, which are the same, and only its
 * fast and flex ones here. GPT-5.5 and older have no fast price for long input: their one fast price is used.
 */
const OPENAI: Rate[] = [
  ...openai(
    'gpt-6-3-astra',
    'GPT-6.3 Astra',
    [8, 0.4, 10, 40],
    [16, 0.8, 20, 60],
  ),
  ...openai(
    'gpt-6-2-astra',
    'GPT-6.2 Astra',
    [8, 0.4, 10, 40],
    [16, 0.8, 20, 60],
  ),
  ...openai('gpt-6-2-sol', 'GPT-6.2 Sol', [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]),
  ...openai(
    'gpt-6-1-terra',
    'GPT-6.1 Terra',
    [1, 0.05, 1.25, 5],
    [2, 0.1, 2.5, 7.5],
  ),
  ...fastOf('gpt-6-astra', 'GPT-6 Astra', [10, 1, 12.5, 50], [20, 2, 25, 75]),
  ...fastOf('gpt-6-1-sol', 'GPT-6.1 Sol', [2, 0.1, 2.5, 10], [4, 0.2, 5, 15]),
  ...fastOf('gpt-6-sol', 'GPT-6 Sol', [2, 0.2, 2.5, 10], [4, 0.4, 5, 15]),
  ...fastOf(
    'gpt-6-luna',
    'GPT-6 Luna',
    [0.1, 0.01, 0.125, 0.5],
    [0.2, 0.02, 0.25, 0.75],
  ),
  ...fastOf(
    'gpt-5-6-sol',
    'GPT-5.6 Sol',
    [5, 0.5, 6.25, 30],
    [10, 1, 12.5, 45],
  ),
  ...fastOf(
    'gpt-5-6-terra',
    'GPT-5.6 Terra',
    [2, 0.2, 2.5, 12],
    [4, 0.4, 5, 18],
  ),
  ...fastOf(
    'gpt-5-6-luna',
    'GPT-5.6 Luna',
    [0.2, 0.02, 0.25, 1.2],
    [0.4, 0.04, 0.5, 1.8],
  ),
  r('openai-gpt-5-5-fast', 'GPT-5.5 (fast)', ['gpt-5-5'], [12.5, 1.25, 0, 75], {
    fast: true,
  }),
  r('openai-gpt-5-4-fast', 'GPT-5.4 (fast)', ['gpt-5-4'], [5, 0.5, 0, 30], {
    fast: true,
  }),
  r(
    'openai-gpt-5-4-mini-fast',
    'GPT-5.4 mini (fast)',
    ['gpt-5-4-mini'],
    [1.5, 0.15, 0, 9],
    { fast: true },
  ),
  r(
    'openai-gpt-5-3-codex-fast',
    'GPT-5.3-Codex (fast)',
    ['gpt-5-3-codex'],
    [3.5, 0.35, 0, 28],
    { fast: true },
  ),
  ...flexOf(
    'gpt-6-astra',
    'GPT-6 Astra',
    [5, 0.5, 6.25, 25],
    [10, 1, 12.5, 37.5],
  ),
  ...flexOf(
    'gpt-6-1-sol',
    'GPT-6.1 Sol',
    [1, 0.05, 1.25, 5],
    [2, 0.1, 2.5, 7.5],
  ),
  ...flexOf('gpt-6-sol', 'GPT-6 Sol', [1, 0.1, 1.25, 5], [2, 0.2, 2.5, 7.5]),
  ...flexOf(
    'gpt-6-1-terra',
    'GPT-6.1 Terra',
    [0.5, 0.025, 0.625, 2.5],
    [1, 0.05, 1.25, 3.75],
  ),
  ...flexOf(
    'gpt-6-luna',
    'GPT-6 Luna',
    [0.05, 0.005, 0.0625, 0.25],
    [0.1, 0.01, 0.125, 0.375],
  ),
  ...flexOf(
    'gpt-5-6-sol',
    'GPT-5.6 Sol',
    [2.5, 0.25, 3.125, 15],
    [5, 0.5, 6.25, 22.5],
  ),
  ...flexOf(
    'gpt-5-6-terra',
    'GPT-5.6 Terra',
    [1, 0.1, 1.25, 6],
    [2, 0.2, 2.5, 9],
  ),
  ...flexOf(
    'gpt-5-6-luna',
    'GPT-5.6 Luna',
    [0.1, 0.01, 0.125, 0.6],
    [0.2, 0.02, 0.25, 0.9],
  ),
  ...flexOf('gpt-5-5', 'GPT-5.5', [2.5, 0.25, 0, 15], [5, 0.5, 0, 22.5]),
  ...flexOf('gpt-5-4', 'GPT-5.4', [1.25, 0.13, 0, 7.5], [2.5, 0.25, 0, 11.25]),
  ...flexOf('gpt-5-4-mini', 'GPT-5.4 mini', [0.375, 0.0375, 0, 2.25]),
];

/** Anthropic's 1-hour cache writes cost 2x base input (pricing page, 2026-10-14). */
const withHourWrites = (rates: Rate[]): Rate[] =>
  rates.map((x) => ({
    ...x,
    cacheWrite1hPerM: Math.round(x.inputPerM * 2 * 1e6) / 1e6,
  }));

export const OFFICIAL_RATES: Rate[] = [
  ...withHourWrites(ANTHROPIC),
  ...COPILOT,
  ...OPENAI,
];
