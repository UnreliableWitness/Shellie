import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  auditKey,
  emptyAudit,
  PLAN_PART,
  type Audit,
  type AuditPart,
  type Finding,
} from '../../../shared/botAudit';
import { BOT_KINDS, type BotPage } from '../../../shared/bots';
import { withBrainGit } from '../../brain/gitMutex';
import { GitClient } from '../../services/GitClient';
import {
  addOrigin,
  cleanupTempRepos,
  commitFile,
  git,
  makeRepo,
} from '../../test-helpers/gitRepo';
import { BotStore } from '../BotStore';
import { BotCallFailed, BotWentQuiet } from '../opencodeBot';
import type { BotJob } from '../run/driver';
import { AUDIT_TIMEOUT_MS, auditItem, type AuditDeps } from './audit';
import { lookAudit, whyNoLook } from './look';
import { AuditUnreadable, createAuditStore } from './AuditStore';
import { prepareAudit } from './prepare';
import { pageMarks, treesOf } from './trees';

const DAY = 86_400_000;
const bot: BotPage = {
  id: 'security-auditor',
  name: 'Security auditor',
  kind: 'auditor',
  since: '2026-12-28',
  job: BOT_KINDS.auditor.defaultJob,
};
const planKey = auditKey(PLAN_PART);

type Call = Parameters<AuditDeps['call']>[0];
type Reply = object | ((o: Call) => unknown);

let data: string;
let repo: string;
let brain: string;
let store: BotStore;
let audits: ReturnType<typeof createAuditStore>;
let repos: { name: string; path: string }[];
let client: GitClient;
let stop: AbortController;
let now: number;
let calls: Call[];
let replies: Reply[];
/** Git's commands, first word only. */
let asked: string[];
let ids: number;

/** The git commands whose answer stays the same while nobody commits, here or on the origin. */
const STEADY = new Set([
  'cat-file',
  'config',
  'fetch',
  'ls-tree',
  'remote',
  'rev-parse',
]);
/** The real git, counted; `broken` says which commands fail. */
class CountingGit extends GitClient {
  broken: (cwd: string, args: string[]) => boolean = () => false;
  /** What git said of a repository, for a test in which none changes for months: a git process is slow. */
  kept: Map<string, ReturnType<GitClient['run']>> | null = null;
  override run(...a: Parameters<GitClient['run']>) {
    asked.push(a[1][0]);
    if (this.broken(a[0], a[1])) return Promise.reject(new Error('git broke'));
    if (!this.kept || !STEADY.has(a[1][0])) return super.run(...a);
    const key = JSON.stringify([a[0], a[1]]);
    const said = this.kept.get(key) ?? super.run(...a);
    this.kept.set(key, said);
    return said;
  }
}

const deps = (over: Partial<AuditDeps> = {}): AuditDeps => ({
  store,
  audit: audits,
  git: client,
  brainDir: brain,
  repos: () => repos,
  baseBranch: async () => 'main',
  prepare: (o) =>
    prepareAudit(
      { git: client, baseBranch: async () => 'main' },
      { root: path.join(data, 'bots', 'p1'), brainDir: brain, repos, ...o },
    ),
  call: async (o) => {
    calls.push(o);
    const reply = replies.shift();
    const report = typeof reply === 'function' ? await reply(o) : reply;
    if (report !== undefined)
      fs.writeFileSync(path.join(o.out, 'report.json'), JSON.stringify(report));
    return { sessionId: `ses-${calls.length}`, others: [] };
  },
  usage: () => ({ tokens: 10, eur: 0.01 }),
  wait: async () => undefined,
  random: () => 0.9,
  now: () => now,
  newId: () => `id-${(ids += 1)}`,
  ...over,
});
const run = (n: number, over: Partial<AuditDeps> = {}) =>
  auditItem(deps(over), {
    project: 'p1',
    place: 'Shop',
    bot,
    itemId: auditKey(n),
    repo: null,
    model: 'claude-code:sonnet',
    signal: stop.signal,
  } satisfies BotJob);
const look = (o: Partial<Parameters<typeof lookAudit>[1]> = {}) =>
  lookAudit(deps(), { project: 'p1', byHand: false, ...o });
const whyNot = (skip: (itemId: number) => boolean = () => false) =>
  whyNoLook(deps(), { project: 'p1', skip });

const iso = (ms: number) => new Date(ms).toISOString();
const read = () => audits.read('p1');
const save = (over: Partial<Audit>) =>
  audits.change('p1', () => ({
    ...emptyAudit(),
    round: 2,
    plannedAt: iso(now - 20 * DAY),
    lastAt: iso(now - 10 * DAY),
    ...over,
  }));
const partOne = async () => (await read()).parts[0];
const file = () => path.join(data, 'bots', 'p1', 'audit.json');

const part = (n: number, over: Partial<AuditPart> = {}): AuditPart => ({
  n,
  name: `Part ${n}`,
  repo: 'shop',
  weight: 'normal',
  why: 'Takes orders.',
  folders: ['src/orders'],
  ...over,
});
const finding = (id: string, over: Partial<Finding> = {}): Finding => ({
  id,
  title: `Finding ${id}`,
  severity: 'high',
  repo: 'shop',
  file: 'src/orders/a.ts',
  line: 10,
  wrong: 'Anyone can read it.',
  fix: 'Check the owner.',
  state: 'open',
  foundAt: iso(now - 10 * DAY),
  seenAt: iso(now - 10 * DAY),
  ...over,
});
const fine = (decision: string | null) => ({
  state: 'fine' as const,
  fine: { reason: 'It is public.', decision, at: iso(now - 5 * DAY) },
});
/** A finding as the agent reports one. */
const told = (over: object = {}) => ({
  title: 'ZEBRAFISH orders are open',
  severity: 'high',
  repo: 'shop',
  file: 'src/orders/a.ts',
  line: 1,
  wrong: 'Anyone signed in reads ZEBRAFISH orders.',
  fix: 'Check the owner of ZEBRAFISH.',
  ...over,
});
const report = (over: object = {}) => ({
  findings: [],
  known: [],
  pages: [],
  more: false,
  ...over,
});
const stands = (...yes: boolean[]) => ({
  checks: yes.map((y, i) => ({ n: i + 1, stands: y, why: '' })),
});
const head = () => git(repo, 'rev-parse', 'HEAD').trim();
/** What a look of now would keep of the code and the pages. */
const looked = async (
  over: Partial<NonNullable<AuditPart['look']>> = {},
  folders = ['src/orders'],
  pages: string[] = [],
) => ({
  at: iso(now - 10 * DAY),
  round: 1,
  trees: await treesOf(client, repo, head(), folders),
  pages: await pageMarks(brain, pages),
  more: false,
  ...over,
});
const put = (name: string, text: string) => {
  fs.mkdirSync(path.join(repo, path.dirname(name)), { recursive: true });
  commitFile(repo, name, text);
  git(repo, 'push', '-q', 'origin', 'main');
};

