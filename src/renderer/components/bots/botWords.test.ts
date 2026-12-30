import { describe, expect, it } from 'vitest';
import {
  auditorCard,
  botCard,
  botRow,
  botsOff,
  botsView,
  botTeam,
  fixerCard,
  keeperCard,
  MODEL,
  reviewerCard,
} from '../../test-helpers/botFixtures';
import {
  COMPUTER_LIMIT_LINE,
  computerNearer,
  limitWords,
  navMark,
  nowLine,
  hereLines,
  outcomeWords,
  placeLine,
  shellieOf,
  startAgainWords,
  theTeam,
  weekTotal,
  doesWords,
  tryLabel,
  usageWords,
  waitingForYou,
  weekOf,
  chipOf,
  holdWords,
  inWords,
  nowOf,
  pauseLines,
} from './botWords';
import { AZURE_WORDS, GITHUB_WORDS } from '../../../shared/trackers';
import {
  botGrant,
  GRANT_BEFORE_BUILDS,
  NO_PRICE,
  readyBot,
} from '../../../shared/bots';
import { buildingView } from '../../test-helpers/buildFixtures';
import type { BotCard } from '../../../shared/botView';
import { auditKey, PLAN_PART } from '../../../shared/botAudit';
import { itemName } from '../../../shared/botPr';
import { prKey } from '../../../shared/botPr';

const at = (h: number, m: number) => new Date(2026, 11, 5, h, m).toISOString();
const running = {
  runId: 'r2',
  botId: 'triage',
  itemId: 418,
  itemTitle: 'Export fails',
  startedAt: at(9, 41),
  kind: 'run' as const,
  step: null,
};

