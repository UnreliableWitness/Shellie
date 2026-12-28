import { describe, expect, it } from 'vitest';
import { readyBot, BOT_KINDS, type BotPage } from '../../shared/bots';
import { buildKey } from '../../shared/botFix';
import { prKey } from '../../shared/botPr';
import type { BotPr, BotPrStatus } from '../../shared/botTracker';
import { isOwnDid, PRS_READ, readTeamWeek, REPOS_READ } from './teamWeek';
import type { BotRun } from './BotStore';
import { inParts } from '../test-helpers/trackerParts';
import { prMarksOf } from '../trackers/azure/prLock';

const NOW = Date.parse('2026-12-07T12:00:00Z');
const DAY = 24 * 60 * 60_000;
const iso = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString();

const page = (id: string): BotPage => {
  const r = readyBot(id);
  if (!r) throw new Error(id);
  return {
    id: r.id,
    name: r.name,
    kind: r.kind,
    since: iso(30),
    job: r.job,
    ...(r.blocks ? { blocks: r.blocks } : {}),
  };
};
const triage: BotPage = {
  id: 'triage',
  name: 'Triage',
  kind: 'triage',
  since: iso(30),
  job: BOT_KINDS.triage.defaultJob,
};

const pr = (id: number, over: Partial<BotPr> = {}): BotPr => ({
  id,
  repo: 'api',
  repoId: 'r1',
  keyRepo: null,
  title: `Change ${id}`,
  description: '',
  author: 'Bram Claes',
  source: `feature/${id}`,
  target: 'main',
  isDraft: false,
  createdAt: iso(2),
  head: null,
  url: `https://ado.example/pr/${id}`,
  ...over,
});
const status = (over: Partial<BotPrStatus>): BotPrStatus => ({
  id: 1,
  genre: 'shellie-bot',
  name: 'pr-reviewer',
  state: 'succeeded',
  description: 'checked · Anna Peeters’s computer',
  version: 2,
  createdAt: iso(1),
  ...over,
});

const fake = (over: Record<string, unknown> = {}) => {
  const asked: string[] = [];
  const t = {
    open: async () => {
      asked.push('open');
      return [pr(12), pr(14, { source: 'bot/ci-fix-31', author: 'Dries' })];
    },
    closed: async () => {
      asked.push('closed');
      return [pr(9, { closedAt: iso(3) })];
    },
    prMarks: async (_p: string, _r: string, id: number) => {
      asked.push(`statuses ${id}`);
      // The Azure DevOps statuses, as the tracker gives them back.
      return id === 12
        ? prMarksOf(
            [
              status({
                id: 1,
                description: 'checking abc · Anna’s computer',
                state: 'pending',
              }),
              status({ id: 2 }),
              // Older than a week, and another kind's status: left out.
              status({ id: 3, version: 1, createdAt: iso(9) }),
              status({ id: 4, genre: 'other' }),
            ],
            null,
          )
        : [];
    },
    'repos.list': async () => {
      asked.push('repos');
      return [{ id: 'r1', name: 'api', remoteUrl: '', defaultBranch: 'main' }];
    },
    refsWithCreator: async () => {
      asked.push('refs r1');
      return [
        { name: 'shellie/bots/ci-fixer/build-31', creator: 'Dries Hoebeke' },
        { name: 'shellie/bots/ci-fixer/build-20', creator: 'Anna Peeters' },
        { name: 'shellie/fixes/x', creator: null },
      ];
    },
    buildsByIds: async (_p: string, ids: number[]) => {
      asked.push(`builds ${ids.join(',')}`);
      return [
        {
          id: 31,
          number: '20261206.3',
          pipeline: 'CI',
          finishedAt: iso(1),
          url: 'https://ado.example/build/31',
        },
        // A build from before the week.
        {
          id: 20,
          number: '20261120.1',
          pipeline: 'CI',
          finishedAt: iso(17),
          url: 'u',
        },
      ];
    },
    markedItems: async (_p: string, tags: string[]) => {
      asked.push(`items ${tags.join(',')}`);
      return [
        {
          id: 412,
          title: 'Reorder a past order',
          tags: ['Triaged', 'size-m'],
          changedDate: iso(4),
        },
      ];
    },
    ...over,
  };
  return { t: inParts(t) as never, asked };
};