beforeEach(async () => {
  now = new Date(2027, 2, 10, 9).getTime();
  calls = [];
  replies = [];
  asked = [];
  ids = 0;
  client = new CountingGit();
  stop = new AbortController();
  repo = makeRepo('shop');
  addOrigin(repo);
  put('src/orders/a.ts', 'line\n'.repeat(40));
  put('src/users/b.ts', 'line\n'.repeat(40));
  repos = [{ name: 'shop', path: repo }];
  brain = makeRepo('brain');
  fs.mkdirSync(path.join(brain, 'wiki'));
  fs.writeFileSync(path.join(brain, 'index.md'), '# Index\n');
  fs.writeFileSync(path.join(brain, 'wiki', 'orders.md'), '# Orders\n');
  fs.writeFileSync(path.join(brain, 'wiki', 'users.md'), '# Users\n');
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-audit-')),
  );
  store = new BotStore(data, () => now);
  await store.load();
  audits = createAuditStore(path.join(data, 'bots'));
});
afterEach(() => {
  cleanupTempRepos();
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 });
});

describe('what is next', () => {
  it('is the plan when there is none, and nothing while that is skipped', async () => {
    expect(await look()).toEqual({ itemId: planKey, takeOver: false });
    expect(await look({ skip: (id) => id === planKey })).toBeNull();
    expect(fs.existsSync(file())).toBe(false);
  });

  it('is nothing while it is not due, without asking git; by hand it is', async () => {
    await save({
      lastAt: iso(now - DAY),
      parts: [part(1)],
      findings: [finding('f', fine('wiki/gone.md'))],
    });
    const before = fs.readFileSync(file(), 'utf8');
    expect(await look()).toBeNull();
    expect(asked).toEqual([]);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
    expect(await look({ byHand: true })).toEqual({
      itemId: auditKey(1),
      takeOver: false,
    });
  });

  it('is the plan when the round is over and the plan is not newer than the last look', async () => {
    const parts = [part(1, { look: await looked({ round: 2 }) })];
    await save({ parts });
    expect((await look())?.itemId).toBe(planKey);
    await save({ parts, plannedAt: iso(now), lastAt: iso(now) });
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
  });

  it('waits after a new plan whose parts are all left out, and then plans again', async () => {
    await save({
      parts: [part(1, { leftOut: true })],
      plannedAt: iso(now - DAY),
    });
    expect(await look()).toBeNull();
    expect((await read()).lastAt).toBe(iso(now));
    expect(await look()).toBeNull();
    now += 7 * DAY;
    expect((await look())?.itemId).toBe(planKey);
  });

  it('dates a plan from a clock that was ahead back, so that it does not stay new', async () => {
    await save({
      parts: [part(1, { leftOut: true })],
      plannedAt: iso(now + 300 * DAY),
    });
    expect(await look()).toBeNull();
    const before = fs.statSync(file()).mtimeMs;
    expect(await look()).toBeNull();
    expect(fs.statSync(file()).mtimeMs).toBe(before);
    expect((await read()).plannedAt).toBe(iso(now));
  });

  it('passes over a part whose repository is not here, and gives the next', async () => {
    await save({ parts: [part(1, { repo: 'away' }), part(2)] });
    expect((await look())?.itemId).toBe(auditKey(2));
    const a = await read();
    expect(a.parts[0].passed).toEqual({ round: 2, why: 'missing' });
    expect(a.lastAt).toBe(iso(now - 10 * DAY));
  });

  it('passes over a part whose trees cannot be read, or whose folders are all gone, also by hand', async () => {
    const parts = [part(1, { folders: ['src/none', 'old'] })];
    await save({ parts });
    // The round is over with it, so by hand a new plan follows.
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
    expect((await partOne()).passed).toEqual({ round: 2, why: 'missing' });
  });

  it('tries a part git could not read once more at the next moment, and then passes it over', async () => {
    const breaks = (yes: boolean) =>
      ((client as CountingGit).broken = (_cwd, args) =>
        yes && args.some((x) => x.includes('^{tree}')));
    await save({ parts: [part(1)] });
    breaks(true);
    expect(await look()).toBeNull();
    expect((await partOne()).passed).toBeUndefined();
    // Not every five minutes until then.
    expect((await read()).lastAt).toBe(iso(now));
    now += 7 * DAY;
    breaks(false);
    expect((await look())?.itemId).toBe(auditKey(1));

    await save({ parts: [part(1), part(2)] });
    breaks(true);
    expect(await look()).toBeNull();
    now += 7 * DAY;
    expect(await look()).toBeNull();
    for (const p of (await read()).parts)
      expect(p.passed).toEqual({ round: 2, why: 'missing' });
  });

  it('gives the next part when git could not read one, and says so by hand when there is no other', async () => {
    const other = makeRepo('other');
    fs.mkdirSync(path.join(other, 'src/orders'), { recursive: true });
    commitFile(other, 'src/orders/a.ts', 'x\n');
    repos = [...repos, { name: 'other', path: other }];
    (client as CountingGit).broken = (cwd, args) =>
      cwd === repo && args.some((x) => x.includes('^{tree}'));
    const parts = [part(1), part(2, { repo: 'other' })];
    for (const byHand of [true, false]) {
      await save({ parts });
      expect((await look({ byHand }))?.itemId).toBe(auditKey(2));
      const a = await read();
      expect(a.parts[0].passed).toBeUndefined();
      expect(a.lastAt).toBe(iso(now - 10 * DAY));
    }
    await save({ parts: [part(1)] });
    const before = await read();
    await expect(look({ byHand: true })).rejects.toThrow(
      'Git could not read the code of “Part 1” just now. Try again later.',
    );
    expect(await read()).toEqual(before);
  });

  it('passes over what did not change, and sets the date when nothing is left', async () => {
    await save({
      parts: [
        part(1, {
          look: await looked({}, ['src/orders'], ['wiki/orders.md']),
        }),
      ],
    });
    // A neighbour and another page are no change of this part.
    put('src/users/b.ts', 'other\n');
    fs.writeFileSync(path.join(brain, 'wiki', 'users.md'), 'other\n');
    expect(await look()).toBeNull();
    expect((await partOne()).passed).toEqual({ round: 2, why: 'unchanged' });
    expect((await read()).lastAt).toBe(iso(now));
  });

  it('gives an unchanged part by hand', async () => {
    await save({ parts: [part(1, { look: await looked() })] });
    expect((await look({ byHand: true }))?.itemId).toBe(auditKey(1));
    expect((await partOne()).passed).toBeUndefined();
  });

  it('gives a part whose code, page or folders changed, that is 90 days old, or that had more', async () => {
    const same = await looked({}, ['src/orders'], ['wiki/orders.md']);
    const offered = async (p: AuditPart) => {
      await save({ parts: [p] });
      return (await look())?.itemId === auditKey(1);
    };
    expect(await offered(part(1, { look: same }))).toBe(false);
    expect(
      await offered(part(1, { look: { ...same, at: iso(now - 89 * DAY) } })),
    ).toBe(false);
    expect(
      await offered(part(1, { look: { ...same, at: iso(now - 90 * DAY) } })),
    ).toBe(true);
    const more = { ...same, more: true };
    expect(await offered(part(1, { look: more }))).toBe(true);
    expect(await offered(part(1, { look: more, againIn: 2 }))).toBe(false);
    expect(
      await offered(
        part(1, { look: same, folders: ['src/orders', 'src/users'] }),
      ),
    ).toBe(true);
    fs.writeFileSync(path.join(brain, 'wiki', 'orders.md'), 'rewritten\n');
    expect(await offered(part(1, { look: same }))).toBe(true);
    const page = await looked({}, ['src/orders'], ['wiki/orders.md']);
    expect(await offered(part(1, { look: page }))).toBe(false);
    put('src/orders/a.ts', 'changed\n');
    expect(await offered(part(1, { look: page }))).toBe(true);
  });

  it('takes one of two folders that is gone for a change', async () => {
    const folders = ['src/orders', 'src/users'];
    const look1 = await looked({}, folders);
    git(repo, 'rm', '-rq', 'src/users');
    git(repo, 'commit', '-qm', 'gone');
    git(repo, 'push', '-q', 'origin', 'main');
    await save({ parts: [part(1, { folders, look: look1 })] });
    expect((await look())?.itemId).toBe(auditKey(1));
  });

  it('waits for a part that failed just now, and by hand gives the next', async () => {
    const skip = (id: number) => id === auditKey(2);
    await save({ parts: [part(1), part(2)] });
    const before = fs.readFileSync(file(), 'utf8');
    expect(await look({ skip })).toBeNull();
    expect(asked).toEqual([]);
    expect(fs.readFileSync(file(), 'utf8')).toBe(before);
    expect((await look({ skip, byHand: true }))?.itemId).toBe(auditKey(1));

    // Not for one that is not to be looked at any more.
    for (const over of [
      { leftOut: true as const },
      { passed: { round: 2, why: 'failed' as const } },
    ]) {
      await save({ parts: [part(1), part(2, over)] });
      expect((await look({ skip }))?.itemId).toBe(auditKey(1));
    }

    // The only one that is left keeps its hour, also by hand: the press is told so.
    await save({ parts: [part(2)] });
    expect(await look({ skip, byHand: true })).toBeNull();
    expect((await read()).lastAt).toBe(iso(now - 10 * DAY));
    expect(await whyNot(skip)).toMatch(/^The last part that is left /);
  });

  it('gives a part again whose look is dated in the future', async () => {
    const ahead = await looked({ at: iso(now + 300 * DAY) });
    await save({ parts: [part(1, { look: ahead })] });
    expect((await look())?.itemId).toBe(auditKey(1));
  });

  it('never makes more than two tries a moment with an agent that writes rubbish', async () => {
    await save({ every: 'day', parts: [part(1), part(2), part(3)] });
    const tries: Record<string, number[]> = {};
    const start = now;
    // Every minute of six days, as the scheduler looks.
    while (now < start + 6 * DAY) {
      const skipped = store.skippedItems('p1', 3_600_000);
      const next = await look({ skip: (id) => skipped.includes(String(id)) });
      if (next) {
        replies = [{ rubbish: true }];
        expect((await run(-next.itemId)).outcome).toBe('failed');
        (tries[new Date(now).toDateString()] ??= []).push(-next.itemId);
      }
      now += 60_000;
    }
    const days = Object.values(tries);
    expect(days.slice(0, 3)).toEqual([
      [1, 1],
      [2, 2],
      [3, 3],
    ]);
    // Then the next round's plan, which fails as well.
    expect(days.length).toBeGreaterThan(4);
    for (const day of days.slice(3)) {
      expect(day.length).toBeLessThanOrEqual(2);
      expect(new Set(day)).toEqual(new Set([PLAN_PART]));
    }
  }, 60_000);

  it('never gives a part left out, also by hand', async () => {
    await save({
      parts: [part(1, { leftOut: true }), part(2)],
      plannedAt: iso(now - DAY),
    });
    expect((await look({ byHand: true }))?.itemId).toBe(auditKey(2));
  });

  it('opens a fine finding again when its decision is gone from the brain', async () => {
    await save({
      parts: [part(1)],
      findings: [
        finding('gone', fine('wiki/decision-1.md')),
        finding('there', fine('wiki/orders.md')),
        finding('here only', fine(null)),
      ],
    });
    await look();
    const [gone, there, only] = (await read()).findings;
    expect(gone).toMatchObject({
      state: 'open',
      reopened: 'The decision in the brain is gone.',
      fine: { reason: 'It is public.' },
    });
    expect(there.state).toBe('fine');
    expect(only.state).toBe('fine');
  });

  it('waits for a sync of the brain before it takes a decision for gone', async () => {
    await save({
      parts: [part(1)],
      findings: [finding('f', fine('wiki/orders.md'))],
    });
    const page = path.join(brain, 'wiki', 'orders.md');
    let goOn!: () => void;
    const held = new Promise<void>((done) => (goOn = done));
    const sync = withBrainGit(brain, async () => {
      fs.rmSync(page);
      await held;
      fs.writeFileSync(page, '# Orders\n');
    });
    const looking = look();
    await new Promise((done) => setTimeout(done, 100));
    goOn();
    await sync;
    await looking;
    expect((await read()).findings[0].state).toBe('fine');
  });

  it('opens nothing again when the brain itself is not there', async () => {
    await save({
      parts: [part(1)],
      findings: [finding('f', fine('wiki/orders.md'))],
    });
    fs.renameSync(brain, `${brain}-away`);
    await look();
    expect((await read()).findings[0].state).toBe('fine');
  });

  it('says so when the file cannot be read, and leaves it', async () => {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    fs.writeFileSync(file(), '{"format":2}');
    await expect(look()).rejects.toThrow(AuditUnreadable);
    expect(fs.readFileSync(file(), 'utf8')).toBe('{"format":2}');
  });
});