describe('how the bots are doing now, in the words of the boards', () => {
  it('this computer is working', () => {
    expect(nowLine(botsView({ running }), null)).toEqual({
      tone: 'work',
      text: 'Triaging #418',
      sub: 'since 09:41',
      action: { kind: 'stop', label: 'Stop' },
    });
    expect(
      nowLine(
        botsView({ running: { ...running, step: 'Searching the brain' } }),
        null,
      ).sub,
    ).toBe('Searching the brain');
    expect(
      nowLine(botsView({ running: { ...running, kind: 'try' } }), null).text,
    ).toBe('Trying Triage on #418');
  });
  it('names the bot that works and, on GitHub, the repository; never Triage for another', () => {
    const wiki = readyBot('wiki-keeper')!;
    const bots = [
      botCard({
        bot: {
          ...botCard().bot,
          id: 'wiki-keeper',
          name: 'Wiki keeper',
          kind: 'custom',
          blocks: wiki.blocks,
        },
      }),
    ];
    // Before the run is recorded: no title, no time.
    const early = {
      ...running,
      runId: null,
      itemTitle: null,
      startedAt: null,
      itemId: prKey(27),
    };
    const text = (over: object) =>
      nowLine(botsView({ bots, running: { ...early, ...over } }), null).text;
    expect(text({ botId: 'wiki-keeper', repo: 'web' })).toBe(
      `Wiki keeper is reading ${itemName(prKey(27), null, 'web')}`,
    );
    expect(itemName(prKey(27), null, 'web')).toContain('web');
    expect(text({ botId: 'wiki-keeper', repo: 'web', kind: 'try' })).toBe(
      `Trying Wiki keeper on ${itemName(prKey(27), null, 'web')}`,
    );
    expect(text({ botId: 'gone' })).toMatch(/^A bot is reading /);
  });
  it('a colleague’s computer is working', () => {
    const team = botTeam({
      claims: [
        { itemId: 418, title: 'x', by: 'Anna Peeters', since: at(9, 41) },
      ],
    });
    expect(nowLine(botsView(), team)).toEqual({
      tone: 'calm',
      text: 'Anna’s computer is triaging #418',
      sub: 'since 09:41 · nothing for you to do',
    });
    expect(shellieOf(null)).toBe('A colleague’s Shellie');
  });
  it('no computer is taking work', () => {
    const v = botsOff({ runners: [] });
    expect(nowLine(v, botTeam({ waiting: 3 }))).toMatchObject({
      tone: 'calm',
      text: 'Bots are off here. 3 new items wait.',
      sub: 'No computer runs them now, so new work waits. A bot starts here after you read what it may do and allow it.',
      action: { kind: 'bots', label: 'See the bots' },
    });
    expect(nowLine(v, botTeam({ waiting: 1 })).text).toBe(
      'Bots are off here. 1 new item waits.',
    );
  });
  it('no brain, and no bots yet', () => {
    expect(nowLine(botsOff({ brain: null, bots: [] }), null)).toMatchObject({
      text: 'A bot needs a brain.',
      action: { kind: 'new-brain', label: 'New brain' },
    });
    expect(nowLine(botsOff({ bots: [] }), null)).toEqual({
      tone: 'calm',
      text: 'Fenix Logistics has no bots yet',
      sub: 'A bot does one job for the whole team, from the project’s brain.',
      action: { kind: 'add', label: 'Add the Triage bot' },
    });
  });
  it('off here: whose doing it was, and what starts again', () => {
    const next =
      'A bot starts here after you read what it may do and allow it.';
    expect(nowLine(botsOff(), null)).toEqual({
      tone: 'calm',
      text: 'Bots are off here.',
      sub: `They run on 2 other computers. ${next}`,
      action: { kind: 'bots', label: 'See the bots' },
    });
    // The page itself has no button then: the bots need an OK first.
    expect(hereLines(botsOff())).toEqual([
      expect.not.objectContaining({ action: expect.anything() }),
    ]);
    const stopped = botsOff({
      settings: { ...botsView().settings, enabled: false },
      bots: [botCard({ state: 'not-on', allowed: true })],
    });
    expect(hereLines(stopped)).toEqual([
      {
        tone: 'calm',
        text: 'Bots are off here: you stopped them.',
        sub: 'They run on 2 other computers. Triage starts again when you turn bots on here.',
        action: { kind: 'turn-on', label: 'Turn bots on here' },
      },
    ]);
    expect(nowLine(stopped, null)).toEqual(hereLines(stopped)[0]);
  });
  it('off here: a bot without a working agent does not start again by itself', () => {
    const held = keeperCard({
      state: 'not-on',
      allowed: true,
      hold: { why: 'agent-off', reason: null },
    });
    const stopped = (...bots: BotCard[]) =>
      hereLines(
        botsOff({
          settings: { ...botsView().settings, enabled: false },
          bots,
        }),
      )[0].sub;
    expect(
      stopped(botCard({ state: 'not-on', allowed: true }), held),
    ).toContain(
      'Triage starts again when you turn bots on here. Brain keeper needs a working agent first.',
    );
    expect(stopped(held)).toBe(
      'They run on 2 other computers. Brain keeper needs a working agent first.',
    );
  });
  it('on, with only pages that cannot be run', () => {
    expect(
      hereLines(
        botsView({ bots: [], broken: [{ id: 'x', reason: 'unreadable' }] }),
      )[0].sub,
    ).toBe('This Shellie can run none of them: below is why.');
  });
  it('the day’s limit is used', () => {
    expect(nowLine(botsView({ wait: 'limit' }), null)).toEqual({
      tone: 'warn',
      text: 'Today’s limit is used on this computer.',
      sub: 'Anna’s and Bram’s computers carry on. Yours starts again at midnight.',
      action: { kind: 'change-limit', label: 'Change the limit' },
    });
    expect(
      nowLine(
        botsView({ wait: 'limit', runners: botsView().runners.slice(0, 1) }),
        null,
      ).sub,
    ).toBe('It starts again at midnight.');
  });
  it('Shellie switched bots off', () => {
    const off = (reason: string) => nowLine(botsView({ off: reason }), null);
    const again = 'Triage starts again when you turn bots on here.';
    expect(off('Another model answered than the one you chose')).toEqual({
      tone: 'bad',
      text: 'Shellie switched bots off here: another model answered.',
      sub: `The run was thrown away and nothing was posted. ${again}`,
      action: { kind: 'turn-on', label: 'Turn bots on here' },
    });
    expect(
      off('The Azure DevOps token is not allowed to do this'),
    ).toMatchObject({
      text: 'Shellie switched bots off here: your Azure DevOps sign-in may not comment in Fenix Logistics.',
      sub: `Nothing was lost. ${again}`,
    });
    expect(off('Git is not found.').text).toBe(
      'Shellie switched bots off here. Git is not found.',
    );
  });
  it('paused here', () => {
    const paused = { ...botsView().settings, paused: true };
    expect(nowLine(botsView({ settings: paused }), null)).toEqual({
      tone: 'calm',
      text: 'Paused on this computer.',
      sub: 'The project’s bots still run on 2 other computers.',
      action: { kind: 'carry-on', label: 'Carry on' },
    });
  });
  it('a bot needs an OK, on every place that says what waits', () => {
    const line = {
      tone: 'warn',
      text: 'Triage needs your OK.',
      sub: 'It runs on this computer only after you read what it may do and allow it.',
      action: {
        kind: 'open-bot',
        label: 'Read what it may do',
        botId: 'triage',
      },
    };
    const v = botsView({
      wait: 'needs-tick',
      bots: [botCard({ state: 'needs-tick' })],
    });
    expect(nowLine(v, null)).toEqual(line);
    expect(waitingForYou(v)).toEqual([line]);
    // The page's top does not say it again, nor that nothing is new.
    expect(hereLines(v)).toEqual([
      expect.objectContaining({
        tone: 'on',
        sub: 'None of them runs here now: each needs your OK, or is off here.',
      }),
    ]);
    // Also where no bots run: its OK is what starts them there.
    expect(waitingForYou(botsOff())).toEqual([line]);
  });
  it('only the changed bot waits: the others keep running, and the top says how they do', () => {
    const v = botsView({
      bots: [botCard(), keeperCard({ state: 'needs-tick' })],
    });
    expect(waitingForYou(v)).toEqual([
      expect.objectContaining({
        text: 'Brain keeper needs your OK.',
        sub: 'It runs on this computer only after you read what it may do and allow it. The other bots keep running.',
      }),
    ]);
    expect(hereLines(v)).toEqual([
      {
        tone: 'on',
        text: 'Bots are on, on this computer.',
        sub: 'Nothing new for the bots. This computer looks every five minutes.',
      },
    ]);
  });
  it('waiting for an agent, mains power or a dream', () => {
    expect(nowLine(botsView({ wait: 'agents-busy' }), null)).toEqual({
      tone: 'calm',
      text: 'Waiting: one of your agents is working.',
      sub: 'It takes work again by itself.',
    });
    expect(nowLine(botsView({ wait: 'battery' }), null).text).toBe(
      'Waiting: this computer is on battery.',
    );
    expect(nowLine(botsView({ wait: 'dream-running' }), null).text).toBe(
      'Waiting: a dream is running.',
    );
  });
  it('alone, or with a brain that is not shared', () => {
    const alone = botsView().runners.slice(0, 1);
    expect(nowLine(botsView({ runners: alone }), null)).toEqual({
      tone: 'calm',
      text: 'Only this computer takes work.',
      sub: 'When Shellie is closed here, new items wait.',
    });
    expect(
      nowLine(
        botsView({
          runners: alone,
          brain: { id: 'b1', name: 'Fenix', shared: false },
        }),
        null,
      ),
    ).toEqual({
      tone: 'calm',
      text: 'This brain is only on this computer, so only you run its bots.',
      action: { kind: 'share-brain', label: 'Share the brain' },
    });
  });
  it('nothing to do', () => {
    expect(nowLine(botsView(), botTeam())).toEqual({
      tone: 'calm',
      text: 'Nothing new to triage.',
      sub: 'This computer looks every five minutes.',
    });
    expect(waitingForYou(botsView())).toEqual([]);
  });
});

