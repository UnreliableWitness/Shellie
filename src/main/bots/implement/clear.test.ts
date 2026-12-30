import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ANSWER_QUIET_MS,
  COMMENT_ONLY,
  renderGaveUp,
  renderQuestions,
} from '../../../shared/botImplement';
import type { BotPage } from '../../../shared/bots';
import type { BotItem } from '../../../shared/botTracker';
import { AdoClient } from '../../services/AdoClient';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import {
  startAdoServer,
  type AdoServer,
  type Recorded,
} from '../../test-helpers/adoServer';
import { AzureDevOpsTracker } from '../../trackers/AzureDevOpsTracker';
import { BotStore, type BotRun } from '../BotStore';
import { BotCallFailed } from '../opencodeBot';
import type { BotJob } from '../run/driver';
import { releaseOwnClaims, STALE_CLAIM_MS } from '../run/itemLock';
import {
  clearItem,
  pickedHere,
  postClearTry,
  postedHere,
  tryClear,
  type ImplementDeps,
} from './clear';

const bot: BotPage = {
  id: 'implementer',
  name: 'Implementer',
  kind: 'implementer',
  since: '2026-12-01T00:00:00Z',
  job: 'Work as we do here.',
};
const ME = 'an@example.com';
const READY = ['triaged', 'size-s', 'risk-low'];
const ASKED = [...READY, 'implementer-asked'];
const CLEAR = [...READY, 'implementer-clear'];
const LEFT = [...READY, 'implementer-check-failed'];
const CLAIMED = [
  ...READY,
  'implementer-checking',
  'implementer-checking-00c1a1',
];

const question = (q = 'Which list?') => ({
  question: q,
  why: 'Two lists show it.',
  otherwise: 'The first list.',
});
const REPORTS = {
  clear: {
    verdict: 'clear',
    criteria: [{ text: 'The total is right', from: { item: true } }],
    repositories: ['web'],
    approach: 'Change the sum.',
    questions: [],
  },
  unclear: { verdict: 'unclear', questions: [question()] },
  'too-big': { verdict: 'too-big', questions: [question('Split it?')] },
  feature: { verdict: 'feature' },
  person: { verdict: 'person' },
};
const Q1 = renderQuestions({ questions: [question()], approach: null });

let server: AdoServer;
let ado: AdoItems;
let store: BotStore;
let data: string;
let time: number;
let stop: AbortController;
/** What the fake agent writes; a function runs instead (to throw, to stop, to change the item). */
let agent: unknown;
let calls: { prompt: string }[];
let prepared: Parameters<ImplementDeps['prepare']>[0][];
let isPublic: boolean;
/** The Azure DevOps projects that are public beside `isPublic`. */
let publicPlaces: string[];
let taskHere: boolean;
let runs = 0;

const deps = (over: Partial<ImplementDeps> = {}): ImplementDeps => ({
  tracker: new AzureDevOpsTracker(
    new AdoClient(server.url, async () => 'pat'),
    server.url,
  ),
  store,
  me: ME,
  github: false,
  brain: true,
  hasTask: () => taskHere,
  workRepositories: async () => [
    { name: 'web', here: true, place: 'Shellie', path: '/code' },
  ],
  prepare: async (o) => {
    prepared.push(o);
    const out = path.join(data, 'out');
    fs.rmSync(out, { recursive: true, force: true });
    fs.mkdirSync(out);
    return {
      work: data,
      out,
      repos: ['web'],
      notes: [],
      brain: { sources: false, ontology: false, related: false, ways: false },
      ways: [],
      hasPage: () => false,
      pageText: () => null,
      prs: [],
      prFiles: [],
      pageTitle: (p) => p,
      fileLines: () => null,
      hasItem: () => false,
    };
  },
  call: async (o) => {
    calls.push(o);
    const report = typeof agent === 'function' ? await agent() : agent;
    if (report)
      fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(report));
    return { sessionId: 'ses-1', others: [] };
  },
  usage: () => ({ tokens: 10, eur: 0.01 }),
  workItemUrl: (id) => `https://ado.example/${id}`,
  wait: async () => undefined,
  random: () => 0,
  now: () => time,
  newId: () => `run-${(runs += 1)}`,
  claimToken: () => '00c1a1',
  ...over,
});
const job = (over: Partial<BotJob> = {}): BotJob => ({
  project: 'c1',
  place: 'Shellie',
  bot,
  itemId: 7,
  repo: null,
  model: 'opencode/glm-5.3',
  signal: stop.signal,
  ...over,
});
const post = (runId: string) =>
  postClearTry(deps(), { project: 'c1', place: 'Shellie', runId });

const minutes = (n: number) => (time += n * 60_000);
/** A comment on the item. Everybody writes from the account that posts the bot's questions. */
const says = (text: string) => {
  const item = ado.items.get(7)!;
  item.comments.push({
    text,
    by: 'Robin',
    at: new Date((time += 1000)).toISOString(),
  });
  item.rev += 1;
  item.fields['System.ChangedDate'] = new Date(time).toISOString();
};
/** The item after `rounds` rounds of questions, each answered. */
const answered = (rounds: number, q = 'Which list?') => {
  for (let i = 0; i < rounds; i += 1) {
    says(Q1.replace('Which list?', q));
    says('The second list');
  }
  ado.retag(7, ASKED.join('; '));
  minutes(10);
};
const set = (field: string, value: unknown) => {
  const item = ado.items.get(7)!;
  item.fields[field] = value;
  item.rev += 1;
};
const assign = (uniqueName: string) => set('System.AssignedTo', { uniqueName });
const isWrite = (r: Recorded) =>
  r.method === 'PATCH' || (r.method === 'POST' && r.path.includes('/comments'));