describe('what the bots did on every computer this week', () => {
  const read = (bots: BotPage[], t: never) =>
    readTeamWeek(t, {
      trackerName: 'Azure DevOps',
      place: 'Shellie',
      bots,
      now: NOW,
      itemUrl: (id) => `https://ado.example/wi/${id}`,
    });

  it('the reviewer’s marks with whose computer, builds a bot read, fixes opened, items checked: newest first', async () => {
    const { t, asked } = fake();
    const week = await read([triage, page('pr-reviewer'), page('ci-fixer')], t);
    expect(week.unread).toEqual([]);
    expect(week.did).toEqual([
      {
        at: iso(1),
        botId: 'pr-reviewer',
        kind: 'reviewed',
        what: 'pull request 12, version 2: Change 12',
        by: 'Anna Peeters',
        url: 'https://ado.example/pr/12',
        target: { itemId: prKey(12), repo: null, version: 2 },
      },
      {
        at: iso(1),
        botId: 'ci-fixer',
        kind: 'build-read',
        what: 'CI 20261206.3',
        by: 'Dries Hoebeke',
        url: 'https://ado.example/build/31',
        target: { itemId: buildKey(31), repo: null },
      },
      {
        at: iso(2),
        botId: 'ci-fixer',
        kind: 'fix-opened',
        what: 'pull request 14: Change 14',
        by: 'Dries',
        url: 'https://ado.example/pr/14',
      },
      {
        at: iso(4),
        botId: 'triage',
        kind: 'item-checked',
        what: '#412: Reorder a past order',
        by: null,
        url: 'https://ado.example/wi/412',
        target: { itemId: 412, repo: null },
      },
    ]);
    // One request per list, one per pull request, one per repository, one for the builds, one for the items.
    expect(asked).toEqual([
      'open',
      'closed',
      // Newest first: what changed lately is read first.
      'statuses 12',
      'statuses 14',
      'statuses 9',
      'repos',
      'refs r1',
      'builds 31,20',
      'items triaged',
    ]);
  });

  it('the Implementer’s items, each once whatever its checks came to', async () => {
    const at = (id: number, tags: string[]) => ({
      id,
      title: `Item ${id}`,
      tags,
      changedDate: iso(id),
    });
    const asked: string[][] = [];
    const { t } = fake({
      markedItems: async (_p: string, tags: string[]) => {
        asked.push(tags);
        return [
          at(1, ['triaged', 'implementer-checked', 'Implementer-Clear']),
          at(2, ['implementer-asked']),
          at(3, ['implementer-check-failed']),
          at(4, ['implementer-clear']),
          at(5, ['implementer-checking']),
        ];
      },
    });
    const week = await read([page('implementer')], t);
    expect(asked).toEqual([
      [
        'implementer-checked',
        'implementer-check-failed',
        'implementer-asked',
        'implementer-clear',
      ],
    ]);
    const items = week.did.filter((d) => d.kind === 'item-checked');
    expect(items.map((d) => [d.botId, d.target?.itemId])).toEqual(
      [1, 2, 3, 4].map((id) => ['implementer', id]),
    );
  });

  it('asks a bounded number of times however busy the project is', async () => {
    const many = Array.from({ length: 80 }, (_, i) => pr(i + 1));
    const repos = Array.from({ length: 30 }, (_, i) => ({
      id: `r${i}`,
      name: `repo${i}`,
      remoteUrl: '',
      defaultBranch: 'main',
    }));
    const refs: string[] = [];
    const { t, asked } = fake({
      open: async () => many,
      'repos.list': async () => repos,
      refsWithCreator: async (_p: string, repo: string) => {
        refs.push(repo);
        return [];
      },
    });
    await read([triage, page('pr-reviewer'), page('ci-fixer')], t);
    expect(asked.filter((a) => a.startsWith('statuses'))).toHaveLength(
      PRS_READ,
    );
    expect(refs).toHaveLength(REPOS_READ);
    expect(asked.length + refs.length).toBeLessThanOrEqual(
      2 + PRS_READ + 1 + REPOS_READ + 1 + 2,
    );
  });

  it('with more than 100 marks, the newest builds are the ones read', async () => {
    const asked: number[][] = [];
    const { t } = fake({
      refsWithCreator: async () =>
        Array.from({ length: 150 }, (_, i) => ({
          name: `shellie/bots/ci-fixer/build-${i + 1}`,
          creator: null,
        })),
      buildsByIds: async (_p: string, ids: number[]) => {
        asked.push(ids);
        return [];
      },
    });
    await read([page('ci-fixer')], t);
    expect(asked[0]).toHaveLength(100);
    expect(asked[0][0]).toBe(150);
    expect(Math.min(...asked[0])).toBe(51);
  });

  describe('a bot that starts on merged pull requests', () => {
    const merged = { commit: 'c', onto: null };

    it('its marks on the week’s merged pull requests, with whose computer', async () => {
      const refs: string[] = [];
      const { t, asked } = fake({
        open: async () => [pr(12)],
        closed: async () => [
          pr(9, { closedAt: iso(3), merged }),
          pr(8, { closedAt: iso(4), merged }),
          // Abandoned: no bot of this kind reads it.
          pr(7, { closedAt: iso(1) }),
        ],
        refsWithCreator: async (
          _p: string,
          repo: string,
          _prefix: string,
          pick: (names: string[]) => string[],
        ) => {
          refs.push(repo);
          return pick([
            'shellie/bots/wiki-keeper/pr-9',
            'shellie/bots/wiki-keeper/pr-7',
            // Merged before the week.
            'shellie/bots/wiki-keeper/pr-2',
            'shellie/bots/ci-fixer/build-9',
          ]).map((name) => ({ name, creator: 'Anna Peeters' }));
        },
      });
      const week = await read([page('wiki-keeper')], t);
      expect(week.did).toEqual([
        {
          at: iso(3),
          botId: 'wiki-keeper',
          kind: 'merged-read',
          what: 'pull request 9: Change 9',
          by: 'Anna Peeters',
          url: 'https://ado.example/pr/9',
          target: { itemId: prKey(9), repo: null },
        },
      ]);
      expect(week.unread).toEqual([]);
      expect(refs).toEqual(['r1']);
      expect(asked).toEqual([]);
    });

    it('on GitHub #3 of two repositories are two, and the repositories asked are bounded', async () => {
      const refs: string[] = [];
      const { t } = fake({
        open: async () => [],
        closed: async () =>
          Array.from({ length: 30 }, (_, i) =>
            pr(3, {
              repo: `web${i}`,
              repoId: `web${i}`,
              keyRepo: `web${i}`,
              closedAt: iso(1 + i / 100),
              merged,
              url: `u${i}`,
            }),
          ),
        refsWithCreator: async (_p: string, repo: string) => {
          refs.push(repo);
          return repo === 'web1'
            ? [{ name: 'shellie/bots/wiki-keeper/pr-3', creator: null }]
            : [];
        },
      });
      const week = await read([page('wiki-keeper')], t);
      expect(week.did.map((d) => [d.what, d.url])).toEqual([
        ['pull request web1#3: Change 3', 'u1'],
      ]);
      expect(refs).toHaveLength(REPOS_READ);
    });

    it('shows them also when only the reviewer’s marks could not be read', async () => {
      const { t } = fake({
        closed: async () => [pr(9, { closedAt: iso(3), merged })],
        prMarks: async () => {
          throw new Error('denied');
        },
        refsWithCreator: async () => [
          { name: 'shellie/bots/wiki-keeper/pr-9', creator: null },
        ],
      });
      const week = await read([page('pr-reviewer'), page('wiki-keeper')], t);
      expect(week.unread).toEqual(['pull requests']);
      expect(week.did.map((d) => d.kind)).toContain('merged-read');
    });

    it('says so when the marks, or the pull requests, could not be read', async () => {
      const denied = fake({
        closed: async () => [pr(9, { closedAt: iso(3), merged })],
        refsWithCreator: async () => {
          throw new Error('denied');
        },
      });
      expect((await read([page('wiki-keeper')], denied.t)).unread).toEqual([
        'merged pull requests',
      ]);
      const down = fake({
        closed: async () => {
          throw new Error('offline');
        },
      });
      await expect(read([page('wiki-keeper')], down.t)).rejects.toThrow(
        'could not be asked',
      );
    });
  });

  it('asks only what the crew can have done, says what it could not read, and fails when nothing could be read', async () => {
    const { t, asked } = fake();
    expect((await read([triage], t)).did.map((d) => d.kind)).toEqual([
      'fix-opened',
      'item-checked',
    ]);
    expect(asked).toEqual(['open', 'closed', 'items triaged']);
    const denied = fake({
      buildsByIds: async () => {
        throw new Error('Build read');
      },
    });
    expect((await read([page('ci-fixer')], denied.t)).unread).toEqual([
      'failed builds',
    ]);
    const down = fake({
      open: async () => {
        throw new Error('offline');
      },
      markedItems: async () => {
        throw new Error('offline');
      },
    });
    await expect(read([triage], down.t)).rejects.toThrow(
      'Azure DevOps could not be asked what the bots did',
    );
  });

  it('asks for no tags for the Security auditor, which marks nothing', async () => {
    const { t, asked } = fake();
    const auditor: BotPage = {
      id: 'security-auditor',
      name: 'Security auditor',
      kind: 'auditor',
      since: '2026-12-01T09:00:00.000Z',
      job: 'Look.',
    };
    await read([auditor], t);
    expect(asked).toEqual(['open', 'closed']);
  });

  it('on GitHub: #3 of two repositories are two, items link to their repository, only build marks are read', async () => {
    const picked: string[][] = [];
    const urls: (string | null)[] = [];
    const { t } = fake({
      open: async () => [
        pr(3, {
          repo: 'web',
          repoId: 'web',
          keyRepo: 'web',
          url: 'https://github.com/acme/web/pull/3',
        }),
        pr(3, {
          repo: 'api',
          repoId: 'api',
          keyRepo: 'api',
          source: 'bot/ci-fix-31',
          url: 'https://github.com/acme/api/pull/3',
        }),
      ],
      closed: async () => [],
      prMarks: async () => [],
      refsWithCreator: async (
        _p: string,
        _r: string,
        _prefix: string,
        pick: (names: string[]) => string[],
      ) => {
        const all = [
          'shellie/bots/ci-fixer/build-31',
          'shellie/bots/pr-reviewer/pr-web-3-abc',
          'shellie/bots/ci-fixer/build-20',
        ];
        // GitHub reads a tagger per ref it is asked for: only the build marks, newest first.
        const kept = pick(all);
        picked.push(kept);
        return kept.map((name) => ({ name, creator: 'Anna Peeters' }));
      },
      markedItems: async () => [
        {
          id: 412,
          repo: 'web',
          title: 'Reorder a past order',
          tags: ['triaged'],
          changedDate: iso(4),
        },
      ],
    });
    const week = await readTeamWeek(t, {
      trackerName: 'GitHub',
      place: 'acme',
      bots: [triage, page('pr-reviewer'), page('ci-fixer')],
      now: NOW,
      itemUrl: (id, repo) => {
        const url = `https://github.com/acme/${repo}/issues/${id}`;
        urls.push(url);
        return url;
      },
    });
    expect(picked).toEqual([
      ['shellie/bots/ci-fixer/build-31', 'shellie/bots/ci-fixer/build-20'],
    ]);
    expect(week.did.map((d) => [d.kind, d.what, d.by, d.url])).toEqual([
      [
        'build-read',
        'CI 20261206.3',
        'Anna Peeters',
        'https://ado.example/build/31',
      ],
      [
        'fix-opened',
        'pull request api#3: Change 3',
        'Bram Claes',
        'https://github.com/acme/api/pull/3',
      ],
      [
        'item-checked',
        'web#412: Reorder a past order',
        null,
        'https://github.com/acme/web/issues/412',
      ],
    ]);
    expect(week.did.find((d) => d.kind === 'fix-opened')?.botId).toBe(
      'ci-fixer',
    );
  });
});