describe('what waits for you', () => {
  it('a page that cannot run is said where bots are off too, without a mark in the left bar', () => {
    const v = botsOff({
      bots: [],
      broken: [{ id: 'x', reason: 'unreadable' }],
    });
    expect(waitingForYou(v).map((l) => l.text)).toEqual([
      'The bot page bots/x.md cannot be read.',
    ]);
    expect(navMark(v)).toBeNull();
  });
  it('a bot without a model and pages that cannot be run', () => {
    const lines = waitingForYou(
      botsView({
        wait: 'model-missing',
        bots: [botCard({ hold: { why: 'no-model', reason: null } })],
        broken: [
          { id: 'prepare', reason: 'newer-shellie' },
          { id: 'odd', reason: 'unreadable' },
        ],
      }),
    );
    expect(lines.map((l) => l.text)).toEqual([
      'Triage cannot start on this computer now.',
      'The bot “prepare” needs a newer Shellie.',
      'The bot page bots/odd.md cannot be read.',
    ]);
  });
});

describe('the facts', () => {
  it('the week of all bots together', () => {
    const f = botCard().figures;
    const week = (...all: Partial<typeof f>[]) =>
      weekTotal(
        botsView({
          bots: all.map((x) => botCard({ figures: { ...f, ...x } })),
        }),
      );
    expect(week({})).toBe('no runs');
    expect(
      week({ runs: 4, failed: 1, eur: 0.5 }, { runs: 1, eur: 1.26 }, {}),
    ).toBe('5 runs, 1 failed, €1.76');
    expect(week({ runs: 1, eur: 0.5 }, { runs: 2, unpriced: 2 })).toBe(
      '3 runs, €0.50 and 2 runs without a known cost',
    );
    // One bot, as the project's page says it.
    expect(weekOf([botCard({ figures: { ...f, runs: 2, eur: 0.5 } })])).toBe(
      '2 runs, €0.50',
    );
    // Only tries: no run, and they did cost.
    expect(week({ eur: 0.1 })).toBe('0 runs, €0.10');
  });
  it('the team', () => {
    expect(theTeam(botsView())).toEqual({
      text: '3 computers take work',
      sub: 'you, Anna and Bram',
    });
    expect(theTeam(botsView({ runners: [] })).text).toBe(
      'No computer takes work',
    );
    expect(
      theTeam(botsView({ runners: botsView().runners.slice(1, 2) })),
    ).toEqual({ text: '1 computer takes work', sub: 'Anna' });
  });
  it('usage, limit and an outcome', () => {
    expect(usageWords(botsView())).toBe('41 200 of 500 000 tokens · €0.15');
    // A model without a price: the tokens only, never a made-up amount.
    expect(
      usageWords(botsView({ usage: { ...botsView().usage, eur: null } })),
    ).toBe('41 200 of 500 000 tokens');
    expect(limitWords({ kind: 'none' })).toBe('no limit');
    expect(limitWords({ kind: 'eur', perDay: 2 })).toBe('€ 2.00');
    expect(outcomeWords({ outcome: 'failed', reason: 'No report' })).toBe(
      'No report',
    );
    expect(outcomeWords({ outcome: 'lost-claim', reason: null })).toBe(
      'Another computer was first',
    );
  });
});

