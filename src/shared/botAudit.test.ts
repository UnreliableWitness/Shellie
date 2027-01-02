import { describe, expect, it } from 'vitest';
import {
  auditKey,
  DECISION_TITLE_MAX,
  decisionDraft,
  dueAt,
  itemDraft,
  emptyAudit,
  isAuditKey,
  isRoundOver,
  mergePlan,
  nextParts,
  partOf,
  PLAN_PART,
  weightOf,
  type Audit,
  type AuditPart,
  type Finding,
  type FreshPart,
} from './botAudit';
import { fixTypes } from './workItemForm';
import { isBuildKey } from './botFix';
import { isPrKey } from './botPr';

describe('the key of an audit’s run', () => {
  it('is no pull request’s and no build’s', () => {
    for (const part of [3, PLAN_PART]) {
      expect(isAuditKey(auditKey(part))).toBe(true);
      expect(isPrKey(auditKey(part))).toBe(false);
      expect(isBuildKey(auditKey(part))).toBe(false);
    }
    expect(auditKey(3)).toBe(-3);
    expect(isAuditKey(3)).toBe(false);
  });
});

/** A moment of this computer's calendar; months count from 1. */
const local = (month: number, day: number, hour = 0) =>
  new Date(2027, month - 1, day, hour).getTime();
const iso = (month: number, day: number, hour = 12) =>
  new Date(local(month, day, hour)).toISOString();
const part = (n: number, over: Partial<AuditPart> = {}): AuditPart => ({
  n,
  name: `part ${n}`,
  repo: 'api',
  weight: 'normal',
  why: '',
  folders: [`f${n}`],
  ...over,
});
const looked = (
  round: number,
  at: string,
  more = false,
): NonNullable<AuditPart['look']> => ({
  at,
  round,
  trees: {},
  pages: {},
  more,
});
const audit = (over: Partial<Audit> = {}): Audit => ({
  ...emptyAudit(),
  round: 2,
  plannedAt: iso(3, 1),
  parts: [part(1)],
  ...over,
});
const numbers = (a: Audit, now: number) => nextParts(a, now).map((p) => p.n);

describe('the weight of a part', () => {
  it('is the person’s when they gave one', () => {
    expect(weightOf(part(1))).toBe('normal');
    expect(weightOf(part(1, { byPerson: 'high' }))).toBe('high');
  });
});

describe('when a round is over', () => {
  it('is when every part was looked at or passed in it', () => {
    const done = [
      part(1, { look: looked(2, iso(3, 2)) }),
      part(2, { passed: { round: 2, why: 'unchanged' } }),
      part(3, { leftOut: true }),
    ];
    expect(isRoundOver(audit({ parts: done }))).toBe(true);
    expect(isRoundOver(audit({ parts: [...done, part(4)] }))).toBe(false);
  });

  it('does not count the round before', () => {
    const parts = [
      part(1, { look: looked(1, iso(3, 2)) }),
      part(2, { passed: { round: 1, why: 'failed' } }),
    ];
    expect(isRoundOver(audit({ parts }))).toBe(false);
  });
});

describe('a round with a part that has more to find', () => {
  const more = part(1, { look: looked(2, iso(3, 2), true) });

  it('waits for it to come back once', () => {
    expect(isRoundOver(audit({ parts: [more] }))).toBe(false);
    expect(isRoundOver(audit({ parts: [{ ...more, againIn: 2 }] }))).toBe(true);
  });

  it('does not wait for one left out or passed over', () => {
    const parts = [
      { ...more, leftOut: true as const },
      { ...more, n: 2, passed: { round: 2, why: 'failed' as const } },
    ];
    expect(isRoundOver(audit({ parts }))).toBe(true);
  });
});

