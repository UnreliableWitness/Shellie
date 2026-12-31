import { describe, expect, it } from 'vitest';
import {
  claudeLimitModel,
  type PlanLimit,
  planLimitOf,
  planLimits,
  untilWords,
} from './planLimit';
import { planLimitOfModel } from './unattended';

const at = (h: number, m = 0) => new Date(2026, 9, 19, h, m).toISOString();
const now = new Date(2026, 9, 19, 12);
const whole: PlanLimit = {
  agent: 'claude',
  model: null,
  at: at(11),
  until: at(15),
};
const fable: PlanLimit = { ...whole, model: 'fable', until: at(20) };
const codex: PlanLimit = { ...whole, agent: 'codex' };
const answer = (when: string, model = 'claude-opus-5-6') => ({
  tool: 'claude-code' as const,
  model,
  at: when,
});

describe('planLimits', () => {
  it('holds until it resets', () => {
    expect(planLimits([], [whole], [], now)).toEqual([whole]);
    expect(planLimits([whole], [], [], now)).toEqual([whole]);
    expect(planLimits([whole], [], [], new Date(2026, 9, 19, 15))).toEqual([]);
  });
  it('ends when Claude Code answers again, but not by an answer that had begun before', () => {
    expect(planLimits([whole], [], [answer(at(11, 1))], now)).toEqual([whole]);
    expect(planLimits([whole], [], [answer(at(11, 30))], now)).toEqual([]);
    // Another model answers: nothing about the one at its limit.
    expect(planLimits([fable], [], [answer(at(11, 30))], now)).toEqual([fable]);
    expect(
      planLimits([fable], [], [answer(at(11, 30), 'claude-fable-5-2')], now),
    ).toEqual([]);
  });
  it('goes by what Codex said last', () => {
    const room = { ...codex, at: at(11, 5), until: null };
    expect(planLimits([codex], [room], [], now)).toEqual([]);
    expect(planLimits([], [room, codex], [], now)).toEqual([]);
    expect(planLimits([codex], [], [answer(at(11, 30))], now)).toEqual([codex]);
  });
});

it('is for the agent and the model it was said of', () => {
  const both = [whole, fable, codex];
  expect(planLimitOf(both, { agent: 'claude', model: 'opus' })).toBe(whole);
  expect(planLimitOf(both, { agent: 'claude', model: 'fable' })).toBe(fable);
  expect(planLimitOf([fable], { agent: 'claude', model: 'opus' })).toBeNull();
  expect(planLimitOf([fable], { agent: 'claude' })).toBeNull();
  expect(planLimitOf(both, { agent: 'opencode', model: 'x/y' })).toBeNull();
  expect(planLimitOfModel(both, 'claude-code:sonnet')).toBe(whole);
  expect(planLimitOfModel(both, 'codex:gpt-6.3-astra')).toBe(codex);
  expect(planLimitOfModel([whole], 'codex:gpt-6.3-astra')).toBeNull();
  // OpenCode with an Anthropic key does not run on the plan.
  expect(planLimitOfModel(both, 'anthropic/claude-opus')).toBeNull();
});

it('reads the model from what Claude Code says', () => {
  expect(claudeLimitModel('five_hour', "You've hit your 5-hour limit")).toBe(
    null,
  );
  expect(
    claudeLimitModel(
      'seven_day_overage_included',
      "You've hit your Fable limit",
    ),
  ).toBe('fable');
  expect(claudeLimitModel('seven_day_opus', 'Something else')).toBe('opus');
  expect(claudeLimitModel('seven_day', "You've hit your weekly limit")).toBe(
    null,
  );
});

it('says when it resets, with the day when that is another one', () => {
  expect(untilWords(at(15), now)).not.toMatch(/Mon/);
  expect(untilWords(new Date(2026, 9, 20, 3).toISOString(), now)).toMatch(
    /^Tue /,
  );
  expect(untilWords(new Date(2026, 9, 29, 3).toISOString(), now)).toBe(
    'Thu 29 Oct',
  );
});

it('keeps the week’s limit behind a later one of five hours', () => {
  const week = { ...whole, until: new Date(2026, 9, 21).toISOString() };
  const five = { ...whole, at: at(11, 30) };
  expect(planLimits([week], [five], [], now)).toEqual([
    { ...five, until: week.until },
  ]);
});
