import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  botModelOf,
  defaultModelOf,
  moveAgent,
  buildLimitOf,
  keptBots,
  withoutBot,
  BOT_CREATURES,
  FACE_NAMES,
  BOT_KINDS,
  readyBot,
  BotReportSchema,
  BotsAllSchema,
  allowedHere,
  botGrant,
  GRANT_BEFORE_BUILDS,
  GRANT_BEFORE_SERVERS,
  GRANT_BEFORE_SYSTEMS,
  mayBuild,
  whyNoBuild,
  botsOf,
  botsPlace,
  defaultBots,
  parseBotPage,
  renderBotPage,
  waitingForTick,
  botSeen,
  type BotPage,
  type BotsSettings,
  blockChanges,
  blocksOf,
  botDoes,
  READY_BOTS,
  newBotId,
  starterBlocks,
  NEW_BOT,
  BOT_ID,
  checkBlocks,
  BOT_STARTS,
  BotsSettingsSchema,
  AUDIT_LIMIT_DEFAULT,
  auditLimitOf,
  runsOn,
  goesOffWithOthers,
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
  it('a bot in shadow: a kind the released Shellie does not know, the real one beside it; live is the plain page', () => {
    const shadow = { ...bot, shadow: true };
    const page = renderBotPage(shadow);
    expect(page).toContain('\nkind: shadow\nshadow-of: triage\n');
    // shadow -> live -> shadow on this parser.
    const read = parseBotPage('triage', page);
    expect(read).toEqual({ ok: true, bot: shadow });
    if (!read.ok) throw new Error('unreadable');
    const live = { ...read.bot, shadow: undefined };
    delete live.shadow;
    expect(renderBotPage(live)).toBe(renderBotPage(bot));
    expect(parseBotPage('triage', renderBotPage(live))).toEqual({
      ok: true,
      bot,
    });
    expect(
      parseBotPage('triage', renderBotPage({ ...live, shadow: true })),
    ).toEqual({ ok: true, bot: shadow });
    // A bot made of blocks round-trips with its blocks.
    const guard = readyBot('scope-guard')!;
    const custom = {
      id: guard.id,
      name: guard.name,
      kind: guard.kind,
      since: bot.since,
      job: guard.job,
      blocks: guard.blocks,
      shadow: true,
    };
    expect(parseBotPage(guard.id, renderBotPage(custom))).toEqual({
      ok: true,
      bot: custom,
    });
    // A shadow page without its real kind is broken, not a bot.
    expect(
      parseBotPage('triage', PAGE.replace('kind: triage', 'kind: shadow')),
    ).toEqual({ ok: false, id: 'triage', reason: 'unreadable' });
    // Going live or back to shadow needs nobody's tick again.
    expect(botGrant(shadow)).toBe(botGrant(bot));
    expect(botSeen(shadow)).toBe(botSeen(bot));
  });
  it('the released Shellie (90fd434d) calls a shadow page newer than itself, and reads a live one', () => {
    for (const b of [
      { ...bot, shadow: true },
      {
        id: 'scope-guard',
        name: 'Scope guard',
        kind: 'custom' as const,
        since: bot.since,
        job: 'Check it.',
        blocks: readyBot('scope-guard')!.blocks,
        shadow: true,
      },
    ])
      expect(releasedParse(b.id, renderBotPage(b))).toBe('newer-shellie');
    expect(releasedParse('triage', renderBotPage(bot))).toBe('ok');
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
      acceptedSince: {},
      onFor: null,
      agents: {},
      limits: {},
      buildLimits: {},
      tidies: [],
      opens: {},
      answers: {},
      looks: {},
    });
    expect(botsOf({ projects: {} }, 'c1')).toEqual(defaultBots());
  });
  it('a project has one name whatever its spelling, and another project or organization another', () => {
    const a = botsPlace({
      organizationUrl: 'https://dev.azure.com/Acme/',
      project: ' Shellie ',
    });
    expect(a).toBe('https://dev.azure.com/acme/shellie');
    expect(
      botsPlace({
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'shellie',
      }),
    ).toBe(a);
    expect(
      botsPlace({
        organizationUrl: 'https://dev.azure.com/acme',
        project: 'Other',
      }),
    ).not.toBe(a);
    expect(
      botsPlace({
        organizationUrl: 'https://dev.azure.com/other',
        project: 'Shellie',
      }),
    ).not.toBe(a);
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
  it('a since moved earlier than the one accepted waits again; a later one, or none recorded yet, does not', () => {
    const s = {
      ...defaultBots(),
      accepted: { triage: botGrant('triage') },
      acceptedSince: { triage: bot.since },
    };
    expect(
      waitingForTick(s, [{ ...bot, since: '2020-01-01T00:00:00.000Z' }]),
    ).toHaveLength(1);
    expect(
      waitingForTick(s, [{ ...bot, since: '2027-01-01T00:00:00.000Z' }]),
    ).toEqual([]);
    expect(
      waitingForTick({ ...s, acceptedSince: {} }, [
        { ...bot, since: '2020-01-01T00:00:00.000Z' },
      ]),
    ).toEqual([]);
    expect(botSeen(bot)).not.toBe(
      botSeen({ ...bot, since: '2020-01-01T00:00:00.000Z' }),
    );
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
  it('every face has its picture and a name, and every kind names one', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    for (const c of BOT_CREATURES)
      expect(
        fs.existsSync(path.join(__dirname, '../../assets/bots', `${c}.svg`)),
        c,
      ).toBe(true);
    expect(new Set(Object.values(FACE_NAMES)).size).toBe(BOT_CREATURES.length);
    for (const k of Object.values(BOT_KINDS))
      expect(BOT_CREATURES).toContain(k.creature);
    expect(BOT_KINDS.triage.creature).toBe('octopus');
  });
});

describe('a bot made of blocks', () => {
  const head = (over: Record<string, string | null> = {}) => {
    const keys: Record<string, string | null> = {
      name: 'Scope guard',
      kind: 'custom',
      since: '2026-12-06T09:00:00Z',
      starts: 'new-work-item',
      reads: 'brain, work-items',
      writes: 'comment, tags',
      tags: 'scope-in, scope-out',
      creature: 'puffer',
      ...over,
    };
    return `---\n${Object.entries(keys)
      .filter(([, v]) => v !== null)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n')}\n---\n\nGuard the scope.\n`;
  };
  const read = (over: Record<string, string | null> = {}, id = 'scope-guard') =>
    parseBotPage(id, head(over));

  it('parses its blocks and round-trips', () => {
    const r = read();
    expect(r).toEqual({
      ok: true,
      bot: {
        id: 'scope-guard',
        name: 'Scope guard',
        kind: 'custom',
        since: '2026-12-06T09:00:00.000Z',
        job: 'Guard the scope.',
        blocks: {
          starts: 'new-work-item',
          reads: ['brain', 'work-items'],
          writes: ['comment', 'tags'],
          tags: ['scope-in', 'scope-out'],
          creature: 'puffer',
        },
      },
    });
    if (r.ok) expect(parseBotPage(r.bot.id, renderBotPage(r.bot))).toEqual(r);
  });

  it('a block this Shellie does not have needs a newer Shellie', () => {
    const newer: Record<string, string | null>[] = [
      { starts: 'deploy' },
      { reads: 'brain, work-items, mail' },
      { writes: 'comment, fields' },
      { creature: 'whale' },
    ];
    for (const over of newer)
      expect(read(over)).toEqual({
        ok: false,
        id: 'scope-guard',
        reason: 'newer-shellie',
      });
  });

  it('a bot that starts on a failed build reads the log and the code, and makes a fix and nothing else', () => {
    const ok = (raw: object) =>
      checkBlocks('ci-fixer', { creature: 'shrimp', ...raw });
    expect(
      ok({
        starts: 'failed-build',
        reads: ['build-log', 'repos', 'brain'],
        writes: ['fix'],
      }),
    ).toMatchObject({ ok: true, blocks: { starts: 'failed-build', tags: [] } });
    for (const raw of [
      { starts: 'failed-build', reads: ['build-log'], writes: ['fix'] },
      { starts: 'failed-build', reads: ['repos'], writes: ['fix'] },
      {
        starts: 'failed-build',
        reads: ['build-log', 'repos', 'work-items'],
        writes: ['fix'],
      },
      {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['fix', 'comment'],
      },
      {
        starts: 'failed-build',
        reads: ['build-log', 'repos'],
        writes: ['pr-comment'],
      },
      {
        starts: 'new-work-item',
        reads: ['work-items', 'repos'],
        writes: ['fix'],
      },
      {
        starts: 'new-work-item',
        reads: ['work-items', 'build-log'],
        writes: ['comment'],
      },
      {
        starts: 'pull-request',
        reads: ['pull-requests', 'repos'],
        writes: ['fix'],
      },
      {
        starts: 'pull-request',
        reads: ['pull-requests', 'build-log'],
        writes: ['pr-comment'],
      },
    ])
      expect([raw, ok(raw)]).toEqual([
        raw,
        expect.objectContaining({ ok: false, newer: false }),
      ]);
    // A bot that may now change code is one every colleague ticks again.
    expect(
      botGrant({
        kind: 'custom',
        blocks: {
          starts: 'failed-build',
          reads: ['build-log', 'repos'],
          writes: ['fix'],
          tags: [],
          creature: 'shrimp',
        },
      }),
    ).toBe('custom:failed-build|build-log,repos|fix|');
  });

  it('a page that breaks a rule is never run', () => {
    const broken: Record<string, string | null>[] = [
      { starts: null },
      { reads: 'brain' },
      { writes: '' },
      { writes: 'tags', tags: null },
      { writes: 'comment' },
      { reads: 'brain, work-items, pull-requests' },
      { creature: null },
      { tags: 'Scope In' },
      { tags: Array.from({ length: 13 }, (_, i) => `t${i}`).join(', ') },
    ];
    for (const over of broken)
      expect(read(over)).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(read({}, 'a-bot-with-a-very-long-id')).toMatchObject({
      ok: false,
      reason: 'unreadable',
    });
  });

  it('cannot have an id whose locks would be another bot’s', () => {
    for (const id of ['brain', 'triage', 'x-checking', 'size-s'])
      expect(read({}, id)).toMatchObject({ ok: false, reason: 'unreadable' });
    expect(read({}, 'brainy')).toMatchObject({ ok: true });
  });

  it('cannot be given a tag that is a bot’s own mark', () => {
    for (const tag of [
      'triaged',
      'triaging-00c1a1',
      'triage-failed',
      'brain-checked',
      'size-l',
      'risk-high',
      'other-bot-checking',
      'other-bot-checking-3fa9c1',
      'other-bot-checked',
      'scope-guard-check-failed',
    ])
      expect(read({ tags: `scope-in, ${tag}` })).toMatchObject({
        ok: false,
        reason: 'unreadable',
      });
  });

  it('reads pull requests for a closed item, and tags as written in any case', () => {
    expect(
      read({
        starts: 'closed-work-item',
        reads: 'work-items, pull-requests',
        tags: 'Scope-In, scope-in',
      }),
    ).toMatchObject({
      ok: true,
      bot: {
        blocks: {
          starts: 'closed-work-item',
          reads: ['work-items', 'pull-requests'],
          tags: ['scope-in'],
        },
      },
    });
  });

  it('the tick changes with what it may do, never with its name, job or face', () => {
    const r = read();
    if (!r.ok) throw new Error('unreadable');
    const b = r.bot;
    const grant = botGrant(b);
    expect(grant).toBe(
      'custom:new-work-item|brain,work-items|comment,tags|scope-in,scope-out',
    );
    const blocks = b.blocks!;
    const renamed: BotPage = { ...b, name: 'Other', job: 'Other.' };
    expect(botGrant(renamed)).toBe(grant);
    expect(botGrant({ ...b, blocks: { ...blocks, creature: 'crab' } })).toBe(
      grant,
    );
    expect(
      botGrant({ ...b, blocks: { ...blocks, reads: ['work-items', 'brain'] } }),
    ).toBe(grant);
    for (const other of [
      { ...blocks, starts: 'closed-work-item' as const },
      { ...blocks, reads: [...blocks.reads, 'repos' as const] },
      { ...blocks, writes: ['comment' as const] },
      { ...blocks, tags: [...blocks.tags, 'scope-unclear'] },
    ])
      expect(botGrant({ ...b, blocks: other })).not.toBe(grant);
  });

  it('Triage and the Brain keeper keep the tick they had', () => {
    expect(botGrant('triage')).toBe('triage:comment,tags');
    expect(botGrant({ kind: 'keeper' })).toBe('keeper:proposal,question,tags');
    expect(blocksOf({ kind: 'triage' })).toMatchObject({
      starts: 'new-work-item',
      creature: 'octopus',
      tags: [],
    });
  });

  it('every ready-made bot is a page this Shellie reads', () => {
    for (const r of READY_BOTS) {
      const page = renderBotPage({
        id: r.id,
        name: r.name,
        kind: r.kind,
        since: '2026-12-06T09:00:00.000Z',
        job: r.job,
        ...(r.blocks ? { blocks: r.blocks } : {}),
      });
      expect(parseBotPage(r.id, page)).toMatchObject({ ok: true });
      expect(botDoes({ id: r.id, kind: r.kind, job: r.job })).toBe(r.does);
    }
    expect(
      botDoes({ id: 'mine', kind: 'custom', job: 'Do one thing. Then more.' }),
    ).toBe('Do one thing.');
  });
});

describe('what changes between two sets of blocks', () => {
  const before = {
    starts: 'new-work-item' as const,
    reads: ['brain' as const, 'work-items' as const],
    writes: ['comment' as const, 'tags' as const],
    tags: ['scope-in', 'scope-out'],
    creature: 'puffer' as const,
  };
  it('says each change plainly, and which give the bot more', () => {
    expect(
      blockChanges(before, {
        ...before,
        starts: 'closed-work-item',
        reads: ['work-items', 'pull-requests'],
        writes: ['comment'],
        tags: ['scope-in', 'scope-late'],
        creature: 'crab',
      }),
    ).toEqual([
      {
        text: 'Starts on a closed work item, no longer on a new work item',
        more: true,
      },
      { text: 'May read pull requests', more: true },
      { text: 'No longer reads the brain', more: false },
      { text: 'No longer writes tags on the work item', more: false },
      { text: 'May set the tag scope-late', more: true },
      { text: 'No longer sets the tag scope-out', more: false },
    ]);
    expect(blockChanges(before, { ...before, creature: 'crab' })).toEqual([]);
  });
});

describe('a bot that is being made', () => {
  it('gets an id from its name: short, plain, and no other bot’s', () => {
    expect(newBotId('Scope guard', [])).toBe('scope-guard');
    expect(newBotId('Scope guard', ['scope-guard'])).toBe('scope-guard-2');
    expect(newBotId('Scope guard', ['scope-guard', 'scope-guard-2'])).toBe(
      'scope-guard-3',
    );
    expect(newBotId('Pull request reviewer', [])).toBe('pull-request-reviewe');
    expect(newBotId('Pull request reviewer', ['pull-request-reviewe'])).toBe(
      'pull-request-revie-2',
    );
    expect(newBotId('Été: 3 règles!', [])).toBe('ete-3-regles');
    expect(newBotId('42', [])).toBe('bot');
    expect(newBotId('  ', ['bot'])).toBe('bot-2');
    // Never another bot's mark: a name that begins or ends like one is turned.
    expect(newBotId('Triage', [])).toBe('bot-triage');
    expect(newBotId('Brain', [])).toBe('bot-brain');
    expect(newBotId('Size police', [])).toBe('bot-size-police');
    expect(newBotId('Late checked', [])).toBe('late-checked-bot');
    for (const name of [
      'Scope guard',
      'Pull request reviewer',
      '42',
      'Brain',
      'Triage',
      'Late checked',
      'Risk-checked',
    ])
      expect(checkBlocks(newBotId(name, []), starterBlocks([]))).toMatchObject({
        ok: true,
      });
    expect(BOT_ID.test(NEW_BOT)).toBe(false);
  });

  it('starts as the least a bot can be, with a face no bot of the project has', () => {
    expect(starterBlocks(['octopus', 'puffer'])).toEqual({
      starts: 'new-work-item',
      reads: ['work-items'],
      writes: ['comment'],
      tags: [],
      creature: 'markup',
    });
    // Every face that says no job is in use: then one of a job no bot here does.
    expect(
      starterBlocks(['markup', 'lambda', 'binary', 'loop', 'octopus']).creature,
    ).toBe('puffer');
  });
});

describe('a bot that starts on a pull request', () => {
  const pr = {
    starts: 'pull-request',
    reads: ['pull-requests', 'repos', 'brain', 'work-items'],
    writes: ['pr-comment'],
    creature: 'crab',
  };
  it('reads the pull request and writes on it, and nothing else', () => {
    expect(checkBlocks('pr-reviewer', pr)).toMatchObject({
      ok: true,
      blocks: { starts: 'pull-request', writes: ['pr-comment'], tags: [] },
    });
    expect(
      checkBlocks('pr-reviewer', { ...pr, reads: ['pull-requests'] }),
    ).toMatchObject({ ok: true });
    for (const [over, why] of [
      [{ reads: ['repos'] }, 'reads pull requests'],
      [{ writes: ['pr-comment', 'comment'] }, 'writes on it only'],
      [{ writes: ['tags'], tags: ['x'] }, 'writes on it only'],
      [{ tags: ['x'] }, 'names tags and does not write them'],
    ] as const)
      expect(checkBlocks('pr-reviewer', { ...pr, ...over })).toMatchObject({
        ok: false,
        newer: false,
        why: expect.stringContaining(why),
      });
    expect(
      checkBlocks('x', {
        starts: 'new-work-item',
        reads: ['work-items'],
        writes: ['pr-comment'],
        creature: 'crab',
      }),
    ).toMatchObject({ ok: false, why: expect.stringContaining('Only a bot') });
  });
  it('is its own tick', () => {
    const blocks = checkBlocks('pr-reviewer', pr);
    expect(
      blocks.ok && botGrant({ kind: 'custom', blocks: blocks.blocks }),
    ).toBe(
      'custom:pull-request|brain,pull-requests,repos,work-items|pr-comment|',
    );
  });
});

/**
 * The released Shellie's page rule (`parseBotPage` at 90fd434d), copied as a fixture because that code is not in this
 * tree any more: only an unknown `kind` (or blocks `checkBlocks` calls newer) makes a page "newer"; other keys are
 * ignored. Blocks are checked with today's `checkBlocks`, whose menu is the released one.
 */
function releasedParse(
  id: string,
  markdown: string,
): 'ok' | 'newer-shellie' | 'unreadable' {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(
    markdown.replaceAll('\r\n', '\n'),
  );
  if (!m) return 'unreadable';
  const head: Record<string, string> = {};
  for (const line of m[1].split('\n')) {
    const at = line.indexOf(':');
    if (at > 0) head[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  if (!head.name || !head.kind || !m[2].trim() || !head.since)
    return 'unreadable';
  if (head.kind === 'custom') {
    const checked = checkBlocks(id, head);
    return checked.ok ? 'ok' : checked.newer ? 'newer-shellie' : 'unreadable';
  }
  return Object.hasOwn(BOT_KINDS, head.kind) ? 'ok' : 'newer-shellie';
}

describe('agent and limit per bot', () => {
  const base = () => defaultBots();
  it('settings from before the new keys parse with nothing else changed', () => {
    const before = {
      projects: {
        c1: {
          enabled: true,
          paused: true,
          off: ['keeper'],
          model: 'claude-code:haiku',
          testedModel: 'claude-code:haiku',
          limit: { kind: 'eur', perDay: 2 },
          when: 'open',
          mainsOnly: false,
          accepted: { triage: 'triage:comment,tags' },
          acceptedSince: { triage: '2026-12-01T00:00:00.000Z' },
          onFor: 'https://dev.azure.com/acme/shellie',
        },
      },
      computerLimit: 2_000_000,
    };
    const parsed = BotsAllSchema.parse(before);
    expect(parsed).toEqual({
      ...before,
      projects: {
        c1: {
          ...before.projects.c1,
          agents: {},
          limits: {},
          buildLimits: {},
          tidies: [],
          opens: {},
          answers: {},
          looks: {},
        },
      },
    });
    expect(botModelOf(parsed.projects.c1, 'triage')).toBe('claude-code:haiku');
  });
  it('botModelOf: own model, tested default, else null', () => {
    const s = { ...base(), model: 'm', testedModel: 'm' };
    expect(botModelOf(s, 'a')).toBe('m');
    expect(botModelOf({ ...s, agents: { a: 'own' } }, 'a')).toBe('own');
    expect(botModelOf({ ...s, testedModel: null }, 'a')).toBeNull();
    expect(botModelOf({ ...s, testedModel: 'other' }, 'a')).toBeNull();
    expect(defaultModelOf({ ...s, testedModel: 'other' })).toBeNull();
  });
  it('an own model equal to the default stays when the default changes', () => {
    const s = { ...base(), agents: { a: 'm' }, model: 'x', testedModel: 'x' };
    expect(botModelOf(s, 'a')).toBe('m');
  });
  it('withoutBot drops only that bot', () => {
    const s = {
      ...base(),
      agents: { a: 'm', b: 'n' },
      limits: { a: 1, b: 2 },
      buildLimits: { a: 3, b: 4 },
      tidies: ['a', 'b'],
      off: ['a', 'b'],
      accepted: { a: 'g', b: 'h' },
      acceptedSince: { a: 's', b: 't' },
    };
    const r = withoutBot(s, 'a');
    expect(r.agents).toEqual({ b: 'n' });
    expect(r.limits).toEqual({ b: 2 });
    expect(r.buildLimits).toEqual({ b: 4 });
    expect(r.tidies).toEqual(['b']);
    expect(r.off).toEqual(['b']);
    expect(r.accepted).toEqual({ b: 'h' });
    expect(r.acceptedSince).toEqual({ b: 't' });
  });
  it('a build limit is kept per bot, and has a default', () => {
    const s = { ...base(), buildLimits: { a: 3 } };
    expect(buildLimitOf(s, 'a').perDay).toBe(3);
    expect(buildLimitOf(s, 'b').perDay).toBe(20_000_000);
    expect(keptBots(s)).toEqual(['a']);
  });
  it('tidying up is off in settings from before it was there, and an older Shellie reads them with it', () => {
    const { tidies: _, ...old } = base();
    expect(BotsSettingsSchema.parse(old).tidies).toEqual([]);
    const now = BotsSettingsSchema.parse({ ...old, tidies: ['a'] });
    expect(now.tidies).toEqual(['a']);
    expect(keptBots(now)).toEqual(['a']);
    // An older one has no such field, and drops what it does not know.
    const { shape } = BotsSettingsSchema;
    const { tidies: _new, ...known } = shape;
    expect(z.object(known).parse(now)).toEqual(old);
  });
  it('moveAgent moves from NEW_BOT and is a no-op without one', () => {
    const s = { ...base(), agents: { [NEW_BOT]: 'm', b: 'n' } };
    const r = moveAgent(s, NEW_BOT, 'c');
    expect(r.agents).toEqual({ b: 'n', c: 'm' });
    expect(NEW_BOT in r.agents).toBe(false);
    const none = base();
    expect(moveAgent(none, NEW_BOT, 'c')).toEqual(none);
  });
});

describe('the Implementer', () => {
  const page: BotPage = {
    id: 'implementer',
    name: 'Implementer',
    kind: 'implementer',
    since: '2026-12-22T09:00:00.000Z',
    job: BOT_KINDS.implementer.defaultJob,
  };

  it('has its blocks fixed by its kind', () => {
    expect(blocksOf({ kind: 'implementer' })).toEqual({
      starts: 'triaged-work-item',
      reads: ['brain', 'repos', 'work-items'],
      writes: ['comment', 'tags', 'pull-request'],
      tags: [],
      creature: 'jelly',
    });
    expect(botGrant('implementer')).toBe(
      'implementer:comment,tags,pull-request|systems|servers',
    );
    expect(GRANT_BEFORE_SYSTEMS).toBe('implementer:comment,tags,pull-request');
    expect(BOT_STARTS).toContain('triaged-work-item');
  });

  it('is offered after Triage, saying what it does', () => {
    expect(READY_BOTS.map((r) => r.id).slice(0, 2)).toEqual([
      'triage',
      'implementer',
    ]);
    expect(readyBot('implementer')).toMatchObject({
      name: 'Implementer',
      kind: 'implementer',
      does: 'Takes each small, low-risk bug or task that was triaged, asks on the item when it is not clear, and builds what is clear. You open the pull request.',
    });
  });

  it('has a page that reads and writes back, also practising', () => {
    for (const b of [page, { ...page, shadow: true }])
      expect(parseBotPage('implementer', renderBotPage(b))).toEqual({
        ok: true,
        bot: b,
      });
  });

  describe('with an OK from before it could build', () => {
    const settings = (over: Partial<BotsSettings> = {}): BotsSettings => ({
      ...defaultBots(),
      enabled: true,
      agents: { implementer: 'claude-code:sonnet' },
      accepted: { implementer: GRANT_BEFORE_BUILDS },
      acceptedSince: { implementer: page.since },
      ...over,
    });
    it('checks and asks as before, and builds nothing', () => {
      for (const b of [page, { ...page, shadow: true }]) {
        const s = settings();
        expect(allowedHere(s, b, 'acme/Shop')).toBe(true);
        expect(waitingForTick(s, [b])).toEqual([]);
        expect(mayBuild(s, b)).toBe(false);
      }
    });
    it('goes on checking on an OK from before it used other systems or servers, and waits with building', () => {
      for (const was of [
        GRANT_BEFORE_SYSTEMS,
        `${GRANT_BEFORE_SYSTEMS}|opencode`,
        GRANT_BEFORE_SERVERS,
        `${GRANT_BEFORE_SERVERS}|opencode`,
      ]) {
        const s = settings({ accepted: { implementer: was } });
        expect(allowedHere(s, page, 'acme/Shop')).toBe(true);
        expect(mayBuild(s, page)).toBe(false);
      }
    });
    it('builds once the person said yes again', () => {
      const s = settings({ accepted: { implementer: botGrant(page) } });
      expect(allowedHere(s, page, 'acme/Shop')).toBe(true);
      expect(mayBuild(s, page)).toBe(true);
    });
    it('asks again for OpenCode when the OK was given for Claude Code, not the other way', () => {
      const oc = 'lab/m1';
      const cc = 'claude-code:sonnet';
      const given = (model: string | null, now: string) =>
        settings({
          agents: { implementer: now },
          accepted: { implementer: botGrant(page, model) },
        });
      expect(mayBuild(given(cc, oc), page)).toBe(false);
      // It goes on checking and asking meanwhile.
      expect(allowedHere(given(cc, oc), page, 'acme/Shop')).toBe(true);
      expect(mayBuild(given(oc, oc), page)).toBe(true);
      expect(mayBuild(given(oc, cc), page)).toBe(true);
      // A build keeps the model it began with, whatever the bot has now.
      expect(mayBuild(given(cc, oc), page, cc)).toBe(true);
      expect(mayBuild(given(cc, cc), page, oc)).toBe(false);
      expect(botSeen(page, oc)).not.toBe(botSeen(page, cc));
      expect(botSeen({ ...page, kind: 'triage' }, oc)).toBe(
        botSeen({ ...page, kind: 'triage' }, cc),
      );
    });
    it('asks for everything when it was never allowed, or reaches further back', () => {
      const back = { ...page, since: '2026-11-01T09:00:00.000Z' };
      for (const [s, b] of [
        [settings({ accepted: {} }), page],
        [settings(), back],
        [settings({ accepted: { implementer: botGrant(page) } }), back],
      ] as const) {
        expect(waitingForTick(s, [b])).toEqual([b]);
        expect(mayBuild(s, b)).toBe(false);
      }
    });
    it('covers no other bot', () => {
      const triage = { ...page, id: 'triage', kind: 'triage' } as BotPage;
      const s = settings({ accepted: { triage: GRANT_BEFORE_BUILDS } });
      expect(waitingForTick(s, [triage])).toEqual([triage]);
      expect(mayBuild(s, triage)).toBe(false);
    });
  });

  it('reads the same to an older Shellie: its page names its kind and nothing it may do', () => {
    const text = renderBotPage(page);
    expect(text).toMatch(/^kind: implementer$/m);
    expect(text).not.toMatch(/^(reads|writes|starts|tags):/m);
    expect(text).not.toContain('pull-request');
  });

  it('builds with Claude Code, and with an OpenCode that can', () => {
    expect(whyNoBuild('claude-code:haiku', 'Too old.')).toBeNull();
    expect(whyNoBuild('opencode/some-model', 'Too old.')).toBe('Too old.');
    expect(whyNoBuild('opencode/some-model', null)).toBeNull();
    expect(whyNoBuild('codex:gpt-6.3-astra', null)).toBe(
      'The Implementer cannot build with Codex yet: building takes commands, and a bot on Codex cannot run any.',
    );
  });

  it('keeps its id and its tags from a custom bot', () => {
    const raw = {
      starts: 'new-work-item',
      reads: 'work-items',
      writes: 'comment',
      creature: 'crab',
    };
    expect(checkBlocks('implementer', raw)).toMatchObject({
      ok: false,
      newer: false,
    });
    for (const tag of ['implementer-asked', 'implementer-anything'])
      expect(
        checkBlocks('some-bot', { ...raw, writes: 'tags', tags: tag }),
      ).toMatchObject({
        ok: false,
        why: `A tag that is a bot’s own mark: ${tag}`,
      });
    const id = newBotId('Implementer', []);
    expect(id).not.toBe('implementer');
    expect(checkBlocks(id, raw).ok).toBe(true);
    expect(newBotId('Implementer', [id])).not.toBe(id);
  });

  it('is the only bot that starts on a triaged work item', () => {
    expect(
      checkBlocks('some-bot', {
        starts: 'triaged-work-item',
        reads: 'work-items',
        writes: 'comment',
        creature: 'crab',
      }),
    ).toEqual({
      ok: false,
      newer: false,
      why: 'Only the Implementer starts on a triaged work item',
    });
  });
});

describe('the Security auditor', () => {
  const page: BotPage = {
    id: 'security-auditor',
    name: 'Security auditor',
    kind: 'auditor',
    since: '2026-12-28T09:00:00.000Z',
    job: BOT_KINDS.auditor.defaultJob,
  };
  const markdown = (extra: string) =>
    `---\nname: Security auditor\nkind: auditor\nsince: 2026-12-28T09:00:00Z\n${extra}---\n\nLook.\n`;
  const parsed = (text: string) => {
    const read = parseBotPage(page.id, text);
    if (!read.ok) throw new Error(read.reason);
    return read.bot;
  };

  it('names the computer that runs it, and writes it back', () => {
    const bot = parsed(markdown('runs-on: 1f2e-9a Dries H.\n'));
    expect(bot.runner).toEqual({ installId: '1f2e-9a', name: 'Dries H.' });
    expect(parsed(renderBotPage(bot))).toEqual(bot);
    expect(runsOn(bot, '1f2e-9a')).toBe(true);
    expect(runsOn(bot, 'other')).toBe(false);
  });

  it('runs nowhere while its page names no computer', () => {
    const bot = parsed(markdown(''));
    expect(bot).not.toHaveProperty('runner');
    expect(runsOn(bot, '1f2e-9a')).toBe(false);
    expect(runsOn(bot, '')).toBe(false);
  });

  it('leaves every other kind to run wherever it is allowed', () => {
    expect(runsOn({ ...page, kind: 'triage' }, 'any')).toBe(true);
  });

  it('a computer’s name cannot add a key', () => {
    const odd = {
      ...page,
      runner: { installId: '1f2e-9a', name: 'Dries\nkind: triage' },
    };
    const bot = parsed(renderBotPage(odd));
    expect(bot.kind).toBe('auditor');
    expect(bot.runner).toEqual({
      installId: '1f2e-9a',
      name: 'Dries kind: triage',
    });
  });

  it('keeps its start and what it writes to itself', () => {
    const custom = {
      reads: 'work-items',
      writes: 'comment',
      creature: 'crab',
    };
    expect(
      checkBlocks('mine', { ...custom, starts: 'schedule' }),
    ).toMatchObject({
      ok: false,
      why: 'Only the Security auditor starts on a schedule',
    });
    expect(
      checkBlocks('mine', {
        ...custom,
        starts: 'new-work-item',
        writes: 'finding',
      }),
    ).toMatchObject({ ok: false });
  });

  it('is a ready-made bot with a grant of its own', () => {
    expect(readyBot('security-auditor')).toMatchObject({
      name: 'Security auditor',
      kind: 'auditor',
      job: BOT_KINDS.auditor.defaultJob,
    });
    expect(BOT_KINDS.auditor).toMatchObject({
      trigger: 'schedule',
      reads: ['brain', 'repos'],
      writes: ['finding'],
      creature: 'angler',
    });
    expect(botGrant('auditor')).toBe('auditor:finding');
  });

  it('has a daily limit of its own until one is set', () => {
    expect(auditLimitOf(defaultBots(), page.id)).toEqual({
      kind: 'tokens',
      perDay: AUDIT_LIMIT_DEFAULT,
    });
    expect(
      auditLimitOf({ ...defaultBots(), limits: { [page.id]: 500 } }, page.id),
    ).toEqual({ kind: 'tokens', perDay: 500 });
  });
});

describe('goesOffWithOthers', () => {
  it('every bot but the Security auditor', () => {
    expect(goesOffWithOthers({ kind: 'triage' })).toBe(true);
    expect(goesOffWithOthers({ kind: 'auditor' })).toBe(false);
  });
});