describe('when the audit is due', () => {
  const now = local(3, 10, 9);
  const lastAt = iso(3, 9, 17);

  it('is now without a plan', () => {
    expect(dueAt(emptyAudit(), now)).toBe(now);
  });

  it('is the next day when a plan could not be made, whatever the rhythm', () => {
    const a: Audit = { ...emptyAudit(), every: 'month', lastAt };
    expect(dueAt(a, now)).toBe(local(3, 10));
    expect(dueAt({ ...a, lastAt: iso(3, 10, 8) }, now)).toBe(local(3, 11));
  });

  it('is now when the plan is newer than the last look', () => {
    expect(dueAt(audit({ plannedAt: iso(3, 9, 18), lastAt }), now)).toBe(now);
    expect(dueAt(audit({ plannedAt: lastAt, lastAt }), now)).toBe(local(3, 16));
  });

  it('waits its time when the round is over, and with every part left out or passed', () => {
    for (const over of [
      { look: looked(2, lastAt) },
      { leftOut: true as const },
      { passed: { round: 2, why: 'missing' as const } },
    ]) {
      const a = audit({ parts: [part(1, over)], lastAt });
      expect(dueAt(a, now)).toBe(local(3, 16));
    }
  });

  it('is now when nothing was looked at yet', () => {
    expect(dueAt(audit({ lastAt: null }), now)).toBe(now);
  });

  it.each([
    ['day', local(3, 10)],
    ['week', local(3, 16)],
    ['month', local(4, 8)],
  ] as const)(
    'every %s begins at the midnight that many days on',
    (every, due) => {
      expect(dueAt(audit({ every, lastAt }), now)).toBe(due);
    },
  );

  it('is every day in the first round', () => {
    expect(dueAt(audit({ every: 'month', round: 1, lastAt }), now)).toBe(
      local(3, 10),
    );
  });

  it('counts calendar days over the change to summer time', () => {
    const a = audit({ lastAt: iso(3, 27, 23) });
    expect(dueAt(a, local(3, 28, 1))).toBe(local(4, 3));
  });

  it('counts a last look up to a day in the future as one of today', () => {
    expect(dueAt(audit({ lastAt: iso(3, 11, 9) }), now)).toBe(local(3, 17));
  });

  it('is now when the last look is further in the future: the clock was wrong', () => {
    for (const lastAt of [iso(3, 11, 10), iso(5, 1)])
      expect(dueAt(audit({ lastAt }), now)).toBe(now);
    expect(dueAt({ ...emptyAudit(), lastAt: iso(5, 1) }, now)).toBe(now);
  });

  it('gives one due moment after three missed weeks', () => {
    const a = audit({ plannedAt: iso(2, 1), lastAt: iso(2, 15) });
    const due = dueAt(a, now);
    expect(due).toBe(local(2, 22));
    expect(dueAt({ ...a, lastAt: new Date(now).toISOString() }, now)).toBe(
      local(3, 17),
    );
  });
});

describe('the next parts', () => {
  const now = local(3, 20, 9);

  it('never holds a part left out', () => {
    const parts = [
      part(1, { leftOut: true, look: looked(1, iso(3, 1), true) }),
      part(2),
    ];
    expect(numbers(audit({ parts }), now)).toEqual([2]);
    expect(numbers(audit({ parts, round: 1 }), now)).toEqual([2]);
  });

  it('in the first round goes by weight and then by the plan, past what is done', () => {
    const parts = [
      part(1, { weight: 'low' }),
      part(2),
      part(3, { weight: 'high', look: looked(1, iso(3, 2)) }),
      part(4, { weight: 'high' }),
      part(5),
      part(6, { weight: 'low', byPerson: 'high' }),
    ];
    expect(numbers(audit({ parts, round: 1 }), now)).toEqual([4, 6, 2, 5, 1]);
  });

  it('later goes by the days since the last look, doubled for a high part, never looked first', () => {
    const parts = [
      part(1, { look: looked(1, iso(3, 11)) }), // 9 days
      part(2, { weight: 'high', look: looked(1, iso(3, 15)) }), // 5, counted 10
      part(3, { look: looked(1, iso(3, 10)) }), // 10 days, after 2 in the plan
      part(4),
      part(5, { weight: 'high' }),
    ];
    expect(numbers(audit({ parts }), now)).toEqual([4, 5, 2, 3, 1]);
  });

  it('counts a look dated in the future as one of just now', () => {
    const parts = [
      part(1, { weight: 'high', look: looked(1, iso(5, 1)) }),
      part(2, { look: looked(1, iso(3, 25)) }),
      part(3, { look: looked(1, iso(3, 20, 8)) }),
      part(4, { look: looked(1, iso(3, 19)) }),
    ];
    expect(numbers(audit({ parts }), now)).toEqual([4, 1, 2, 3]);
  });

  it('puts a part with more to find before all, until it has come back', () => {
    const parts = [part(1), part(2, { look: looked(1, iso(3, 19), true) })];
    expect(numbers(audit({ parts, round: 1 }), now)).toEqual([2, 1]);
    expect(numbers(audit({ parts }), now)).toEqual([2, 1]);
    const back = [part(1), { ...parts[1], againIn: 2 }];
    expect(numbers(audit({ parts: back }), now)).toEqual([1, 2]);
  });

  it('does not offer a part passed over in this round again', () => {
    const parts = [
      part(1, {
        look: looked(1, iso(3, 1), true),
        passed: { round: 2, why: 'failed' },
      }),
      part(2, { passed: { round: 1, why: 'unchanged' } }),
    ];
    expect(numbers(audit({ parts }), now)).toEqual([2]);
  });
});

