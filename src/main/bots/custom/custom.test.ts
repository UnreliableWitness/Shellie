import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { BOT_KINDS, readyBot, type BotPage } from '../../../shared/bots';
import { AdoClient } from '../../services/AdoClient';
import { GitClient } from '../../services/GitClient';
import { runWithInput } from '../../agents/run';
import { adoItems, type AdoItems } from '../../test-helpers/adoItems';
import { startAdoServer, type AdoServer } from '../../test-helpers/adoServer';
import { fakeOpencode, type FakeRun } from '../../test-helpers/fakeOpencode';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { AzureDevOpsTracker } from '../../trackers/AzureDevOpsTracker';
import { BotStore } from '../BotStore';
import { botCall } from '../opencodeBot';
import { prepareRun } from '../prepare';
import { releaseOwnClaims } from '../run/itemLock';
import { triageItem, type TriageDeps } from '../triage';
import {
  customItem,
  postCustomTry,
  tryCustom,
  type CustomDeps,
} from './custom';

const MODEL = 'opencode/glm-5.3';
const ready = readyBot('scope-guard')!;
const guard: BotPage = {
  id: ready.id,
  name: ready.name,
  kind: 'custom',
  since: '2026-12-05',
  job: ready.job,
  blocks: ready.blocks,
};
const report = {
  comment: 'Out of scope: the brain says payments are not ours.',
  points: [
    { page: 'wiki/scope.md', says: 'Payments are handled by the customer.' },
    { page: 'wiki/made-up.md', says: 'Not there.' },
    { item: 412, says: 'Asked before.' },
  ],
  tags: ['scope-out', 'triaged'],
};
const SIGNED = 'Scope guard, by Shellie · ran on Ada’s computer';
const COMMENT = [
  'Out of scope: the brain says payments are not ours.',
  '**Rests on:**\n- Payments are handled by the customer. (What the project is)\n- [#412](https://ado.example/_workitems/edit/412): Asked before.',
  '**Tagged:** `scope-out`',
  SIGNED,
].join('\n\n');

let server: AdoServer;
let ado: AdoItems;
let store: BotStore;
let data: string;
let repo: string;
let brain: string;
let fake: ReturnType<typeof fakeOpencode> | null = null;
let stop: AbortController;
let prepared: { root: string; repos: string[]; noBrain: boolean }[];

const deps = (): CustomDeps => {
  const git = new GitClient();
  let n = 0;
  return {
    tracker: new AzureDevOpsTracker(
      new AdoClient(server.url, async () => 'pat'),
      server.url,
    ),
    store,
    prepare: ({ reads, ...o }) => {
      const code = reads.includes('repos');
      const at = {
        root: path.join(data, 'bots', 'c1', ...(code ? [] : ['plain'])),
        repos: code ? [{ name: 'api', path: repo }] : [],
        noBrain: !reads.includes('brain'),
      };
      prepared.push({ ...at, repos: at.repos.map((r) => r.name) });
      return prepareRun(
        { git, baseBranch: async () => 'main' },
        { ...at, brainDir: brain, ...o },
      );
    },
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
    workItemUrl: (id) => `https://ado.example/_workitems/edit/${id}`,
    wait: async () => undefined,
    random: () => 0,
    now: () => Date.parse('2026-12-05T10:00:00Z') + (n += 1000),
    newId: () => `run-${(n += 1)}`,
    claimToken: () => '00c1a1',
    person: 'Ada',
  };
};
const job = (over: object = {}) => ({
  project: 'c1',
  place: 'Shellie',
  bot: guard,
  itemId: 7,
  repo: null,
  model: MODEL,
  signal: stop.signal,
  ...over,
});
const play = (...runs: FakeRun[]) => {
  fake = fakeOpencode(runs);
};
const writes = () =>
  server.requests
    .filter((r) => r.method === 'PATCH' || r.path.includes('/comments'))
    .filter((r) => r.method !== 'GET')
    .map((r) =>
      r.method === 'POST'
        ? 'comment'
        : `tags ${(JSON.parse(r.body) as { value: unknown }[])[1].value}`,
    );
