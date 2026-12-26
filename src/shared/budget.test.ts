import { describe, expect, it } from 'vitest';
import {
  budgetMonth,
  BUDGETS,
  dayKey,
  storedVendorOf,
  tokensOf,
  vendorOf,
  VENDORS,
} from './budget';

describe('dayKey', () => {
  it('uses local dates', () =>
    expect(dayKey(new Date(2026, 9, 5, 23, 30))).toBe('2026-10-05'));
});

describe('budgetMonth', () => {
  it('runs from the 1st by default', () => {
    const m = budgetMonth(new Date(2026, 9, 19, 12), 1);
    expect(dayKey(m.start)).toBe('2026-10-01');
    expect(dayKey(m.end)).toBe('2026-11-01');
    expect(m.days).toHaveLength(31);
  });
  it('starts on day 15 of last month when today is before the 15th', () => {
    const m = budgetMonth(new Date(2026, 9, 3, 9), 15);
    expect(dayKey(m.start)).toBe('2026-09-15');
    expect(dayKey(m.end)).toBe('2026-10-15');
    expect(m.days[0]).toBe('2026-09-15');
    expect(m.days.at(-1)).toBe('2026-10-14');
  });
  it('steps back with an offset, across a year', () => {
    const m = budgetMonth(new Date(2026, 0, 10), 1, -1);
    expect(dayKey(m.start)).toBe('2025-12-01');
    expect(m.days).toHaveLength(31);
  });
});

describe('tokensOf', () => {
  it('adds all token kinds', () =>
    expect(
      tokensOf({
        inputTokens: 1,
        outputTokens: 2,
        cacheReadTokens: 3,
        cacheWrite5mTokens: 4,
        cacheWrite1hTokens: 5,
      }),
    ).toBe(15));
});

describe('vendorOf', () => {
  it('puts Claude Code and Anthropic OpenCode on Claude, Copilot CLI and Copilot OpenCode on Copilot, OpenAI on OpenAI, the rest on Other', () => {
    expect(vendorOf({ tool: 'claude-code', provider: 'anthropic' })).toBe(
      'claude',
    );
    expect(vendorOf({ tool: 'opencode', provider: 'anthropic' })).toBe(
      'claude',
    );
    expect(vendorOf({ tool: 'copilot-cli', provider: 'github-copilot' })).toBe(
      'copilot',
    );
    expect(vendorOf({ tool: 'opencode', provider: 'github-copilot' })).toBe(
      'copilot',
    );
    expect(vendorOf({ tool: 'opencode', provider: 'openai' })).toBe('openai');
    expect(vendorOf({ tool: 'codex', provider: 'openai' })).toBe('openai');
    // Someone else's server behind Codex sends its own bill.
    expect(vendorOf({ tool: 'codex', provider: 'azure' })).toBe('other');
    expect(vendorOf({ tool: 'opencode', provider: 'zai' })).toBe('other');
    expect(vendorOf({ tool: 'opencode', provider: '' })).toBe('other');
  });
});

describe('storedVendorOf', () => {
  it('writes only what an older Shellie and the cost server know', () => {
    const of = (provider: string) =>
      storedVendorOf({ tool: 'opencode', provider });
    expect(of('anthropic')).toBe('claude');
    expect(of('github-copilot')).toBe('copilot');
    expect(of('openai')).toBeNull();
    expect(of('zai')).toBeNull();
  });
});

describe('BUDGETS', () => {
  it('has a card per budget, each with its own amount in the settings', () => {
    expect(VENDORS).toEqual(['claude', 'copilot', 'openai', 'other']);
    expect(new Set(VENDORS.map((v) => BUDGETS[v].settingsKey)).size).toBe(4);
  });
});