describe('code that does not change', () => {
  const planOf = (...folders: string[]) => ({
    parts: folders.map((folder) => ({
      name: folder,
      repo: 'shop',
      folders: [folder],
      weight: 'normal',
      why: 'Code.',
    })),
  });
  const plan = planOf('src/orders', 'src/users');
  /** The days, counted from now, on which each run was made: all the calls of the agent. */
  const over = async (days: number) => {
    (client as CountingGit).kept = new Map();
    const made: Record<number, number[]> = {};
    for (let day = 0; day < days; day += 1) {
      for (let next = await look(); next; next = await look()) {
        const n = -next.itemId;
        replies = [n === PLAN_PART ? plan : report()];
        expect((await run(n)).outcome).toBe('posted');
        (made[n] ??= []).push(day);
      }
      now += DAY;
    }
    expect(calls).toHaveLength(Object.values(made).flat().length);
    return made;
  };
  /** A plan was made and its round is over. */
  const settled = async () => {
    replies = [plan];
    await run(PLAN_PART);
    await audits.change('p1', (a) => ({
      ...a,
      lastAt: iso(now),
      parts: a.parts.map((p) => ({
        ...p,
        passed: { round: a.round, why: 'unchanged' as const },
      })),
    }));
    now += 7 * DAY;
    calls = [];
  };

  it.each([
    ['day', { [PLAN_PART]: [0, 90, 180], 1: [0, 90, 180], 2: [1, 91, 181] }],
    ['week', { [PLAN_PART]: [0, 93, 184], 1: [0, 93, 184], 2: [1, 100, 191] }],
  ] as const)(
    'every %s: is planned and looked at once in 90 days',
    async (every, made) => {
      await audits.change('p1', (a) => ({ ...a, every }));
      expect(await over(200)).toEqual(made);
      expect((await read()).round).toBeGreaterThan(20);
    },
    60_000,
  );

  it('with every part left out: is planned once in 90 days', async () => {
    await settled();
    await audits.change('p1', (a) => ({
      ...a,
      parts: a.parts.map((p) => ({ ...p, leftOut: true as const })),
    }));
    // The plan was made a week ago.
    expect(await over(200)).toEqual({ [PLAN_PART]: [84, 175] });
  }, 60_000);

  it('goes into the next round with the plan and what a person set, and by hand is planned anew', async () => {
    await settled();
    await audits.change('p1', (a) => ({
      ...a,
      parts: a.parts.map((p) => ({ ...p, byPerson: 'low', failures: 1 })),
    }));
    const before = await read();
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
    expect(await read()).toEqual(before);
    expect((await look())?.itemId).toBe(auditKey(1));
    const after = await read();
    expect(after).toMatchObject({
      round: before.round + 1,
      plannedAt: before.plannedAt,
      lastAt: before.lastAt,
    });
    for (const p of after.parts) {
      expect(p.byPerson).toBe('low');
      expect(p).not.toHaveProperty('passed');
      expect(p).not.toHaveProperty('failures');
    }
  });

  it('is planned anew once code or a page of the brain changed, came or went', async () => {
    const wiki = (name: string) => path.join(brain, 'wiki', name);
    const changes: [string, () => void][] = [
      ['code no part covers', () => put('tools/x.ts', 'x\n')],
      ['a page', () => fs.writeFileSync(wiki('users.md'), 'other\n')],
      ['a new page', () => fs.writeFileSync(wiki('new.md'), 'new\n')],
      ['a page gone', () => fs.rmSync(wiki('new.md'))],
      [
        'a new repository',
        () => {
          const other = makeRepo('other');
          commitFile(other, 'a.ts', 'x\n');
          repos = [...repos, { name: 'other', path: other }];
        },
      ],
      ['a repository gone', () => (repos = repos.slice(0, 1))],
    ];
    for (const [what, change] of changes) {
      await settled();
      change();
      expect((await look())?.itemId, what).toBe(planKey);
    }
    // The index changes with nearly every edit, and a page's line ends with a checkout on Windows.
    await settled();
    fs.writeFileSync(path.join(brain, 'index.md'), '# Other\n');
    fs.writeFileSync(wiki('orders.md'), '# Orders\r\n');
    expect((await look())?.itemId).toBe(auditKey(1));
  });

  it('takes a repository that cannot be read now for no change', async () => {
    await settled();
    (client as CountingGit).broken = () => true;
    expect(await look()).toBeNull();
    expect((await read()).round).toBe(2);
  });

  it('is planned once for a file from before this was kept, or dated ahead', async () => {
    for (const change of [
      (a: Audit) => ({ ...a, basis: undefined }),
      (a: Audit) => ({
        ...a,
        basis: { ...a.basis!, at: iso(now + 300 * DAY) },
      }),
    ]) {
      await settled();
      await audits.change('p1', change);
      expect((await look())?.itemId).toBe(planKey);
      await settled();
      expect((await look())?.itemId).toBe(auditKey(1));
    }
  });
});

