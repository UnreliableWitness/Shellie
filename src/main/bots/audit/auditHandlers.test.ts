import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  auditKey,
  emptyAudit,
  type Audit,
  type AuditPart,
  type Finding,
} from '../../../shared/botAudit';
import {
  botGrant,
  botSeen,
  botsOf,
  defaultBotsAll,
  parseBotPage,
  type BotsAll,
  type BotsSettings,
} from '../../../shared/bots';
import { NO_PAST } from '../../../shared/botPast';
import { BOT_REFUSALS } from '../../../shared/botView';
import { dayKey } from '../../../shared/time';
import type { Connection } from '../../../shared/types';
import { GitClient } from '../../services/GitClient';
import { cleanupTempRepos, git, makeRepo } from '../../test-helpers/gitRepo';
import type { AskCall } from '../ask/askBot';
import { createDraftStore } from '../ask/draftStore';
import { createBotHandlers, type BotHandlerDeps } from '../botHandlers';
import { BotStore, type BotRun } from '../BotStore';
import type { Bots } from '../startBots';
import { createAuditStore } from './AuditStore';

const P = 'c1';
const ID = 'security-auditor';
const MODEL = 'claude-code:haiku';
const NOW = new Date(2026, 11, 28, 10).getTime();
const AT = new Date(NOW).toISOString();
const DAY = dayKey(new Date(NOW));

let brain: string | null;
let data: string;
let store: BotStore;
let sent: string[];
let changed: number;

/** One person's computer: its own settings, runs and audit; the brain is the one they share. */
function computer(installId: string, user: string) {
  const root = path.join(data, installId, 'bots');
  const audits = createAuditStore(root);
  let all: BotsAll = defaultBotsAll();
  const pressed: string[] = [];
  const tried: string[] = [];
  const asked: Parameters<AskCall>[0][] = [];
  /** The tracker, as far as making an item goes. */
  const tracker = {
    made: [] as [string, Record<string, unknown>][],
    isPublic: false as boolean | null,
    repos: null as string[] | null,
    onCreate: async () => undefined as unknown,
    /** Waited for by both questions that come before an item is made. */
    onAsk: async (_what: 'types' | 'public') => undefined as unknown,
  };
  /** The run that goes on, if any. */
  const live = { run: null as ReturnType<Bots['running']> };
  const bots = {
    audits,
    startable: async () => [
      {
        botId: 'implementer',
        name: 'Implementer',
        kind: 'implementer',
        practising: false,
        why: null,
      },
    ],
    status: () => ({ wait: 'nothing-new', broken: [] }),
    running: () => live.run,
    secondHold: () => null,
    holdOfBot: () => ({ hold: null, reason: null }),
    dropBot: async () => undefined,
    lookNow: async () => undefined,
    waits: () => false,
    past: { view: async () => NO_PAST },
    busy: () => false,
    alone: (_p: string, _a: AbortController, fn: () => Promise<unknown>) =>
      fn(),
    askCall: () => async (o: Parameters<AskCall>[0]) => void asked.push(o),
    auditNow: async (project: string) => {
      pressed.push(project);
      return { ok: true };
    },
    tryItem: async (_p: string, botId: string) => {
      tried.push(botId);
      return { outcome: 'tried', runId: 'r' };
    },
  } as unknown as Bots;
  const deps: BotHandlerDeps = {
    store,
    settings: {
      get: () => ({ bots: all }),
      updateBotsOf: async (id, fn) => {
        all = { projects: { ...all.projects, [id]: fn(botsOf(all, id)) } };
      },
    },
    bots: () => bots,
    drafts: createDraftStore(root),
    botsDir: root,
    git: new GitClient(),
    installId,
    connection: (id) =>
      id === P
        ? ({
            id: P,
            name: 'Fenix',
            organizationUrl: 'https://dev.azure.com/acme',
            project: 'Shellie',
            user,
          } as Connection)
        : null,
    tracker: () =>
      ({
        items: {
          types: async () => {
            await tracker.onAsk('types');
            return ['Epic', 'Issue', 'Task', 'Test Case'].map((name) => ({
              name,
            }));
          },
          newIn: async () => tracker.repos,
          fields: async (place: string, type: string) => [
            { id: 'Custom.Kind', name: `${place} ${type}`, required: true },
          ],
          create: async (place: string, o: Record<string, unknown>) => {
            await tracker.onCreate();
            tracker.made.push([place, o]);
            return { id: 40 + tracker.made.length, place: o.repo ?? place };
          },
          link: (k: { place: string; id: number }) =>
            `https://tracker/${k.place}/${k.id}`,
        },
        marks: {},
        repos: {
          isPublic: async () => {
            await tracker.onAsk('public');
            return tracker.isPublic;
          },
        },
      }) as never,
    repos: () =>
      [{ id: 'r1', name: 'web', path: '/code/web', connectionId: P }] as never,
    brainOf: () =>
      brain ? { id: 'b1', name: 'Fenix', dir: brain, shared: true } : null,
    usage: () => ({ day: DAY, tokens: 0, eur: 0 }),
    testModel: async () => null,
    afterBrainCommit: (id) => sent.push(id),
    changed: () => (changed += 1),
    progress: () => undefined,
    now: () => NOW,
  };
  return {
    h: createBotHandlers(deps).handlers,
    /** The same before the bots have started. */
    early: createBotHandlers({ ...deps, bots: () => null }).handlers,
    audits,
    file: path.join(root, P, 'audit.json'),
    live,
    tracker,
    pressed,
    tried,
    asked,
    settings: () => botsOf(all, P),
    set: (s: Partial<BotsSettings>) => {
      all = { projects: { [P]: { ...botsOf(all, P), ...s } } };
    },
    put: (over: Partial<Audit>) =>
      audits.change(P, () => ({ ...emptyAudit(), ...over })),
    finding: async (id = 'f1') =>
      (await audits.read(P)).findings.find((f) => f.id === id),
  };
}

