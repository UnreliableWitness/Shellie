import { linkedWords } from '../../../shared/dreams';
import { describe, expect, it } from 'vitest';
import {
  checkLine,
  dreamTaskName,
  journalLine,
  KIND_LABEL,
  proposalLine,
  navLine,
  nowLine,
  repoStateLine,
  stepLine,
  untaken,
  usageText,
  waitLine,
  whenWords,
} from './dreamWords';
import {
  emptyState,
  journalEntry,
  MODEL,
  result,
  settings,
  viewOf,
} from '../../test-helpers/dreamFixtures';

const NOW = new Date('2026-11-20T15:00:00').getTime();

describe('whenWords', () => {
  it.each([
    ['2026-11-20T03:12:00', 'today 03:12'],
    ['2026-11-19T22:40:00', 'yesterday 22:40'],
    ['2026-11-18T13:05:00', 'Wed 13:05'],
    ['2026-11-14T08:00:00', 'Sat 08:00'],
    ['2026-11-13T08:00:00', '13 Nov'],
    ['2026-10-12T08:00:00', '12 Oct'],
  ])('%s', (iso, words) => expect(whenWords(iso, NOW)).toBe(words));
  it('keeps text that is not a date', () =>
    expect(whenWords('soon', NOW)).toBe('soon'));
});

describe('journalLine', () => {
  const j = journalEntry;
  it.each([
    [j(), '2 proposals, waiting for you'],
    [j({ proposals: 1 }), '1 proposal, waiting for you'],
    [
      j({ removedByCheck: 1 }),
      '2 proposals, waiting for you · 1 more removed by its own check',
    ],
    [j({ outcome: 'nothing', proposals: 0 }), 'Nothing to propose'],
    [
      j({ outcome: 'nothing', proposals: 0, reason: 'a is a link to b.' }),
      'Nothing to propose. a is a link to b.',
    ],
    [
      j({
        proposals: 3,
        closed: { as: 'task', kept: 2, dropped: 1, taskName: 'Dream 18 Nov' },
      }),
      '3 proposals · 2 kept, opened as task “Dream 18 Nov” · 1 dropped',
    ],
    [
      j({
        proposals: 2,
        closed: { as: 'task', kept: 2, dropped: 0, taskName: null },
      }),
      '2 proposals · 2 kept, opened as a task',
    ],
    [
      j({
        proposals: 3,
        closed: {
          as: 'pr',
          kept: 2,
          dropped: 1,
          taskName: null,
          branch: 'dream/2026-11-18-1',
          pr: { id: 7, url: 'https://example.invalid/pr/7' },
        },
      }),
      '3 proposals · 2 kept, pull request !7 created · 1 dropped',
    ],
    [
      j({
        proposals: 1,
        closed: {
          as: 'pushed',
          kept: 1,
          dropped: 0,
          taskName: null,
          branch: 'dream/2026-11-18-1',
        },
      }),
      '1 proposal · 1 kept, branch dream/2026-11-18-1 pushed',
    ],
    [
      j({
        proposals: 3,
        closed: { as: 'discarded', kept: 0, dropped: 3, taskName: null },
      }),
      '3 proposals · discarded',
    ],
    [
      j({
        proposals: 5,
        closed: {
          as: 'pr',
          kept: 2,
          dropped: 0,
          taskName: null,
          branch: 'dream/2026-11-18-1',
          pr: { id: 9, url: 'https://example.invalid/pr/9' },
          brain: { added: 3, skipped: 0 },
        },
      }),
      '5 proposals · 2 kept, pull request !9 · 3 added to the brain',
    ],
    [
      j({
        proposals: 3,
        closed: {
          as: 'brain',
          kept: 0,
          dropped: 0,
          taskName: null,
          brain: { added: 3, skipped: 0 },
        },
      }),
      '3 proposals · 3 added to the brain',
    ],
    [
      j({
        proposals: 4,
        closed: {
          as: 'discarded',
          kept: 0,
          dropped: 2,
          taskName: null,
          brain: { added: 2, skipped: 0 },
        },
      }),
      '4 proposals · 2 added to the brain · the rest discarded',
    ],
    [
      j({ outcome: 'interrupted', reason: 'stopped' }),
      'Stopped: you pressed Stop',
    ],
    [j({ outcome: 'limit', reason: 'limit' }), "Stopped at today's limit"],
    [
      j({ outcome: 'interrupted', reason: 'suspend' }),
      'Stopped: the machine went to sleep',
    ],
    [
      j({ outcome: 'failed', reason: 'OpenCode stopped' }),
      'Failed: OpenCode stopped',
    ],
    [
      j({ outcome: 'wrong-model', reason: 'answered by x/y' }),
      'Thrown away: answered by another model',
    ],
  ])('%#', (entry, line) => expect(journalLine(entry)).toBe(line));
});

