import { describe, expect, it } from 'vitest';
import {
  again,
  backAsWas,
  handedBack,
  type Build,
  type Steer,
} from '../../shared/botBuild';
import type { BotItem, BotPr } from '../../shared/botTracker';
import type { CostReportRow } from '../../shared/costReport';
import { lineSummary, steppedIn } from '../../shared/line';
import type { Task } from '../../shared/types';
import { aBuild, aRound, aSteer } from '../test-helpers/build';
import { buildLine, tookKey, type LineHere, type LineRead } from './line';

const item = (id: number, over: Partial<BotItem> = {}): BotItem => ({
  id,
  rev: 1,
  project: 'Shop',
  repo: null,
  type: 'Bug',
  title: `Item ${id}`,
  state: 'New',
  tags: [],
  createdDate: '2026-12-01T00:00:00Z',
  changedDate: '2026-12-02T00:00:00Z',
  changedBy: null,
  closedDate: null,
  ...over,
});
const pr = (id: number, source: string, over: Partial<BotPr> = {}): BotPr => ({
  id,
  repo: 'web',
  repoId: 'R1',
  keyRepo: null,
  title: `PR ${id}`,
  description: '',
  author: 'Ana',
  source,
  target: 'main',
  isDraft: false,
  createdAt: '2026-12-10T00:00:00Z',
  head: null,
  url: `https://x/pr/${id}`,
  ...over,
});
const merged = {
  closedAt: '2026-12-20T00:00:00Z',
  merged: { commit: 'c', onto: 'd' },
};
const task = (id: string, itemId: string | null, over: object = {}): Task =>
  ({
    id,
    repoId: 'web',
    name: `Task ${id}`,
    branch: 'b',
    slug: 'b',
    status: 'ready',
    createdAt: '2026-12-05T00:00:00Z',
    worktreePath: '/w',
    workItem: itemId && {
      id: itemId,
      type: 'Bug',
      title: `Item ${itemId}`,
      url: null,
      project: 'Shop',
    },
    pullRequest: null,
    extraWorkspaces: [],
    ...over,
  }) as unknown as Task;
const read = (over: Partial<LineRead> = {}): LineRead => ({
  toSize: [],
  sized: [],
  open: [],
  closed: [],
  more: [],
  problem: null,
  readAt: '2026-12-25T00:00:00Z',
  ...over,
});
const here = (over: Partial<LineHere> = {}): LineHere => ({
  github: false,
  triage: true,
  place: 'Shop',
  tasks: [],
  builds: [],
  runs: [],
  took: new Map(),
  urlOf: (id) => `https://x/${id}`,
  changes: new Map(),
  ...over,
});
const where = (v: ReturnType<typeof buildLine>) =>
  Object.fromEntries(v.items.map((i) => [i.number ?? i.title, i.stage]));
const ref = (id: number, status: string) => ({
  id,
  url: 'u',
  repositoryId: 'r1',
  project: 'Shop',
  repo: 'web',
  status,
  isDraft: false,
});