describe('the bots in a line of Home’s places', () => {
  it('what runs now, else how the bots stand on this computer', () => {
    expect(placeLine(botsView({ running }))).toBe('Triaging #418');
    expect(placeLine(botsView())).toBe('Live');
    expect(placeLine(botsOff())).toBe('Needs your OK');
    expect(
      placeLine(botsView({ bots: [botCard({ state: 'needs-tick' })] })),
    ).toBe('Needs your OK');
    expect(placeLine(botsView({ bots: [] }))).toBe('None yet');
    expect(placeLine(botsView({ off: 'Another model answered' }))).toBe(
      'Bots are off here',
    );
    // The Security auditor goes on then, and is all that does.
    const beside = { off: 'x', bots: [botCard(), auditorCard()] };
    expect(placeLine(botsView(beside))).toBe(
      'Only the Security auditor is on here',
    );
    expect(
      placeLine(
        botsView({
          ...beside,
          bots: [botCard(), auditorCard({ allowed: false })],
        }),
      ),
    ).toBe('Bots are off here');
    const practising = botCard({ bot: { ...botCard().bot, shadow: true } });
    expect(placeLine(botsView({ bots: [practising] }))).toBe('Practising');
    // What the person can help speaks first, then what works.
    expect(placeLine(botsView({ bots: [practising, keeperCard()] }))).toBe(
      'Live',
    );
  });
});

describe('the Bots line in the left bar', () => {
  it('says working, waits for you, or off here; nothing when all is quiet', () => {
    expect(navMark(null)).toBeNull();
    expect(navMark(botsView())).toBeNull();
    expect(navMark(botsView({ running }))).toEqual({
      kind: 'work',
      text: 'Working',
      note: 'working on #418',
    });
    expect(
      navMark(botsView({ bots: [botCard({ state: 'needs-tick' })] })),
    ).toEqual({ kind: 'wait', text: '', note: 'something waits for you' });
    // As Home says it: the OK is the next step also where no bots run.
    expect(navMark(botsOff())).toEqual({
      kind: 'off',
      text: 'Needs your OK',
      note: 'a bot needs your OK',
    });
    expect(
      navMark(botsOff({ bots: [botCard({ state: 'not-on', allowed: true })] })),
    ).toEqual({ kind: 'off', text: 'Off here', note: 'off here' });
    expect(navMark(botsView({ off: 'x' }))?.kind).toBe('wait');
    // Also where no bots run any more, as for a fix.
    expect(navMark(botsOff({ asks: [botRow(), botRow()] }))).toEqual({
      kind: 'wait',
      text: '',
      note: 'questions on 2 items wait for you to post them',
    });
    // A project without bots has nothing to be off.
    expect(navMark(botsOff({ bots: [] }))).toBeNull();
  });
});

describe('words a pull request or a build bot needs', () => {
  it('the try’s button says what the bot starts on', () => {
    expect(tryLabel(botCard().bot)).toBe('Try it on an item');
    expect(tryLabel(reviewerCard().bot)).toBe('Try it on a pull request');
    expect(tryLabel(fixerCard().bot)).toBe('Try it on a failed build');
  });
});

describe('this computer’s limit for all projects', () => {
  it('the strip says every bot here stopped for the day, with the way to change it', () => {
    const line = nowLine(botsView({ wait: 'computer-limit' }), botTeam());
    expect(line).toMatchObject({
      tone: 'warn',
      text: 'This computer reached its daily limit for all projects. The bots start again tomorrow.',
      action: { kind: 'change-limit' },
    });
    expect(line.text).toBe(COMPUTER_LIMIT_LINE);
  });

  it('the Today tile names it only when it is the nearer one', () => {
    // 41 200 of 500 000 here (8%), 120 400 of 1 000 000 on the computer (12%).
    expect(
      computerNearer(
        botsView({
          computer: {
            used: { tokens: 120_400, eur: 0 },
            limit: { kind: 'tokens', perDay: 1_000_000 },
          },
        }),
      ),
    ).toEqual({
      text: 'all projects on this computer: 120 400 of 1 000 000 tokens',
      share: 0.1204,
    });
    // 6% on the computer: the project's own is the nearer one.
    expect(computerNearer(botsView())).toBeNull();
    // A euro limit and nothing used on the computer yet: no "0 of …" line.
    expect(
      computerNearer(
        botsView({
          usage: { tokens: 0, eur: 0, limit: { kind: 'eur', perDay: 2 } },
          computer: {
            used: { tokens: 0, eur: 0 },
            limit: { kind: 'tokens', perDay: 1_000_000 },
          },
        }),
      ),
    ).toBeNull();
    // A project without a limit: the computer's is the only one.
    expect(
      computerNearer(
        botsView({
          usage: { tokens: 1, eur: 0, limit: { kind: 'none' } },
          computer: {
            used: { tokens: 10, eur: 0 },
            limit: { kind: 'tokens', perDay: 1_000_000 },
          },
        }),
      ),
    ).not.toBeNull();
  });
});

