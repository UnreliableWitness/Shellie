import { describe, expect, it } from 'vitest';
import {
  botGrant,
  BotsSettingsSchema,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import { botsHere } from './botsHere';

const page = (id: string, kind: BotPage['kind']): BotPage => ({
  id,
  name: id,
  kind,
  since: '2026-12-01T00:00:00.000Z',
  job: 'Do the work.',
});
const TRIAGE = page('triage', 'triage');
const KEEPER = page('keeper', 'keeper');
const FIXER = page('fixer', 'keeper');

const allWith = (s: Partial<Record<string, unknown>>): BotsAll => ({
  projects: { c1: BotsSettingsSchema.parse(s) },
});

describe('botsHere', () => {
  it('reads each bot page as its card shows it: on with a tested model, waiting for a tick or a model, or not on', async () => {
    const accepted = {
      triage: botGrant(TRIAGE),
      keeper: botGrant(KEEPER),
      fixer: botGrant(FIXER),
    };
    const pages = async () => ({ bots: [TRIAGE, KEEPER, FIXER] });
    const on = allWith({
      enabled: true,
      model: 'm',
      testedModel: 'm',
      accepted: { ...accepted, keeper: 'an older grant' },
      off: ['fixer'],
    });
    expect(await botsHere(on, 'c1', pages)).toEqual({
      triage: 'on',
      keeper: 'waits',
      fixer: 'not-on',
    });
    // A model not tested here: nothing runs yet, so each bot that would run waits.
    const untested = allWith({
      enabled: true,
      model: 'm',
      testedModel: null,
      accepted,
    });
    expect(await botsHere(untested, 'c1', pages)).toEqual({
      triage: 'waits',
      keeper: 'waits',
      fixer: 'waits',
    });
    // A model of its own, always a tested one, is enough for that bot.
    const own = allWith({
      enabled: true,
      accepted,
      agents: { keeper: 'claude-code:haiku' },
    });
    expect(await botsHere(own, 'c1', pages)).toEqual({
      triage: 'waits',
      keeper: 'on',
      fixer: 'waits',
    });
    // Paused on this computer: each bot that would run is paused.
    expect(
      await botsHere(
        allWith({
          enabled: true,
          paused: true,
          model: 'm',
          testedModel: 'm',
          accepted,
        }),
        'c1',
        pages,
      ),
    ).toEqual({ triage: 'paused', keeper: 'paused', fixer: 'paused' });
    // Bots not switched on here, or another connection's settings: none is on.
    expect(await botsHere(allWith({}), 'c1', pages)).toEqual({
      triage: 'not-on',
      keeper: 'not-on',
      fixer: 'not-on',
    });
    expect(await botsHere(on, 'c2', pages)).toEqual({
      triage: 'not-on',
      keeper: 'not-on',
      fixer: 'not-on',
    });
  });
});
