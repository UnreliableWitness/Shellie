import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOT_KINDS, type BotPage } from '../../../shared/bots';
import {
  AdoClient,
  AdoError,
  type BotItem,
  type ItemPullRequest,
} from '../../services/AdoClient';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../services/prSummary';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../../test-helpers/adoServer';
import { fakeOpencode, type FakeRun } from '../../test-helpers/fakeOpencode';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git as rawGit,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { AzureDevOpsTracker } from '../../trackers/AzureDevOpsTracker';
import { BotStore } from '../BotStore';
import { botCall } from '../opencodeBot';
import { prepareRun } from '../prepare';
import { releaseOwnClaims } from '../triage';
import {
  keeperItem,
  shadowKeeper,
  lookClosed,
  NOTHING_LEFT,
  type KeeperDeps,
} from './keeper';
import { noteRun, readKeeper } from './store';

const MODEL = 'opencode/glm-5.3';
const bot: BotPage = {
  id: 'keeper',
  name: 'Brain keeper',
  kind: 'keeper',
  since: '2026-12-01T00:00:00.000Z',
  job: BOT_KINDS.keeper.defaultJob,
};
const PAGE =
  '# Orders\n\n## Reordering\n\nReordering copies every line of the past order.\n';
const proposal = {
  result: 'proposal',
  page: 'wiki/orders.md',
  before: 'copies every line of the past order',
  after: 'copies only the lines that are still orderable',
  why: 'Decided in the item and built in the pull request.',
  evidence: [
    { kind: 'item', quote: 'only lines that are still orderable are copied' },
    { kind: 'pr', id: 8 },
    { kind: 'pr', id: 99 },
  ],
};

let server: AdoServer;
let ado: AdoItems;
let store: BotStore;
let data: string;
let repo: string;
let brain: string;
let fake: ReturnType<typeof fakeOpencode> | null = null;
let stop: AbortController;
let prs: Record<number, ItemPullRequest[]>;
let closed: BotItem[];
let staleClaims: BotItem[];
let asked: { since: string; exclude: number[] }[];
const writer = {
  git: new GitClient(),
  person: { installId: 'i1', name: 'Dries' },
};

const pr = (
  id: number,
  over: Partial<ItemPullRequest> = {},
): ItemPullRequest => ({
  id,
  repo: 'api',
  repoId: 'r1',
  title: 'Reorder copies orderable lines only',
  description: 'As agreed.',
  merged: true,
  closedDate: '2026-12-06T07:00:00Z',
  base: null,
  head: null,
  ...over,
});
const tracker = () => {
  const real = new AzureDevOpsTracker(
    new AdoClient(server.url, async () => 'pat'),
  );
  const fakes: Record<string, unknown> = {
    itemPullRequests: async (_p: string, id: number) => prs[id] ?? [],
    keeperCandidates: async (
      _p: string,
      since: string,
      exclude: number[] = [],
    ) => {
      asked.push({ since, exclude });
      return closed.filter((i) => !exclude.includes(i.id));
    },
    staleKeeperClaims: async () => staleClaims,
  };
  return new Proxy(real, {
    get: (target, key) =>
      typeof key === 'string' && key in fakes
        ? fakes[key]
        : Reflect.get(target, key),
  });
};
const deps = (): KeeperDeps => {
  const git = new GitClient();
  let n = 0;
  return {
    tracker: tracker(),
    store,
    prepare: (o) =>
      prepareRun(
        { git, baseBranch: async () => 'main' },
        {
          root: path.join(data, 'bots', 'c1'),
          brainDir: brain,
          repos: [{ name: 'api', path: repo }],
          ...o,
        },
      ),
    call: (o) =>
      botCall(
        {
          platform: fake!.platform,
          run: runWithInput,
          sessionModels: () => [MODEL],
        },
        { project: 'c1', ...o },
      ),
    usage: () => ({ tokens: 1234, eur: 0.02 }),
    wait: async () => undefined,
    random: () => 0,
    now: () => Date.parse('2026-12-06T10:00:00Z') + (n += 1000),
    newId: () => `id-${(n += 1)}`,
    claimToken: () => '00c1a1',
    brain: {
      read: () => readKeeper(brain),
      note: (o) => noteRun(writer, brain, o),
    },
    person: 'Dries',
  };
};
const job = (over: object = {}) => ({
  project: 'c1',
  adoProject: 'Shellie',
  bot,
  itemId: 7,
  model: MODEL,
  signal: stop.signal,
  ...over,
});
const play = (...runs: FakeRun[]) => {
  fake = fakeOpencode(runs);
};
const lastRun = () => store.runs('c1')[0];
const item = (id: number, closedDate: string): BotItem => ({
  id,
  rev: 1,
  project: 'Shellie',
  type: 'Issue',
  title: `Item ${id}`,
  state: 'Done',
  tags: [],
  createdDate: '2026-12-01T08:00:00Z',
  changedDate: closedDate,
  changedBy: 'Anna',
  closedDate,
});

beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie' });
  const it7 = ado.add(7, {
    'System.Title': 'Reorder a past order',
    'System.State': 'Done',
  });
  it7.comments.push({
    text: 'We agreed: only lines that are still orderable are copied.',
    by: 'Tom',
    at: '2026-12-05T09:00:00Z',
  });
  repo = makeRepo('api');
  commitFile(repo, 'reorder.ts', 'one\ntwo\n');
  addOrigin(repo);
  const base = rawGit(repo, 'rev-parse', 'HEAD').trim();
  commitFile(repo, 'reorder.ts', 'one\ntwo\nonly orderable\n');
  rawGit(repo, 'push', '-q', 'origin', 'main');
  const head = rawGit(repo, 'rev-parse', 'HEAD').trim();
  prs = { 7: [pr(8, { base, head })] };
  closed = [];
  staleClaims = [];
  asked = [];
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.mkdirSync(path.join(brain, 'brain'));
  commitFile(brain, 'wiki/orders.md', PAGE);
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-keeper-')),
  );
  store = new BotStore(data);
  await store.load();
  stop = new AbortController();
});
afterEach(async () => {
  fake?.dispose();
  fake = null;
  await server.close();
  cleanupTempRepos();
  fs.rmSync(data, {
    recursive: true,
    force: true,
    maxRetries: 10,
    retryDelay: 200,
  });
});