describe('words for a GitHub project', () => {
  it('says GitHub and issue there, and Azure DevOps and work item elsewhere', () => {
    expect(
      nowLine(
        botsView({ provider: 'github', off: 'The token is not allowed' }),
        null,
      ),
    ).toMatchObject({
      text: 'Shellie switched bots off here: your GitHub sign-in may not comment in Fenix Logistics.',
    });
    const triage = readyBot('triage')!;
    expect(doesWords(triage, GITHUB_WORDS)).toMatch(/^Reads each new issue /);
    expect(
      inWords('Work items: a work item, the work item.', GITHUB_WORDS),
    ).toBe('Issues: an issue, the issue.');
    expect(inWords('Once on every work item.', AZURE_WORDS)).toBe(
      'Once on every work item.',
    );
    // What the team wrote itself stays as it is.
    expect(
      doesWords(
        { id: 'x', kind: 'custom', job: 'Read the work item.' },
        GITHUB_WORDS,
      ),
    ).toBe('Read the work item.');
  });

  it('names the repository an item counts in, where it has one', () => {
    expect(itemName(3, 'Export', 'web')).toBe('web#3');
    expect(itemName(3, 'Export')).toBe('#3');
    expect(itemName(prKey(3), null, 'api')).toBe('pull request api#3');
    expect(itemName(prKey(3))).toBe('pull request 3');
    expect(
      navMark(
        botsView({
          running: { ...running, itemId: 3, repo: 'web', itemTitle: 'x' },
        }),
      )?.note,
    ).toBe('working on web#3');
  });
});

describe('holdWords: why a held bot waits', () => {
  const words = (
    why: NonNullable<BotCard['hold']>['why'],
    reason: string | null,
    model: string | null = 'claude-code:haiku',
  ) => holdWords({ why, reason }, botCard({ agent: { own: null, model } }));
  it.each([
    [
      words('no-model', 'Choose a model first', null),
      'It waits: no agent is chosen for it on this computer yet.',
    ],
    [
      words('models-unread', 'x', MODEL),
      'It waits: Shellie has not read OpenCode’s models yet. If this stays, check that OpenCode works here.',
    ],
    [
      words('model-gone', 'x', MODEL),
      `It waits: OpenCode does not list ${MODEL} now. Choose another model if this stays.`,
    ],
    [
      words('agent-off', 'No usage left.'),
      'It waits: Claude Code · Haiku was switched off here after failing (No usage left). Test it again, or choose another.',
    ],
    [
      words('agent-off', null),
      'It waits: Claude Code · Haiku was switched off here after failing. Test it again, or choose another.',
    ],
    [
      words('agent-waits', 'x'),
      'It waits: Claude Code · Haiku failed the last times. It is tried again within an hour.',
    ],
    [
      words('no-price', NO_PRICE),
      'It waits: your limit is in euros and Shellie has no price for Claude Code · Haiku. Change the limit to tokens, or choose another model.',
    ],
    [
      words('bot-limit', 'x'),
      'It waits: this bot’s daily limit is used up. It starts again tomorrow.',
    ],
    [
      words('budget-today', 'x'),
      'It waits until tomorrow: today’s share of the Claude budget is used. You can still start it yourself.',
    ],
    [
      words('repository-unread', 'web could not be read on this computer'),
      'It waits: web could not be read on this computer. It tries again within an hour.',
    ],
  ])('%s', (said, want) => expect(said).toBe(want));
});