describe('the part that holds a finding', () => {
  const a = audit({
    parts: [
      part(1, { folders: ['api'] }),
      part(2, { folders: ['api/src'] }),
      part(3, { repo: 'web', folders: [''] }),
    ],
  });

  it('is the one with the longest folder', () => {
    expect(partOf(a, { repo: 'api', file: 'api/src/x.ts' })?.n).toBe(2);
    expect(partOf(a, { repo: 'api', file: 'api/x.ts' })?.n).toBe(1);
  });

  it('matches whole path segments only', () => {
    expect(partOf(a, { repo: 'api', file: 'api/src2/x.ts' })?.n).toBe(1);
    expect(partOf(a, { repo: 'api', file: 'apis/x.ts' })).toBeNull();
  });

  it('takes the empty folder for the whole repository, of that repository', () => {
    expect(partOf(a, { repo: 'web', file: 'a/b.ts' })?.n).toBe(3);
    expect(partOf(a, { repo: 'docs', file: 'api/x.ts' })).toBeNull();
  });
});

describe('a new plan', () => {
  const fresh = (
    name: string,
    folders: string[],
    over: Partial<FreshPart> = {},
  ): FreshPart => ({
    name,
    repo: 'api',
    folders,
    weight: 'normal',
    why: '',
    ...over,
  });
  const finding: Finding = {
    id: 'a',
    title: 't',
    severity: 'low',
    repo: 'api',
    file: 'f1/x.ts',
    line: 1,
    wrong: 'w',
    fix: 'f',
    state: 'open',
    foundAt: iso(3, 1),
    seenAt: iso(3, 1),
  };
  const old = audit({
    findings: [finding],
    parts: [
      part(1, {
        name: 'sign in',
        look: looked(2, iso(3, 2), true),
        byPerson: 'high',
        passed: { round: 2, why: 'failed' },
        failures: 2,
        againIn: 2,
      }),
      part(2, { name: 'files', folders: ['up', 'down'] }),
    ],
  });
  const at = iso(3, 20);

  it('keeps what is known of a part with the same name or a shared folder', () => {
    const next = mergePlan(
      old,
      [
        fresh('uploads', ['down'], { weight: 'low', why: 'now' }),
        fresh('sign in', ['elsewhere']),
      ],
      at,
    );
    expect(next.parts).toEqual([
      part(2, {
        name: 'uploads',
        folders: ['down'],
        weight: 'low',
        why: 'now',
      }),
      {
        ...part(1, { name: 'sign in', folders: ['elsewhere'] }),
        look: looked(2, iso(3, 2), true),
        byPerson: 'high',
      },
    ]);
  });

  it('does not take a part of another repository for the old one', () => {
    const next = mergePlan(
      old,
      [fresh('sign in', ['f1'], { repo: 'web' })],
      at,
    );
    expect(next.parts.map((p) => p.n)).toEqual([3]);
  });

  it('gives one old part to one fresh part, the one with its name first', () => {
    const next = mergePlan(
      old,
      [fresh('downloads', ['down']), fresh('files', ['up'])],
      at,
    );
    expect(next.parts.map((p) => [p.name, p.n])).toEqual([
      ['downloads', 3],
      ['files', 2],
    ]);
  });

  it('never gives a number twice, not even that of a part that went', () => {
    const without = mergePlan(old, [fresh('sign in', ['f1'])], at);
    const after = mergePlan(without, [fresh('new', ['n'])], at);
    expect(after.parts.map((p) => p.n)).toEqual([3]);
  });

  const given = (next: Audit) =>
    next.parts.map((p) => [p.name, p.n, p.folders]);
  const planned = (parts: AuditPart[], plan: FreshPart[]) =>
    mergePlan(audit({ parts }), plan, at);
  const out = (n: number, folders: string[]) =>
    part(n, { name: `out ${n}`, folders, leftOut: true });

  it('keeps a part left out as it was, after the others', () => {
    const left = part(1, {
      name: 'generated',
      folders: ['gen'],
      look: looked(2, iso(3, 2), true),
      byPerson: 'high',
      leftOut: true,
    });
    const next = planned(
      [{ ...left, passed: { round: 2, why: 'failed' }, failures: 2 }],
      [fresh('generated', ['n'], { weight: 'high' })],
    );
    expect(next.parts).toEqual([
      part(2, { name: 'generated', folders: ['n'], weight: 'high' }),
      left,
    ]);
  });

  it('goes on auditing what is grouped with a folder left out', () => {
    const next = planned(
      [out(1, ['gen']), part(2, { name: 'auth', folders: ['auth'] })],
      [fresh('server', ['auth', 'gen'])],
    );
    expect(given(next)).toEqual([
      ['server', 2, ['auth']],
      ['out 1', 1, ['gen']],
    ]);
    expect(next.parts[0].leftOut).toBeUndefined();
  });

  it('leaves out every piece of a part left out that comes back split', () => {
    const next = planned(
      [out(1, ['up', 'down'])],
      [fresh('uploads', ['up']), fresh('downloads', ['down'])],
    );
    expect(given(next)).toEqual([['out 1', 1, ['up', 'down']]]);
  });

  it('takes out a folder beneath one left out, on whole segments', () => {
    const next = planned(
      [out(1, ['gen'])],
      [fresh('a', ['gen/api', 'genx', 'src/gen'])],
    );
    expect(next.parts[0].folders).toEqual(['genx', 'src/gen']);
  });

  it('keeps a folder that only contains one left out', () => {
    const next = planned([out(1, ['api/gen'])], [fresh('a', ['api'])]);
    expect(next.parts[0].folders).toEqual(['api']);
  });

  it('takes out all of a repository that is left out, and of no other', () => {
    const next = planned(
      [out(1, [''])],
      [
        fresh('a', ['']),
        fresh('b', ['src']),
        fresh('c', ['src'], { repo: 'web' }),
      ],
    );
    expect(given(next)).toEqual([
      ['c', 2, ['src']],
      ['out 1', 1, ['']],
    ]);
  });

  it.each([
    [['x', 'y', 'z'], 2],
    [['x', 'y'], 1],
  ])(
    'takes the old part that shares the most folders, else the first: %j',
    (folders, n) => {
      const next = planned(
        [part(1, { folders: ['x'] }), part(2, { folders: ['y', 'z'] })],
        [fresh('new', folders)],
      );
      expect(next.parts.map((p) => p.n)).toEqual([n]);
    },
  );

  it('matches by name before another fresh part matches by folder', () => {
    const next = planned(
      [part(1, { name: 'files', folders: ['up', 'down'] })],
      [fresh('other', ['up', 'down']), fresh('files', ['q'])],
    );
    expect(given(next)).toEqual([
      ['other', 2, ['up', 'down']],
      ['files', 1, ['q']],
    ]);
  });

  it('starts the next round and keeps the findings', () => {
    const next = mergePlan(old, [fresh('sign in', ['f1'])], at);
    expect(next.round).toBe(3);
    expect(next.plannedAt).toBe(at);
    expect(next.findings).toEqual([finding]);
  });

  it('is round 1 for an empty audit', () => {
    const next = mergePlan(emptyAudit(), [fresh('sign in', ['f1'])], at);
    expect(next.round).toBe(1);
    expect(next.parts.map((p) => p.n)).toEqual([1]);
  });
});

