import { describe, expect, it } from 'vitest';
import {
  botCard,
  botsOff,
  botsView,
  botTeam,
  fixerCard,
  MODEL,
  reviewerCard,
} from '../../test-helpers/botFixtures';
import {
  COMPUTER_LIMIT_LINE,
  computerNearer,
  limitWords,
  navMark,
  nowLine,
  stripLine,
  outcomeWords,
  placeLine,
  shellieOf,
  theTeam,
  thisComputer,
  tryLabel,
  usageWords,
  waitingForYou,
  weekWords,
  botsDo,
  GITHUB_WORDS,
  chipOf,
  holdWords,
  mayWords,
} from './botWords';
import { NO_PRICE, readyBot } from '../../../shared/bots';
import type { BotCard } from '../../../shared/botView';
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
      text: 'No computer is taking work right now. 3 new items wait.',
      sub: 'The first Shellie that is switched on takes them, oldest first.',
      action: { kind: 'setup' },
    });
    expect(nowLine(v, botTeam({ waiting: 1 })).text).toBe(
      'No computer is taking work right now. 1 new item waits.',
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
  it('not switched on here', () => {
    expect(nowLine(botsOff(), null)).toMatchObject({
      text: 'This computer does not run the project’s bots.',
      sub: 'They run on 2 other computers.',
      action: { kind: 'setup', label: 'Let this computer run them' },
    });
    expect(nowLine(botsOff({ runners: [] }), null).sub).toBe(
      'They run on a computer only after its owner switches them on.',
    );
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
  it('bots switched themselves off', () => {
    expect(
      nowLine(
        botsView({ off: 'Another model answered than the one you chose' }),
        null,
      ),
    ).toEqual({
      tone: 'bad',
      text: 'Switched off on this computer: another model answered.',
      sub: 'The run was thrown away and nothing was posted.',
      action: { kind: 'setup', label: 'Open the setup' },
    });
    expect(
      nowLine(
        botsView({ off: 'The Azure DevOps token is not allowed to do this' }),
        null,
      ),
    ).toMatchObject({
      tone: 'warn',
      text: 'Your Azure DevOps sign-in may not comment in Fenix Logistics.',
      sub: 'Bots are paused on this computer. Nothing was lost.',
    });
    expect(
      nowLine(
        botsView({
          off: 'OpenCode went quiet: the model may be unreachable or out of usage',
        }),
        null,
      ).text,
    ).toBe(
      'Switched off on this computer: openCode went quiet: the model may be unreachable or out of usage.',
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
  it('a bot waits for the tick', () => {
    const v = botsView({
      wait: 'needs-tick',
      bots: [botCard({ state: 'needs-tick' })],
    });
    const line = {
      tone: 'warn',
      text: 'Triage waits for your tick.',
      sub: 'It runs on this computer only after you have read what it may do.',
      action: { kind: 'read-job', label: 'Read its job', botId: 'triage' },
    };
    expect(nowLine(v, null)).toEqual(line);
    expect(waitingForYou(v)).toEqual([line]);
    // The strip does not say it again; nothing else runs, so it says nothing.
    expect(stripLine(v, null)).toBeNull();
  });
  it('only the changed bot waits: the others keep running, and the strip says how they do', () => {
    const v = botsView({
      bots: [
        botCard(),
        botCard({
          state: 'needs-tick',
          bot: { ...botCard().bot, id: 'keeper', name: 'Brain keeper' },
        }),
      ],
    });
    expect(waitingForYou(v)).toEqual([
      expect.objectContaining({
        text: 'Brain keeper waits for your tick.',
        sub: 'It runs here after you read what it may do. The other bots keep running.',
      }),
    ]);
    expect(stripLine(v, null)?.text).not.toContain('tick');
    expect(stripLine(v, null)).toEqual(
      nowLine(v, null, { besideWaiting: true }),
    );
  });
  it('the strip is the now line when nothing waits, and gone when it would repeat the first wait', () => {
    expect(stripLine(botsView(), null)).toEqual(nowLine(botsView(), null));
    const off = botsView({
      off: 'Another model answered than the one you chose',
    });
    expect(stripLine(off, null)).toBeNull();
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
  it('nothing while bots are not switched on here', () => {
    expect(
      waitingForYou(botsOff({ broken: [{ id: 'x', reason: 'unreadable' }] })),
    ).toEqual([]);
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
  it('this computer', () => {
    expect(thisComputer(botsView())).toEqual({
      text: 'Takes work while Shellie is open',
      sub: 'never while one of your agents works · only on mains power',
    });
    expect(
      thisComputer(
        botsView({
          settings: { ...botsView().settings, when: 'open', mainsOnly: false },
        }),
      ).sub,
    ).toBe('also while your agents work');
    expect(thisComputer(botsOff()).text).toBe('Does not take work');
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
  it('usage, limit, a week and an outcome', () => {
    expect(usageWords(botsView())).toBe('41 200 of 500 000 tokens · €0.15');
    // A model without a price: the tokens only, never a made-up amount.
    expect(
      usageWords(botsView({ usage: { ...botsView().usage, eur: null } })),
    ).toBe('41 200 of 500 000 tokens');
    expect(limitWords({ kind: 'none' })).toBe('no limit');
    expect(limitWords({ kind: 'eur', perDay: 2 })).toBe('€ 2.00');
    expect(weekWords(botCard().week, botCard().bot)).toBe(
      '5 items triaged this week on this computer · 1 rated high risk · 31k tokens · €0.12',
    );
    expect(weekWords({ ...botCard().week, eur: null }, botCard().bot)).toMatch(
      /31k tokens$/,
    );
    // The card says what the bot's page says: a pull request bot reads pull requests, a fixer failed builds.
    expect(weekWords(reviewerCard().week, reviewerCard().bot)).toMatch(
      /^3 pull requests read this week/,
    );
    expect(weekWords(fixerCard().week, fixerCard().bot)).toMatch(
      /^3 failed builds read this week/,
    );
    expect(
      weekWords(
        { posted: 0, failed: 0, highRisk: 0, tokens: 0, eur: null },
        botCard().bot,
      ),
    ).toBe('Nothing on this computer this week');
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
    expect(placeLine(botsView())).toBe('On here');
    expect(placeLine(botsOff())).toBe('Not on here');
    expect(
      placeLine(botsView({ bots: [botCard({ state: 'needs-tick' })] })),
    ).toBe('Waits for your tick');
    expect(placeLine(botsView({ bots: [] }))).toBe('None yet');
    expect(placeLine(botsView({ off: 'Another model answered' }))).toBe(
      'Switched off here',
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
    expect(navMark(botsOff())).toEqual({
      kind: 'off',
      text: 'Off here',
      note: 'off on this computer',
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
        botsView({ computer: { tokens: 120_400, perDay: 1_000_000 } }),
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
          computer: { tokens: 0, perDay: 1_000_000 },
        }),
      ),
    ).toBeNull();
    // A project without a limit: the computer's is the only one.
    expect(
      computerNearer(
        botsView({
          usage: { tokens: 1, eur: 0, limit: { kind: 'none' } },
          computer: { tokens: 10, perDay: 1_000_000 },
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
      text: 'Your GitHub sign-in may not comment in Fenix Logistics.',
    });
    expect(botsDo(GITHUB_WORDS)).toBe(
      'Bots read new issues, pull requests or failed builds and leave a comment or a fix, on your computer, in your name.',
    );
    expect(botsDo()).toContain('new work items');
    const triage = readyBot('triage')!;
    expect(mayWords(triage, GITHUB_WORDS)).toEqual({
      reads: 'May read the brain, the repositories and issues.',
      writes: 'May write one comment and three tags on a new issue.',
    });
    expect(mayWords(triage).writes).toBe(
      'May write one comment and three tags on a new work item.',
    );
    expect(mayWords(readyBot('wiki-keeper')!, GITHUB_WORDS).writes).toContain(
      'wiki in GitHub',
    );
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
      'It waits: it has no agent on this computer yet. Choose one here.',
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
  ])('%s', (said, want) => expect(said).toBe(want));
});

describe('bots that are held', () => {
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
      // The project band has no list beside it; the strip does, and says how the other bot is doing.
      expect(nowLine(v, null)).toEqual(said);
      expect(stripLine(v, null)?.text).toBe('Nothing new for the bots.');
      expect(navMark(v)?.kind).toBe('wait');
      expect(placeLine(v)).toBe('Choose an agent');
      expect(chipOf(card)).toEqual({
        text: 'Choose an agent',
        tag: 'tag-warn',
      });
    },
  );
  it.each(['agent-waits', 'bot-limit', 'models-unread'] as const)(
    '%s goes over by itself: nothing waits for the person',
    (why) => {
      const v = botsView({ bots: [botCard(), guard(why)] });
      expect(waitingForYou(v)).toEqual([]);
      expect(navMark(v)).toBeNull();
      expect(chipOf(v.bots[1]).text).toBe('On here');
    },
  );
  it('a bot that is off here, or waits for its OK, is not said to be held', () => {
    for (const state of ['off-here', 'needs-tick'] as const)
      expect(chipOf({ ...guard('agent-off'), state }).text).not.toBe(
        'Choose an agent',
      );
  });
  it('the only bot on a model OpenCode lost: its own reason and page, whatever the default', () => {
    const card = guard('model-gone');
    const v = botsView({ wait: 'model-missing', bots: [card] });
    expect(v.settings.testedModel).toBe(MODEL);
    expect(nowLine(v, null)).toEqual(line(holdWords(card.hold!, card)));
    expect(waitingForYou(v)).toEqual([nowLine(v, null)]);
    expect(stripLine(v, null)).toBeNull();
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
    expect(stripLine(v, null)?.action).toBeUndefined();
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