const page = () => {
  const p = parseBotPage(ID, git(brain!, 'show', `HEAD:bots/${ID}.md`));
  if (!p.ok) throw new Error('the page cannot be read');
  return p.bot;
};
const commits = () =>
  git(brain!, 'log', '--format=%s').trim().split('\n').filter(Boolean);

const part = (n: number, over: Partial<AuditPart> = {}): AuditPart => ({
  n,
  name: `Part ${n}`,
  repo: 'web',
  weight: 'normal',
  why: 'Lets people in.',
  folders: [`src/p${n}`],
  ...over,
});
const finding = (over: Partial<Finding> = {}): Finding => ({
  id: 'f1',
  title: 'Everyone can read an order',
  severity: 'high',
  repo: 'web',
  file: 'src/p1/orders.ts',
  line: 12,
  wrong: 'Change the number in the address to see another order.',
  fix: 'Check who asks.',
  state: 'open',
  foundAt: AT,
  seenAt: AT,
  ...over,
});
/** A run at part 1, as this computer keeps it. */
const partRun = (over: Partial<BotRun> = {}): BotRun => ({
  id: 'r1',
  botId: ID,
  kind: 'auditor',
  itemId: auditKey(1),
  itemTitle: 'Zebrafish',
  startedAt: AT,
  endedAt: AT,
  outcome: 'posted',
  reason: null,
  sessionId: null,
  model: MODEL,
  tokens: null,
  eur: null,
  report: null,
  comment: null,
  notes: [],
  read: [],
  posted: true,
  feedback: null,
  ...over,
});
const look = (round: number) => ({
  at: AT,
  round,
  trees: {},
  pages: {},
  more: false,
});

let robin: ReturnType<typeof computer>;
let kim: ReturnType<typeof computer>;

beforeEach(async () => {
  brain = makeRepo('brain');
  data = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), 'shellie-audithandlers-')),
  );
  store = new BotStore(data);
  await store.load();
  sent = [];
  changed = 0;
  robin = computer('install-robin', 'Robin');
  kim = computer('install-kim', 'Kim');
  await robin.h['bot:add'](P, ID);
});
afterEach(() => {
  cleanupTempRepos();
  fs.rmSync(data, { recursive: true, force: true, maxRetries: 10 });
});

describe('adding the Security auditor', () => {
  it('names this computer on its page, and it does not practise', () => {
    expect(page().runner).toEqual({
      installId: 'install-robin',
      name: 'Robin',
    });
    expect(page().shadow).toBeUndefined();
  });

  it('is never made to practise, nor live', async () => {
    for (const shadow of [true, false])
      await expect(robin.h['bot:shadow'](P, ID, shadow)).rejects.toThrow(
        BOT_REFUSALS.noPractice,
      );
    expect(page().shadow).toBeUndefined();
  });

  it('removed and added again, it goes on with what it had', async () => {
    await robin.put({ parts: [part(1)], findings: [finding()] });
    await robin.h['bot:remove'](P, ID);
    expect(fs.existsSync(robin.file)).toBe(true);
    await robin.h['bot:add'](P, ID);
    expect(await robin.h['bot:audit'](P, ID)).toMatchObject({
      here: true,
      findings: [{ id: 'f1' }],
    });
  });
});