describe('what of the week this computer did itself', () => {
  const run = (over: Partial<BotRun>) =>
    ({ botId: 'pr-reviewer', outcome: 'posted', ...over }) as BotRun;
  it('a version of a pull request it read, and a mark it made whatever came of the run', () => {
    const read = {
      botId: 'pr-reviewer',
      kind: 'reviewed' as const,
      target: { itemId: prKey(12), repo: null, version: 2 },
    };
    const of = (version: number) =>
      run({ itemId: prKey(12), pr: { version } as BotRun['pr'] });
    expect(isOwnDid(read, [of(1)])).toBe(false);
    expect(isOwnDid(read, [of(1), of(2)])).toBe(true);
    expect(isOwnDid({ ...read, botId: 'other' }, [of(2)])).toBe(false);
    // A colleague's check is not hidden by a run that failed here.
    const checked = { ...read, kind: 'item-checked' as const };
    const mine = { itemId: prKey(12), outcome: 'failed' as const };
    expect(isOwnDid(checked, [{ ...of(2), ...mine }])).toBe(false);
    const build = {
      botId: 'ci-fixer',
      kind: 'build-read' as const,
      target: { itemId: buildKey(31), repo: null },
    };
    const broke = { botId: 'ci-fixer', itemId: buildKey(31) };
    expect(isOwnDid(build, [run({ ...broke, outcome: 'failed' })])).toBe(true);
    // A try makes no mark, so the mark is a colleague's.
    expect(isOwnDid(build, [run({ ...broke, outcome: 'tried' })])).toBe(false);
    expect(isOwnDid({ botId: null, kind: 'fix-opened' }, [of(2)])).toBe(false);
  });
});