describe('why nothing starts when a person asks', () => {
  const skip =
    (...parts: number[]) =>
    (id: number) =>
      parts.includes(-id);
  const ran = async (n: number, outcome: 'failed' | 'stopped') => {
    const id = `r-${n}-${outcome}`;
    await store.start('p1', {
      id,
      botId: bot.id,
      botName: bot.name,
      kind: 'auditor',
      itemId: auditKey(n),
      itemTitle: 'x',
      startedAt: iso(now),
      endedAt: iso(now),
      outcome,
      reason: null,
      sessionId: null,
      model: 'claude-code:sonnet',
      tokens: null,
      eur: null,
      report: null,
      comment: null,
      notes: [],
      read: [],
      posted: false,
      feedback: null,
    });
  };

  it('is nothing while there is something to do', async () => {
    expect(await whyNot()).toBeNull();
    await save({ parts: [part(1), part(2)] });
    expect(await whyNot(skip(1))).toBeNull();
    // The round is over: the plan is next.
    await save({ parts: [part(1, { look: await looked({ round: 2 }) })] });
    expect(await whyNot(skip(1))).toBeNull();
  });

  it('is the rest of what failed or was stopped, with Try again only where it is', async () => {
    await save({ parts: [part(1)] });
    await ran(1, 'stopped');
    expect(await whyNot(skip(1))).toBe(
      'The last part that is left was stopped less than an hour ago, so it rests for now. Try later.',
    );
    await ran(1, 'failed');
    expect(await whyNot(skip(1))).toBe(
      'The last part that is left failed less than an hour ago, so it rests for now. “Try again” at that run does it at once.',
    );
    await save({ parts: [part(1), part(2)] });
    expect(await whyNot(skip(1, 2))).toMatch(
      /^The parts that are left failed .*“Try again” at such a run does it at once\.$/,
    );
    await save({ plannedAt: null });
    await ran(PLAN_PART, 'failed');
    expect(await whyNot(skip(PLAN_PART))).toMatch(/^The plan failed less than/);
  });

  it('is a new plan with nothing to look at, and only while it is new', async () => {
    const plannedAt = iso(now - DAY);
    await save({ parts: [part(1, { leftOut: true })], plannedAt });
    expect(await whyNot()).toBe(
      'All parts are left out. Put one back to have it looked at.',
    );
    // It is not dated by the press, so the next one is told the same.
    expect(await look({ byHand: true })).toBeNull();
    expect(await whyNot()).toMatch(/^All parts are left out/);
    await save({ parts: [], plannedAt });
    expect(await whyNot()).toBe('The plan found no code to look at.');
    await save({ parts: [part(1, { leftOut: true })] });
    expect(await whyNot()).toBeNull();
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
  });

  it('is that the project has no repository here', async () => {
    repos = [];
    expect(await whyNot()).toBe(
      'This project has no repository on this computer.',
    );
  });

  it('is what still rests once the others turned out not to be there', async () => {
    await save({ parts: [part(1), part(2, { repo: 'away' })] });
    expect(await whyNot(skip(1))).toBeNull();
    expect(await look({ skip: skip(1), byHand: true })).toBeNull();
    expect(await whyNot(skip(1))).toMatch(/^The last part that is left /);
  });

  it('gives a new plan after a part that was passed over when the rest is left out', async () => {
    await save({
      plannedAt: iso(now - DAY),
      parts: [
        part(1, { passed: { round: 2, why: 'missing' } }),
        part(2, { leftOut: true }),
      ],
    });
    expect(await whyNot()).toBeNull();
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
  });
});