describe('a new plan while a repository could not be read', () => {
  const at = iso(3, 10);
  const fresh: FreshPart = {
    name: 'part 1',
    repo: 'api',
    folders: ['f1'],
    weight: 'low',
    why: 'new',
  };

  it('keeps its parts as they were, beside the fresh ones', () => {
    const away = part(2, {
      name: 'part 1',
      repo: 'web',
      byPerson: 'high',
      look: looked(1, iso(3, 2)),
    });
    const a = audit({
      parts: [
        part(1),
        {
          ...away,
          passed: { round: 2, why: 'missing' },
          failures: 1,
          againIn: 2,
        },
        part(3, { repo: 'web', leftOut: true }),
        part(4, { repo: 'old' }),
      ],
    });
    const { parts } = mergePlan(a, [fresh], at, ['web']);
    expect(parts.map((p) => p.n).sort()).toEqual([1, 2, 3]);
    expect(parts.find((p) => p.n === 1)).toMatchObject({ why: 'new' });
    expect(parts.find((p) => p.n === 2)).toEqual(away);
  });

  it('loses them when the repository is no longer the project’s', () => {
    const a = audit({ parts: [part(1), part(2, { repo: 'web' })] });
    expect(mergePlan(a, [fresh], at).parts.map((p) => p.n)).toEqual([1]);
  });
});