beforeEach(async () => {
  server = await startAdoServer();
  ado = adoItems(server, { org: '', project: 'Shellie' });
  ado.add(7, { 'System.Title': 'Take card payments' });
  ado.add(412, { 'System.Title': 'Pay by card', 'System.State': 'Done' });
  repo = makeRepo('api');
  commitFile(repo, 'upload.ts', 'one\ntwo\nthree\n');
  addOrigin(repo);
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.writeFileSync(
    path.join(brain, 'wiki', 'scope.md'),
    '---\ntitle: What the project is\n---\n\nPayments are handled by the customer.\n',
  );
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-custom-')),
  );
  store = new BotStore(data);
  await store.load();
  stop = new AbortController();
  prepared = [];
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

describe('one run of a bot made of blocks', () => {
  it('checks an item: its own claim, one comment, then its mark and the tags it chose', async () => {
    play({ sessionId: 'ses_1', report });
    const r = await customItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(writes()).toEqual([
      'tags scope-guard-checking; scope-guard-checking-00c1a1',
      'comment',
      'tags scope-guard-checked; scope-out',
    ]);
    expect(ado.comments(7)).toEqual([COMMENT]);
    expect(store.run('c1', r.runId!)).toMatchObject({
      kind: 'custom',
      botId: 'scope-guard',
      outcome: 'posted',
      posted: true,
      sessionId: 'ses_1',
      tokens: 1234,
      report: null,
      comment: COMMENT,
      custom: { nothing: false, tags: ['scope-out'] },
      notes: [
        '2 parts were left out: a point at something that is not there, or a tag that is not the bot’s',
      ],
    });
  });

  it('is given what it may read and no more', async () => {
    play({ report });
    await customItem(deps(), job());
    expect(prepared).toEqual([
      {
        root: path.join(data, 'bots', 'c1', 'plain'),
        repos: [],
        noBrain: false,
      },
    ]);
    const work = path.join(data, 'bots', 'c1', 'plain', 'work');
    expect(fs.existsSync(path.join(work, 'brain', 'wiki', 'scope.md'))).toBe(
      true,
    );
    expect(fs.readdirSync(path.join(work, 'repos'))).toEqual([]);
  });

  it('with nothing to say posts nothing and still marks the item as checked', async () => {
    play({ report: { nothing: true } });
    const r = await customItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(ado.comments(7)).toEqual([]);
    expect(ado.tags(7)).toEqual(['scope-guard-checked']);
    expect(store.run('c1', r.runId!)).toMatchObject({
      comment: null,
      custom: { nothing: true, tags: [] },
    });
  });

  it('a bot that only tags writes no comment, whatever the model handed back', async () => {
    play({ report });
    const tagger: BotPage = {
      ...guard,
      id: 'tagger',
      blocks: { ...guard.blocks!, writes: ['tags'], reads: ['work-items'] },
    };
    const r = await customItem(deps(), job({ bot: tagger }));
    expect(r.outcome).toBe('posted');
    expect(writes()).toEqual([
      'tags tagger-checking; tagger-checking-00c1a1',
      'tags tagger-checked; scope-out',
    ]);
    expect(prepared[0].noBrain).toBe(true);
    expect(store.run('c1', r.runId!)).toMatchObject({ comment: null });
  });

  it('a tag a person already set stays as it is, once', async () => {
    ado.retag(7, 'Scope-Out; keep');
    play({ report });
    await customItem(deps(), job());
    expect(ado.tags(7)).toEqual(['scope-out', 'keep', 'scope-guard-checked']);
  });

  it('the comment went up and the tags did not: the next run sets the tags and posts no second comment', async () => {
    play({ report }, { report });
    ado.nextReply(
      (r) => r.method === 'PATCH' && r.body.includes('scope-guard-checked'),
      { status: 400, body: { message: 'no' } },
    );
    const first = await customItem(deps(), job());
    expect(first).toMatchObject({ outcome: 'failed', kind: 'setup' });
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual([]);

    const second = await customItem(deps(), job());
    expect(second.outcome).toBe('posted');
    expect(ado.comments(7)).toHaveLength(1);
    expect(ado.tags(7)).toEqual(['scope-guard-checked', 'scope-out']);
    expect(store.run('c1', second.runId!)?.notes).toContain(
      'A comment signed as this bot was already there; no second one was posted',
    );
  });

  it('a comment someone signed as the bot decides nothing: the tags are the run’s own', async () => {
    await deps().tracker.items.addComment(
      { place: 'Shellie', id: 7 },
      `Fits.\n\n**Tagged:** \`scope-in\`\n\n${SIGNED}`,
    );
    play({ report });
    const r = await customItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(fake!.calls()).toHaveLength(1);
    expect(ado.tags(7)).toEqual(['scope-guard-checked', 'scope-out']);
    expect(ado.comments(7)).toHaveLength(1);
  });

  it('two bots on one item each hold their own claim, and neither blocks the other', async () => {
    const triage: BotPage = {
      id: 'triage',
      name: 'Triage',
      kind: 'triage',
      since: '2026-12-05',
      job: BOT_KINDS.triage.defaultJob,
    };
    ado.retag(7, 'triaging; triaging-beef00');
    play({ report });
    const r = await customItem(deps(), job());
    expect(r.outcome).toBe('posted');
    expect(ado.tags(7)).toEqual([
      'triaging',
      'triaging-beef00',
      'scope-guard-checked',
      'scope-out',
    ]);
    // And Triage, on an item the guard has checked, is not held by the guard's mark.
    ado.retag(7, 'scope-guard-checked; scope-out');
    fake?.dispose();
    play({
      report: {
        size: 's',
        risk: 'low',
        summary: 'Small.',
        brain: [],
        code: [],
        closeTo: [],
        missing: [],
      },
    });
    const d = deps();
    const t = await triageItem(
      {
        ...d,
        prepare: (o) => d.prepare({ ...o, reads: ['brain', 'repos'], prs: [] }),
      } as TriageDeps,
      job({ bot: triage }),
    );
    expect(t.outcome).toBe('posted');
    expect(ado.tags(7)).toEqual([
      'scope-guard-checked',
      'scope-out',
      'triaged',
      'size-s',
      'risk-low',
    ]);
  });

  it('another computer holds the bot’s claim: nothing is run', async () => {
    ado.retag(7, 'scope-guard-checking; scope-guard-checking-beef00');
    play({ report });
    expect(await customItem(deps(), job())).toEqual({
      outcome: 'lost-claim',
      runId: null,
    });
    expect(fake!.calls()).toHaveLength(0);
  });

  it('a report without the comment counts against the item, and twice leaves the bot’s failed mark', async () => {
    play(
      { report: { tags: ['scope-in'] } },
      { report: { tags: ['scope-in'] } },
    );
    const d = deps();
    expect(await customItem(d, job())).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason: 'The bot handed back no comment',
    });
    expect(ado.tags(7)).toEqual([]);
    expect(await customItem(d, job())).toMatchObject({ kind: 'item' });
    expect(ado.tags(7)).toEqual(['scope-guard-check-failed']);
  });

  it('a run cut off by a quit gives its own claim back when Shellie starts again', async () => {
    const d = deps();
    ado.retag(7, 'scope-guard-checking; scope-guard-checking-00c1a1');
    const item = await d.tracker.items.forBot('Shellie', 7, null);
    await store.start('c1', {
      id: 'left',
      botId: 'scope-guard',
      kind: 'custom',
      itemId: 7,
      itemTitle: 'x',
      startedAt: '2026-12-05T09:00:00.000Z',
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
      feedback: null,
      claimRev: item!.rev,
    });
    await releaseOwnClaims(d, { project: 'c1', place: 'Shellie' });
    expect(ado.tags(7)).toEqual([]);
  });

  it('tells the agent its job, what it can read and the tags that are its own', async () => {
    play({ report });
    await customItem(deps(), job());
    const p = fake!.calls()[0].input;
    expect(p).toContain('You are Scope guard, a bot of a software project.');
    expect(p).toContain(guard.job.split('\n')[0]);
    expect(p).toContain('`brain/index.md`');
    expect(p).not.toContain('`repos/`');
    expect(p).not.toContain('`prs/`');
    expect(p).toContain(
      'The only tags you can set are: `scope-in`, `scope-out`, `scope-unclear`.',
    );
    expect(p).toContain('{ "nothing": true }');
    expect(p).not.toContain('"repo"');
  });
});