describe('the audit', () => {
  it('is empty before the first plan', async () => {
    expect(await robin.h['bot:audit'](P, ID)).toEqual({
      here: true,
      unreadable: false,
      every: 'week',
      nextAt: NOW,
      round: 0,
      planned: false,
      looked: 0,
      parts: [],
      uncovered: [],
      findings: [],
    });
  });

  it('counts the parts of this round, and the open findings of each', async () => {
    const uncovered = [{ repo: 'web', folder: 'docs', files: 3 }];
    await robin.put({
      every: 'day',
      round: 2,
      plannedAt: new Date(2026, 11, 1).toISOString(),
      lastAt: AT,
      parts: [part(1, { look: look(2) }), part(2, { look: look(1) }), part(3)],
      uncovered,
      findings: [
        finding(),
        finding({ id: 'f2', state: 'fine' }),
        finding({ id: 'f3', file: 'src/p2/a.ts' }),
        finding({ id: 'f4', file: 'elsewhere.ts' }),
      ],
    });
    const v = await robin.h['bot:audit'](P, ID);
    expect(v).toMatchObject({
      every: 'day',
      round: 2,
      planned: true,
      looked: 1,
      nextAt: new Date(2026, 11, 29).getTime(),
      parts: [
        { n: 1, open: 1 },
        { n: 2, open: 1 },
        { n: 3, open: 0 },
      ],
      uncovered,
    });
    expect('findings' in v && v.findings.map((f) => f.id)).toEqual([
      'f1',
      'f2',
      'f3',
      'f4',
    ]);
  });

  it('does not count a part that was looked at and then left out', async () => {
    await robin.put({
      round: 2,
      parts: [
        part(1, { look: look(2) }),
        part(2, { look: look(2), leftOut: true }),
      ],
    });
    expect(await robin.h['bot:audit'](P, ID)).toMatchObject({ looked: 1 });
  });

  it('says so when its file cannot be read, on its card’s count too', async () => {
    fs.mkdirSync(path.dirname(robin.file), { recursive: true });
    fs.writeFileSync(robin.file, 'broken');
    expect(await robin.h['bot:audit'](P, ID)).toEqual({
      here: true,
      unreadable: true,
    });
    expect((await robin.h['bot:get'](P)).audit).toEqual({
      botId: ID,
      open: 0,
      unreadable: true,
    });
    await expect(
      robin.h['bot:auditSet'](P, ID, { every: 'day' }),
    ).rejects.toThrow('Shellie cannot read');
    expect(fs.readFileSync(robin.file, 'utf8')).toBe('broken');
  });

  it('is of the Security auditor alone', async () => {
    await robin.h['bot:add'](P);
    await expect(robin.h['bot:audit'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.notAuditor,
    );
    await expect(robin.h['bot:audit'](P, 'nope')).rejects.toThrow(
      BOT_REFUSALS.gone,
    );
    await expect(robin.early['bot:audit'](P, ID)).rejects.toThrow(
      BOT_REFUSALS.notStarted,
    );
  });

  it('is asked for now', async () => {
    expect(await robin.h['bot:auditNow'](P, ID)).toEqual({ ok: true });
    expect(robin.pressed).toEqual([P]);
  });
});

describe('what the views carry', () => {
  it('a count, and no word of a finding or of why a part matters', async () => {
    await robin.put({
      parts: [part(1, { name: 'Zebrafish', why: 'Quokka' })],
      findings: [finding(), finding({ id: 'f2', state: 'gone' })],
    });
    await store.start(P, partRun());
    await store.start(
      P,
      partRun({ id: 'r2', outcome: 'running', endedAt: null, posted: false }),
    );
    robin.live.run = {
      project: P,
      botId: ID,
      itemId: auditKey(1),
      repo: null,
      runId: 'r2',
    };
    const v = await robin.h['bot:get'](P);
    expect(v.audit).toEqual({ botId: ID, open: 1 });
    expect(v.bots[0].runner).toEqual({ name: 'Robin', me: true });
    const { title, wrong, fix } = finding();
    for (const secret of [title, wrong, fix, 'Quokka'])
      expect(JSON.stringify(v)).not.toContain(secret);
    // What a run was about is shown on this computer only, as of any bot's run; the part's name is nowhere else.
    expect(v.running?.itemTitle).toBe('Zebrafish');
    expect(v.runs.map((r) => r.itemTitle)).toEqual(['Zebrafish', 'Zebrafish']);
    const rest = JSON.stringify(v, (key, value: unknown) =>
      key === 'itemTitle' ? undefined : value,
    );
    expect(rest).not.toContain('Zebrafish');
  });

  it('nothing on another computer, also with an old audit on its disk', async () => {
    await kim.put({ findings: [finding()] });
    const v = await kim.h['bot:get'](P);
    expect(v.audit).toBeUndefined();
    expect(v.bots[0].runner).toEqual({ name: 'Robin', me: false });
    expect(await kim.h['bot:audit'](P, ID)).toEqual({
      here: false,
      runner: 'Robin',
    });
  });

  it('the view opens before the bots have started; other bots have no runner', async () => {
    await robin.h['bot:add'](P);
    const v = await robin.early['bot:get'](P);
    expect(v.audit).toBeUndefined();
    expect(v.bots.find((b) => b.bot.id === 'triage')).not.toHaveProperty(
      'runner',
    );
  });

  it('asks this person for its OK, and nobody else', async () => {
    for (const c of [robin, kim]) c.set({ enabled: true });
    const stateOn = async (c: typeof robin) =>
      (await c.h['bot:get'](P)).bots[0].state;
    expect(await stateOn(robin)).toBe('needs-tick');
    expect(await stateOn(kim)).toBe('elsewhere');
    kim.set({ enabled: false });
    expect(await stateOn(kim)).toBe('elsewhere');
  });
});

describe('setting the audit', () => {
  beforeEach(() => robin.put({ parts: [part(1), part(2)] }));
  const parts = async () => (await robin.audits.read(P)).parts;

  it('how often, how much a part matters, and what is left out', async () => {
    await robin.h['bot:auditSet'](P, ID, { every: 'month' });
    await robin.h['bot:auditSet'](P, ID, { part: 1, weight: 'high' });
    await robin.h['bot:auditSet'](P, ID, { part: 2, leftOut: true });
    expect((await robin.audits.read(P)).every).toBe('month');
    expect(await parts()).toEqual([
      part(1, { byPerson: 'high' }),
      part(2, { leftOut: true }),
    ]);
    expect(changed).toBeGreaterThan(0);
    await robin.h['bot:auditSet'](P, ID, { part: 2, leftOut: false });
    expect((await parts())[1]).toEqual(part(2));
  });

  it('refuses a part that is not there, and anything else', async () => {
    const before = fs.readFileSync(robin.file, 'utf8');
    for (const set of [
      { part: 9, weight: 'high' },
      { part: 9, leftOut: true },
    ] as const)
      await expect(robin.h['bot:auditSet'](P, ID, set)).rejects.toThrow(
        'That part is not in the plan any more.',
      );
    for (const set of [
      { every: 'hour' },
      { part: 1, weight: 'huge' },
      { part: 1, leftOut: 'yes' },
      { part: 1 },
      { part: 1, weight: 'low', leftOut: true },
      null,
    ])
      await expect(
        robin.h['bot:auditSet'](P, ID, set as never),
      ).rejects.toThrow('That cannot be set.');
    expect(fs.readFileSync(robin.file, 'utf8')).toBe(before);
  });
});

describe('“This is fine”', () => {
  beforeEach(() => robin.put({ parts: [part(1)], findings: [finding()] }));
  const fine = (o: {
    reason: string;
    inBrain: { title: string; text: string } | null;
  }) => robin.h['bot:auditFine'](P, ID, 'f1', o);
  const inBrain = { title: 'Orders are public', text: '## Why\n\nA demo.' };

  it('on this computer only: the reason is kept, and no commit is made', async () => {
    await robin.put({ findings: [finding({ reopened: 'Before.' })] });
    const before = commits();
    sent = [];
    await fine({ reason: '  A demo.\n', inBrain: null });
    expect(await robin.finding()).toEqual(
      finding({
        state: 'fine',
        fine: { reason: 'A demo.', decision: null, at: AT },
      }),
    );
    expect(commits()).toEqual(before);
    expect(git(brain!, 'status', '--porcelain')).toBe('');
    expect(sent).toEqual([]);
  });

  it('in the brain: one page, one commit, and the finding names it', async () => {
    const before = commits().length;
    sent = [];
    await fine({ reason: 'A demo.', inBrain });
    const rel = `wiki/decision-${DAY}-orders-are-public.md`;
    expect((await robin.finding())?.fine).toEqual({
      reason: 'A demo.',
      decision: rel,
      at: AT,
    });
    expect(commits()).toHaveLength(before + 1);
    expect(commits()[0]).toBe('Brain: decision kept');
    expect(git(brain!, 'show', `HEAD:${rel}`)).toContain(
      '# Orders are public\n\n## Why\n\nA demo.\n',
    );
    expect(sent).toEqual(['b1']);
  });

  it.each<[string, Parameters<typeof fine>[0]]>([
    ['Say in a few words why it is fine.', { reason: ' \n', inBrain: null }],
    [
      'The reason is too long: 500 characters at most.',
      { reason: 'a'.repeat(501), inBrain: null },
    ],
    [
      'The page needs a title and a text.',
      { reason: 'x', inBrain: { title: ' ', text: 'x' } },
    ],
    [
      'The page needs a title and a text.',
      { reason: 'x', inBrain: { title: 'x', text: '' } },
    ],
    [
      'The title must be one line of at most 120 characters.',
      { reason: 'x', inBrain: { title: 'a\nb', text: 'x' } },
    ],
    [
      'The title must be one line of at most 120 characters.',
      { reason: 'x', inBrain: { title: 'a'.repeat(121), text: 'x' } },
    ],
    [
      'The text is too long: 5000 characters at most.',
      { reason: 'x', inBrain: { title: 'x', text: 'a'.repeat(5001) } },
    ],
  ])('refuses: %s', async (why, o) => {
    const before = commits();
    await expect(fine(o)).rejects.toThrow(why);
    expect(await robin.finding()).toEqual(finding());
    expect(commits()).toEqual(before);
  });

  it('answers only a finding that is open', async () => {
    const before = commits();
    await robin.put({
      findings: [
        finding({ state: 'gone' }),
        finding({ id: 'f2', state: 'fine' }),
      ],
    });
    for (const id of ['f1', 'f2', 'nope'])
      await expect(
        robin.h['bot:auditFine'](P, ID, id, { reason: 'x', inBrain }),
      ).rejects.toThrow('This finding is not open any more.');
    expect(commits()).toEqual(before);
  });

  it('a brain that refuses leaves the finding open', async () => {
    await expect(
      fine({
        reason: 'A demo.',
        inBrain: { title: 'x', text: `The key is AKIA${'ABCDEFGHIJKLMNOP'}` },
      }),
    ).rejects.toThrow('This seems to hold a secret');
    expect(await robin.finding()).toEqual(finding());
    expect(fs.existsSync(path.join(brain!, 'wiki'))).toBe(false);
  });

  it('answered while the page was written: the page stays, and the person hears it', async () => {
    const read = robin.audits.read;
    // It goes right after it was seen open.
    robin.audits.read = async (project) => {
      const a = await read(project);
      await robin.put({ findings: [finding({ state: 'gone' })] });
      return a;
    };
    await expect(fine({ reason: 'A demo.', inBrain })).rejects.toThrow(
      'The page is in the brain, but this finding was answered or went in the meantime.',
    );
    robin.audits.read = read;
    expect((await robin.finding())?.state).toBe('gone');
    expect(commits()[0]).toBe('Brain: decision kept');
  });

  it('a reason that was taken out of the text goes nowhere but here', async () => {
    await fine({ reason: 'Zebrafish pays for it.', inBrain });
    expect((await robin.finding())?.fine?.reason).toBe(
      'Zebrafish pays for it.',
    );
    expect(git(brain!, 'show', 'HEAD')).toContain('Orders are public');
    expect(git(brain!, 'show', 'HEAD')).not.toContain('Zebrafish');
  });

  it('a page that cannot be written is said without what git or the disk says', async () => {
    // A file where the pages' folder must be: the disk's error names the page, so the finding.
    fs.writeFileSync(path.join(brain!, 'wiki'), 'in the way');
    const e = await fine({ reason: 'A demo.', inBrain }).catch(
      (x: unknown) => x as Error,
    );
    expect(e).toEqual(
      new Error(
        'The page could not be written in the brain, so the finding is still open. Try again.',
      ),
    );
    expect((e as Error).cause).toBeUndefined();
    expect(await robin.finding()).toEqual(finding());
  });

  it('an answer that cannot be saved here is said, and the next press makes no second page', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const change = robin.audits.change;
    robin.audits.change = async () => {
      throw Object.assign(new Error('EPERM: Everyone can read an order'), {
        code: 'EPERM',
      });
    };
    const e = await fine({ reason: 'A demo.', inBrain }).catch(
      (x: unknown) => x as Error,
    );
    expect(e).toEqual(
      new Error(
        'The page is in the brain, but your answer could not be saved on this computer. Try again.',
      ),
    );
    expect((e as Error).cause).toBeUndefined();
    expect(log.mock.calls).toEqual([
      ['[bots] an answer to a finding was not saved: EPERM'],
    ]);
    log.mockRestore();
    robin.audits.change = change;
    const before = commits();
    await fine({ reason: 'A demo.', inBrain });
    expect(commits()).toEqual(before);
    expect((await robin.finding())?.fine?.decision).toBe(
      `wiki/decision-${DAY}-orders-are-public.md`,
    );
  });

  it('a second press while the first is written makes no second page', async () => {
    const both = await Promise.allSettled([
      fine({ reason: 'A demo.', inBrain }),
      fine({ reason: 'A demo.', inBrain }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(commits().filter((s) => s === 'Brain: decision kept')).toHaveLength(
      1,
    );
  });

  it('is opened again by a person, and its page stays', async () => {
    await expect(robin.h['bot:auditReopen'](P, ID, 'f1')).rejects.toThrow(
      'This finding was not answered with “This is fine”.',
    );
    await fine({ reason: 'A demo.', inBrain });
    const before = commits();
    await robin.h['bot:auditReopen'](P, ID, 'f1');
    expect(await robin.finding()).toMatchObject({
      state: 'open',
      reopened: 'Opened again by you.',
    });
    expect(commits()).toEqual(before);
    expect(
      fs.existsSync(
        path.join(brain!, 'wiki', `decision-${DAY}-orders-are-public.md`),
      ),
    ).toBe(true);
  });

  it('says of one that is open again that its decision still stands, until the page goes', async () => {
    await fine({ reason: 'A demo.', inBrain });
    const shown = async () => {
      const v = await robin.h['bot:audit'](P, ID);
      if (!v.here || v.unreadable) throw new Error('not there');
      return v.findings[0].decisionStands;
    };
    expect(await shown()).toBeUndefined();
    await robin.h['bot:auditReopen'](P, ID, 'f1');
    const page = `wiki/decision-${DAY}-orders-are-public.md`;
    expect(await shown()).toBe(page);
    fs.rmSync(path.join(brain!, page));
    expect(await shown()).toBeUndefined();
    // Only this computer keeps it, so there is no page.
    await fine({ reason: 'A demo.', inBrain: null });
    await robin.h['bot:auditReopen'](P, ID, 'f1');
    expect(await shown()).toBeUndefined();
  });
});

describe('who runs it', () => {
  it('on another computer nothing of the audit can be changed', async () => {
    await kim.put({ parts: [part(1)], findings: [finding()] });
    const why = 'It runs on Robin’s computer.';
    await expect(
      kim.h['bot:auditSet'](P, ID, { every: 'day' }),
    ).rejects.toThrow(why);
    await expect(
      kim.h['bot:auditFine'](P, ID, 'f1', { reason: 'x', inBrain: null }),
    ).rejects.toThrow(why);
    await expect(kim.h['bot:auditReopen'](P, ID, 'f1')).rejects.toThrow(why);
    expect(await kim.h['bot:auditNow'](P, ID)).toEqual({
      ok: false,
      reason: why,
    });
    expect(kim.pressed).toEqual([]);
    expect(await kim.audits.read(P)).toMatchObject({
      every: 'week',
      findings: [{ state: 'open' }],
    });
  });

  it('a colleague takes it over: the first computer keeps its file and shows nothing', async () => {
    await robin.put({ findings: [finding()] });
    // An OK from an earlier time counts no more.
    kim.set({
      enabled: true,
      model: MODEL,
      testedModel: MODEL,
      accepted: { [ID]: botGrant('auditor'), triage: 'kept' },
      acceptedSince: { [ID]: page().since, triage: 'kept' },
      off: [ID, 'triage'],
    });
    const was = page();
    sent = [];
    await kim.h['bot:takeOver'](P, ID);
    expect(page()).toEqual({
      ...was,
      runner: { installId: 'install-kim', name: 'Kim' },
    });
    expect(sent).toEqual(['b1']);
    expect(await robin.h['bot:audit'](P, ID)).toEqual({
      here: false,
      runner: 'Kim',
    });
    expect((await robin.audits.read(P)).findings).toHaveLength(1);
    expect(await kim.h['bot:audit'](P, ID)).toMatchObject({
      here: true,
      findings: [],
    });
    expect(kim.settings()).toMatchObject({
      accepted: { triage: 'kept' },
      acceptedSince: { triage: 'kept' },
      off: ['triage'],
    });
    expect((await kim.h['bot:get'](P)).bots[0].state).toBe('needs-tick');
    await kim.h['bot:accept'](P, ID, botSeen(page(), MODEL));
    expect((await kim.h['bot:get'](P)).bots[0].state).toBe('on');
  });

  it('on the computer that has it a take over does nothing', async () => {
    robin.set({ accepted: { [ID]: botGrant('auditor') } });
    const before = commits();
    await robin.h['bot:takeOver'](P, ID);
    expect(commits()).toEqual(before);
    expect(robin.settings().accepted).toEqual({ [ID]: botGrant('auditor') });
  });

  it('a page that names nobody is anybody’s to take', async () => {
    const file = path.join(brain!, 'bots', `${ID}.md`);
    fs.writeFileSync(
      file,
      fs.readFileSync(file, 'utf8').replace(/^runs-on:.*\n/m, ''),
    );
    git(brain!, 'add', '.');
    git(brain!, 'commit', '-q', '-m', 'by hand');
    expect(await kim.h['bot:audit'](P, ID)).toEqual({
      here: false,
      runner: null,
    });
    expect(await kim.h['bot:auditNow'](P, ID)).toEqual({
      ok: false,
      reason: 'It runs on no computer yet.',
    });
    expect((await kim.h['bot:get'](P)).bots[0]).not.toHaveProperty('runner');
    await kim.h['bot:takeOver'](P, ID);
    expect(page().runner?.name).toBe('Kim');
  });

  it('no other bot is taken over', async () => {
    await robin.h['bot:add'](P);
    await expect(kim.h['bot:takeOver'](P, 'triage')).rejects.toThrow(
      BOT_REFUSALS.notAuditor,
    );
  });
});

describe('it works on no item', () => {
  beforeEach(() => robin.set({ model: MODEL, testedModel: MODEL }));

  it('is not tried, and has no items to pick from or to give back', async () => {
    await expect(robin.h['bot:try'](P, ID, 7)).rejects.toThrow(
      BOT_REFUSALS.noItem,
    );
    expect(robin.tried).toEqual([]);
    await expect(robin.h['bot:items'](P, '', ID)).rejects.toThrow(
      BOT_REFUSALS.noItem,
    );
    await expect(robin.h['bot:retry'](P, 7, ID)).rejects.toThrow(
      BOT_REFUSALS.noItem,
    );
  });

  it('an ask about its job is not told what its parts are called', async () => {
    await store.start(P, partRun());
    await robin.h['bot:ask'](P, ID, 'Shorter', null);
    await expect.poll(() => robin.asked.length).toBe(1);
    expect(JSON.stringify(robin.asked)).not.toContain('Zebrafish');
  });
});

describe('Make work item', () => {
  const said = { title: ' Orders are open ', text: 'Fix it.', type: 'Issue' };
  const make = (over: Record<string, unknown> = {}, id = 'f1') =>
    robin.h['bot:auditItem'](P, ID, id, {
      ...said,
      repo: null,
      publicOk: false,
      ...over,
    });
  beforeEach(() => robin.put({ parts: [part(1)], findings: [finding()] }));

  it('offers the types a fix can be, and who could build it', async () => {
    expect(await robin.h['bot:auditItemForm'](P, ID, 'f1')).toEqual({
      types: ['Issue', 'Task'],
      type: 'Issue',
      places: [{ repo: null, isPublic: false }],
      repo: null,
      implementer: {
        botId: 'implementer',
        name: 'Implementer',
        practising: false,
      },
    });
  });

  it('makes it with what was sent, and keeps it with the finding, which stays open', async () => {
    expect(await make()).toEqual({
      itemId: 41,
      repo: null,
      title: 'Orders are open',
    });
    expect(robin.tracker.made).toEqual([
      [
        'Shellie',
        {
          title: 'Orders are open',
          text: 'Fix it.',
          type: 'Issue',
          repo: null,
        },
      ],
    ]);
    expect(await robin.finding()).toMatchObject({
      state: 'open',
      item: { id: 41, repo: null, url: 'https://tracker/Shellie/41', at: AT },
    });
    // It waits for nobody any more, though its part still has it.
    expect((await robin.h['bot:get'](P)).audit).toEqual({ botId: ID, open: 0 });
    expect(await robin.h['bot:audit'](P, ID)).toMatchObject({
      parts: [{ open: 1 }],
    });
  });

  it('lets one that opens again wait for the person again', async () => {
    await make();
    await robin.h['bot:auditFine'](P, ID, 'f1', {
      reason: 'ok',
      inBrain: null,
    });
    await robin.h['bot:auditReopen'](P, ID, 'f1');
    expect((await robin.h['bot:get'](P)).audit?.open).toBe(1);
    await make({ instead: 41 });
    expect((await robin.h['bot:get'](P)).audit?.open).toBe(0);
  });

  it('makes a second one only when that is asked', async () => {
    await make();
    await expect(make()).rejects.toThrow('has a work item already');
    await make({ instead: 41 });
    expect((await robin.finding())?.item?.id).toBe(42);
  });

  it('makes one for two presses at once', async () => {
    const both = await Promise.allSettled([make(), make()]);
    expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(robin.tracker.made).toHaveLength(1);
  });

  it('asks once more where everyone can read it', async () => {
    robin.tracker.isPublic = true;
    await expect(make()).rejects.toThrow('Everyone on the internet');
    expect(robin.tracker.made).toEqual([]);
    await make({ publicOk: true });
    expect(robin.tracker.made).toHaveLength(1);
  });

  it('asks for the types and who can read it together', async () => {
    const asked: string[] = [];
    let go = () => {};
    const both = new Promise<void>((resolve) => (go = resolve));
    robin.tracker.onAsk = async (what) => {
      asked.push(what);
      if (asked.length === 2) go();
      await both;
    };
    await make();
    expect(asked.sort()).toEqual(['public', 'types']);
    expect(robin.tracker.made).toHaveLength(1);
  });

  it('asks what the type needs more, and sends what was filled in', async () => {
    expect(
      await robin.h['bot:auditItemFields'](P, ID, 'f1', 'Issue'),
    ).toMatchObject([{ id: 'Custom.Kind', name: 'Shellie Issue' }]);
    await make({
      fields: { 'Custom.Kind': ' Code ', 'Custom.Rank': ' ', x: 3 },
    });
    expect(robin.tracker.made[0][1].fields).toEqual({ 'Custom.Kind': 'Code' });
    const key = `ghp_${'a1B2c3D4e5F6'.repeat(3)}`;
    await expect(make({ fields: { 'Custom.Kind': key } })).rejects.toThrow(
      'secret',
    );
    await expect(
      make({ fields: { 'Custom.Kind': 'x'.repeat(256) } }),
    ).rejects.toThrow('255');
  });

  it('on GitHub is in the finding’s repository, or the one chosen', async () => {
    robin.tracker.repos = ['api', 'Web'];
    expect(await robin.h['bot:auditItemForm'](P, ID, 'f1')).toMatchObject({
      places: [{ repo: 'api' }, { repo: 'Web' }],
      repo: 'Web',
    });
    await expect(make()).rejects.toThrow('Choose a repository');
    await expect(make({ repo: 'other' })).rejects.toThrow(
      'Choose a repository',
    );
    expect(await make({ repo: 'api' })).toMatchObject({ repo: 'api' });
    expect((await robin.finding())?.item).toMatchObject({
      repo: 'api',
      url: 'https://tracker/api/41',
    });
  });

  it('makes none of an empty or too long text, one with a secret, or a finding that is not open', async () => {
    await expect(make({ title: ' ' })).rejects.toThrow('a title and a text');
    await expect(make({ title: 'x'.repeat(256) })).rejects.toThrow('255');
    await expect(make({ text: 'x'.repeat(5001) })).rejects.toThrow('5000');
    await expect(make({ type: 'Epic' })).rejects.toThrow('type');
    await expect(
      make({ text: `key ghp_${'a1B2c3D4e5F6'.repeat(3)}` }),
    ).rejects.toThrow('secret');
    await robin.put({ findings: [finding({ state: 'fine' })] });
    await expect(make()).rejects.toThrow('not open any more');
    expect(robin.tracker.made).toEqual([]);
  });

  it('leaves the finding as it was when the tracker refuses', async () => {
    robin.tracker.onCreate = async () => {
      throw new Error('Azure DevOps says no');
    };
    await expect(make()).rejects.toThrow('Azure DevOps says no');
    expect((await robin.finding())?.item).toBeUndefined();
  });

  it('says that it was made when only this computer could not keep it', async () => {
    robin.tracker.onCreate = async () => fs.writeFileSync(robin.file, 'broken');
    await expect(make()).rejects.toThrow(
      'was made (https://tracker/Shellie/41), but',
    );
  });

  it('is only for the computer that runs the bot', async () => {
    await expect(kim.h['bot:auditItemForm'](P, ID, 'f1')).rejects.toThrow(
      'Robin',
    );
    await expect(
      kim.h['bot:auditItemFields'](P, ID, 'f1', 'Bug'),
    ).rejects.toThrow('Robin');
    await expect(
      kim.h['bot:auditItem'](P, ID, 'f1', {
        ...said,
        repo: null,
        publicOk: true,
      }),
    ).rejects.toThrow('Robin');
  });
});