describe('nowLine and waitLine', () => {
  const v = viewOf();
  it('names a running dream with its minutes', () => {
    const running = {
      repoId: 'r2',
      startedAt: NOW - 4.5 * 60_000,
      step: 'reading' as const,
    };
    expect(nowLine(viewOf({ running, waiting: null }), NOW)).toBe(
      'Dreaming about billing, 4 min',
    );
  });
  it.each([
    ['active', 'Waiting until you are away'],
    ['agents-busy', 'Waiting: an agent is working'],
    ['battery', 'Waiting for mains power'],
    ['limit', "Waiting: the brain has too little of today's limit left"],
    ['model-missing', `${MODEL} is not available in OpenCode`],
    ['nothing-ready', 'Nothing new to dream about'],
    [
      'codex',
      'Dreams cannot run on Codex yet. Give this brain a second model on Claude Code or OpenCode, and they go on.',
    ],
    ['running-elsewhere', 'Another project is dreaming'],
  ] as const)('%s', (waiting, line) => {
    expect(nowLine(viewOf({ waiting }), NOW)).toBe(line);
    expect(waitLine(waiting, viewOf().with)).toBe(line);
  });
  it('says that a model is missing when the brain names none', () => {
    const by = { ...viewOf().with!, model: null };
    expect(waitLine('model-missing', by)).toBe(
      "Waiting for a model: the brain's settings name none",
    );
  });
  it('names the budget whose share is used', () => {
    const by = { ...viewOf().with!, model: 'claude-code:sonnet' };
    expect(waitLine('budget-today', by)).toBe(
      'Waiting until tomorrow: today’s share of the Claude budget is used',
    );
    expect(waitLine('budget-today', { ...by, model: null })).toContain(
      'the monthly budget',
    );
  });
  it('never says nothing before the first check', () =>
    expect(nowLine(viewOf({ waiting: null }), NOW)).not.toBe(''));
  it('is a function of the view', () => expect(nowLine(v, NOW)).toBeTruthy());
});

describe('repoStateLine', () => {
  const at = (r: number, patch: Parameters<typeof emptyState>[0], n = 0) => {
    const v = viewOf();
    v.repos[r].state = emptyState(patch);
    v.repos[r].newSessions = n;
    return repoStateLine(v.repos[r], v, NOW);
  };
  it('waits for a review', () =>
    expect(at(0, { result: result('a', 'r1', ['x']) }, 3)).toBe(
      "3 new sessions wait until you have reviewed today's dream",
    ));
  it('says 1 new session waits', () =>
    expect(at(0, { result: result('a', 'r1', ['x']) }, 1)).toBe(
      "1 new session waits until you have reviewed today's dream",
    ));
  it('counts new sessions', () => expect(at(0, {}, 4)).toBe('4 new sessions'));
  it('says since when nothing is new', () =>
    expect(at(0, { lastDreamAt: '2026-11-19T22:40:00' })).toBe(
      'Nothing new since yesterday 22:40',
    ));
  it('says why it keeps failing', () =>
    expect(at(0, { failures: 2, lastFailure: 'OpenCode stopped' })).toBe(
      'Keeps failing: OpenCode stopped',
    ));
  it('says only what to do when the allowed folders are links', () => {
    const lastFailure = linkedWords('.agents/skills', '.claude/skills');
    expect(at(0, { failures: 3, lastFailure })).toBe(lastFailure);
  });
  it('says an off repo is never read', () =>
    expect(at(2, {})).toBe('Its sessions are never read'));
  it('says so for every repo while dreaming is off', () => {
    const v = viewOf({ settings: settings({ enabled: false }) });
    expect(repoStateLine(v.repos[0], v, NOW)).toBe(
      'Its sessions are never read',
    );
  });
});