describe('one keeper run', () => {
  it('a proposal goes into the brain, the page stays as it was, and the item is checked', async () => {
    play({ report: proposal });
    const r = await keeperItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(ado.tags(7)).toEqual(['brain-checked']);
    expect(ado.comments(7)).toHaveLength(1);
    const file = await readKeeper(brain);
    expect(Object.keys(file.prs)).toEqual(['8']);
    expect(file.proposals).toHaveLength(1);
    expect(file.proposals[0]).toMatchObject({
      itemId: 7,
      itemTitle: 'Reorder a past order',
      prs: [8],
      page: 'wiki/orders.md',
      section: 'Reordering',
      before: proposal.before,
      after: proposal.after,
      by: 'Dries',
      state: 'open',
      answered: null,
      evidence: [
        {
          kind: 'item',
          by: 'Tom',
          quote: 'only lines that are still orderable are copied',
        },
        { kind: 'pr', id: 8 },
      ],
    });
    expect(fs.readFileSync(path.join(brain, 'wiki/orders.md'), 'utf8')).toBe(
      PAGE,
    );
    const run = lastRun();
    expect(run).toMatchObject({
      kind: 'keeper',
      outcome: 'posted',
      keeper: { result: 'proposal', ref: file.proposals[0].id },
      tokens: 1234,
    });
    expect(run.notes).toEqual([
      '1 line of evidence was left out: they pointed at something that is not there',
    ]);
    // The agent was given the pull request with its change.
    expect(fake!.calls()[0].input).toContain('`prs/8.md`');
    expect(
      fs.readFileSync(
        path.join(data, 'bots', 'c1', 'work', 'prs', '8.md'),
        'utf8',
      ),
    ).toContain('+only orderable');
  });

  it('in shadow: it reads the item as a run would, and proposes nothing to the brain or Azure DevOps', async () => {
    play({ report: proposal });
    const brainHead = rawGit(brain, 'rev-parse', 'HEAD').trim();
    const r = await shadowKeeper(deps(), job());
    expect(r.outcome).toBe('tried');
    // No claim, no tag, no comment; the brain has no new commit and no proposal.
    expect(ado.tags(7)).toEqual([]);
    expect(ado.comments(7)).toHaveLength(1);
    expect(rawGit(brain, 'rev-parse', 'HEAD').trim()).toBe(brainHead);
    expect((await readKeeper(brain)).proposals).toEqual([]);
    // What it would have proposed is kept on the run, for a person to read.
    const run = lastRun();
    expect(run).toMatchObject({
      outcome: 'tried',
      shadow: true,
      posted: false,
      keeper: { result: 'proposal', ref: null },
    });
    expect(run.comment).toContain('**A change to wiki/orders.md, Reordering**');
    expect(run.comment).toContain(proposal.after);
  });

  it('nothing to learn: the pull request is noted as read and the item is checked', async () => {
    play({ report: { result: 'nothing' } });
    await keeperItem(deps(), job());
    const file = await readKeeper(brain);
    expect(file.prs['8']).toMatchObject({ item: 7 });
    expect(file.proposals).toEqual([]);
    expect(lastRun().keeper).toEqual({ result: 'nothing', ref: null });
    expect(ado.tags(7)).toEqual(['brain-checked']);
  });

  it('a question is kept for a person', async () => {
    play({
      report: {
        result: 'question',
        question: 'Does this hold for quotes too?',
      },
    });
    await keeperItem(deps(), job());
    const file = await readKeeper(brain);
    expect(file.questions).toMatchObject([
      { itemId: 7, question: 'Does this hold for quotes too?', state: 'open' },
    ]);
    expect(lastRun().keeper).toEqual({
      result: 'question',
      ref: file.questions[0].id,
    });
  });

  it('its pull request was read for another item meanwhile: checked without a model', async () => {
    await noteRun(writer, brain, {
      itemId: 3,
      prs: [8],
      at: '2026-12-06T09:00:00Z',
      proposal: null,
    });
    play();
    const r = await keeperItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(fake!.calls()).toEqual([]);
    expect(lastRun()).toMatchObject({
      keeper: { result: 'skipped', ref: null },
      notes: [NOTHING_LEFT],
    });
    expect(ado.tags(7)).toEqual(['brain-checked']);
  });

  it('the same change proposed twice is kept once', async () => {
    ado
      .add(9, { 'System.Title': 'Reorder again', 'System.State': 'Done' })
      .comments.push({
        text: 'Remember: only lines that are still orderable are copied.',
        by: 'Anna',
        at: '2026-12-05T09:00:00Z',
      });
    prs[9] = [pr(10), pr(8, prs[7][0])];
    play(
      { report: proposal },
      { report: { ...proposal, evidence: [{ kind: 'pr', id: 10 }] } },
    );
    const d = deps();
    await keeperItem(d, job());
    // The record is not there yet on the second computer: it reads the same pull request again.
    await keeperItem(
      {
        ...d,
        brain: {
          ...d.brain,
          read: async () => ({
            format: 1,
            prs: {},
            proposals: [],
            questions: [],
          }),
        },
      },
      job({ itemId: 9 }),
    );
    expect((await readKeeper(brain)).proposals).toHaveLength(1);
    expect(lastRun().keeper).toEqual({ result: 'duplicate', ref: null });
    expect(ado.tags(9)).toEqual(['brain-checked']);
  });

  it('a proposal that points at nothing fails the item; the second time it is left alone', async () => {
    const bad = { ...proposal, before: 'text that is not there' };
    play({ report: bad }, { report: bad });
    const first = await keeperItem(deps(), job());
    expect(first).toMatchObject({ outcome: 'failed', kind: 'item' });
    expect(lastRun().reason).toBe(
      'The bot handed back text that is not in the page',
    );
    expect(ado.tags(7)).toEqual([]);
    expect((await readKeeper(brain)).proposals).toEqual([]);
    await keeperItem(deps(), job());
    expect(ado.tags(7)).toEqual(['brain-check-failed']);
    expect((await keeperItem(deps(), job())).outcome).toBe('lost-claim');
  });

  it('an item that is checked, or claimed by another computer, is left', async () => {
    ado.retag(7, 'brain-checked');
    expect(await keeperItem(deps(), job())).toEqual({
      outcome: 'lost-claim',
      runId: null,
    });
    ado.retag(7, 'brain-checking; brain-checking-beef00');
    expect(await keeperItem(deps(), job())).toEqual({
      outcome: 'lost-claim',
      runId: null,
    });
    // Triage's tags are another bot's business.
    ado.retag(7, 'triaged; triaging; size-m');
    play({ report: { result: 'nothing' } });
    expect((await keeperItem(deps(), job())).outcome).toBe('posted');
    expect(ado.tags(7)).toEqual([
      'triaged',
      'triaging',
      'size-m',
      'brain-checked',
    ]);
  });

  it('stopped during the run: the claim comes off and the brain gets nothing', async () => {
    play({ report: proposal, sleepMs: 5000 });
    const going = keeperItem(deps(), job());
    await new Promise((r) => setTimeout(r, 600));
    expect(ado.tags(7)).toEqual(['brain-checking', 'brain-checking-00c1a1']);
    stop.abort();
    expect((await going).outcome).toBe('stopped');
    expect(ado.tags(7)).toEqual([]);
    expect(await readKeeper(brain)).toMatchObject({ prs: {}, proposals: [] });
  });

  it('Azure DevOps refusing the sign-in is the setup, not the item', async () => {
    const d = deps();
    const r = await keeperItem(
      {
        ...d,
        tracker: new Proxy(d.tracker, {
          get: (t, k) =>
            k === 'itemPullRequests'
              ? async () => {
                  throw new AdoError(
                    'unauthorized',
                    '/x',
                    'The token was refused',
                  );
                }
              : Reflect.get(t, k),
        }),
      },
      job(),
    );
    expect(r).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(ado.tags(7)).toEqual([]);
    expect(store.itemFailures('c1', 7)).toBeNull();
  });

  it('a run cut off by a quit gives its claim back under the keeper’s tags', async () => {
    const d = deps();
    ado.retag(7, 'brain-checking; brain-checking-00c1a1');
    const rev = (await d.tracker.itemForBot('Shellie', 7))!.rev;
    await store.start('c1', {
      id: 'r1',
      botId: 'keeper',
      kind: 'keeper',
      itemId: 7,
      itemTitle: 'x',
      startedAt: '2026-12-06T09:00:00Z',
      endedAt: null,
      outcome: 'running',
      reason: null,
      sessionId: null,
      model: MODEL,
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: false,
      claimRev: rev,
      feedback: null,
    });
    await releaseOwnClaims(d, { project: 'c1', adoProject: 'Shellie' });
    expect(ado.tags(7)).toEqual([]);
  });
});