describe('a try of a bot made of blocks', () => {
  it('posts nothing, and keeps what it would say and tag', async () => {
    play({ report });
    const r = await tryCustom(deps(), job());
    expect(r.outcome).toBe('tried');
    expect(writes()).toEqual([]);
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'tried',
      comment: COMMENT,
      custom: { nothing: false, tags: ['scope-out'] },
    });
  });

  it('can be posted afterwards, and then is the bot’s check of the item', async () => {
    play({ report });
    const d = deps();
    const r = await tryCustom(d, job());
    const about = {
      project: 'c1',
      place: 'Shellie',
      runId: r.runId!,
      bot: { id: guard.id, name: guard.name, blocks: guard.blocks! },
    };
    expect(await postCustomTry(d, about)).toEqual({ ok: true });
    expect(ado.comments(7)).toEqual([COMMENT]);
    expect(ado.tags(7)).toEqual(['scope-guard-checked', 'scope-out']);
    expect(store.run('c1', r.runId!)).toMatchObject({
      outcome: 'posted',
      posted: true,
    });
    expect(await postCustomTry(d, about)).toEqual({
      ok: false,
      reason: 'There is nothing to post',
    });
  });

  it('is not posted once the bot lost the comment or a tag it used', async () => {
    play({ report });
    const d = deps();
    const r = await tryCustom(d, job());
    const about = { project: 'c1', place: 'Shellie', runId: r.runId! };
    const stale = {
      ok: false,
      reason: 'The bot changed since this try; try it again',
    };
    expect(
      await postCustomTry(d, {
        ...about,
        bot: { ...guard, blocks: { ...guard.blocks!, tags: ['scope-in'] } },
      }),
    ).toEqual(stale);
    expect(
      await postCustomTry(d, {
        ...about,
        bot: { ...guard, blocks: { ...guard.blocks!, writes: ['tags'] } },
      }),
    ).toEqual(stale);
    expect(writes()).toEqual([]);
  });

  it('of a draft is never posted, and of a checked item neither', async () => {
    play({ report }, { report });
    const d = deps();
    const draft = await tryCustom(d, job({ draft: true }));
    const bot = { id: guard.id, name: guard.name, blocks: guard.blocks! };
    expect(
      await postCustomTry(d, {
        project: 'c1',
        place: 'Shellie',
        runId: draft.runId!,
        bot,
      }),
    ).toMatchObject({ ok: false, reason: expect.stringContaining('draft') });
    const real = await tryCustom(d, job());
    ado.retag(7, 'scope-guard-checked');
    expect(
      await postCustomTry(d, {
        project: 'c1',
        place: 'Shellie',
        runId: real.runId!,
        bot,
      }),
    ).toEqual({ ok: false, reason: 'The item was checked in the meantime' });
    expect(ado.comments(7)).toEqual([]);
  });
});