describe('navLine', () => {
  it('off', () =>
    expect(navLine(viewOf({ settings: settings({ enabled: false }) }))).toEqual(
      { line: 'Dreams off', model: '', tone: 'quiet' },
    ));
  it('on', () =>
    expect(navLine(viewOf())).toEqual({
      line: 'Dreams on',
      model: MODEL,
      tone: 'quiet',
    }));
  it('running', () =>
    expect(
      navLine(
        viewOf({
          running: { repoId: 'r2', startedAt: NOW - 240_000, step: 'reading' },
        }),
        NOW,
      ),
    ).toEqual({
      line: 'Dreaming about billing',
      model: `${MODEL} · 4 min`,
      tone: 'active',
    }));
  it('names Claude Code with its model', () =>
    expect(
      navLine(
        viewOf({ with: { ...viewOf().with!, model: 'claude-code:sonnet' } }),
      ).model,
    ).toBe('Claude Code · Sonnet'));
});

describe('usageText', () => {
  const usage = (tokens: number, perDay = 5_000_000) =>
    usageText(
      viewOf({
        usage: { day: 'd', tokens, eur: 0 },
        with: { ...viewOf().with!, limit: { kind: 'tokens', perDay } },
      }),
    );
  it('tokens in millions when both are large', () =>
    expect(usage(1_200_000)).toEqual({
      text: '1.2 of 5 million tokens',
      percent: 24,
    }));
  it('spaced whole numbers when one is small', () =>
    expect(usage(90_000, 500_000)).toEqual({
      text: '90 000 of 500 000 tokens',
      percent: 18,
    }));
  it('no brain, no bar', () =>
    expect(
      usageText(
        viewOf({ usage: { day: 'd', tokens: 1_200_000, eur: 0 }, with: null }),
      ),
    ).toEqual({ text: '1.2 million tokens', percent: null }));
  it('caps the bar at 100', () => expect(usage(9_000_000).percent).toBe(100));
});

describe('stepLine', () => {
  it('reads', () => expect(stepLine('reading', 4)).toBe('Reading 4 sessions'));
  it('reads one session', () =>
    expect(stepLine('reading', 1)).toBe('Reading 1 session'));
  it('omits an unknown count', () =>
    expect(stepLine('reading', null)).toBe('Reading sessions'));
  it('checks', () =>
    expect(stepLine('checking', 4)).toBe('Checking its own proposals'));
});

describe('proposalLine', () => {
  const p = (taskIds: string[], dropped = false) => ({
    kind: 'changed-skill' as const,
    dropped,
    evidence: taskIds.map((taskId) => ({
      taskId,
      label: taskId,
      date: '2026-11-14',
      quote: 'q',
      who: 'you' as const,
    })),
  });
  it('names the kind and in how many tasks it was seen', () => {
    expect(proposalLine(p(['t1', 't2', 't1']))).toBe(
      'Changed skill · seen in 2 tasks',
    );
    expect(proposalLine(p(['t1']))).toBe('Changed skill · seen in 1 task');
    expect(proposalLine(p([]))).toBe('Changed skill');
  });
  it('says changed once an ask changed the proposal, not for an answer', () => {
    const ask = (changed: boolean) => ({
      ask: 'a',
      at: '2026-11-26T10:00:00',
      note: 'n',
      changed,
      reverted: [],
    });
    expect(proposalLine({ ...p(['t1']), adjustments: [ask(true)] })).toBe(
      'Changed skill · seen in 1 task · changed',
    );
    expect(proposalLine({ ...p([]), adjustments: [ask(false)] })).toBe(
      'Changed skill · 1 answer',
    );
  });
  it('says Dropped for a dropped one', () => {
    expect(proposalLine(p(['t1'], true))).toBe('Dropped');
  });
  it('labels every kind', () => {
    expect(KIND_LABEL).toEqual({
      'new-rule': 'New rule',
      'changed-rule': 'Changed rule',
      'new-skill': 'New skill',
      'changed-skill': 'Changed skill',
      'new-agent': 'New agent',
      'changed-agent': 'Changed agent',
      'new-page': 'New page',
      'changed-page': 'Changed page',
      'fix-page': 'Fixes page',
      conflict: 'Conflict',
    });
  });
});