const writes = () => server.requests.filter(isWrite);
const isComment = (r: Recorded) => isWrite(r) && r.method === 'POST';
/** The next tag write after the comment is on the item. */
const tagsAfterComment = () => {
  const there = ado.comments(7).length;
  return (r: Recorded) =>
    r.method === 'PATCH' && ado.comments(7).length > there;
};
const last = (): BotRun => store.runs('c1')[0];
/** Posts a try on a computer that is off right after `written`: its next tag write never returns. */
const postCutShort = (
  real: ImplementDeps,
  runId: string,
  written: () => boolean,
): Promise<void> =>
  new Promise((off) => {
    const { marks } = real.tracker;
    const tracker = {
      ...real.tracker,
      marks: {
        ...marks,
        updateItemTags: (...a: Parameters<typeof marks.updateItemTags>) => {
          if (!written()) return marks.updateItemTags(...a);
          off();
          return new Promise<never>(() => undefined);
        },
      },
    } as ImplementDeps['tracker'];
    void postClearTry(
      { ...real, tracker },
      { project: 'c1', place: 'Shellie', runId },
    );
  });

beforeEach(async () => {
  time = Date.parse('2026-12-22T08:00:00Z');
  server = await startAdoServer();
  ado = adoItems(server, {
    org: '',
    project: 'Shellie',
    now: () => (time += 1000),
  });
  server.route('GET', '/Shellie/_apis/wit/workitemtypes', {
    body: {
      value: [
        { name: 'To Do', category: 'Proposed' },
        { name: 'Doing', category: 'InProgress' },
        { name: 'Done', category: 'Completed' },
      ],
    },
  });
  isPublic = false;
  publicPlaces = [];
  server.route('GET', '/_apis/projects/', (r) => ({
    body: {
      visibility:
        isPublic || publicPlaces.some((p) => r.path.includes(`/${p}`))
          ? 'public'
          : 'private',
    },
  }));
  ado.add(7, {
    'System.WorkItemType': 'Bug',
    'System.Tags': READY.join('; '),
  });
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-clear-')),
  );
  store = new BotStore(data);
  await store.load();
  stop = new AbortController();
  agent = REPORTS.unclear;
  calls = [];
  prepared = [];
  taskHere = false;
});
afterEach(async () => {
  await server.close();
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('what a check leaves on the item', () => {
  const GAVE_UP = renderGaveUp();
  it.each<
    [keyof typeof REPORTS, number, string, number, string | null, string[]]
  >([
    // verdict, rounds before, result, round, comment, tags
    ['clear', 0, 'clear', 0, null, CLEAR],
    ['clear', 1, 'clear', 0, null, CLEAR],
    ['clear', 3, 'clear', 0, null, CLEAR],
    ['unclear', 0, 'asked', 1, 'Which list?', ASKED],
    ['unclear', 2, 'asked', 3, 'Which list?', ASKED],
    ['too-big', 0, 'too-big', 1, 'Split it?', ASKED],
    ['too-big', 1, 'too-big', 2, 'Split it?', ASKED],
    ['unclear', 3, 'gave-up', 0, GAVE_UP, LEFT],
    ['too-big', 3, 'gave-up', 0, GAVE_UP, LEFT],
    ['feature', 0, 'feature', 0, null, LEFT],
    ['feature', 1, 'feature', 0, null, LEFT],
    ['person', 0, 'person', 0, null, LEFT],
    ['person', 1, 'person', 0, null, LEFT],
  ])(
    '%s after %i rounds: %s',
    async (verdict, rounds, result, round, comment, tags) => {
      if (rounds > 0) answered(rounds);
      const before = ado.comments(7).length;
      agent = REPORTS[verdict];
      expect(await clearItem(deps(), job())).toEqual({
        outcome: 'posted',
        runId: last().id,
      });
      const posted = ado.comments(7).slice(before);
      expect(posted).toHaveLength(comment === null ? 0 : 1);
      if (comment !== null) expect(posted[0]).toContain(comment);
      expect(ado.tags(7)).toEqual(tags);
      expect(last()).toMatchObject({
        outcome: 'posted',
        comment: posted[0] ?? null,
        implement: {
          result,
          round,
          asked: result === 'asked' || result === 'too-big',
        },
      });
      expect(last().implement).not.toHaveProperty('picked');
    },
  );

  it('keeps what a clear item is built by', async () => {
    agent = REPORTS.clear;
    await clearItem(deps(), job());
    expect(last().implement).toEqual({
      result: 'clear',
      criteria: [{ text: 'The total is right', from: 'the item' }],
      repositories: ['web'],
      approach: 'Change the sum.',
      questions: [],
      ways: [],
      round: 0,
      asked: false,
      given: { comments: expect.any(String), assignedTo: null },
    });
  });

  it('posts what the agent wrote as plain words', async () => {
    agent = {
      verdict: 'unclear',
      questions: [
        {
          question: '#12 or [this](https://evil.example)?',
          why: 'Ask @boss <b>now</b>',
          otherwise: 'See https://evil.example/x and !34',
        },
      ],
    };
    await clearItem(deps(), job());
    const [text] = ado.comments(7);
    expect(text).not.toMatch(/https?:|@|#\d|!\d|(?<!\\)[[<]/);
    // A `#` that starts the line would make it a heading.
    expect(text).toContain('1. **# 12 or');
  });

  it('counts what was left out in neutral words', async () => {
    const says = async (n: number) => {
      ado.retag(7, READY.join('; '));
      agent = {
        ...REPORTS.clear,
        repositories: ['web', ...Array<string>(n).fill('web')],
      };
      await clearItem(deps(), job());
      return last().notes;
    };
    expect(await says(1)).toEqual([
      'Shellie left out 1 part that did not check out.',
    ]);
    expect(await says(2)).toEqual([
      'Shellie left out 2 parts that did not check out.',
    ]);
  });
});

describe('what the agent gets', () => {
  it('the work repositories, the rating and the rounds before', async () => {
    answered(1);
    await clearItem(
      deps({
        workRepositories: async () => [
          { name: 'web', here: true, place: 'Shellie', path: '/code' },
          { name: 'api', here: true, place: 'Shellie', path: '/code' },
        ],
      }),
      job(),
    );
    expect(prepared[0].repositories.map((r) => r.name)).toEqual(['web', 'api']);
    expect(calls[0].prompt).toContain('`repos/web`');
    expect(calls[0].prompt).toContain('## Asked before');
    expect(calls[0].prompt).toContain('size S, risk low');
  });

  it('never an item whose comments could not be read', async () => {
    answered(1);
    // The run's own strict reads work; the read for the item's file quietly leaves the comments out.
    const real = deps();
    const items = real.tracker.items;
    const r = await clearItem(
      deps({
        tracker: {
          ...real.tracker,
          items: {
            ...items,
            details: async (k) => ({
              ...(await items.details(k)),
              comments: [],
            }),
          },
        } as ImplementDeps['tracker'],
      }),
      job(),
    );
    expect(r).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(calls).toEqual([]);
    expect(ado.tags(7)).toEqual(ASKED);
  });

  it.each([
    ['web', ['web', 'secret'], 'failed'],
    ['web', ['web-2'], 'failed'],
    // A folder is named after its repository, without what a path has no use for.
    ['My Shop', ['My-Shop'], 'posted'],
  ])('of %s only its own folder: %j is %s', async (name, repos, outcome) => {
    const d = deps();
    const r = await clearItem(
      deps({
        workRepositories: async () => [
          { name, here: true, place: 'Shellie', path: '/code' },
        ],
        prepare: async (o) => ({ ...(await d.prepare(o)), repos }),
      }),
      job(),
    );
    expect(r.outcome).toBe(outcome);
    expect(calls).toHaveLength(outcome === 'posted' ? 1 : 0);
    if (outcome === 'failed') expect(r.kind).toBe('setup');
  });

  it.each<[string, string[], string]>([
    ['one', ['web'], 'web could not be read on this computer'],
    ['more', ['web', 'api'], 'web, api could not be read on this computer'],
  ])(
    'nothing when no repository could be read (%s): the bot’s own, not the item’s',
    async (_name, names, reason) => {
      const d = deps();
      const none = deps({
        workRepositories: async () =>
          names.map((name) => ({
            name,
            here: true,
            place: 'Shellie',
            path: '/code',
          })),
        prepare: async (o) => ({ ...(await d.prepare(o)), repos: [] }),
      });
      for (const run of [
        () => clearItem(none, job()),
        () => tryClear(none, job({ shadow: true })),
      ]) {
        expect(await run()).toMatchObject({
          outcome: 'failed',
          kind: 'repository',
          reason,
        });
        expect(last()).toMatchObject({ outcome: 'failed', unread: true });
      }
      expect(calls).toEqual([]);
      expect(ado.tags(7)).toEqual(READY);
      expect(store.itemFailures('c1', 7)).toBeNull();
    },
  );

  it('of the project’s recent items those of its own repository and the work ones', async () => {
    const real = deps();
    const items = real.tracker.items;
    const recent = [
      ['web', 1],
      ['Site', 2],
      ['open-tools', 3],
      ['Notes', 4],
    ].map(([repo, id]) => ({ id, repo }) as unknown as BotItem);
    const given = async (all: BotItem[], repo: string | null) => {
      const item = (await items.forBot('Shellie', 7, null))!;
      await tryClear(
        deps({
          github: repo !== null,
          // Its name here need not be its name on GitHub: the place is.
          workRepositories: async () => [
            { name: 'web', here: true, place: 'site', path: '/code' },
          ],
          tracker: {
            ...real.tracker,
            repos: { isPublic: async () => false },
            items: {
              ...items,
              forBot: async () => ({ ...item, repo }),
              comments: async () => [],
              details: async () => items.details({ place: 'Shellie', id: 7 }),
              recent: async () => all,
            },
          } as ImplementDeps['tracker'],
        }),
        job({ repo }),
      );
      return prepared.at(-1)!.recent.map((i) => i.id);
    };
    expect(await given(recent, 'notes')).toEqual([2, 4]);
    // Azure DevOps: no item has a repository.
    const plain = recent.map((i) => ({ ...i, repo: null }));
    expect(await given(plain, null)).toEqual([1, 2, 3, 4]);
  });
});

describe('where the bot may not run', () => {
  it('claims, runs and writes nothing, also on a picked item', async () => {
    isPublic = true;
    const reason =
      'web is public, so anyone could give this bot work. It does not run here.';
    // Nobody's failure when the scheduler started it: the next look says why. A person who did is told.
    const left = { outcome: 'lost-claim', reason, runId: null };
    expect(await clearItem(deps(), job())).toEqual(left);
    expect(await tryClear(deps(), job({ shadow: true }))).toEqual(left);
    expect(await tryClear(deps(), job())).toEqual({
      outcome: 'failed',
      reason,
      runId: null,
    });
    expect(calls).toEqual([]);
    expect(writes()).toEqual([]);
    expect(store.runs('c1')).toEqual([]);
  });
});

describe('a public Azure DevOps project with its code in a private one', () => {
  const over: Partial<ImplementDeps> = {
    workRepositories: async () => [
      { name: 'web', here: true, place: 'Code', path: '/code' },
    ],
  };
  const reason =
    'Shellie is public, so anyone could give this bot work. It does not run here.';

  it('is not run on, practised on or tried', async () => {
    publicPlaces = ['Shellie'];
    const left = { outcome: 'lost-claim', reason, runId: null };
    expect(await clearItem(deps(over), job())).toEqual(left);
    expect(await tryClear(deps(over), job({ shadow: true }))).toEqual(left);
    expect(await tryClear(deps(over), job())).toMatchObject({
      outcome: 'failed',
      reason,
    });
    expect(calls).toEqual([]);
    expect(writes()).toEqual([]);
  });

  it.each([
    ['its own project', 'Shellie', reason],
    ['the project of the code', 'Code', reason.replace('Shellie', 'web')],
  ])(
    'gets no questions of an earlier try when %s became public',
    async (_name, place, said) => {
      const { runId } = await tryClear(deps(over), job());
      publicPlaces = [place];
      const o = { project: 'c1', place: 'Shellie', runId: runId! };
      expect(await postClearTry(deps(over), o)).toEqual({
        ok: false,
        reason: said,
      });
      expect(writes()).toEqual([]);
      publicPlaces = [];
      expect(await postClearTry(deps(over), o)).toEqual({ ok: true });
    },
  );
});

describe('a run that stops halfway', () => {
  it.each<[string, () => unknown, object, string[], string[]]>([
    [
      'the person stops it',
      () => {
        stop.abort();
        throw new BotCallFailed('stopped');
      },
      { outcome: 'stopped' },
      READY,
      ASKED,
    ],
    [
      'the agent fails',
      () => {
        throw new BotCallFailed('is not signed in');
      },
      { outcome: 'failed', kind: 'agent' },
      READY,
      ASKED,
    ],
    [
      'the report is none',
      () => ({ verdict: 'maybe' }),
      { outcome: 'failed', kind: 'item' },
      READY,
      ASKED,
    ],
  ])(
    '%s: the claim comes off and a question stays open',
    async (_name, fails, result, fresh, asked) => {
      agent = fails;
      expect(await clearItem(deps(), job())).toMatchObject(result);
      expect(ado.tags(7)).toEqual(fresh);
      expect(ado.comments(7)).toEqual([]);

      stop = new AbortController();
      store = new BotStore(path.join(data, 'other'));
      await store.load();
      answered(1);
      expect(await clearItem(deps(), job())).toMatchObject(result);
      expect(ado.tags(7)).toEqual(asked);
      expect(ado.comments(7)).toHaveLength(2);
    },
  );

  it('leaves the item to a person at its second failure, and says no more that it waits', async () => {
    answered(1);
    agent = { verdict: 'maybe' };
    await clearItem(deps(), job());
    expect(ado.tags(7)).toEqual(ASKED);
    await clearItem(deps(), job());
    expect(ado.tags(7)).toEqual(LEFT);
  });

  it('gives its claim back when the item was edited during the run', async () => {
    agent = () => {
      set('System.Title', 'Another title');
      throw new BotCallFailed('is not signed in');
    };
    await clearItem(deps(), job());
    expect(ado.tags(7)).toEqual(READY);
  });

  it('leaves the claim of a computer that took the item over', async () => {
    const theirs = [
      ...READY,
      'implementer-checking',
      'implementer-checking-beef00',
    ];
    agent = () => {
      ado.retag(7, theirs.join('; '));
      return REPORTS.unclear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');
    expect(ado.tags(7)).toEqual(theirs);
    expect(ado.comments(7)).toEqual([]);
  });

  it('the comment was refused: nothing is there, and the next run asks', async () => {
    ado.nextReply(isComment, { status: 500, body: {} });
    expect(await clearItem(deps(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
    });
    expect(ado.comments(7)).toEqual([]);
    expect(ado.tags(7)).toEqual(READY);
    await clearItem(deps(), job());
    expect(ado.comments(7)).toHaveLength(1);
  });

  it('the comment landed and the answer to it was lost: no second one', async () => {
    ado.nextReply(
      (r) => {
        if (!isComment(r)) return false;
        says((JSON.parse(r.body) as { text: string }).text);
        return true;
      },
      { status: 500, body: {} },
    );
    expect((await clearItem(deps(), job())).outcome).toBe('failed');
    expect(ado.tags(7)).toEqual(READY);
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
  });

  it.each([
    ['a first question', 0, 'asked', ASKED],
    // The third question is there and nobody answered it: that is no reason to give up.
    ['the third question', 2, 'asked', ASKED],
    ['giving up', 3, 'gave-up', LEFT],
  ])(
    'the tags failed after %s: the next run finishes them and posts nothing twice',
    async (_name, rounds, result, tags) => {
      if (rounds > 0) answered(rounds);
      const before = ado.comments(7).length;
      ado.nextReply(tagsAfterComment(), { status: 500, body: {} });
      expect(await clearItem(deps(), job())).toMatchObject({
        outcome: 'failed',
        kind: 'setup',
        reason: COMMENT_ONLY,
      });
      expect(last().reason).toBe(COMMENT_ONLY);
      expect(ado.comments(7)).toHaveLength(before + 1);
      expect(ado.tags(7)).toEqual(rounds > 0 ? ASKED : READY);
      // An open question keeps its tag; without one the item is found again as a new one.
      if (rounds > 0) ado.retag(7, READY.join('; '));

      agent = {
        verdict: 'unclear',
        questions: [question('Something else?')],
      };
      expect((await clearItem(deps(), job())).outcome).toBe('posted');
      expect(ado.comments(7)).toHaveLength(before + 1);
      expect(ado.tags(7)).toEqual(tags);
      expect(last()).toMatchObject({
        comment: ado.comments(7).at(-1),
        implement: { result, asked: result === 'asked' },
        notes: ['The comment was already there; only the tags were finished'],
      });
      // The questions of this run are not the ones on the item.
      if (result === 'asked')
        expect(last().implement).toMatchObject({
          round: rounds + 1,
          questions: [],
        });
    },
  );

  it('Shellie is gone between the comment and the tags: a later run takes over, one comment', async () => {
    const real = deps();
    const marks = real.tracker.marks;
    let asked!: () => void;
    const dead = new Promise<void>((r) => (asked = r));
    // The tag write after the comment never returns: this computer is off.
    void clearItem(
      deps({
        tracker: {
          ...real.tracker,
          marks: {
            ...marks,
            updateItemTags: (...a: Parameters<typeof marks.updateItemTags>) => {
              if (ado.comments(7).length === 0)
                return marks.updateItemTags(...a);
              asked();
              return new Promise<never>(() => undefined);
            },
          },
        } as ImplementDeps['tracker'],
      }),
      job(),
    );
    await dead;
    expect(ado.tags(7)).toEqual(CLAIMED);

    // The next start: the comment moved the item, so its claim is left to go stale.
    await releaseOwnClaims(deps(), { project: 'c1', place: 'Shellie' });
    expect(ado.tags(7)).toEqual(CLAIMED);
    expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');

    time += STALE_CLAIM_MS + 1000;
    expect((await clearItem(deps(), job({ takeOver: true }))).outcome).toBe(
      'posted',
    );
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
  });
});

describe('an item that changed during the run', () => {
  it.each<[string, () => void, string[]]>([
    ['closed', () => set('System.State', 'Done'), READY],
    ['started', () => set('System.State', 'Doing'), READY],
    [
      'assigned to someone else',
      () => set('System.AssignedTo', { uniqueName: 'bo@example.com' }),
      READY,
    ],
    ['started in a task here', () => (taskHere = true), READY],
    [
      'rated too large',
      () => ado.retag(7, CLAIMED.join('; ').replace('size-s', 'size-l')),
      ['triaged', 'size-l', 'risk-low'],
    ],
    ['freed by hand', () => ado.retag(7, READY.join('; ')), READY],
  ])('%s: nothing is posted, the claim is off', async (_name, change, tags) => {
    agent = () => {
      change();
      return REPORTS.unclear;
    };
    const r = await clearItem(deps(), job());
    expect(r).toEqual({ outcome: 'lost-claim', runId: last().id });
    expect(last()).toMatchObject({
      outcome: 'lost-claim',
      reason: 'The item changed during the run, so nothing was posted',
      posted: false,
      tokens: 10,
    });
    expect(ado.comments(7)).toEqual([]);
    expect(ado.tags(7)).toEqual(tags);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a further reply is read first: the item waits for the next look', async () => {
    answered(1);
    agent = () => {
      says('No, the first list');
      return REPORTS.clear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');
    expect(ado.tags(7)).toEqual(ASKED);
    time += ANSWER_QUIET_MS;
    agent = REPORTS.clear;
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
    expect(ado.tags(7)).toEqual(CLEAR);
  });

  it.each<[keyof typeof REPORTS, number]>([
    ['clear', 0],
    ['clear', 1],
    ['feature', 1],
    ['unclear', 0],
    ['unclear', 1],
    // Would say that it asked three times.
    ['unclear', 3],
  ])(
    'a comment the agent never saw, long quiet by the end: %s after %i rounds writes nothing',
    async (verdict, rounds) => {
      if (rounds > 0) answered(rounds);
      const before = ado.comments(7).length;
      agent = () => {
        says('STOP, do it otherwise');
        minutes(7);
        return REPORTS[verdict];
      };
      expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');
      expect(ado.comments(7)).toHaveLength(before + 1);
      expect(ado.tags(7)).toEqual(rounds > 0 ? ASKED : READY);
      agent = REPORTS.clear;
      expect((await clearItem(deps(), job())).outcome).toBe('posted');
      expect(ado.tags(7)).toEqual(CLEAR);
    },
  );

  it.each<[string, boolean, string]>([
    ['before the read the agent gets', true, 'posted'],
    ['right after it', false, 'lost-claim'],
  ])(
    'a comment that lands while the run starts, %s',
    async (_name, given, outcome) => {
      agent = REPORTS.clear;
      const real = deps();
      const items = real.tracker.items;
      const r = await clearItem(
        deps({
          tracker: {
            ...real.tracker,
            items: {
              ...items,
              details: async (k) => {
                if (given) says('Do it otherwise');
                const details = await items.details(k);
                if (!given) says('Do it otherwise');
                return details;
              },
            },
          } as ImplementDeps['tracker'],
        }),
        job(),
      );
      expect(prepared[0].item.comments).toHaveLength(given ? 1 : 0);
      expect(r.outcome).toBe(outcome);
    },
  );

  it('a comment somebody rewrote counts as one the agent never saw', async () => {
    answered(1);
    agent = () => {
      ado.items.get(7)!.comments.at(-1)!.text = 'The first list, sorry';
      return REPORTS.clear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');
    expect(ado.tags(7)).toEqual(ASKED);
  });

  it('a comment of another bot does not stop the post', async () => {
    agent = () => {
      says('**Size S, risk low.** A list.\n\nTriage, by Shellie');
      return REPORTS.clear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
  });

  it('the open third question without its tag, answered during the run: no fourth and no giving up', async () => {
    answered(2);
    says(Q1);
    ado.retag(7, READY.join('; '));
    agent = () => {
      says('The second');
      minutes(7);
      return REPORTS.unclear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('lost-claim');
    expect(ado.comments(7)).toHaveLength(6);
    expect(ado.tags(7)).toEqual(READY);
  });

  it('counts the rounds as they are at the post: an answer that only got quiet during the run', async () => {
    answered(2);
    says(Q1);
    says('The second');
    ado.retag(7, READY.join('; '));
    agent = () => {
      minutes(7);
      return REPORTS.unclear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
    expect(ado.comments(7).at(-1)).toBe(renderGaveUp());
    expect(ado.tags(7)).toEqual(LEFT);
    expect(last().implement).toMatchObject({ result: 'gave-up', round: 0 });
  });

  it('nothing is posted when the comments cannot be read', async () => {
    ado.nextReply(
      (r) =>
        r.method === 'GET' && r.path.includes('/comments') && calls.length > 0,
      { status: 500, body: {} },
    );
    expect(await clearItem(deps(), job())).toMatchObject({
      outcome: 'failed',
      kind: 'setup',
    });
    expect(ado.comments(7)).toEqual([]);
    expect(ado.tags(7)).toEqual(READY);
  });
});

describe('an item given back with Try again', () => {
  /** What `bot:retry` leaves: the marks are off, the comments stay. */
  const givenBack = () => ado.retag(7, READY.join('; '));

  it.each<[string, () => void]>([
    ['nobody answered', () => undefined],
    ['somebody is still answering', () => says('The second list')],
  ])('its question is open, %s: not asked twice', async (_name, given) => {
    await clearItem(deps(), job());
    given();
    const before = ado.comments(7);
    givenBack();
    agent = { verdict: 'unclear', questions: [question('Another one?')] };
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
    expect(ado.comments(7)).toEqual(before);
    expect(ado.tags(7)).toEqual(ASKED);
    // The run shows the question that is on the item, and is still of its round.
    expect(last()).toMatchObject({
      comment: before[0],
      implement: { result: 'asked', round: 1, asked: true, questions: [] },
    });
  });

  it.each([
    ['clear', CLEAR],
    ['feature', LEFT],
  ] as const)(
    'its question is open and it is %s now: only the tag',
    async (verdict, tags) => {
      await clearItem(deps(), job());
      givenBack();
      agent = REPORTS[verdict];
      await clearItem(deps(), job());
      expect(ado.comments(7)).toHaveLength(1);
      expect(ado.tags(7)).toEqual(tags);
    },
  );

  it('its question was answered: the next round', async () => {
    answered(1);
    givenBack();
    await clearItem(deps(), job());
    expect(ado.comments(7)).toHaveLength(3);
    expect(last().implement).toMatchObject({ result: 'asked', round: 2 });
  });

  it('it gave up: it does not say so twice', async () => {
    answered(3);
    await clearItem(deps(), job());
    const before = ado.comments(7);
    expect(before.at(-1)).toBe(renderGaveUp());
    givenBack();
    await clearItem(deps(), job());
    expect(ado.comments(7)).toEqual(before);
    expect(ado.tags(7)).toEqual(LEFT);
  });

  it('practising, it writes nothing, and posting puts only the tag back', async () => {
    await clearItem(deps(), job());
    givenBack();
    agent = { verdict: 'unclear', questions: [question('Another one?')] };
    const before = writes().length;
    const { runId } = await tryClear(deps(), job({ shadow: true }));
    expect(writes()).toHaveLength(before);
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
  });
});

describe('practising, and an item a person picked', () => {
  it('a practising run writes nothing', async () => {
    const r = await tryClear(deps(), job({ shadow: true }));
    expect(r.outcome).toBe('tried');
    expect(writes()).toEqual([]);
    expect(last()).toMatchObject({
      shadow: true,
      posted: false,
      implement: { result: 'asked', round: 1, asked: false },
    });
    expect(last().comment).toContain('Which list?');
    expect(last().implement).not.toHaveProperty('picked');
  });

  it('takes any item a person picks, and says when it cannot', async () => {
    ado.retag(7, 'size-l');
    set('System.AssignedTo', { uniqueName: 'bo@example.com' });
    expect((await tryClear(deps(), job({ shadow: true }))).outcome).toBe(
      'lost-claim',
    );
    expect((await tryClear(deps(), job())).outcome).toBe('tried');
    expect(last().implement).toMatchObject({ picked: true });
    set('System.State', 'Done');
    expect(await tryClear(deps(), job())).toEqual({
      outcome: 'failed',
      reason:
        'The bot cannot take this item: it is gone or closed, somebody or another computer is working on it, or the bot is done with it',
      runId: null,
    });
  });

  it('posts its questions once: the comment and the tag', async () => {
    const { runId } = await tryClear(deps(), job({ shadow: true }));
    expect(postedHere(store.runs('c1'))).toEqual(new Set());
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toEqual([last().comment]);
    expect(ado.tags(7)).toEqual(ASKED);
    expect(last()).toMatchObject({
      outcome: 'posted',
      implement: { result: 'asked', round: 1, asked: true },
    });
    expect(await post(runId!)).toEqual({
      ok: false,
      reason: 'There is nothing to post',
    });
    expect(ado.comments(7)).toHaveLength(1);
    expect(postedHere(store.runs('c1'))).toEqual(new Set(['7']));
    expect(pickedHere(store.runs('c1'))).toEqual(new Set());
  });

  const open = () => {
    says(Q1);
    ado.retag(7, ASKED.join('; '));
  };
  it.each<[string, () => void, number]>([
    ['found clear', () => ado.retag(7, CLEAR.join('; ')), 1],
    ['left to a person', () => ado.retag(7, LEFT.join('; ')), 1],
    ['asked about, with the question open', open, 0],
    [
      'being answered right now',
      () => {
        open();
        says('The second');
      },
      0,
    ],
  ])(
    'a person may try an item that was %s: nothing changes until they post, and then the new mark replaces it',
    async (_n, before, added) => {
      before();
      const was = ado.tags(7);
      const said = ado.comments(7).length;
      expect((await tryClear(deps(), job({ shadow: true }))).outcome).toBe(
        'lost-claim',
      );
      agent = REPORTS.clear;
      expect((await tryClear(deps(), job())).outcome).toBe('tried');
      expect(last()).toMatchObject({ comment: null });
      agent = REPORTS.unclear;
      const { runId } = await tryClear(deps(), job());
      expect(ado.tags(7)).toEqual(was);
      expect(writes()).toEqual([]);
      // Told on its page: these questions go beside no open one.
      expect(last().implement?.waits).toBe(added === 0 ? true : undefined);

      expect(await post(runId!)).toEqual({ ok: true });
      expect(ado.tags(7)).toEqual(ASKED);
      expect(ado.comments(7)).toHaveLength(said + added);
    },
  );

  it.each<[string, () => void]>([
    [
      'being built',
      () => ado.retag(7, 'implementer-clear; implementer-working'),
    ],
    ['checked', () => ado.retag(7, 'implementer-clear; implementer-checked')],
    [
      'claimed',
      () => ado.retag(7, [...CLAIMED, 'implementer-clear'].join('; ')),
    ],
    ['started', () => set('System.State', 'Doing')],
    ['a task here', () => (taskHere = true)],
  ])('but not one that is %s', async (_n, change) => {
    ado.retag(7, CLEAR.join('; '));
    change();
    expect((await tryClear(deps(), job())).outcome).toBe('failed');
  });

  it('a mark that came after the try read the item still stops its post', async () => {
    ado.retag(7, LEFT.join('; '));
    const { runId } = await tryClear(deps(), job());
    ado.retag(7, [...LEFT, 'implementer-clear'].join('; '));
    expect(await post(runId!)).toEqual({
      ok: false,
      reason: 'The item was found clear in the meantime',
    });
    expect(writes()).toEqual([]);
  });

  it('the tags failed after posting on an item that was clear: posting again replaces the mark', async () => {
    ado.retag(7, CLEAR.join('; '));
    const { runId } = await tryClear(deps(), job());
    ado.nextReply(tagsAfterComment(), { status: 500, body: {} });
    expect((await post(runId!)).ok).toBe(false);
    expect(ado.tags(7)).toEqual(CLEAR);
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
  });

  it('follows a picked item up: the run after the answer keeps to no rule of the look', async () => {
    ado.retag(7, 'size-l');
    const { runId } = await tryClear(deps(), job());
    await post(runId!);
    expect(pickedHere(store.runs('c1'))).toEqual(new Set(['7']));
    says('The second');
    minutes(10);
    agent = REPORTS.clear;
    expect((await clearItem(deps(), job())).outcome).toBe('posted');
    expect(ado.tags(7)).toEqual(['size-l', 'implementer-clear']);
    expect(last().implement).toMatchObject({ result: 'clear', picked: true });
  });

  it.each<[string, () => void, string]>([
    ['assigned to a colleague', () => assign('bo@example.com'), 'lost-claim'],
    ['assigned to me', () => assign(ME), 'posted'],
    ['made another type', () => set('System.WorkItemType', 'Epic'), 'posted'],
    [
      'rated risky',
      () => ado.retag(7, [...ado.tags(7), 'size-l', 'risk-high'].join('; ')),
      'posted',
    ],
  ])('a picked item that is %s during the run', async (_n, change, outcome) => {
    ado.retag(7, 'keep');
    // Somebody else's from the start: the person picked it all the same.
    assign('cy@example.com');
    const { runId } = await tryClear(deps(), job());
    await post(runId!);
    says('The second');
    minutes(10);
    agent = () => {
      change();
      return REPORTS.clear;
    };
    expect((await clearItem(deps(), job())).outcome).toBe(outcome);
    expect(ado.tags(7)).toContain(
      outcome === 'posted' ? 'implementer-clear' : 'implementer-asked',
    );
    expect(ado.tags(7)).not.toContain('implementer-checking');
  });

  it('Shellie is gone after the tags, before its record: posting again completes it', async () => {
    const { runId } = await tryClear(deps(), job());
    const finish = store.finish.bind(store);
    store.finish = async () => {
      throw new Error('gone');
    };
    expect((await post(runId!)).ok).toBe(false);
    store.finish = finish;
    expect(ado.tags(7)).toEqual(ASKED);
    expect(last().outcome).toBe('tried');

    const before = writes().length;
    expect(await post(runId!)).toEqual({ ok: true });
    expect(writes()).toHaveLength(before);
    expect(ado.comments(7)).toHaveLength(1);
    expect(last()).toMatchObject({
      outcome: 'posted',
      posted: true,
      implement: { result: 'asked', round: 1, asked: true, picked: true },
    });
    expect(pickedHere(store.runs('c1'))).toEqual(new Set(['7']));
  });

  it.each([
    // `-asked` is there from the earlier rounds: it does not say that this run's tags were written.
    ['giving up', 3, LEFT, 1],
    // Here it is the right end, whoever wrote it.
    ['the third question', 2, ASKED, 0],
  ])(
    'the tags failed after posting a try that is %s: posting again leaves the right ones',
    async (_name, rounds, tags, tagged) => {
      answered(rounds);
      const { runId } = await tryClear(deps(), job());
      ado.nextReply(tagsAfterComment(), { status: 500, body: {} });
      expect((await post(runId!)).ok).toBe(false);
      expect(ado.tags(7)).toEqual(ASKED);

      const there = ado.comments(7).length;
      const before = writes().length;
      expect(await post(runId!)).toEqual({ ok: true });
      expect(ado.comments(7)).toHaveLength(there);
      expect(ado.tags(7)).toEqual(tags);
      // The claim and the tags, or nothing at all.
      expect(writes()).toHaveLength(before + 2 * tagged);
      expect(last()).toMatchObject({
        outcome: 'posted',
        implement: { asked: tagged === 0 },
      });
    },
  );

  it('its comment is there without the tag and was answered: posting again puts the tag on', async () => {
    const { runId } = await tryClear(deps(), job());
    ado.nextReply(tagsAfterComment(), { status: 500, body: {} });
    await post(runId!);
    says('The second');
    minutes(10);
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(2);
    expect(ado.tags(7)).toEqual(ASKED);
    expect(last().implement).toMatchObject({
      round: 1,
      asked: true,
      questions: [question()],
    });
  });

  it('Shellie is gone between its comment and the tags: posting again waits for the claim to go stale', async () => {
    const { runId } = await tryClear(deps(), job({ shadow: true }));
    await postCutShort(deps(), runId!, () => ado.comments(7).length > 0);
    expect(ado.tags(7)).toEqual(CLAIMED);
    const again = () =>
      postClearTry(deps({ claimToken: () => 'beef00' }), {
        project: 'c1',
        place: 'Shellie',
        runId: runId!,
      });
    expect(await again()).toEqual({
      ok: false,
      reason: 'Another computer is checking the item now',
    });
    expect(ado.tags(7)).toEqual(CLAIMED);
    time += STALE_CLAIM_MS + 1000;
    expect(await again()).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
    expect(postedHere(store.runs('c1'))).toEqual(new Set(['7']));
  });

  it('the same question of an earlier round is not its own', async () => {
    answered(1);
    const { runId } = await tryClear(deps(), job());
    expect(last().comment).toBe(Q1);
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(3);
  });

  it('counts the questions on a picked item that lost its tag', async () => {
    answered(3);
    ado.retag(7, READY.join('; '));
    const { runId } = await tryClear(deps(), job());
    expect(calls[0].prompt).toContain('## Asked before');
    expect(last()).toMatchObject({
      comment: renderGaveUp(),
      implement: { result: 'gave-up', round: 0 },
    });
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.tags(7)).toEqual(LEFT);
  });

  it('does not give up while its last question is open', async () => {
    answered(2);
    says(Q1);
    ado.retag(7, READY.join('; '));
    const { runId } = await tryClear(deps(), job());
    expect(last().implement).toMatchObject({ result: 'asked', round: 3 });
    expect(await post(runId!)).toEqual({ ok: true });
    expect(ado.comments(7)).toHaveLength(5);
    expect(ado.tags(7)).toEqual(ASKED);
  });

  it('has nothing to post when it found no question', async () => {
    agent = REPORTS.clear;
    const { runId } = await tryClear(deps(), job());
    expect((await post(runId!)).ok).toBe(false);
    expect(writes()).toEqual([]);
  });

  it('the tags failed: posting again finishes them', async () => {
    const { runId } = await tryClear(deps(), job());
    ado.nextReply(tagsAfterComment(), { status: 500, body: {} });
    const half = { ok: false, reason: COMMENT_ONLY };
    expect(await post(runId!)).toEqual(half);
    // Its page is right after a restart too.
    expect(last()).toMatchObject({ outcome: 'tried', reason: COMMENT_ONLY });
    expect(ado.tags(7)).toEqual(READY);
    // Once more, now with the comment there from the first press.
    ado.nextReply(
      (r) =>
        r.method === 'PATCH' &&
        r.body.includes('implementer-asked') &&
        !r.body.includes('checking'),
      { status: 500, body: {} },
    );
    expect(await post(runId!)).toEqual(half);
    expect(await post(runId!)).toEqual({ ok: true });
    expect(last()).toMatchObject({ outcome: 'posted', reason: null });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(ASKED);
    expect(pickedHere(store.runs('c1'))).toEqual(new Set(['7']));
  });

  it.each<[string, () => void, string]>([
    [
      'closed',
      () => set('Microsoft.VSTS.Common.ClosedDate', '2026-12-22T09:00:00Z'),
      'The item was closed in the meantime',
    ],
    [
      'started',
      () => set('System.State', 'Doing'),
      'Somebody is working on the item now',
    ],
    [
      'claimed',
      () => ado.retag(7, CLAIMED.join('; ')),
      'Another computer is checking the item now',
    ],
    [
      'asked',
      () => {
        says(Q1.replace('Which list?', 'Whose list?'));
        ado.retag(7, ASKED.join('; '));
      },
      'The item already has questions that wait for an answer',
    ],
    [
      'asked and answered',
      () => answered(1, 'Whose list?'),
      'The item was asked about and answered in the meantime; try it again',
    ],
    [
      'commented on',
      () => {
        says('Do it otherwise');
        minutes(60);
      },
      'Somebody wrote on the item since; try it again',
    ],
    [
      'assigned to a colleague',
      () => assign('bo@example.com'),
      'Somebody is working on the item now',
    ],
    [
      'clear',
      () => ado.retag(7, CLEAR.join('; ')),
      'The item was found clear in the meantime',
    ],
    [
      'being built',
      () => ado.retag(7, 'implementer-working'),
      'The item is being built',
    ],
    [
      'checked',
      () => ado.retag(7, 'implementer-checked'),
      'The item was finished in the meantime',
    ],
    [
      'left to a person',
      () => ado.retag(7, LEFT.join('; ')),
      'The item was left to a person in the meantime',
    ],
  ])(
    'does not post on an item that is %s meanwhile',
    async (_n, change, why) => {
      const { runId } = await tryClear(deps(), job());
      change();
      const before = ado.comments(7).length;
      expect(await post(runId!)).toEqual({ ok: false, reason: why });
      expect(ado.comments(7)).toHaveLength(before);
      expect(writes()).toEqual([]);
    },
  );
});
