import { describe, expect, it } from 'vitest';
import {
  BOT_CREATURES,
  BOT_KINDS,
  BotReportSchema,
  BotsAllSchema,
  botGrant,
  botsOf,
  defaultBots,
  parseBotPage,
  renderBotPage,
  waitingForTick,
  type BotPage,
} from './bots';
import { AppSettingsSchema } from './usage';

const PAGE = `---
name: Triage
kind: triage
since: 2026-12-05T09:00:00Z
---

Rate every new work item.

Say what is missing.
`;
const bot: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: '2026-12-05T09:00:00.000Z',
  job: 'Rate every new work item.\n\nSay what is missing.',
};

describe('a bot page', () => {
  it('parses a page', () => {
    expect(parseBotPage('triage', PAGE)).toEqual({ ok: true, bot });
  });
  it('parses a page saved on Windows', () => {
    expect(parseBotPage('triage', PAGE.replaceAll('\n', '\r\n'))).toEqual({
      ok: true,
      bot,
    });
  });
  it('a page without since, or with a since that is not a time, is unreadable', () => {
    for (const since of ['', 'since: yesterday', 'since: 2026-12-05'])
      expect(
        parseBotPage(
          'triage',
          PAGE.replace('since: 2026-12-05T09:00:00Z', since),
        ),
      ).toEqual({ ok: false, id: 'triage', reason: 'unreadable' });
  });
  it('a page without frontmatter or without a job is unreadable', () => {
    expect(parseBotPage('triage', 'Just words.')).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
    expect(
      parseBotPage('triage', PAGE.slice(0, PAGE.indexOf('Rate'))),
    ).toMatchObject({ ok: false, reason: 'unreadable' });
  });
  it('an unknown kind needs a newer Shellie', () => {
    expect(
      parseBotPage('review', PAGE.replace('kind: triage', 'kind: review')),
    ).toEqual({ ok: false, id: 'review', reason: 'newer-shellie' });
  });
  it('an id that is not a plain name is unreadable', () => {
    for (const id of ['Triage', '../x', '', 'a b', 'x'.repeat(41)])
      expect(parseBotPage(id, PAGE)).toMatchObject({
        ok: false,
        reason: 'unreadable',
      });
  });
  it('round-trips', () => {
    expect(parseBotPage('triage', renderBotPage(bot))).toEqual({
      ok: true,
      bot,
    });
  });
  it('a name cannot break out of its line', () => {
    const odd = { ...bot, name: 'Tri\nkind: other' };
    expect(parseBotPage('triage', renderBotPage(odd))).toEqual({
      ok: true,
      bot: { ...bot, name: 'Tri kind: other' },
    });
  });
  it('ships a job for Triage', () => {
    expect(BOT_KINDS.triage.defaultJob.length).toBeGreaterThan(200);
    expect(botGrant('triage')).toBe('triage:comment,tags');
  });
});

describe('bot settings', () => {
  it('default to off', () => {
    expect(defaultBots()).toEqual({
      enabled: false,
      paused: false,
      off: [],
      model: null,
      testedModel: null,
      limit: { kind: 'tokens', perDay: 500_000 },
      when: 'agents-idle',
      mainsOnly: true,
      accepted: {},
    });
    expect(botsOf({ projects: {} }, 'c1')).toEqual(defaultBots());
  });
  it('a bots block that does not parse loads as off and the rest of the settings load', () => {
    const s = AppSettingsSchema.parse({
      version: 1,
      receiverPort: 4400,
      bots: { projects: { c1: { enabled: 'yes' } } },
    });
    expect(s.receiverPort).toBe(4400);
    expect(s.bots).toEqual({ projects: {} });
    expect(BotsAllSchema.parse(undefined)).toEqual({ projects: {} });
  });
  it('a new bot waits for a tick, an accepted one does not', () => {
    const s = defaultBots();
    expect(waitingForTick(s, [bot])).toEqual([bot]);
    expect(
      waitingForTick({ ...s, accepted: { triage: botGrant('triage') } }, [bot]),
    ).toEqual([]);
  });
  it('a bot whose grant changed waits again', () => {
    const s = { ...defaultBots(), accepted: { triage: 'triage:comment' } };
    expect(waitingForTick(s, [bot])).toEqual([bot]);
  });
  it('a bot switched off here does not wait', () => {
    expect(
      waitingForTick({ ...defaultBots(), off: ['triage'] }, [bot]),
    ).toEqual([]);
  });
});

describe('a report', () => {
  it('takes the shape the prompt asks for', () => {
    const r = BotReportSchema.parse({
      size: 'l',
      risk: 'medium',
      summary: 'Exports go to one place today.',
      brain: [{ page: 'wiki/exports.md', says: 'One destination.' }],
      code: [{ repo: 'fenix-export', file: 'src/upload.ts', says: 'Fixed.' }],
    });
    expect(r.closeTo).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(r.code[0].lines).toBeUndefined();
  });
  it('refuses a size it does not know', () => {
    expect(
      BotReportSchema.safeParse({ size: 'xl', risk: 'low', summary: 'x' })
        .success,
    ).toBe(false);
  });
});

describe('the crew', () => {
  it('every creature has its picture, and every kind names one', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    for (const c of BOT_CREATURES)
      expect(
        fs.existsSync(path.join(__dirname, '../../assets/bots', `${c}.png`)),
        c,
      ).toBe(true);
    for (const k of Object.values(BOT_KINDS))
      expect(BOT_CREATURES).toContain(k.creature);
    expect(BOT_KINDS.triage.creature).toBe('octopus');
  });
});