describe('checkLine', () => {
  it('counts the ideas the dream’s own check removed', () => {
    expect(checkLine(0)).toBeNull();
    expect(checkLine(1)).toBe(
      "One more idea did not survive the dream's own check. It is remembered in case it comes up again.",
    );
    expect(checkLine(3)).toBe(
      "3 more ideas did not survive the dream's own check. They are remembered in case they come up again.",
    );
  });
});

describe('dreamTaskName', () => {
  const task = (repoId: string | null, name: string, folder: string) => ({
    repoId,
    name,
    worktreePath: `/src/portal.worktrees/${folder}`,
  });
  const AT = '2026-11-20T03:12:00';
  it('is Dream and the date', () => {
    expect(dreamTaskName(AT, 'r1', [])).toBe('Dream 20 Nov');
  });
  it('counts on past a task or folder of that name in the repo', () => {
    expect(
      dreamTaskName(AT, 'r1', [task('r1', 'Dream 20 Nov', 'dream-20-nov')]),
    ).toBe('Dream 20 Nov 2');
    expect(
      dreamTaskName(AT, 'r1', [
        task('r1', 'Something else', 'dream-20-nov'),
        task('r1', 'Dream 20 Nov 2', 'x'),
      ]),
    ).toBe('Dream 20 Nov 3');
  });
  it('ignores other repos', () => {
    expect(
      dreamTaskName(AT, 'r1', [task('r2', 'Dream 20 Nov', 'dream-20-nov')]),
    ).toBe('Dream 20 Nov');
  });
});

describe('waitingCount', () => {
  it('counts the results to review, and a result opened as a task whose task is not made yet', async () => {
    const { waitingCount } = await import('./dreamWords');
    const { emptyState, OPENED, withResults } =
      await import('../../test-helpers/dreamFixtures');
    const view = withResults();
    expect(waitingCount(view)).toBe(2);
    view.repos[2].state = emptyState({ opened: OPENED });
    expect(waitingCount(view)).toBe(3);
  });
});

describe('proposalLine: what was asked of a proposal', () => {
  const ask = (over: object = {}) => ({
    ask: 'x',
    at: '',
    note: '',
    changed: true,
    reverted: [],
    ...over,
  });
  const p = (adjustments: object[], working = false) =>
    proposalLine(
      {
        kind: 'new-rule',
        dropped: false,
        evidence: [],
        adjustments: adjustments as never,
      },
      working,
    );
  it('counts the changes that stand and the answers', () => {
    expect(p([ask()])).toBe('New rule · changed');
    expect(p([ask(), ask()])).toBe('New rule · changed twice');
    expect(p([ask(), ask(), ask()])).toBe('New rule · changed 3 times');
    expect(p([ask({ changed: false })])).toBe('New rule · 1 answer');
    expect(p([ask(), ask({ changed: false }), ask({ changed: false })])).toBe(
      'New rule · changed · 2 answers',
    );
  });
  it('leaves out what was taken back, stopped or could not finish', () => {
    expect(
      p([
        ask({ undone: true }),
        ask({ changed: false, outcome: 'stopped' }),
        ask({ changed: false, outcome: 'failed' }),
      ]),
    ).toBe('New rule');
  });
  it('says working while its ask runs', () => {
    expect(p([ask()], true)).toBe('New rule · changed · working');
  });
});

describe('untaken', () => {
  it('leaves out a side that is done and brain proposals already added', () => {
    const r = result('a', 'r1', ['Rule one', 'Rule two']);
    r.proposals.push(
      {
        ...r.proposals[0],
        id: 'b1',
        title: 'Page one',
        target: 'brain',
        kind: 'new-page',
        skipped: false,
      },
      {
        ...r.proposals[0],
        id: 'b2',
        title: 'Page two',
        target: 'brain',
        kind: 'fix-page',
        skipped: true,
      },
    );
    expect(untaken(r).map((p) => p.title)).toEqual([
      'Rule one',
      'Rule two',
      'Page two',
    ]);
    r.repoDone = { as: 'pr', pr: { id: 9, url: 'u' } };
    expect(untaken(r).map((p) => p.title)).toEqual(['Page two']);
  });
});