describe('buildLine', () => {
  it('puts each item once, at the furthest stage a source knows of', () => {
    const v = buildLine(
      read({
        toSize: [item(1)],
        sized: [
          { item: item(2), started: false },
          { item: item(3), started: true },
          { item: item(4, { tags: ['implementer-working'] }), started: false },
          // Its pull request was merged and the tracker stayed behind.
          { item: item(5), started: true },
          { item: item(6), started: false },
        ],
        open: [pr(60, 'bug/6-login')],
        closed: [
          pr(50, 'bug/5-total', merged),
          pr(70, 'bug/7-gone', { closedAt: '2026-12-20T00:00:00Z' }),
          pr(80, 'tidy-up', merged),
        ],
      }),
      here({ tasks: [task('t9', '9'), task('t0', null)] }),
    );
    expect(where(v)).toEqual({
      '#1': 'to-size',
      '#2': 'sized',
      '#3': 'building',
      '#4': 'building',
      '#5': 'merged',
      '#6': 'review',
      '#9': 'building',
      'PR 80': 'merged',
      'Task t0': 'building',
    });
    expect(v.items.find((i) => i.number === '#6')).toMatchObject({
      title: 'Item 6',
      by: 'person',
      pull: { id: 60 },
    });
    expect(v.items.find((i) => i.number === '#4')?.by).toBe('bot');
    expect(v.items.find((i) => i.number === '#2')?.by).toBeNull();
  });

  it('knows a task by its pull request, whatever its branch is called', () => {
    const t = task('t1', '9', { pullRequest: ref(90, 'active') });
    const v = buildLine(
      read({ open: [pr(90, 'anything')] }),
      here({ tasks: [t] }),
    );
    expect(where(v)).toEqual({ '#9': 'review' });
    expect(v.items[0]).toMatchObject({ taskId: 't1' });
  });

  it('takes an item picked up again after its merge as being built', () => {
    const v = buildLine(
      read({ closed: [pr(90, 'bug/9-x', merged)] }),
      here({ tasks: [task('t2', '9')] }),
    );
    expect(where(v)).toEqual({ '#9': 'building' });
  });

  it('leaves the first stages out without a Triage bot', () => {
    const v = buildLine(
      read({ sized: [{ item: item(2), started: false }] }),
      here({ triage: false }),
    );
    expect(v.stages).toEqual(['building', 'review', 'merged']);
    expect(v.items).toEqual([]);
  });

  it('says what it took here and where a person stepped in on the bot’s build', () => {
    const child = {
      key: 'k',
      label: 'Bot: Implementer',
      tasks: 0,
      requests: 3,
      costEur: 2,
      unpriced: 0,
      time: null,
      runs: { bot: 3600, dream: 0, brain: 0, asked: 0 },
      children: [],
    };
    const row: CostReportRow = { ...child, label: '9', children: [child] };
    const run = (id: string, asked: boolean) =>
      ({ id, itemId: 9, kind: 'implementer', implement: { asked } }) as never;
    const v = buildLine(
      read({ closed: [pr(90, 'x', merged)] }),
      here({
        tasks: [
          task('t1', '9', {
            status: 'done',
            pullRequest: ref(90, 'completed'),
          }),
        ],
        builds: [
          aBuild({
            item: { repo: null, itemId: 9, type: 'Bug', title: 'x', url: null },
            state: 'opened',
            roundsBefore: 1,
          }),
        ],
        // Newest first: clear after one round of questions.
        runs: [run('r2', false), run('r1', true)],
        took: new Map([[tookKey('Shop', 9), row]]),
        changes: new Map([['t1', 2]]),
      }),
    );
    expect(v.items).toHaveLength(1);
    expect(v.items[0]).toMatchObject({
      by: 'bot',
      runIds: ['r2', 'r1'],
      took: {
        costEur: 2,
        agentSeconds: 3600,
        personSeconds: null,
        parts: [{ label: 'Bot: Implementer', costEur: 2, agentSeconds: 3600 }],
      },
      steps: {
        answers: 1,
        triedAgain: true,
        tookOver: false,
        steered: 0,
        changes: 2,
      },
    });
    expect(lineSummary(v.items)).toEqual({ merged: 1, byBot: 1, stepped: 1 });
  });

  describe('of a build a person had for a while', () => {
    const stepsWith = (over: Partial<Build>) => {
      const v = buildLine(
        read(),
        here({
          tasks: [task('t1', '7')],
          builds: [aBuild({ state: 'ready', ...over })],
        }),
      );
      return v.items[0].steps;
    };
    const [AT, NEXT] = ['2026-12-23T10:00:00.000Z', '2026-12-23T11:00:00.000Z'];
    const steered = aSteer({
      until: AT,
      told: true,
      askedMs: 5,
      direction: 'The old.',
    });
    const round = aRound();
    const later = aRound({ startedAt: NEXT });

    it('counts the times they steered it, and does not call that tried again', () => {
      const steps = stepsWith({
        steers: [steered, aSteer({ until: AT, told: true }), steered],
        rounds: [round, later],
        roundsBefore: 1,
      });
      expect(steps).toMatchObject({
        steered: 2,
        triedAgain: false,
        tookOver: false,
      });
      expect(steppedIn(steps)).toBe(true);
    });

    it('also says that it was tried again after that', () => {
      expect(
        stepsWith({
          steers: [steered],
          rounds: [round, later, later],
          roundsBefore: 2,
        }),
      ).toMatchObject({ steered: 1, triedAgain: true });
    });

    it('says that a stuck one was tried again after it was handed back as it was', () => {
      const has = aBuild({
        state: 'stuck',
        rounds: [round, round],
        steers: [
          aSteer({ was: { state: 'stuck', waitsFor: null, reason: null } }),
        ],
      });
      const steps = stepsWith(again(backAsWas(has, AT), []));
      expect(steps).toMatchObject({ steered: 0, triedAgain: true });
      expect(steppedIn(steps)).toBe(true);
    });

    it('does not say so of a hand back from which nothing came that was decided', () => {
      const did = { note: null, commits: [], files: [], changed: false };
      const going = handedBack(
        aBuild({ state: 'stuck', rounds: [round], steers: [aSteer()] }),
        did,
        AT,
      );
      const asked = (over: Partial<Steer>) =>
        going.steers?.map((s) => ({ ...s, told: true, askedMs: 0, ...over }));
      for (const steers of [
        going.steers,
        asked({}),
        asked({ refused: 'No report.' }),
      ])
        expect(stepsWith({ ...going, steers })).toMatchObject({
          steered: 0,
          triedAgain: false,
        });
    });

    it('nobody stepped in when it was handed back as it was', () => {
      const steps = stepsWith({ steers: [aSteer({ until: AT, told: true })] });
      expect(steps).toMatchObject({ steered: 0 });
      expect(steppedIn(steps)).toBe(false);
    });
  });

  it('a practice build does not make a person’s work the bot’s', () => {
    const v = buildLine(
      read(),
      here({
        tasks: [task('t1', '7')],
        builds: [aBuild({ practising: true })],
      }),
    );
    expect(v.items[0]).toMatchObject({ by: 'person', steps: null });
  });

  it('keeps two GitHub issues with one number apart, and shows neither the cost it cannot tell', () => {
    const row = (eur: number): CostReportRow => ({
      key: 'k',
      label: '5',
      tasks: 1,
      requests: 1,
      costEur: eur,
      unpriced: 0,
      time: null,
      runs: null,
      children: [],
    });
    const v = buildLine(
      read({
        toSize: [item(5, { repo: 'acme/web' }), item(5, { repo: 'acme/api' })],
      }),
      here({
        github: true,
        place: 'Board',
        took: new Map([
          [tookKey('acme/web', 5), row(1)],
          [tookKey('Board', 5), row(9)],
        ]),
      }),
    );
    expect(v.items).toHaveLength(2);
    expect(v.items.map((i) => i.took?.costEur ?? null).sort()).toEqual([
      1,
      null,
    ]);
  });
});