describe('a run that plans', () => {
  const plan = {
    parts: [
      {
        name: 'Orders',
        repo: 'shop',
        folders: ['src/orders'],
        weight: 'high',
        why: 'Takes orders.',
      },
    ],
  };

  it('makes round 1 with its parts and what they do not cover, and a look follows', async () => {
    replies = [plan];
    expect(await run(PLAN_PART)).toMatchObject({ outcome: 'posted' });
    const a = await read();
    expect(a).toMatchObject({
      round: 1,
      every: 'week',
      plannedAt: iso(now),
      lastAt: null,
      uncovered: [{ repo: 'shop', folder: 'src', files: 1 }],
    });
    expect(a.parts).toMatchObject([{ n: 1, name: 'Orders' }]);
    expect(calls).toHaveLength(1);
    expect(calls[0].timeoutMs).toBe(AUDIT_TIMEOUT_MS);
    expect(AUDIT_TIMEOUT_MS).toBe(15 * 60_000);
    expect(store.runs('p1')[0]).toMatchObject({
      itemId: planKey,
      kind: 'auditor',
      outcome: 'posted',
      audit: { part: null, found: 0, gone: 0 },
    });
    expect((await look())?.itemId).toBe(auditKey(1));
  });

  it('keeps what a person set while it ran', async () => {
    await save({ parts: [part(1, { name: 'Orders' })] });
    replies = [
      async (o: Call) => {
        expect(o.prompt).toContain('The plan before this one');
        await audits.change('p1', (a) => ({
          ...a,
          every: 'month',
          parts: a.parts.map((p) => ({ ...p, byPerson: 'low' })),
        }));
        return plan;
      },
    ];
    await run(PLAN_PART);
    expect(await read()).toMatchObject({
      round: 3,
      every: 'month',
      parts: [{ n: 1, byPerson: 'low' }],
    });
  });

  it('does without the uncovered code when it cannot be listed, with a note', async () => {
    replies = [
      () => {
        (client as CountingGit).broken = (_cwd, args) => args[0] === 'ls-tree';
        return plan;
      },
    ];
    expect((await run(PLAN_PART)).outcome).toBe('posted');
    const a = await read();
    expect(a.uncovered).toEqual([]);
    expect(a.parts).toHaveLength(1);
    expect(store.runs('p1')[0].notes).toEqual([
      'The code that no part covers could not be listed',
    ]);
  });

  it('gives the listing of what is not covered the stop signal', async () => {
    const real = client.run.bind(client);
    const signals: unknown[] = [];
    client.run = (cwd, args, opts) => {
      if (args[0] === 'ls-tree') signals.push(opts?.signal);
      return real(cwd, args, opts);
    };
    replies = [
      () => {
        signals.length = 0;
        return plan;
      },
    ];
    await run(PLAN_PART);
    expect(signals).toEqual([stop.signal]);
  });

  it('takes a plan that was only said', async () => {
    replies = [
      (o: Call) => {
        o.onLine?.(
          JSON.stringify({
            type: 'text',
            part: { type: 'text', text: JSON.stringify(plan) },
          }),
        );
        return undefined;
      },
    ];
    expect((await run(PLAN_PART)).outcome).toBe('posted');
    expect((await read()).parts).toHaveLength(1);
  });

  it('keeps the parts of a repository that could not be read, and says so', async () => {
    const nowhere = path.join(data, 'nowhere');
    repos = [
      { name: 'My web', path: nowhere },
      { name: 'shop', path: repo },
      { name: 'new', path: nowhere },
    ];
    const web = part(2, {
      repo: 'My-web',
      byPerson: 'high',
      look: await looked(),
    });
    await save({ parts: [part(1), web, part(3, { repo: 'left' })] });
    replies = [plan];
    await run(PLAN_PART);
    const { parts } = await read();
    expect(parts.map((p) => p.repo)).toEqual(['shop', 'My-web']);
    expect(parts[1]).toEqual(web);
    expect(store.runs('p1')[0].notes.at(-1)).toBe(
      'The parts of My web were kept as they were: it could not be read',
    );
  });

  it('is not made again and again when the last look is dated far ahead', async () => {
    const ahead = iso(now + 300 * DAY);
    await save({
      parts: [part(1, { folders: ['src/orders'], leftOut: true })],
      plannedAt: ahead,
      lastAt: ahead,
    });
    expect((await look())?.itemId).toBe(planKey);
    // Its only part is one a person left out: nothing to look at.
    replies = [plan];
    await run(PLAN_PART);
    now += 60_000;
    expect(await look()).toBeNull();
    expect((await read()).lastAt).toBe(iso(now));
    now += 60_000;
    expect(await look()).toBeNull();
  });

  it('is followed by a look when the last one is dated ahead', async () => {
    for (const ahead of [5 * 3_600_000, 300 * DAY]) {
      await save({ parts: [part(1)], lastAt: iso(now + ahead) });
      replies = [plan, report()];
      await run(PLAN_PART);
      expect((await look())?.itemId).toBe(auditKey(1));
      now += 60_000;
      await run(1);
      expect((await read()).lastAt).toBe(iso(now));
      expect(await look()).toBeNull();
    }
  });

  it('waits its time when the plan itself is dated far ahead', async () => {
    await save({ parts: [part(1)], plannedAt: iso(now + 300 * DAY) });
    expect((await look())?.itemId).toBe(auditKey(1));
    replies = [report()];
    await run(1);
    expect(await read()).toMatchObject({
      plannedAt: iso(now),
      lastAt: iso(now),
    });
    now += 60_000;
    expect(await look()).toBeNull();
    now += 7 * DAY;
    expect((await look())?.itemId).toBe(planKey);
  });

  it('waits a day after it failed twice', async () => {
    replies = [{ parts: [] }, { parts: [] }];
    expect(await run(PLAN_PART)).toMatchObject({
      outcome: 'failed',
      kind: 'item',
    });
    expect((await read()).lastAt).toBeNull();
    expect(await run(PLAN_PART)).toMatchObject({ kind: 'item' });
    const a = await read();
    expect(a).toMatchObject({ lastAt: iso(now), plannedAt: null, round: 0 });
    expect(await look()).toBeNull();
    now += DAY;
    expect((await look())?.itemId).toBe(planKey);
  });

  it('asks no agent when no repository can be read', async () => {
    repos = [{ name: 'shop', path: path.join(data, 'nowhere') }];
    expect(await run(PLAN_PART)).toMatchObject({
      outcome: 'failed',
      kind: 'repository',
    });
    expect(calls).toEqual([]);
  });
});

