import { describe, expect, it } from 'vitest';
import { botState, STATE_WORDS, type BotState } from './botState';
import type { BotCard, BotHold, BotsView } from './botView';
import { defaultBots } from './bots';

type Facts = {
  enabled?: boolean;
  /** Why Shellie switched the bots off here. */
  shellieOff?: string;
  offHere?: boolean;
  allowed?: boolean;
  hold?: BotHold;
  shadow?: boolean;
  paused?: boolean;
  elsewhere?: boolean;
  auditor?: boolean;
};
const stateOf = (f: Facts): BotState => {
  const view = {
    settings: {
      ...defaultBots(),
      enabled: f.enabled ?? true,
      paused: f.paused ?? false,
      off: f.offHere ? ['triage'] : [],
    },
    off: f.shellieOff ?? null,
  } as BotsView;
  const card = {
    bot: {
      id: 'triage',
      kind: f.auditor ? 'auditor' : 'triage',
      ...(f.shadow ? { shadow: true } : {}),
    },
    allowed: f.allowed ?? true,
    hold: f.hold ? { why: f.hold, reason: null } : null,
    state: f.elsewhere ? 'elsewhere' : 'on',
  } as BotCard;
  return botState(view, card);
};

describe('the one state of a bot', () => {
  it.each<[string, Facts, BotState]>([
    ['allowed and practising', { shadow: true }, 'practising'],
    ['allowed and live', {}, 'live'],
    ['no OK', { allowed: false }, 'needs-ok'],
    ['switched off here', { offHere: true }, 'off-here'],
    ['this computer runs none', { enabled: false }, 'all-off'],
    [
      'Shellie switched them off',
      { shellieOff: 'git is not found' },
      'all-off',
    ],
    [
      'the Security auditor goes on when Shellie switched the others off',
      { shellieOff: 'git is not found', auditor: true },
      'live',
    ],
    [
      'and not when the person did',
      { enabled: false, shellieOff: 'x', auditor: true },
      'all-off',
    ],
    ['no agent', { hold: 'no-model' }, 'no-agent'],
    ['its model is gone', { hold: 'model-gone' }, 'no-agent'],
    ['its agent switched off', { hold: 'agent-off' }, 'no-agent'],
    ['its model has no price', { hold: 'no-price' }, 'no-agent'],
    // These pass by themselves.
    ['its agent waits', { hold: 'agent-waits' }, 'live'],
    [
      'the models are not read',
      { hold: 'models-unread', shadow: true },
      'practising',
    ],
    ['its own limit is used', { hold: 'bot-limit' }, 'live'],
    // A pause is said once on top of a page.
    ['paused', { paused: true }, 'live'],
  ])('%s', (_name, facts, state) => expect(stateOf(facts)).toBe(state));

  it.each<[string, Facts, BotState]>([
    [
      'a new bot on a computer that runs none needs its OK, which starts them',
      { allowed: false, enabled: false },
      'needs-ok',
    ],
    [
      'an allowed one there does not',
      { allowed: true, enabled: false },
      'all-off',
    ],
    [
      'no OK and no agent',
      { allowed: false, hold: 'no-model', shadow: true },
      'needs-ok',
    ],
    [
      'said no to: it does not ask again',
      { allowed: false, offHere: true },
      'off-here',
    ],
    [
      'off here where none runs',
      { offHere: true, enabled: false, shellieOff: 'x' },
      'off-here',
    ],
    [
      'off here without an agent',
      { offHere: true, hold: 'no-model' },
      'off-here',
    ],
    [
      'none runs, and it has no agent',
      { enabled: false, hold: 'no-model' },
      'all-off',
    ],
    [
      'practising without an agent',
      { shadow: true, hold: 'agent-off' },
      'no-agent',
    ],
    [
      'another computer’s asks nothing here, whatever this one lacks',
      { elsewhere: true, allowed: false, enabled: false, offHere: true },
      'elsewhere',
    ],
  ])('%s', (_name, facts, state) => expect(stateOf(facts)).toBe(state));

  it('a page this Shellie cannot run has no card: that comes before everything', () => {
    const off = { settings: defaultBots(), off: 'x' } as BotsView;
    for (const reason of ['newer-shellie', 'unreadable'] as const)
      expect(botState(off, { id: 'prepare', reason })).toBe('cannot');
  });

  it('every state has its words, none of them ours', () => {
    expect(
      Object.fromEntries(
        Object.entries(STATE_WORDS).map(([k, w]) => [k, w.name]),
      ),
    ).toEqual({
      cannot: 'Can’t run',
      elsewhere: 'Not here',
      'needs-ok': 'Needs your OK',
      'off-here': 'Off here',
      'all-off': 'Bots are off here',
      'no-agent': 'Choose an agent',
      practising: 'Practising',
      live: 'Live',
    });
    expect(STATE_WORDS.practising.says).toBe(
      'It does the real work and shows the result only here.',
    );
    expect(STATE_WORDS.live.says).toBe(
      'It posts what it finds, for the whole team to see.',
    );
    for (const w of Object.values(STATE_WORDS)) {
      expect(w.says).toMatch(/\.$/);
      expect(`${w.name} ${w.says}`).not.toMatch(/crew|shadow|\btick|—|'/i);
    }
  });
});