describe('which closed items the keeper takes', () => {
  const look = (over: object = {}) =>
    lookClosed(deps(), {
      project: 'c1',
      adoProject: 'Shellie',
      since: bot.since,
      skip: [],
      staleBefore: '2026-12-06T09:30:00Z',
      ...over,
    });
  beforeEach(() => {
    for (const id of [20, 21, 22, 23]) ado.add(id, { 'System.State': 'Done' });
    closed = [
      item(20, '2026-12-02T10:00:10Z'),
      item(21, '2026-12-02T10:00:50Z'),
      item(22, '2026-12-03T10:00:00Z'),
      item(23, '2026-12-04T10:00:00Z'),
    ];
  });

  it('passes over items with nothing to read without touching them, and remembers up to where', async () => {
    prs[22] = [pr(30)];
    const patches = () =>
      server.requests.filter((r) => r.method !== 'GET' && r.method !== 'POST')
        .length;
    expect(await look()).toEqual([{ itemId: 22, takeOver: false }]);
    expect(patches()).toBe(0);
    for (const id of [20, 21, 23]) expect(ado.tags(id)).toEqual([]);
    // 22 waits for its run: the mark stays at 21, and 23 is remembered by id.
    expect(store.keeperPassed('c1')).toEqual({
      since: bot.since,
      mark: '2026-12-02T10:00:50Z',
      passed: {
        '20': '2026-12-02T10:00:10Z',
        '21': '2026-12-02T10:00:50Z',
        '23': '2026-12-04T10:00:00Z',
      },
    });
    await look();
    expect(asked[1]).toEqual({
      since: '2026-12-02T10:00:50Z',
      exclude: [20, 21, 23],
    });
  });

  it('once nothing waits, the mark moves on and what is remembered shrinks', async () => {
    await look();
    expect(store.keeperPassed('c1')).toEqual({
      since: bot.since,
      mark: '2026-12-04T10:00:00Z',
      passed: { '23': '2026-12-04T10:00:00Z' },
    });
  });

  it('a pull request that was read, or one that is not merged, is nothing to read', async () => {
    prs[20] = [pr(8)];
    prs[21] = [pr(31, { merged: false })];
    await noteRun(writer, brain, {
      itemId: 7,
      prs: [8],
      at: '2026-12-06T09:00:00Z',
      proposal: null,
    });
    expect(await look()).toEqual([]);
  });

  it('a real discussion is something to read', async () => {
    const it21 = ado.add(21, { 'System.State': 'Done' });
    for (const by of ['Anna', 'Bram', 'Anna', 'Bram'])
      it21.comments.push({ text: 'A point.', by, at: '2026-12-02T09:00:00Z' });
    expect(await look()).toEqual([{ itemId: 21, takeOver: false }]);
  });

  it('an item left for an hour holds the mark, and abandoned claims are taken over', async () => {
    prs[20] = [pr(30)];
    staleClaims = [
      item(40, '2026-12-05T10:00:00Z'),
      item(20, '2026-12-02T10:00:10Z'),
    ];
    expect(await look({ skip: [20] })).toEqual([
      { itemId: 40, takeOver: true },
    ]);
    expect(store.keeperPassed('c1').mark).toBeNull();
    expect(Object.keys(store.keeperPassed('c1').passed)).toEqual([
      '21',
      '22',
      '23',
    ]);
  });

  it('the bot’s date moved back: everything is looked at again', async () => {
    await look();
    expect(store.keeperPassed('c1').since).toBe(bot.since);
    await look({ since: '2026-11-01T00:00:00.000Z' });
    expect(asked[1]).toEqual({
      since: '2026-11-01T00:00:00.000Z',
      exclude: [],
    });
  });

  it('never looks before the bot’s own date', async () => {
    await store.setKeeperPassed('c1', {
      mark: '2026-11-01T00:00:00Z',
      passed: {},
    });
    await look();
    expect(asked[0].since).toBe(bot.since);
  });
});