describe('bots that are held', () => {
  it('all wait for tomorrow: said once, calmly, for nothing is wrong', () => {
    const card = botCard({
      state: 'on',
      hold: { why: 'budget-today', reason: 'x' },
    });
    const v = botsView({ bots: [card, card], wait: 'held' });
    expect(nowLine(v, null)).toMatchObject({
      tone: 'calm',
      text: 'The bots wait until tomorrow: today’s share of the monthly budget is used.',
    });
  });
  type Why = NonNullable<BotCard['hold']>['why'];
  const guardBot = readyBot('scope-guard')!;
  const guard = (why: Why | null, own = 'opencode/gone') =>
    botCard({
      bot: { ...botCard().bot, ...guardBot, kind: 'custom' },
      agent: { own, model: own },
      hold: why && { why, reason: 'No usage left' },
    });
  const line = (sub: string) => ({
    tone: 'warn',
    text: `${guardBot.name} cannot start on this computer now.`,
    sub,
    action: { kind: 'open-bot', label: 'Open its page', botId: 'scope-guard' },
  });

  it.each(['agent-off', 'no-price', 'no-model', 'model-gone'] as const)(
    '%s beside a bot that runs waits for the person, on every place',
    (why) => {
      const card = guard(why);
      const v = botsView({ bots: [botCard(), card] });
      const said = line(holdWords(card.hold!, card));
      expect(waitingForYou(v)).toEqual([said]);
      // The project band has no list beside it; the page's top does, and says how the other bot is doing.
      expect(nowLine(v, null)).toEqual(said);
      expect(hereLines(v)[0].sub).toMatch(/^Nothing new for the bots\./);
      expect(navMark(v)?.kind).toBe('wait');
      expect(placeLine(v)).toBe('Choose an agent');
      expect(chipOf(v, card)).toEqual({
        text: 'Choose an agent',
        tag: 'tag-warn',
      });
    },
  );
  it.each([
    'agent-waits',
    'bot-limit',
    'models-unread',
    'repository-unread',
  ] as const)('%s goes over by itself: nothing waits for the person', (why) => {
    const v = botsView({ bots: [botCard(), guard(why)] });
    expect(waitingForYou(v)).toEqual([]);
    expect(navMark(v)).toBeNull();
    expect(chipOf(v, v.bots[1]).text).toBe('Live');
  });
  it('a bot that is off here, or waits for its OK, is not said to be held', () => {
    for (const state of ['off-here', 'needs-tick'] as const) {
      const v = botsView({
        bots: [{ ...guard('agent-off'), state, allowed: false }],
      });
      expect(chipOf(v, v.bots[0]).text).not.toBe('Choose an agent');
    }
  });
  it('the only bot on a model OpenCode lost: its own reason and page, whatever the default', () => {
    const card = guard('model-gone');
    const v = botsView({ wait: 'model-missing', bots: [card] });
    expect(v.settings.testedModel).toBe(MODEL);
    expect(nowLine(v, null)).toEqual(line(holdWords(card.hold!, card)));
    expect(waitingForYou(v)).toEqual([nowLine(v, null)]);
    // The page's list has it: the top only says that nothing starts.
    expect(hereLines(v)[0]).toEqual({
      tone: 'on',
      text: 'Bots are on, on this computer.',
      sub: `${guardBot.name} cannot start on this computer now.`,
    });
  });
  it('every bot held: says so and leads to one the person can help', () => {
    const v = botsView({
      wait: 'held',
      bots: [
        botCard({ hold: { why: 'bot-limit', reason: null } }),
        guard('agent-off'),
      ],
    });
    expect(nowLine(v, null)).toEqual({
      tone: 'warn',
      text: 'No bot can start on this computer now.',
      sub: 'Each one waits for its own agent, model or limit.',
      action: {
        kind: 'open-bot',
        label: `Open ${guardBot.name}`,
        botId: 'scope-guard',
      },
    });
    expect(waitingForYou(v)).toHaveLength(1);
    // The list beside the strip has the way on.
    expect(hereLines(v)[0]).toMatchObject({
      tone: 'warn',
      sub: 'No bot can start on this computer now. Each one waits for its own agent, model or limit.',
    });
    expect(hereLines(v)[0].action).toBeUndefined();
  });
  it('the only bot at its own limit says that', () => {
    const v = botsView({
      wait: 'held',
      bots: [botCard({ hold: { why: 'bot-limit', reason: null } })],
    });
    expect(nowLine(v, null).sub).toContain('daily limit is used up');
    expect(waitingForYou(v)).toEqual([]);
  });
  it('OpenCode’s models not read yet is a plain wait; a hold that is over says nothing any more', () => {
    expect(
      nowLine(botsView({ wait: 'held', bots: [guard('models-unread')] }), null),
    ).toMatchObject({
      tone: 'calm',
      text: 'Waiting: reading OpenCode’s models.',
    });
    expect(nowLine(botsView({ wait: 'held' }), null).text).toBe(
      'Nothing new to triage.',
    );
  });
});

