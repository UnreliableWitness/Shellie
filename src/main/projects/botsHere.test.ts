import { describe, expect, it } from 'vitest';
import {
  botGrant,
  BotsSettingsSchema,
  type BotPage,
  type BotsAll,
} from '../../shared/bots';
import type { BotHold } from '../../shared/botView';
import { botsHere as hereWith } from './botsHere';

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

/** With nothing held. */
const botsHere = (
  all: BotsAll,
  id: string,
  pages: () => Promise<{ bots: BotPage[] }>,
) =>
  hereWith(all, id, pages, {
    installId: 'here',
    off: null,
    holdOf: () => null,
  });

describe('botsHere', () => {
  it('a bot that needs an agent waits for the person; one whose hold goes over by itself is on', async () => {
    const all = allWith({
      enabled: true,
      model: 'm',
      testedModel: 'm',
      accepted: { triage: botGrant(TRIAGE), keeper: botGrant(KEEPER) },
    });
    const pages = async () => ({ bots: [TRIAGE, KEEPER] });
    const held = (why: BotHold) =>
      hereWith(all, 'c1', pages, {
        installId: 'here',
        off: null,
        holdOf: (b) => (b.id === 'triage' ? { why, reason: null } : null),
      });
    for (const why of ['model-gone', 'agent-off', 'no-price'] as const)
      expect(await held(why)).toEqual({ triage: 'waits', keeper: 'on' });
    for (const why of ['bot-limit', 'agent-waits', 'models-unread'] as const)
      expect(await held(why)).toEqual({ triage: 'on', keeper: 'on' });
  });

  it('the Security auditor of another computer asks this person nothing', async () => {
    const auditor = (installId: string) => ({
      ...page('security-auditor', 'auditor'),
      runner: { installId, name: 'Robin' },
    });
    const all = allWith({ enabled: true, model: 'm', testedModel: 'm' });
    const on = (installId: string) =>
      botsHere(all, 'c1', async () => ({ bots: [auditor(installId)] }));
    expect(await on('here')).toEqual({ 'security-auditor': 'waits' });
    expect(await on('there')).toEqual({ 'security-auditor': 'not-on' });
  });

  it('Shellie switched the bots off here: the Security auditor goes on', async () => {
    const auditor = {
      ...page('security-auditor', 'auditor'),
      runner: { installId: 'here', name: 'Robin' },
    };
    expect(
      await hereWith(
        allWith({
          enabled: true,
          model: 'm',
          testedModel: 'm',
          accepted: {
            triage: botGrant(TRIAGE),
            'security-auditor': botGrant(auditor),
          },
        }),
        'c1',
        async () => ({ bots: [TRIAGE, auditor] }),
        { installId: 'here', off: 'Git is not found', holdOf: () => null },
      ),
    ).toEqual({ triage: 'waits', 'security-auditor': 'on' });
  });

  it('Shellie switched the bots off here: the ones that would run wait for the person, also while paused', async () => {
    const pages = async () => ({ bots: [TRIAGE, KEEPER] });
    for (const paused of [false, true])
      expect(
        await hereWith(
          allWith({
            enabled: true,
            paused,
            model: 'm',
            testedModel: 'm',
            accepted: { triage: botGrant(TRIAGE), keeper: botGrant(KEEPER) },
            off: ['keeper'],
          }),
          'c1',
          pages,
          {
            installId: 'here',
            off: 'Git is not found',
            holdOf: () => null,
          },
        ),
      ).toEqual({ triage: 'waits', keeper: 'not-on' });
  });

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