describe('the decision a person can keep in the brain', () => {
  const finding: Finding = {
    id: 'f1',
    title: 'Everyone can read an order.',
    severity: 'high',
    repo: 'web',
    file: 'src/orders.ts',
    line: 12,
    wrong: 'Change the number in the address.',
    fix: 'Check who asks.',
    page: 'wiki/orders.md',
    state: 'open',
    foundAt: '2026-12-27T09:00:00.000Z',
    seenAt: '2026-12-27T09:00:00.000Z',
  };

  it('says what was decided, why and where, and nothing of how to misuse it', () => {
    expect(decisionDraft(finding, ' It is a demo.\n', '2026-12-28')).toEqual({
      title: 'Security: Everyone can read an order is on purpose',
      text: [
        '## Question',
        '',
        'Is this meant to be so: Everyone can read an order?',
        '',
        '## Decision',
        '',
        'Yes, it is on purpose and stays as it is.',
        '',
        '## Why',
        '',
        'It is a demo.',
        '',
        '## Where',
        '',
        'Only web, src/orders.ts. The same thing elsewhere is not covered.',
        '',
        '## Date',
        '',
        '2026-12-28',
        '',
      ].join('\n'),
    });
  });

  it('has a title that can be saved, however long the finding’s is', () => {
    const { title } = decisionDraft(
      { ...finding, title: `One\n${'word '.repeat(60)}` },
      'x',
      '2026-12-28',
    );
    expect(title.length).toBeLessThanOrEqual(DECISION_TITLE_MAX);
    expect(title).toMatch(/^Security: One word .* is on purpose$/);
  });
});

describe('a finding as a work item', () => {
  it('takes the project’s bug, else its issue or task, and leaves out what is no fix', () => {
    expect(fixTypes(['Epic', 'Issue', 'Task'])).toEqual({
      types: ['Issue', 'Task'],
      type: 'Issue',
    });
    expect(fixTypes(['Task', 'Bug', 'Test Case', 'Feature']).type).toBe('Bug');
    expect(fixTypes(['Defect'])).toEqual({ types: ['Defect'], type: 'Defect' });
    expect(fixTypes(['Epic']).types).toEqual(['Epic']);
  });

  it('says where it is and how to fix it, and nothing of the brain', () => {
    const { title, text } = itemDraft({
      id: 'f',
      title: 'Orders\nare open',
      severity: 'high',
      repo: 'web',
      file: 'a.ts',
      line: 3,
      wrong: 'W.',
      fix: 'F.',
      page: 'wiki/secret-page.md',
      state: 'open',
      foundAt: '',
      seenAt: '',
    });
    expect(title).toBe('Orders are open');
    expect(text).toContain('Where: web, a.ts:3');
    expect(text).toContain('How to fix it: F.');
    expect(text).not.toContain('secret-page');
  });
});