describe('nowOf: what one bot does right now, on its own page', () => {
  const now = new Date(2026, 11, 5, 14, 35);
  const say = (over: Parameters<typeof botsView>[0], i = 0) => {
    const v = botsView(over);
    return nowOf(v, v.bots[i], now);
  };
  it('its own run or try, with the step and Stop; another bot’s run is a wait', () => {
    expect(say({ running: { ...running, itemId: prKey(231) } })).toEqual({
      tone: 'work',
      text: 'Working on pull request 231',
      sub: 'since 09:41',
      action: { kind: 'stop', label: 'Stop' },
    });
    expect(
      say({ running: { ...running, kind: 'try', step: 'Reading' } }),
    ).toMatchObject({ text: 'Being tried on #418', sub: 'Reading' });
    // A bot that is off here can be tried, and the try stopped.
    expect(
      say({ running, bots: [botCard({ state: 'off-here' })] })?.action?.kind,
    ).toBe('stop');
    expect(say({ running, bots: [botCard(), keeperCard()] }, 1)).toEqual({
      tone: 'calm',
      text: 'Waits: another bot is at work on #418.',
    });
  });
  it('what holds this bot comes before what makes all of them wait', () => {
    const held = botCard({ hold: { why: 'bot-limit', reason: null } });
    expect(say({ wait: 'agents-busy', bots: [held] })?.text).toContain(
      'this bot’s daily limit is used up',
    );
    expect(say({ wait: 'agents-busy' })?.text).toBe(
      'Waiting: one of your agents is working.',
    );
    expect(say({ wait: 'limit' })).toMatchObject({
      action: { kind: 'change-limit' },
    });
    expect(
      say({ bots: [botCard({ lookFailed: 'needs Build: Read' })] })?.text,
    ).toBe('It cannot look for work on this computer: needs Build: Read.');
  });
  it('nothing new, and when it looked', () => {
    const looked = (d: number, h: number, m: number) =>
      say({ lastLook: new Date(2026, 11, d, h, m).getTime() })?.text;
    expect(looked(5, 14, 32)).toBe('Nothing new, looked at 14:32.');
    expect(looked(4, 9, 5)).toBe('Nothing new, looked yesterday 09:05.');
    expect(say({ lastLook: null })?.text).toBe(
      'It has not looked for work yet.',
    );
  });
  it('nothing where its state says it all, or a pause does', () => {
    expect(say({ bots: [botCard({ state: 'off-here' })] })).toBeNull();
    expect(say({ bots: [botCard({ state: 'needs-tick' })] })).toBeNull();
    expect(
      say({ settings: { ...botsView().settings, paused: true } }),
    ).toBeNull();
    // Why Shellie switched the bots off is more than the state says.
    expect(say({ off: 'It kept failing' })?.text).toContain('It kept failing');
  });
  it('a practising bot that had its runs of the day goes on tomorrow, whatever the others wait for', () => {
    const practice = (practiceToday: number, over: Partial<BotCard> = {}) =>
      botCard({
        bot: { ...botCard().bot, shadow: true },
        practiceToday,
        ...over,
      });
    const done = 'It had its 5 practice runs for today. It goes on tomorrow.';
    expect(say({ bots: [practice(5)], wait: 'agents-busy' })?.text).toBe(done);
    expect(say({ bots: [practice(4)] })?.text).not.toBe(done);
    // Live since: it is looked for again.
    expect(say({ bots: [botCard({ practiceToday: 5 })] })?.text).not.toBe(done);
    // Paused: it does not go on tomorrow. A look that failed is said after it.
    const paused = { ...botsView().settings, paused: true };
    expect(say({ bots: [practice(5)], settings: paused })).toBeNull();
    expect(say({ bots: [practice(5, { lookFailed: 'x' })] })?.text).toBe(done);
    // What holds it says more.
    const hold = { why: 'bot-limit' as const, reason: null };
    expect(say({ bots: [practice(5, { hold })] })?.text).toContain(
      'daily limit',
    );
    // All of them: the top of the Bots page does not say that nothing is new.
    expect(nowLine(botsView({ bots: [practice(5)] }), null).text).toBe(
      'The practice runs for today are done on this computer.',
    );
    expect(
      nowLine(botsView({ bots: [practice(5), keeperCard()] }), null).text,
    ).toBe('Nothing new for the bots.');
  });
});

describe('what a build asks of the person', () => {
  const view = (grant: string) => {
    const v = buildingView('stuck');
    const { bot } = v.bots[0];
    return botsView({
      ...v,
      settings: {
        ...v.settings,
        accepted: { implementer: grant },
        acceptedSince: { implementer: bot.since },
      },
    });
  };
  it('has the mark of the nav while one waits for them', () => {
    expect(navMark(view(botGrant('implementer')))).toEqual({
      kind: 'wait',
      text: '',
      note: '1 build of the Implementer waits for you',
    });
  });
  it('is the OK for building, said on the page of the bots and not in the nav, as the bot runs without it', () => {
    const v = { ...view(GRANT_BEFORE_BUILDS), builds: [] };
    expect(waitingForYou(v)).toEqual([
      expect.objectContaining({
        text: 'Implementer can build now. It needs your OK again.',
        action: {
          kind: 'open-bot',
          label: 'Read what is new',
          botId: 'implementer',
        },
      }),
    ]);
    expect(navMark(v)).toBeNull();
    expect(waitingForYou({ ...v, building: null })).toEqual([]);
  });
});