describe('a look at one part', () => {
  it('keeps new findings that stand, and what it rested on', async () => {
    await save({ parts: [part(1, { failures: 1 })] });
    replies = [
      report({
        findings: [
          told({ page: 'wiki/users.md' }),
          told({ line: 20, title: 'Turned down' }),
        ],
        pages: ['brain/wiki/orders.md'],
      }),
      stands(true, false),
    ];
    expect(await run(1)).toMatchObject({ outcome: 'posted' });
    const a = await read();
    expect(a.lastAt).toBe(iso(now));
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({
      title: 'ZEBRAFISH orders are open',
      state: 'open',
      foundAt: iso(now),
      seenAt: iso(now),
      page: 'wiki/users.md',
    });
    expect(a.findings[0].id).toMatch(/^id-\d+$/);
    expect(a.parts[0].failures).toBeUndefined();
    expect(a.parts[0].look).toEqual({
      at: iso(now),
      round: 2,
      trees: await treesOf(client, repo, head(), ['src/orders']),
      pages: await pageMarks(brain, ['wiki/orders.md', 'wiki/users.md']),
      more: false,
    });
    expect(calls).toHaveLength(2);
    expect(calls.map((c) => c.timeoutMs)).toEqual([
      AUDIT_TIMEOUT_MS,
      AUDIT_TIMEOUT_MS,
    ]);
    expect(calls[1].prompt).toContain('Turned down');
  });

  it('takes a look and a second read that were only said', async () => {
    await save({ parts: [part(1)] });
    const says = (r: object) => (o: Call) => {
      o.onLine?.(
        JSON.stringify({
          type: 'text',
          part: { type: 'text', text: JSON.stringify(r) },
        }),
      );
      return undefined;
    };
    replies = [says(report({ findings: [told()] })), says(stands(true))];
    expect((await run(1)).outcome).toBe('posted');
    expect((await read()).findings).toHaveLength(1);
  });

  it('gives each finding an id of its own', async () => {
    await save({ parts: [part(1)] });
    replies = [
      report({ findings: [told(), told({ line: 20 })] }),
      stands(true, true),
    ];
    await run(1);
    const found = (await read()).findings.map((f) => f.id);
    expect(new Set(found).size).toBe(2);
  });

  it('asks no second read without new findings', async () => {
    await save({ parts: [part(1)], findings: [finding('f1')] });
    replies = [
      report({
        findings: [told({ line: 11, page: 'wiki/users.md' })],
      }),
    ];
    expect((await run(1)).outcome).toBe('posted');
    expect(calls).toHaveLength(1);
    expect((await read()).findings).toMatchObject([
      {
        id: 'f1',
        line: 10,
        seenAt: iso(now),
        foundAt: iso(now - 10 * DAY),
      },
    ]);
    expect(store.runs('p1')[0].notes).toEqual([
      '1 finding was taken for one that is already known',
    ]);
  });

  it('keeps no finding in the run’s record', async () => {
    await save({ parts: [part(1)], findings: [finding('f1')] });
    replies = [
      report({
        findings: [told()],
        known: [{ id: 'f1', still: false, why: 'ZEBRAFISH is checked now.' }],
      }),
      stands(true),
    ];
    await run(1);
    expect((await read()).findings).toHaveLength(2);
    expect(store.runs('p1')[0]).toMatchObject({
      itemTitle: 'Part 1',
      audit: { part: 'Part 1', found: 1, gone: 1 },
      report: null,
      comment: null,
      notes: [],
    });
    const kept = fs.readFileSync(path.join(data, 'bots.json'), 'utf8');
    expect(kept).toContain('Part 1');
    expect(kept).not.toContain('ZEBRAFISH');
  });

  it('closes what is gone, opens what no longer fits, and leaves what nothing was said of', async () => {
    await save({
      parts: [part(1)],
      findings: [
        finding('gone'),
        finding('unfit', { line: 20, ...fine(null) }),
        finding('fits', { line: 30, ...fine(null) }),
        finding('silent', { line: 38 }),
      ],
    });
    replies = [
      report({
        known: [
          { id: 'gone', still: false, why: 'The owner is checked.' },
          { id: 'unfit', still: true, fits: false, why: 'It takes names now.' },
          { id: 'fits', still: true, fits: true },
        ],
      }),
    ];
    await run(1);
    const [gone, unfit, fits, silent] = (await read()).findings;
    expect(gone).toMatchObject({
      state: 'gone',
      gone: { why: 'The owner is checked.', at: iso(now) },
    });
    expect(unfit).toMatchObject({
      state: 'open',
      reopened: 'It takes names now.',
      seenAt: iso(now),
    });
    expect(fits).toMatchObject({ state: 'fine', seenAt: iso(now) });
    expect(silent).toEqual(finding('silent', { line: 38 }));
  });

  it('is asked only about the findings of this part, told what stands elsewhere, and given the folders left out beneath it', async () => {
    await save({
      parts: [
        part(1, { folders: ['src'] }),
        part(2, { folders: ['src/users'], leftOut: true }),
        part(3, { folders: ['docs'], leftOut: true }),
      ],
      findings: [
        finding('mine'),
        finding('old', { line: 30, state: 'gone' }),
        finding('theirs', { file: 'src/users/b.ts' }),
        finding('fine there', { file: 'docs/a.md', ...fine(null) }),
      ],
    });
    replies = [report()];
    await run(1);
    const { prompt } = calls[0];
    expect(prompt).toContain('"id": "mine"');
    expect(prompt).not.toContain('"id": "old"');
    expect(prompt).not.toContain('"id": "theirs"');
    const elsewhere = prompt.split('known elsewhere')[1].split('```')[1];
    expect(elsewhere).toContain('"title": "Finding theirs"');
    expect(elsewhere).toContain('"title": "Finding fine there"');
    expect(elsewhere).not.toContain('Finding mine');
    expect(prompt).not.toContain('Finding old');
    expect(prompt).not.toContain('It is public.');
    expect(prompt).toContain('"repos/shop/src/users"');
    expect(prompt).not.toContain('repos/shop/docs');
  });

  it('keeps no double of an open finding of another part, and leaves that one as it is', async () => {
    const theirs = finding('theirs', { file: 'src/users/b.ts' });
    await save({
      parts: [part(1), part(2, { folders: ['src/users'], leftOut: true })],
      findings: [theirs],
    });
    replies = [
      report({
        findings: [
          told({ file: 'src/users/b.ts', line: 9 }),
          told({ file: 'src/users/b.ts', line: 13 }),
        ],
      }),
    ];
    await run(1);
    expect(calls).toHaveLength(1);
    expect((await read()).findings).toEqual([theirs]);
    expect(store.runs('p1')[0].notes).toEqual([
      '2 findings were taken for ones that are already known',
    ]);
  });

  it('keeps a finding near a fine one of another part', async () => {
    await save({
      parts: [part(1), part(2, { folders: ['src/users'] })],
      findings: [finding('theirs', { file: 'src/users/b.ts', ...fine(null) })],
    });
    replies = [
      report({ findings: [told({ file: 'src/users/b.ts', line: 11 })] }),
      stands(true),
    ];
    await run(1);
    expect((await read()).findings.map((f) => f.state)).toEqual([
      'fine',
      'open',
    ]);
  });

  it('is asked about what stands in a file no part covers', async () => {
    await save({
      parts: [
        part(1),
        part(2, { folders: ['src/users'], leftOut: true }),
        part(3, { repo: 'web', folders: ['src'] }),
      ],
      findings: [
        finding('root', { file: 'Dockerfile' }),
        finding('left out', { file: 'src/users/b.ts' }),
        finding('elsewhere', { repo: 'web', file: 'Dockerfile' }),
      ],
    });
    replies = [
      report({ known: [{ id: 'root', still: false, why: 'It is closed.' }] }),
    ];
    await run(1);
    expect(calls[0].prompt).toContain('"id": "root"');
    expect(calls[0].prompt).not.toContain('"id": "left out"');
    expect(calls[0].prompt).not.toContain('"id": "elsewhere"');
    expect((await read()).findings.map((f) => f.state)).toEqual([
      'gone',
      'open',
      'open',
    ]);
  });

  it('keeps the line where a known finding is now', async () => {
    await save({
      parts: [part(1)],
      findings: [
        finding('moved'),
        finding('unfit', { line: 20, ...fine(null) }),
        finding('bad', { line: 30 }),
      ],
    });
    replies = [
      report({
        known: [
          { id: 'moved', still: true, line: 14 },
          { id: 'unfit', still: true, fits: false, why: 'No.', line: 22 },
          { id: 'bad', still: true, line: 4000 },
        ],
      }),
    ];
    await run(1);
    expect((await read()).findings.map((f) => f.line)).toEqual([14, 22, 30]);
  });

  it('keeps a decision from the agent whose finding a person opened again', async () => {
    for (const n of ['old', 'other'])
      fs.writeFileSync(
        path.join(brain, 'wiki', `decision-${n}.md`),
        `# Orders are open on purpose (${n})\n`,
      );
    await save({
      parts: [part(1), part(2, { folders: ['src/users'] })],
      findings: [
        finding('again', {
          ...fine('wiki/decision-old.md'),
          state: 'open',
          reopened: 'Opened again by you.',
        }),
        finding('fine', { line: 20, ...fine('wiki/decision-other.md') }),
      ],
    });
    // Also in the look at another part, which is told of the finding.
    for (const n of [1, 2]) {
      let pages: string[] = [];
      replies = [
        (o) => {
          pages = fs.readdirSync(path.join(o.work, 'brain', 'wiki'));
          return report({
            known: n === 1 ? [{ id: 'again', still: true, fits: true }] : [],
          });
        },
      ];
      expect((await run(n)).outcome).toBe('posted');
      expect(pages).toContain('decision-other.md');
      expect(pages).not.toContain('decision-old.md');
    }
    expect(calls[0].prompt).toContain('"openedAgain": true');
    expect(calls[0].prompt.match(/"openedAgain": true/g)).toHaveLength(1);
    expect(calls[0].prompt).toMatch(
      /`openedAgain`.*does not close it: only the code does/,
    );
    expect(calls[1].prompt).not.toContain('openedAgain');
    expect((await read()).findings[0]).toMatchObject({
      state: 'open',
      reopened: 'Opened again by you.',
    });
    // The page itself is the person's to take out.
    expect(fs.existsSync(path.join(brain, 'wiki', 'decision-old.md'))).toBe(
      true,
    );
  });

  it('rests on the page of a finding the second read turned down', async () => {
    await save({ parts: [part(1)] });
    replies = [
      report({ findings: [told({ page: 'wiki/users.md' })] }),
      stands(false),
    ];
    await run(1);
    expect((await partOne()).look?.pages).toEqual(
      await pageMarks(brain, ['wiki/users.md']),
    );
  });

  it('leaves nothing in the out folder, however it ends', async () => {
    const out = () => fs.readdirSync(calls.at(-1)!.out);
    const good = () => [report({ findings: [told()] }), stands(true)];
    const stopped = (o: Call) => {
      fs.writeFileSync(path.join(o.out, 'report.json'), 'ZEBRAFISH');
      stop.abort();
      throw new BotCallFailed('stopped');
    };
    for (const [said, outcome] of [
      [good(), 'posted'],
      [[{ rubbish: 'ZEBRAFISH' }], 'failed'],
      [[report({ findings: [told()] }), stopped], 'stopped'],
    ] as [Reply[], string][]) {
      await save({ parts: [part(1)] });
      replies = said;
      expect((await run(1)).outcome).toBe(outcome);
      expect(out()).toEqual([]);
    }
    stop = new AbortController();
    replies = [{ parts: [] }];
    await run(PLAN_PART);
    expect(out()).toEqual([]);
  });

  it('comes back once in a round for more', async () => {
    await save({ parts: [part(1)] });
    replies = [report({ more: true }), report({ more: true })];
    await run(1);
    let p = await partOne();
    expect(p.look?.more).toBe(true);
    expect(p.againIn).toBeUndefined();
    expect((await look({ byHand: true }))?.itemId).toBe(auditKey(1));
    await run(1);
    p = await partOne();
    expect(p.againIn).toBe(2);
    expect((await look({ byHand: true }))?.itemId).toBe(planKey);
  });

  it('keeps what a person did while it ran', async () => {
    await save({
      parts: [part(1)],
      findings: [
        finding('answered'),
        finding('removed', { line: 20 }),
        finding('again', { line: 30, ...fine(null) }),
      ],
    });
    const later = { reason: 'Another reason.', decision: null, at: iso(now) };
    replies = [
      async () => {
        await audits.change('p1', (a) => ({
          ...a,
          every: 'day',
          parts: a.parts.map((p) => ({
            ...p,
            byPerson: 'high',
            leftOut: true,
          })),
          findings: a.findings
            .filter((f) => f.id !== 'removed')
            .map((f) => ({ ...f, state: 'fine', fine: later })),
        }));
        return report({
          findings: [told({ line: 2 })],
          known: [
            { id: 'answered', still: false, why: 'Gone.' },
            { id: 'removed', still: true },
            { id: 'again', still: true, fits: false, why: 'No.' },
          ],
        });
      },
      stands(true),
    ];
    await run(1);
    const a = await read();
    expect(a.every).toBe('day');
    expect(a.parts[0]).toMatchObject({
      byPerson: 'high',
      leftOut: true,
      look: { round: 2 },
    });
    expect(a.findings.map((f) => [f.id, f.state])).toEqual([
      ['answered', 'fine'],
      ['again', 'fine'],
      [expect.stringMatching(/^id-/), 'open'],
    ]);
    expect(a.findings[1].fine).toEqual(later);
    // Said to be gone, but a person had called it fine.
    expect(store.runs('p1')[0].audit).toEqual({
      part: 'Part 1',
      found: 1,
      gone: 0,
    });
  });

  it('sees a change made during the run next time', async () => {
    await save({ parts: [part(1), part(2, { folders: ['src/users'] })] });
    replies = [
      () => {
        fs.writeFileSync(path.join(brain, 'wiki', 'orders.md'), 'new\n');
        return report({ pages: ['wiki/orders.md'] });
      },
      () => {
        put('src/users/b.ts', 'new\n');
        return report();
      },
    ];
    await run(1);
    await run(2);
    const marks = (await read()).parts.map((p) => p.look!);
    expect(marks[0].pages).not.toEqual(
      await pageMarks(brain, ['wiki/orders.md']),
    );
    expect(marks[1].trees).not.toEqual(
      await treesOf(client, repo, head(), ['src/users']),
    );
  });

  it('knows a page by its own name, however the agent wrote it', async () => {
    await save({ parts: [part(1)] });
    replies = [report({ pages: ['wiki//orders.md'] })];
    await run(1);
    expect((await partOne()).look?.pages).toEqual(
      await pageMarks(brain, ['wiki/orders.md']),
    );
  });

  it('does not rest on the index, which every change of the brain changes', async () => {
    await save({ parts: [part(1)] });
    for (const name of ['index.md', 'brain/index.md', 'INDEX.md']) {
      replies = [
        report({
          findings: [told({ page: name })],
          pages: [name, 'wiki/orders.md'],
        }),
        stands(false),
      ];
      await run(1);
      expect(Object.keys((await partOne()).look!.pages)).toEqual([
        'wiki/orders.md',
      ]);
    }
    replies = [
      report({ findings: [told({ page: 'index.md' })] }),
      stands(true),
    ];
    await run(1);
    expect((await partOne()).look?.pages).toEqual({});
  });

  it('says so when the brain has no pages', async () => {
    fs.rmSync(path.join(brain, 'wiki'), { recursive: true });
    await save({ parts: [part(1)] });
    replies = [report()];
    await run(1);
    expect(store.runs('p1')[0].notes).toEqual([
      'The brain has no pages, so only general checks were done',
    ]);
  });

  it('writes nothing when it is stopped during a call, the first or the second', async () => {
    await save({ parts: [part(1)] });
    const before = fs.readFileSync(file());
    const stopped = () => {
      stop.abort();
      throw new BotCallFailed('stopped');
    };
    for (const said of [[stopped], [report({ findings: [told()] }), stopped]]) {
      stop = new AbortController();
      replies = said;
      expect((await run(1)).outcome).toBe('stopped');
      expect(fs.readFileSync(file()).equals(before)).toBe(true);
    }
    // One that ended well just as it was stopped.
    stop = new AbortController();
    replies = [
      () => {
        stop.abort();
        return report();
      },
    ];
    expect((await run(1)).outcome).toBe('stopped');
    expect(fs.readFileSync(file()).equals(before)).toBe(true);
  });

  it('passes the part over after two failures of this round, whatever failed before', async () => {
    await save({ parts: [part(1)] });
    await store.itemFailed('p1', auditKey(1));
    await store.itemFailed('p1', auditKey(1));
    replies = [{ nothing: true }, report({ findings: [told()] }), { no: 1 }];
    expect(await run(1)).toMatchObject({ outcome: 'failed', kind: 'item' });
    let p = await partOne();
    expect(p.failures).toBe(1);
    expect(p.passed).toBeUndefined();
    expect((await read()).lastAt).toBe(iso(now - 10 * DAY));
    // A second read that cannot be used is a failure too, and keeps nothing.
    expect(await run(1)).toMatchObject({ outcome: 'failed', kind: 'item' });
    p = await partOne();
    expect(p.passed).toEqual({ round: 2, why: 'failed' });
    expect((await read()).lastAt).toBe(iso(now));
    expect(p.look).toBeUndefined();
    expect((await read()).findings).toEqual([]);
    expect(JSON.stringify(store.runs('p1'))).not.toContain('ZEBRAFISH');
  });

  it('passes the part over without an agent when its repository or folders are not there', async () => {
    const other = makeRepo('other');
    for (const [p, there] of [
      [part(1), [{ name: 'other', path: other }]],
      [part(1, { folders: ['none'] }), repos],
    ] as const) {
      repos = [...there];
      await save({ parts: [p] });
      expect(await run(1)).toMatchObject({ outcome: 'posted', noAgent: true });
      expect((await partOne()).passed).toEqual({ round: 2, why: 'missing' });
      expect((await read()).lastAt).toBe(iso(now - 10 * DAY));
      expect(store.runs('p1')[0].notes.at(-1)).toBe(
        'This part was passed over: its code could not be read on this computer',
      );
    }
    expect(calls).toEqual([]);
  });

  it('waits a moment for a part whose code git could not read, and passes it over the second time', async () => {
    repos = [{ name: 'shop', path: path.join(data, 'nowhere') }];
    await save({ parts: [part(1)] });
    expect(await run(1)).toMatchObject({ outcome: 'posted', noAgent: true });
    expect((await partOne()).passed).toBeUndefined();
    expect((await read()).lastAt).toBe(iso(now));
    expect(store.runs('p1')[0].notes.at(-1)).toBe(
      'The code of this part could not be read on this computer. It is tried once more, and then passed over for this round',
    );
    await run(1);
    expect((await partOne()).passed).toEqual({ round: 2, why: 'missing' });
    expect(calls).toEqual([]);
  });

  it('a call that goes quiet is the part’s failure, as one that ran out of time', async () => {
    await save({ parts: [part(1)] });
    const quiet = () => {
      throw new BotWentQuiet('Claude Code');
    };
    replies = [quiet];
    expect(await run(1)).toMatchObject({
      outcome: 'failed',
      kind: 'item',
      reason: expect.stringContaining('Claude Code went quiet'),
    });
    expect((await partOne()).failures).toBe(1);
    // The second read too.
    replies = [report({ findings: [told()] }), quiet];
    expect(await run(1)).toMatchObject({ outcome: 'failed', kind: 'item' });
    expect((await partOne()).passed).toEqual({ round: 2, why: 'failed' });
  });

  it('keeps no new finding under a folder that was left out', async () => {
    await save({
      parts: [
        part(1, { folders: ['src'] }),
        part(2, { folders: ['src/users'], leftOut: true }),
      ],
    });
    replies = [
      report({
        findings: [
          told({ file: 'src/users/b.ts' }),
          told({ file: 'src/orders/a.ts' }),
        ],
      }),
      stands(true),
    ];
    await run(1);
    expect((await read()).findings.map((f) => f.file)).toEqual([
      'src/orders/a.ts',
    ]);
    expect(store.runs('p1')[0].notes).toContain(
      '1 line was left out: it pointed at something that is not there, or at a part that is left out',
    );
  });

  it('is no run for a part that is gone or left out by now', async () => {
    await save({ parts: [part(1, { leftOut: true })] });
    for (const n of [1, 2])
      expect(await run(n)).toEqual({ outcome: 'lost-claim', runId: null });
    expect(calls).toEqual([]);
    expect(store.runs('p1')).toEqual([]);
  });
});