describe('the Security auditor', () => {
  const elsewhere = auditorCard({
    state: 'elsewhere',
    runner: { name: 'Anna Peeters', me: false },
  });
  const working = (itemId: number, itemTitle: string) => ({
    ...running,
    botId: 'security-auditor',
    itemId,
    itemTitle,
  });

  it('does not start again here when another computer runs it, whatever was allowed before', () => {
    expect(startAgainWords(botsView({ bots: [elsewhere] }), 'too')).toBeNull();
    expect(
      startAgainWords(botsView({ bots: [botCard(), elsewhere] }), 'too'),
    ).toBe('Triage starts again too.');
    expect(hereLines(botsView({ bots: [elsewhere] }))[0].sub).toBe(
      'None of them runs here now: each needs your OK, is off here, or is not set to run here.',
    );
  });

  it('is on here, never live', () => {
    const v = botsView({ bots: [auditorCard()] });
    expect(chipOf(v, v.bots[0])).toEqual({
      text: 'On here',
      tag: 'tag-green',
    });
    expect(placeLine(v)).toBe('On here');
    expect(placeLine(botsView({ bots: [auditorCard(), botCard()] }))).toBe(
      'Live',
    );
  });

  it('is at work on a part by its name, or on the plan', () => {
    expect(itemName(auditKey(3), 'Billing')).toBe('Billing');
    expect(itemName(auditKey(3))).toBe('a part of the code');
    expect(itemName(auditKey(PLAN_PART), 'The plan')).toBe('the plan');
    const v = botsView({
      bots: [auditorCard()],
      running: working(auditKey(3), 'Billing'),
    });
    expect(nowLine(v, null).text).toBe(
      'Security auditor is looking at Billing',
    );
  });

  it('says nothing of new work, nor of limits that are not its own', () => {
    const now = (over: Parameters<typeof botsView>[0]) => {
      const v = botsView({ bots: [auditorCard()], ...over });
      return nowOf(v, v.bots[0], new Date())?.text ?? null;
    };
    expect(now({ lastLook: Date.parse(at(9, 0)) })).toBeNull();
    expect(now({ wait: 'limit' })).toBeNull();
    expect(now({ wait: 'computer-limit' })).toBeNull();
    expect(now({ running })).toBeNull();
    expect(now({ wait: 'battery' })).toBe(
      'Waiting: this computer is on battery.',
    );
  });

  describe('beside bots that Shellie switched off here', () => {
    const off = (over: Parameters<typeof botsView>[0] = {}) =>
      botsView({
        off: 'The token is refused',
        wait: 'switched-off',
        bots: [botCard(), auditorCard()],
        ...over,
      });
    const nowIn = (v: ReturnType<typeof off>, i: number) =>
      nowOf(v, v.bots[i], new Date());
    const settings = botsView().settings;

    it('goes on, and its page says so; the others say what they said', () => {
      const v = off();
      expect(v.bots.map((b) => chipOf(v, b).text)).toEqual([
        'Bots are off here',
        'On here',
      ]);
      expect(nowIn(v, 1)).toEqual({
        tone: 'calm',
        text: 'Shellie switched the other bots off here. This one goes on.',
      });
      expect(nowIn(v, 0)).toEqual(nowIn(off({ bots: [botCard()] }), 0));
      expect(nowIn(v, 0)?.tone).toBe('bad');
    });

    it('the Bots page says it too, and turns on only the others', () => {
      const [line] = hereLines(off());
      expect(line.text).toMatch(/^Shellie switched bots off here/);
      expect(line.sub).toBe(
        'Nothing was lost. Triage starts again when you turn bots on here. Security auditor goes on.',
      );
      expect(line.action?.kind).toBe('turn-on');
    });

    it('a pause of a person holds it, which its page then says', () => {
      const v = off({ settings: { ...settings, paused: true } });
      expect(pauseLines(v, v.bots[1]).map((l) => l.text)).toEqual([
        'Paused on this computer.',
      ]);
      expect(pauseLines(v, v.bots[0])).toEqual([]);
      expect(nowIn(v, 1)).toBeNull();
      expect(hereLines(v)[0].sub).not.toContain('goes on');
    });

    it('a person who turned bots off turned it off too', () => {
      const v = off({ settings: { ...settings, enabled: false } });
      expect(chipOf(v, v.bots[1]).text).toBe('Bots are off here');
      expect(nowIn(v, 1)).toBeNull();
      expect(startAgainWords(v, 'too')).toBe(
        'Triage and Security auditor start again too.',
      );
    });

    it('its missing agent still needs the person', () => {
      const hold = { why: 'no-model' as const, reason: null };
      expect(
        waitingForYou(
          off({ bots: [botCard({ hold }), auditorCard({ hold })] }),
        ).map((l) => l.text),
      ).toEqual(['Security auditor cannot start on this computer now.']);
    });
  });

  it('does not wait for what the other bots failed on', () => {
    for (const wait of ['backing-off', 'error'] as const) {
      const v = botsView({ wait, bots: [botCard(), auditorCard()] });
      expect(nowOf(v, v.bots[1], new Date())).toBeNull();
      expect(nowOf(v, v.bots[0], new Date())?.text).toMatch(/waits an hour/);
    }
  });

  it('why a press started nothing is said calmly, as it is', () => {
    const text = 'What is left was stopped less than an hour ago.';
    const v = botsView({ bots: [auditorCard({ didNothing: text })] });
    expect(nowOf(v, v.bots[0], new Date())).toEqual({ tone: 'calm', text });
  });

  it('a budget holds it also when a person asks, so it does not say that they can', () => {
    for (const why of ['budget', 'budget-today'] as const) {
      const hold = { why, reason: null };
      expect(holdWords(hold, auditorCard())).not.toMatch(/start it yourself/);
      expect(holdWords(hold, botCard())).toMatch(/start it yourself/);
    }
  });
});
